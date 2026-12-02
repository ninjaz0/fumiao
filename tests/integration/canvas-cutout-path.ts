import assert from "node:assert/strict";
import sharp from "sharp";
import { verifyBasicUpscalePixelLimit, verifyGuidedImage } from "./canvas-finished-image-path.js";
import { verifyLargeImageEdits } from "./canvas-color-grade-path.js";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { newNode, type Project } from "../../apps/web/canvas-editor/types.js";

export async function verifyCanvasCutout(
  context: BrowserContext,
  page: Page,
  origin: string,
  workspace: number,
) {
  const headers = { Origin: origin, "X-Workspace-Id": String(workspace) };
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 420;
    canvas.height = 320;
    const ctx = canvas.getContext("2d")!;
    const bg = ctx.createLinearGradient(0, 0, 420, 320);
    bg.addColorStop(0, "#eceddf");
    bg.addColorStop(1, "#b4c9bc");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 420, 320);
    ctx.fillStyle = "#81908a";
    ctx.beginPath();
    ctx.ellipse(218, 247, 88, 12, 0, 0, 2 * Math.PI);
    ctx.fill();
    ctx.strokeStyle = "#b44630";
    ctx.lineWidth = 15;
    ctx.beginPath();
    ctx.ellipse(277, 171, 29, 32, 0, 0, 2 * Math.PI);
    ctx.stroke();
    const body = ctx.createLinearGradient(136, 0, 274, 0);
    body.addColorStop(0, "#993c34");
    body.addColorStop(0.3, "#e57c58");
    body.addColorStop(1, "#ae4540");
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.roundRect(135, 119, 140, 125, [6, 6, 30, 30]);
    ctx.fill();
    ctx.fillStyle = "#e6bfb4";
    ctx.beginPath();
    ctx.ellipse(205, 121, 70, 13, 0, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = "#563428";
    ctx.beginPath();
    ctx.ellipse(205, 122, 62, 8, 0, 0, 2 * Math.PI);
    ctx.fill();
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const request = context.request;
  const up = await request.post("/api/assets", {
    headers: {
      ...headers,
      "Content-Type": "image/png",
      "X-File-Name": "cup.png",
    },
    data: Buffer.from(base64, "base64"),
  });
  assert.equal(up.status(), 200);
  const { id: media } = await up.json();
  const title = "图层分离 " + Date.now(),
    p: Project = await (
      await request.post("/api/canvases", { headers, data: { title } })
    ).json();
  const source = {
    ...newNode("image", 400, 160, 1),
    title: "桌上的陶杯",
    media_id: media,
    use_media: true,
  };
  const saved = await request.put("/api/canvases/" + p.id + "/document", {
    headers,
    data: {
      title,
      expected_revision: p.revision,
      document: { schemaVersion: 1, nodes: [source], edges: [] },
    },
  });
  assert.equal(saved.status(), 200);
  await page.goto("/studio");
  await page.locator('nav [data-nav="canvas"]').click();
  await page
    .locator('a[href*="/canvas/' + p.id + '"]')
    .first()
    .click();
  await page
    .locator('.react-flow__node[data-id="' + source.id + '"]')
    .click({ position: { x: 25, y: 25 } });
  const read = async (): Promise<Project> =>
    (await request.get("/api/canvases/" + p.id, { headers })).json();
  // Closed without reopening first, then closed and reopened as 图层分离.
  await closePendingCutout(page, read, false);
  await closePendingCutout(page, read);
  const edit = page.getByRole("dialog", { name: "图层分离" }),
    mask = edit.getByLabel("主体选区"),
    exportLayers = edit.getByRole("button", { name: "保存主体与背景图层" });
  await expect
    .poll(() => mask.evaluate((el) => (el as HTMLCanvasElement).width))
    .toBe(420);
  const box = await mask.boundingBox();
  assert.ok(box);
  await mask.click({ position: { x: box.width * 0.48, y: box.height * 0.55 } });
  await expect(exportLayers).toBeEnabled({ timeout: 60000 });
  await exportLayers.click();
  const layers = page.getByRole("dialog", { name: "图层编辑", exact: true });
  await expect(layers).toBeVisible({ timeout: 30000 });
  await layers.getByRole("button", { name: "返回画布", exact: true }).click();
  await expect.poll(async () => (await read()).document.nodes.length).toBe(4);
  const { document: graph } = await read();
  const tool = graph.nodes.find((n) => n.workbench?.kind === "layers")!;
  const items = tool.workbench!.items!;
  assert.deepEqual(
    items.map((i) => i.name),
    ["背景", "主体"],
  );
  assert.equal(graph.edges.length, 4);
  const alpha = await page.evaluate(
    async (ids) =>
      Promise.all(
        ids.map(async (id) => {
          const im = new Image();
          im.src = "/media/" + id;
          await im.decode();
          const c = window.document.createElement("canvas");
          c.width = im.width;
          c.height = im.height;
          const ctx = c.getContext("2d")!;
          ctx.drawImage(im, 0, 0);
          return [
            [200, 175],
            [18, 18],
          ].map(([x, y]) => ctx.getImageData(x, y, 1, 1).data[3]);
        }),
      ),
    items.map((i) => i.media),
  );
  assert.ok(
    alpha[1][0] > 200 && alpha[1][1] < 55,
    "主体像素 " + JSON.stringify(alpha),
  );
  assert.ok(alpha[0][0] < 55 && alpha[0][1] > 200);
  console.log(
    "PASS local point segmentation, foreground transparency, complementary background, layer editor and persisted reference graph",
  );
  await verifyGuidedImage(page, origin, workspace, p.id, source);
  await verifyLargeImageEdits(page, origin, workspace);
  await verifyLayerSizes(page, origin, workspace);
  await verifyBasicUpscalePixelLimit(page, origin, workspace);
}

