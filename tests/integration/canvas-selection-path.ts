import assert from "node:assert/strict";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { verifyCanvasGridSplit, verifyLegacyGridCrop } from "./canvas-grid-split-path.js";
import { verifyImageCrop } from "./canvas-media-crop-path.js";
import { verifyLegacyModelSelection } from "./canvas-legacy-model-path.js";
import { newNode, type Project } from "../../apps/web/canvas-editor/types.js";

export async function verifyCanvasSelection(
  context: BrowserContext,
  page: Page,
  origin: string,
  workspace: number,
) {
  const headers = { Origin: origin, "X-Workspace-Id": String(workspace) };
  const api = context.request;
  async function create(title: string) {
    const res = await api.post("/api/canvases", { headers, data: { title } });
    assert.equal(res.status(), 200);
    return (await res.json()) as Project;
  }
  const stamp = Date.now().toString(36);
  const project = await create("选区验证 " + stamp),
    destination = await create("接收选区 " + stamp);
  const read = async (id = project.id): Promise<Project> =>
    (await api.get("/api/canvases/" + id, { headers })).json();
  const imageData = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 320;
    c.height = 160;
    const draw = c.getContext("2d")!;
    draw.fillStyle = "#2580d3";
    draw.fillRect(0, 0, 160, 160);
    draw.fillStyle = "#fac233";
    draw.fillRect(160, 0, 160, 160);
    draw.fillStyle = "#18c86a";
    draw.fillRect(0, 80, 160, 80);
    draw.fillStyle = "#962abe";
    draw.fillRect(160, 80, 160, 80);
    // The first scanline distinguishes every column when strips are reconstructed.
    const scanline = draw.createImageData(c.width, 1);
    for (let x = 0; x < c.width; x++) {
      scanline.data.set([x % 256, Math.floor(x / 256) * 120, x * 17 % 256, 255], x * 4);
    }
    draw.putImageData(scanline, 0, 0);
    return c.toDataURL("image/png").split(",")[1];
  });
  const upload = await api.post("/api/assets", {
    headers: {
      ...headers,
      "Content-Type": "image/png",
      "X-File-Name": "fixture.png",
    },
    data: Buffer.from(imageData, "base64"),
  });
  assert.equal(upload.status(), 200, await upload.text());
  const { id: asset } = await upload.json();
  const input = {
    ...newNode("text", 60, 160, 1),
    id: "input",
    title: "灯光描述",
    text: "午后的窗光",
  };
  const image = {
    ...newNode("image", 530, 160, 1),
    id: "picture",
    title: "双色参考",
    width: 300,
    height: 160,
    media_id: asset,
    use_media: true,
  };
  const result = await api.put("/api/canvases/" + project.id + "/document", {
    headers,
    data: {
      title: project.title,
      expected_revision: project.revision,
      document: {
        schemaVersion: 1,
        nodes: [input, image],
        edges: [{ id: "original-edge", source: input.id, target: image.id }],
      },
    },
  });
  assert.equal(result.status(), 200, await result.text());
  await page.setViewportSize({ width: 1494, height: 900 });
  await page.goto("/studio");
  await page.locator('nav [data-nav="canvas"]').click();
  await page
    .locator('a[href*="/canvas/' + project.id + '"]')
    .first()
    .click();
  const picture = page.locator('.react-flow__node[data-id="picture"]');
  const bar = page.getByRole("toolbar", { name: "多选批量操作" });
  const menu = page.locator(".context-menu");
  await picture.click({ button: "right" });
  await menu.getByRole("button", { name: "查看引用节点" }).click();
  await expect(bar.getByLabel("已选 2 个节点")).toBeVisible();
  await bar.getByRole("button", { name: "布局", exact: true }).click();
  await bar.getByRole("button", { name: "垂直排列", exact: true }).click();
  await expect
    .poll(async () => {
      const n = (await read()).document.nodes;
      return n[0].x === n[1].x && n[0].y !== n[1].y;
    })
    .toBe(true);
  await bar.getByRole("button", { name: "堆叠", exact: true }).click();
  const stack = page.locator(".wb-stack");
  await expect(stack).toBeVisible();
  await expect(picture).toBeHidden();
  await expect
    .poll(async () =>
      (await read()).document.nodes.some((n) => n.stack_collapsed),
    )
    .toBe(true);
  const before = (await read()).document;
  const group = before.nodes.find((n) => n.type === "group")!;
  const from = await stack.boundingBox();
  assert.ok(from);
  const start = { x: from.x + from.width * 0.48, y: from.y + 70 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 85, start.y + 38, { steps: 10 });
  await page.mouse.up();
  await expect
    .poll(
      async () =>
        (await read()).document.nodes.find((n) => n.id === group.id)!.x,
    )
    .not.toBe(group.x);
  const after = (await read()).document;
  const dx = after.nodes.find((n) => n.id === group.id)!.x - group.x;
  const dy = after.nodes.find((n) => n.id === group.id)!.y - group.y;
  for (const n of before.nodes) {
    const moved = after.nodes.find((v) => v.id === n.id)!;
    assert.equal(moved.x - n.x, dx);
    assert.equal(moved.y - n.y, dy);
  }
  await stack.click({ button: "right" });
  await menu.getByRole("button", { name: "保存到其他画布" }).click();
  const save = page.getByRole("dialog", { name: "保存到其他画布" });
  await save.getByRole("searchbox").fill(destination.title);
  await save.getByRole("radio", { name: destination.title }).check();
  await save.getByRole("button", { name: "保存", exact: true }).click();
  await expect(save).toHaveCount(0);
  const transferred = (await read(destination.id)).document;
  assert.equal(transferred.nodes.length, 3);
  const newGroup = transferred.nodes.find((n) => n.type === "group")!;
  assert.notEqual(newGroup.id, group.id);
  assert.ok(
    transferred.nodes
      .filter((n) => n !== newGroup)
      .every((n) => n.parent_id === newGroup.id),
  );
  assert.deepEqual(
    transferred.edges.map((e) => [e.source, e.target]),
    [
      [
        transferred.nodes.find((n) => n.type === "text")!.id,
        transferred.nodes.find((n) => n.type === "image")!.id,
      ],
    ],
  );
  const gallery = page.getByRole("dialog", { name: "堆叠 · 2 节点" });
  await page.getByRole("button", { name: "搜索节点", exact: true }).click();
  const query = page.getByRole("dialog", { name: "搜索节点" }).getByRole("searchbox");
  await query.fill(image.title);
  await query.press("Enter");
  await expect(gallery.locator('figure[aria-current="true"]')).toContainText(image.title);
  await page.keyboard.press("Escape");
  await expect(picture).toBeHidden();
  await stack.getByRole("button", { name: "打开堆叠图库" }).click();
  await expect(gallery.getByRole("img", { name: "双色参考" })).toBeVisible();
  await expect(gallery.getByText(input.text, { exact: true })).toBeVisible();
  await gallery.getByRole("button", { name: "展开堆叠到画布" }).click();
  await picture.click({ button: "right", position: { x: 20, y: 20 } });
  await menu.locator(".wb-context-media summary").click();
  await menu.getByRole("button", { name: "编辑图片", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "编辑图片" });
  await editor.getByRole("button", { name: "旋转", exact: true }).click();
  await editor.getByRole("button", { name: "向右旋转 90°" }).click();
  await expect(page.locator(".canvas-toast")).toHaveCount(0);
  await expect(page.locator('dialog[open][aria-label="编辑图片"]')).toHaveCount(1);
  const preview = editor.locator("canvas");
  await expect
    .poll(() =>
      preview.evaluate((el) => {
        const c = el as HTMLCanvasElement;
        return [c.width, c.height];
      }),
    )
    .toEqual([160, 320]);
  await editor.getByRole("button", { name: "裁剪", exact: true }).click();
  const r = await preview.boundingBox();
  assert.ok(r);
  await page.mouse.move(r.x + r.width * 0.1, r.y + r.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width * 0.9, r.y + r.height * 0.75, {
    steps: 8,
  });
  await page.mouse.up();
  await editor.getByRole("button", { name: "应用裁剪" }).click();
  await editor.getByRole("button", { name: "标注", exact: true }).click();
  const a = await preview.boundingBox();
  assert.ok(a);
  await page.mouse.move(a.x + a.width * 0.2, a.y + a.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width * 0.8, a.y + a.height * 0.5, {
    steps: 6,
  });
  await page.mouse.up();
  const dimensions = await preview.evaluate((el) => {
    const c = el as HTMLCanvasElement;
    return [c.width, c.height];
  });
  const originalPixel = await preview.evaluate((el) => {
    const c = el as HTMLCanvasElement;
    return Array.from(
      c
        .getContext("2d")!
        .getImageData(
          Math.round(c.width * 0.5),
          Math.round(c.height * 0.4),
          1,
          1,
        ).data,
    );
  });
  assert.ok(
    dimensions[0] > 120 &&
      dimensions[0] < 135 &&
      dimensions[1] > 150 &&
      dimensions[1] < 170,
  );
  await editor.getByRole("button", { name: "保存到画布" }).click();
  await expect(editor).toHaveCount(0);
  await expect.poll(async () => (await read()).document.nodes.length).toBe(4);
  const final = (await read()).document;
  const edited = final.nodes.find((n) => n.title === "双色参考 · 编辑")!;
  assert.ok(edited?.media_id && edited.media_id !== asset);
  assert.equal(final.nodes.find((n) => n.id === "picture")!.media_id, asset);
  assert.ok(
    final.edges.some((e) => e.source === "picture" && e.target === edited.id),
  );
  const exported = await page.evaluate(async (id) => {
    const image = new Image();
    image.src = "/media/" + id;
    await image.decode();
    const c = document.createElement("canvas");
    c.width = image.naturalWidth;
    c.height = image.naturalHeight;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    return {
      dimensions: [c.width, c.height],
      pixel: Array.from(
        ctx.getImageData(
          Math.round(c.width * 0.5),
          Math.round(c.height * 0.4),
          1,
          1,
        ).data,
      ),
    };
  }, edited.media_id);
  assert.deepEqual(exported.dimensions, dimensions);
  exported.pixel.forEach((v, i) =>
    assert.ok(Math.abs(v - originalPixel[i]) < 15),
  );
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+1");
  await picture.click({ position: { x: 22, y: 20 } });
  await page.getByRole("button", { name: "预设", exact: true }).click();
  await page.getByRole("button", { name: "人物三视图", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await read()).document.nodes.find((n) => n.title === "人物三视图")
          ?.prompt,
    )
    .toMatch(/正面、侧面和背面/);
  const variation = (await read()).document;
  assert.ok(
    variation.edges.some(
      (e) =>
        e.source === image.id &&
        e.target === variation.nodes.find((n) => n.title === "人物三视图")!.id,
    ),
  );
  await verifyCanvasGridSplit(page, () => read(), image.id);
  await page.getByRole("button", { name: "资产管理", exact: true }).click();
  const assets = page.getByRole("complementary", { name: "资产管理" });
  // The toolbars follow the manager's width; its own cards never inherit the changing value.
  assert.deepEqual(
    await assets.evaluate((manager) => [
      getComputedStyle(manager.closest(".canvas-workspace")!).getPropertyValue("--wb-manager-width").trim() !== "0px",
      getComputedStyle(manager).getPropertyValue("--wb-manager-width").trim(),
    ]),
    [true, "0px"],
  );
  // Type and colour filters only narrow the list: clearing them restores it and edits nothing.
  const cards = assets.locator(".wb-manager-items > article");
  const listed = await cards.count();
  const nodeCount = (await read()).document.nodes.length;
  await assets.getByRole("button", { name: "筛选资产", exact: true }).click();
  const filters = assets.locator(".wb-manager-pop");
  await expect(filters.getByRole("button", { name: "清除筛选" })).toBeDisabled();
  await filters.getByRole("button", { name: "橙色" }).click();
  const filtered = assets.getByRole("button", { name: "筛选资产（已启用）" });
  await expect(filtered).toHaveAttribute("data-filtered", "true");
  await expect(cards).toHaveCount(0);
  await filtered.click();
  await assets.locator(".wb-manager-empty").getByRole("button", { name: "清除筛选" }).click();
  await expect(cards).toHaveCount(listed);
  const filter = assets.getByRole("button", { name: "筛选资产", exact: true });
  await filter.click();
  await expect(filters.getByRole("button", { name: "清除筛选" })).toBeDisabled();
  await filter.click();
  await expect(filters).toHaveCount(0);
  assert.equal((await read()).document.nodes.length, nodeCount);
  await assets.getByRole("button", { name: image.title, exact: true }).click();
  await assets.getByRole("button", { name: "关闭资产管理" }).click();
  await page.getByRole("button", { name: "全景", exact: true }).click();
  const pano = page.getByRole("dialog", { name: "全景取景" });
  const visor = pano.getByLabel("全景取景器");
  await expect(pano.getByRole("button", { name: "保存取景" })).toBeEnabled();
  const sample = () =>
    visor.evaluate((el) => {
      const c = el as HTMLCanvasElement;
      return c
        .getContext("2d")!
        .getImageData(c.width * 0.56, c.height * 0.45, 1, 1).data[0];
    });
  await expect.poll(sample).toBe(250);
  await visor.focus();
  for (let i = 0; i < 16; i++) await visor.press("ArrowLeft");
  await expect.poll(sample).toBe(37);
  await pano.getByLabel("画幅").selectOption("1:1");
  await pano.getByRole("button", { name: "保存取景" }).click();
  await expect(pano).toHaveCount(0);
  await expect
    .poll(
      async () =>
        (await read()).document.nodes.find(
          (n) => n.title === "双色参考 · 全景取景",
        )?.media_id,
    )
    .toBeTruthy();
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+1");
  await picture.click({ position: { x: 22, y: 20 } });
  await page.getByRole("button", { name: "全景", exact: true }).click();
  const capture = pano.getByRole("button", { name: "添加至宫格" });
  await capture.click();
  await expect(pano.getByRole("button", { name: "保存宫格" })).toBeDisabled();
  for (let i = 0; i < 16; i++) await visor.press("ArrowLeft");
  await capture.click();
  await pano.getByRole("button", { name: "恢复机位 1" }).click();
  await expect.poll(sample).toBe(250);
  await pano.getByRole("button", { name: "保存宫格" }).click();
  await expect
    .poll(async () =>
      (await read()).document.nodes.some(
        (n) => n.title === "双色参考 · 全景宫格" && n.media_id,
      ),
    )
    .toBeTruthy();
  const sheet = (await read()).document.nodes.find(
    (n) => n.title === "双色参考 · 全景宫格",
  )!;
  const cellsFromSphere = await page.evaluate(async (id) => {
    const img = new Image();
    img.src = "/media/" + id;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    return [
      c.width,
      c.height,
      ...[0, 1].map(
        (i) =>
          ctx.getImageData(((i + 0.56) * c.width) / 2, c.height * 0.45, 1, 1)
            .data[0],
      ),
    ];
  }, sheet.media_id!);
  assert.deepEqual(cellsFromSphere, [1440, 405, 250, 37]);
  await page.getByRole("tab", { name: "文档", exact: true }).click();
  await expect(bar).toHaveCount(0);
  await page.getByRole("tab", { name: "画布", exact: true }).click();
  await page.reload();
  await expect(
    page.locator('.react-flow__node[data-id="' + edited.id + '"]'),
  ).toBeVisible();
  await verifyImageCrop(page, image, () => read());
  const legacyProject = await create("旧宫格分镜 " + stamp);
  await verifyLegacyGridCrop(page, legacyProject, headers, image);
  await verifyLegacyModelSelection(page, legacyProject, asset);
  console.log(
    "PASS selection layout, stack drag and persistence, guarded cross-canvas copy, and rotated, cropped, annotated image pixels",
  );
}