async function closePendingCutout(page: Page, read: () => Promise<Project>, reopen = true) {
  await page.getByRole("button", { name: "抠图", exact: true }).click();
  const cutout = page.getByRole("dialog", { name: "抠图", exact: true });
  await cutout.getByRole("button", { name: "补选", exact: true }).click();
  const mask = cutout.getByLabel("主体选区");
  await expect(mask).toHaveJSProperty("width", 420);
  await mask.click();
  const uploads = "**/api/assets*";
  let release!: () => void;
  let accepted = false, delivered = false;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route(uploads, async route => {
    if (route.request().method() !== "POST") return route.fallback();
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    accepted = true;
    await hold;
    // A closed editor may already have aborted the request.
    await route.fulfill({ response }).catch(() => {});
    delivered = true;
  });
  try {
    await cutout.getByRole("button", { name: "保存透明图片" }).click();
    await expect.poll(() => accepted, { timeout: 15000 }).toBe(true);
    const before = reopen ? null : await read();
    await cutout.getByRole("button", { name: "关闭", exact: true }).click();
    if (before) {
      // Closed and not reopened: the accepted upload's receipt lands while the dialog
      // is still fading out, and must leave the canvas as it was.
      release();
      await expect.poll(() => delivered).toBe(true);
      await expect(cutout).toHaveCount(0);
      await page.evaluate(() => new Promise<void>(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }));
      // A late write shows on the canvas first, then reaches the server once the save settles.
      await expect(page.locator(".react-flow__node")).toHaveCount(before.document.nodes.length);
      await expect(page.locator(".canvas-header")).toContainText("已保存");
      const after = await read();
      assert.equal(after.document.nodes.length, before.document.nodes.length);
      assert.equal(after.revision, before.revision);
      console.log("PASS a cutout closed during its upload writes nothing when the receipt lands");
      return;
    }
    await page.getByRole("button", { name: "图层分离", exact: true }).click();
    release();
    await expect.poll(() => delivered).toBe(true);
    await page.evaluate(() => new Promise<void>(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    await expect(page.getByRole("dialog", { name: "图层分离", exact: true })).toBeVisible();
    assert.equal((await read()).document.nodes.length, 1);
  } finally {
    release();
    await page.unroute(uploads);
  }
  console.log("PASS a retired cutout upload cannot close or apply to a reopened layer editor");
}

export async function verifyLayerSizes(page: Page, origin: string, workspace: number) {
  const headers = { Origin: origin, "X-Workspace-Id": String(workspace) };
  const api = page.request;
  for (const [width, height] of [[1080, 1920], [1920, 480]]) {
    const image = await sharp({ create: { width, height, channels: 3, background: "#245580" } }).png().toBuffer();
    const upload = await api.post("/api/assets", {
      headers: { ...headers, "Content-Type": "image/png" }, data: image,
    });
    assert.equal(upload.status(), 200);
    const { id: media } = await upload.json();
    const title = `图层 ${width}×${height}`;
    const project: Project = await (await api.post("/api/canvases", { headers, data: { title } })).json();
    const source = { ...newNode("image", 0, 0, 1), id: "split-image", title, media_id: media, use_media: true };
    const path = "/api/canvases/" + project.id;
    const saved = await api.put(path + "/document", {
      headers,
      data: {
        title, expected_revision: project.revision,
        document: { schemaVersion: 1, nodes: [source], edges: [] },
      },
    });
    assert.equal(saved.status(), 200);
    await page.goto("/canvas/" + project.id + "?workspace=" + workspace);
    await page.locator('[data-id="split-image"]').click({ position: { x: 24, y: 20 } });
    await page.getByRole("button", { name: "图层分离", exact: true }).click();
    const cutout = page.getByRole("dialog", { name: "图层分离", exact: true });
    await cutout.getByRole("button", { name: "补选", exact: true }).click();
    const mask = cutout.getByLabel("主体选区");
    const previewWidth = Math.round(width * Math.min(1, 960 / Math.max(width, height)));
    await expect(mask).toHaveJSProperty("width", previewWidth);
    await mask.click();
    await cutout.getByRole("button", { name: "保存主体与背景图层" }).click();
    const layers = page.getByRole("dialog", { name: "图层编辑", exact: true });
    await layers.getByRole("button", { name: "返回画布" }).click();
    const read = async (): Promise<Project> => (await api.get(path, { headers })).json();
    await expect.poll(async () => (await read()).document.nodes.length).toBe(4);
    const { document } = await read();
    const outputs = document.nodes.filter((n) => n.id !== source.id && n.media_id);
    assert.equal(outputs.length, 2);
    assert.ok(outputs.every((n) => n.width >= 160 && n.height >= 100));
    await page.reload();
    const imageNode = page.locator('[data-id="split-image"]');
    await expect(imageNode).toBeVisible();

    if (width === 1920) {
      await page.locator(".canvas-workspace").focus();
      await page.keyboard.press("Shift+1");
      const tool = document.nodes.find(node => node.workbench?.kind === "layers")!;
      await page.locator(`[data-id="${tool.id}"]`).getByRole("button", { name: "打开图层编辑" }).click();
      const ratio = layers.getByLabel("合成画幅");
      await expect(ratio).toHaveValue("original");
      await ratio.selectOption("1:1");
      await ratio.selectOption("original");
      await expect.poll(() => layers.getByLabel("合成预览").evaluate((preview: HTMLCanvasElement) =>
        preview.getContext("2d")!.getImageData(0, 0, 1, 1).data[3],
      )).toBe(255);
      await layers.getByRole("button", { name: "发送到画布" }).click();
      await expect(layers).toHaveCount(0);
      const composition = async () => (await read()).document.nodes.find(node => node.id === tool.id)?.media_id;
      await expect.poll(composition).toBeTruthy();
      const png = await api.get("/media/" + await composition(), { headers });
      assert.equal(png.status(), 200);
      const { info, data } = await sharp(await png.body()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      assert.deepEqual([info.width, info.height], [width, height]);
      assert.equal(data[3], 255);
      assert.equal(data.at(-1), 255);
      await page.locator(".canvas-workspace").focus();
      await page.keyboard.press("Shift+1");
      await imageNode.click({ position: { x: 24, y: 20 } });
      const toolbar = page.getByRole("toolbar", { name: "节点操作", exact: true });
      await toolbar.getByRole("button", { name: "更多工具", exact: true }).click();
      await toolbar.getByRole("button", { name: "消除笔", exact: true }).click();
      const guide = page.getByRole("dialog", { name: "消除笔", exact: true });
      const brush = guide.getByLabel("涂抹修改区域");
      await expect(brush).toHaveJSProperty("width", 850);
      const model = guide.getByLabel("编辑模型");
      if (await model.count()) await model.selectOption("");
      await brush.click();
      await guide.getByRole("button", { name: "创建生成节点" }).click();
      await expect(guide).toHaveCount(0);
      await expect.poll(async () => {
        const { document: savedDocument } = await read();
        const template = savedDocument.nodes.find((node) => node.edit_template);
        const target = savedDocument.edges.find((edge) => edge.source === template?.id)?.target;
        return [template?.height, savedDocument.nodes.find((node) => node.id === target)?.prompt];
      }).toEqual([100, expect.stringContaining("移除透明选区")]);
    }
  }
  console.log("PASS portrait and ultra-wide split layers and a wide guided repaint template save with valid node sizes");
}
