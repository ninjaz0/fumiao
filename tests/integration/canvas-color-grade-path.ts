import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { expect, type Locator, type Page, type Route } from "@playwright/test";
import sharp from "sharp";
import { textContrast } from "../helpers/text-contrast.js";
import {
  newNode,
  type CanvasNode,
  type Project,
} from "../../apps/web/canvas-editor/types.js";

export async function verifyColorGrade(
  page: Page,
  source: CanvasNode,
  toolbar: Locator,
  read: () => Promise<Project>,
) {
  await toolbar.getByRole("button", { name: "图片调色", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "图片调色", exact: true }),
    preview = panel.getByLabel("调色效果预览");
  const confirm = panel.getByRole("button", { name: "确认", exact: true });
  await expect(panel.getByRole("tab")).toHaveText([
    "调色",
    "滤镜",
    "AI 追色",
    "LUT",
  ]);
  await expect(panel.getByRole("slider")).toHaveCount(6);
  await expect(confirm).toBeDisabled();
  const pixel = () =>
    preview.evaluate((el: HTMLCanvasElement) =>
      Array.from(el.getContext("2d")!.getImageData(15, 15, 1, 1).data),
    );
  await expect.poll(async () => (await pixel())[3]).toBe(255);
  const sourceCard = page.locator(
    '.react-flow__node[data-id="' + source.id + '"]',
  );
  await expect(sourceCard).toHaveCSS("opacity", "0");
  const track = panel.getByRole("slider", { name: "色温", exact: true });
  assert.notEqual(
    await track.evaluate((el) => getComputedStyle(el).backgroundImage),
    "none",
  );
  const original = await pixel();
  await panel.getByRole("spinbutton", { name: "色温数值" }).fill("60");
  await expect.poll(pixel).not.toEqual(original);
  const compare = panel.getByRole("button", { name: "按住对比原图" });
  await compare.focus();
  await page.keyboard.down("Space");
  await expect.poll(pixel).toEqual(original);
  await page.keyboard.up("Space");
  await expect.poll(pixel).not.toEqual(original);
  await panel.getByRole("tab", { name: "滤镜", exact: true }).click();
  await expect(panel.locator(".wb-grade-presets button")).toHaveCount(17);
  await panel.getByRole("button", { name: "富士蓝", exact: true }).click();
  const strength = panel.getByRole("slider", { name: "强度" });
  await expect(strength).toHaveValue("80");
  await strength.focus();
  await page.keyboard.press("End");
  await expect(strength).toHaveValue("100");
  await panel.getByRole("button", { name: "重置", exact: true }).click();
  await expect(confirm).toBeDisabled();
  await expect.poll(pixel).toEqual(original);
  await panel.getByRole("tab", { name: "AI 追色", exact: true }).click();
  const choose = async () => {
    await panel.getByRole("button", { name: "导入图片" }).click();
    await panel.getByRole("button", { name: "从画布选择" }).click();
    await expect(panel).toBeHidden();
  };
  await choose();
  await page.keyboard.press("Escape");
  await expect(panel).toBeVisible();
  await choose();
  const node = page.locator('.react-flow__node[data-id="' + source.id + '"]');
  await node.click({ position: { x: 24, y: 18 } });
  await expect(panel.getByRole("img", { name: "追色参考图" })).toBeVisible();
  await panel.getByRole("button", { name: "移除参考图" }).click();
  await expect(confirm).toBeDisabled();
  await panel.getByRole("button", { name: "导入图片" }).click();
  await panel.getByRole("button", { name: "从资产库添加" }).click();
  const library = panel.locator(".wb-grade-assets button");
  await expect(library.first()).toBeVisible();
  await library.first().click();
  await expect(panel.getByRole("img", { name: "追色参考图" })).toBeVisible();
  await panel.getByRole("button", { name: "重置", exact: true }).click();
  await panel.getByRole("tab", { name: "LUT", exact: true }).click();
  const input = panel.getByLabel("选择 LUT 文件");
  await input.setInputFiles({
    name: "broken.cube",
    mimeType: "text/plain",
    buffer: Buffer.from("LUT_3D_SIZE 2\n0 0 0"),
  });
  const alert = panel.getByRole("alert");
  await expect(alert).toBeVisible();
  const originalScheme = await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  try {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      const colors = await alert.evaluate(node => [
        getComputedStyle(node).color, getComputedStyle(node.parentElement!).backgroundColor,
      ]);
      const contrast = textContrast(colors);
      assert.ok(contrast >= 4.5, `${colorScheme} LUT error contrast: ${contrast.toFixed(2)}:1`);
    }
  } finally {
    await page.emulateMedia({ colorScheme: originalScheme });
  }
  await expect(confirm).toBeDisabled();
  await input.setInputFiles({
    name: "swap.cube",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "LUT_3D_SIZE 2\n0 0 0\n0 0 1\n0 1 0\n0 1 1\n1 0 0\n1 0 1\n1 1 0\n1 1 1",
    ),
  });
  const swapped = [original[2], original[1], original[0], original[3]];
  await expect.poll(pixel).toEqual(swapped);
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 780 });
  const frame = await panel.locator(".wb-grade-panel").boundingBox();
  assert.ok(
    frame &&
      frame.x >= 0 &&
      frame.x + frame.width <= 390 &&
      frame.y >= 0 &&
      frame.y + frame.height <= 780,
  );
  await confirm.click();
  await expect(panel).toHaveCount(0);
  await expect
    .poll(async () =>
      (await read()).document.nodes.some(
        (n) => n.title.endsWith(" · 图片调色") && !!n.media_id,
      ),
    )
    .toBe(true);
  const saved = (await read()).document;
  const result = saved.nodes.find((n) => n.title.endsWith(" · 图片调色"))!;
  assert.ok(
    saved.edges.some((e) => e.source === source.id && e.target === result.id),
  );
  assert.equal(
    saved.nodes.find((n) => n.id === source.id)?.media_id,
    source.media_id,
  );
  const actual = await page.evaluate(async (id) => {
    const img = new Image();
    img.src = "/media/" + id;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const cx = c.getContext("2d")!;
    cx.drawImage(img, 0, 0);
    return {
      w: c.width,
      h: c.height,
      pixel: Array.from(cx.getImageData(15, 15, 1, 1).data),
    };
  }, result.media_id!);
  assert.deepEqual(actual, { w: 420, h: 320, pixel: swapped });
  await page.setViewportSize({ width: 1494, height: 900 });
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Shift+1");
  await node.click({ position: { x: 30, y: 18 } });
  console.log(
    "PASS image grading, original comparison, manual controls, 17 presets, reference pickers, cube validation, mobile layout and full-size PNG pixels",
  );
}

export async function verifyLargeImageEdits(
  page: Page,
  origin: string,
  workspace: number,
) {
  const headers = { Origin: origin, "X-Workspace-Id": String(workspace) };
  const api = page.request;
  const width = 6000;
  const height = 4000;
  const jpeg = await sharp(randomBytes(width * height * 3), {
    raw: { width, height, channels: 3 },
  }).jpeg({ quality: 78 }).toBuffer();
  assert.ok(jpeg.length < 16 * 1024 * 1024);
  const uploaded = await api.post("/api/assets", {
    headers: { ...headers, "Content-Type": "image/jpeg", "X-File-Name": "large-photo.jpg" },
    data: jpeg,
  });
  assert.equal(uploaded.status(), 200, await uploaded.text());
  const asset = await uploaded.json();
  assert.deepEqual([asset.w, asset.h], [width, height]);
  const source = {
    ...newNode("image", 0, 0, 1),
    id: "large-grade",
    title: "6000×4000 调色",
    media_id: asset.id,
    use_media: true,
  };
  const created = await api.post("/api/canvases", { headers, data: { title: source.title } });
  assert.equal(created.status(), 200);
  const project: Project = await created.json();
  const path = "/api/canvases/" + project.id;
  const saved = await api.put(path + "/document", {
    headers,
    data: {
      title: project.title,
      expected_revision: project.revision,
      document: { schemaVersion: 1, nodes: [source], edges: [] },
    },
  });
  assert.equal(saved.status(), 200);
  await page.goto("/studio");
  await page.locator('nav [data-nav="canvas"]').click();
  await page.locator('a[href*="/canvas/' + project.id + '"]').first().click();
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Shift+1");
  await page.locator('[data-id="large-grade"] img').first().click({ position: { x: 20, y: 20 } });
  const toolbar = page.getByRole("toolbar", { name: "节点操作", exact: true });
  await toolbar.getByRole("button", { name: "更多工具", exact: true }).click();
  await toolbar.getByRole("button", { name: "图片调色", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "图片调色", exact: true });
  await dialog.getByRole("spinbutton", { name: "色温数值" }).fill("35");
  const waitForUpload = () => page.waitForResponse(
    (response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/assets",
    { timeout: 60000 },
  );
  const read = async (): Promise<Project> => (await api.get(path, { headers })).json();
  const linkedImage = async (from: string) => {
    const { document } = await read();
    const edge = document.edges.find((edge) => edge.source === from);
    return document.nodes.find((node) => node.id === edge?.target);
  };
  const verifyPng = async (media: string, dimensions = [width, height]) => {
    const response = await api.get("/media/" + media, { headers: { ...headers, Range: "bytes=0-23" } });
    assert.equal(response.status(), 206);
    assert.match(response.headers()["content-type"], /^image\/png/);
    const header = await response.body();
    assert.deepEqual([header.readUInt32BE(16), header.readUInt32BE(20)], dimensions);
    return Number(response.headers()["content-range"]?.split("/")[1]);
  };
  const applyRepaint = async (guide: CanvasNode, modelOutput: string) => {
    const project = await read();
    const target = project.document.edges.find(edge => edge.source === guide.id)!.target;
    const attached = await api.put(path + "/document", {
      headers,
      data: {
        title: project.title,
        expected_revision: project.revision,
        document: {
          ...project.document,
          nodes: project.document.nodes.map(node => node.id === target
            ? { ...node, media_id: modelOutput, use_media: true }
            : node),
        },
      },
    });
    assert.equal(attached.status(), 200, await attached.text());
    await page.reload();
    await page.locator(".canvas-workspace").focus();
    await page.keyboard.press("Shift+1");
    await page.locator(`[data-id="${target}"]`).click({ button: "right", position: { x: 25, y: 20 } });
    await page.locator(".wb-context-media summary").click();
    const composite = waitForUpload();
    await page.getByRole("button", { name: "应用重绘结果", exact: true }).click();
    const applied = await composite;
    assert.equal(applied.status(), 200);
    assert.equal(new URL(applied.url()).searchParams.get("kind"), "canvas-png");
    await expect.poll(async () => (await linkedImage(target))?.media_id).toBeTruthy();
    return (await linkedImage(target))!.media_id!;
  };
  const upload = waitForUpload();
  await dialog.getByRole("button", { name: "确认", exact: true }).click();
  const response = await upload;
  assert.equal(response.status(), 200);
  assert.equal(new URL(response.url()).searchParams.get("kind"), "canvas-png");
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await linkedImage(source.id))?.media_id).toBeTruthy();
  const graded = (await linkedImage(source.id))!;
  assert.ok(await verifyPng(graded.media_id!) > 16 * 1024 * 1024);

  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Shift+1");
  await page.locator('[data-id="large-grade"] img').first().click({ position: { x: 20, y: 20 } });
  await toolbar.getByRole("button", { name: "更多工具", exact: true }).click();
  await toolbar.getByRole("button", { name: "消除笔", exact: true }).click();
  const eraser = page.getByRole("dialog", { name: "消除笔", exact: true });
  const brush = eraser.getByLabel("涂抹修改区域");
  await expect(brush).toHaveJSProperty("width", 850);
  const editModel = eraser.getByLabel("编辑模型");
  if (await editModel.count()) await editModel.selectOption("");
  await brush.click();
  await eraser.getByRole("button", { name: "创建生成节点" }).click();
  await expect(eraser).toHaveCount(0, { timeout: 60000 });
  await expect.poll(async () => (await read()).document.nodes.some((node) => node.edit_template)).toBe(true);
  const guide = (await read()).document.nodes.find(node => node.edit_template)!;
  await verifyPng(guide.media_id!, [4096, 2731]);
  assert.equal(guide.repaint_template?.reference_id, guide.media_id);
  await verifyPng(guide.repaint_template!.full_size_id);
  const color = await sharp({ create: { width: 96, height: 64, channels: 3, background: "#15ae80" } }).png().toBuffer();
  const modelImage = await api.post("/api/assets", { headers: { ...headers, "Content-Type": "image/png" }, data: color });
  assert.equal(modelImage.status(), 200);
  const modelOutput = await modelImage.json();
  const repainted = await applyRepaint(guide, modelOutput.id);
  assert.ok(await verifyPng(repainted) > 16 * 1024 * 1024);
  // Read source pixels with the browser's JPEG decoder, exactly as the editor does.
  // Read derived PNGs outside the live editor so these assertions do not force it
  // to decode two extra full-resolution images at the same time.
  const sourcePixels = await page.evaluate(async ({ id, width, height }) => {
    const image = new Image();
    image.src = "/media/" + id;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 18;
    canvas.height = 1;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 8, 8, 1, 1, 0, 0, 1, 1);
    ctx.drawImage(image, width / 2, height / 2, 1, 1, 1, 0, 1, 1);
    ctx.drawImage(image, 16, 8, 16, 1, 2, 0, 16, 1);
    return Array.from(ctx.getImageData(0, 0, 18, 1).data);
  }, { id: asset.id, width, height });
  const pngPixels = async (media: string, samples: { left: number; top: number; width: number }[]) => {
    const response = await api.get("/media/" + media, { headers });
    try {
      assert.equal(response.status(), 200);
      const bytes = await response.body();
      const pixels: number[] = [];
      for (const rectangle of samples) {
        const sample = await sharp(bytes).extract({ ...rectangle, height: 1 }).ensureAlpha().raw().toBuffer();
        pixels.push(...sample);
      }
      return pixels;
    } finally {
      await response.dispose();
    }
  };
  const output = await pngPixels(repainted, [
    { left: 8, top: 8, width: 1 },
    { left: width / 2, top: height / 2, width: 1 },
  ]);
  assert.deepEqual(output.slice(0, 4), sourcePixels.slice(0, 4));
  assert.deepEqual(output.slice(4), [21, 174, 128, 255]);

  const selectPhoto = async () => {
    await page.locator(".canvas-workspace").focus();
    await page.keyboard.press("Shift+1");
    await page.locator('[data-id="large-grade"] img').first().click({ position: { x: 20, y: 20 } });
  };
  await selectPhoto();
  await toolbar.getByRole("button", { name: "扩图", exact: true }).click();
  const expand = page.getByRole("dialog", { name: "扩图", exact: true });
  await expect(expand.getByLabel("图片预览")).toHaveJSProperty("width", 850);
  if (await expand.getByLabel("编辑模型").count()) await expand.getByLabel("编辑模型").selectOption("");
  await expand.getByLabel("扩图倍率").selectOption("1.2");
  await expect(expand.getByRole("alert")).toHaveText(/超过 3200 万像素，请减小扩图范围/);
  const createExpansion = expand.getByRole("button", { name: "创建生成节点" });
  await expect(createExpansion).toBeDisabled();
  await expand.getByRole("button", { name: "自定义", exact: true }).click();
  await expand.getByRole("spinbutton", { name: "宽度倍率" }).fill("1");
  await expect(expand.getByRole("alert")).toHaveCount(0);
  await createExpansion.click();
  await expect(expand).toHaveCount(0, { timeout: 60000 });
  const outpaintGuide = async () => (await read()).document.nodes.find(node => node.edit_template && node.id !== guide.id);
  await expect.poll(outpaintGuide).toBeTruthy();
  const padded = (await outpaintGuide())!;
  await verifyPng(padded.media_id!, [4096, 3277]);
  assert.equal(padded.repaint_template?.reference_id, padded.media_id);
  await verifyPng(padded.repaint_template!.full_size_id, [6000, 4800]);
  const expanded = await applyRepaint(padded, modelOutput.id);
  assert.ok(await verifyPng(expanded, [6000, 4800]) > 16 * 1024 * 1024);
  const paddedPixels = await pngPixels(expanded, [
    { left: 16, top: 408, width: 16 },
    { left: 16, top: 8, width: 16 },
  ]);
  assert.deepEqual(paddedPixels.slice(0, 64), sourcePixels.slice(8));
  assert.deepEqual(paddedPixels.slice(64, 68), [21, 174, 128, 255]);
  console.log("PASS outpaint over 32 MP prompts for a smaller range, then keeps source pixels in a 6000×4800 result and uses the compact model template");

  await selectPhoto();
  await toolbar.getByRole("button", { name: "更多工具", exact: true }).click();
  await toolbar.getByRole("button", { name: "多图融合", exact: true }).click();
  const fusion = page.getByRole("dialog", { name: "多图融合", exact: true });
  const layerTools = fusion.getByRole("toolbar", { name: "图层操作" });
  const selectLayer = async () => {
    const preview = fusion.getByLabel("融合画布预览");
    await expect.poll(() => preview.evaluate((frame: HTMLCanvasElement) =>
      frame.getContext("2d")!.getImageData(frame.width / 2, frame.height / 2, 1, 1).data[3],
    )).toBeGreaterThan(0);
    const bounds = (await preview.boundingBox())!;
    await preview.click({ position: { x: bounds.width * 0.25, y: bounds.height * 0.35 } });
  };
  await selectLayer();
  const smart = page.getByRole("dialog", { name: "智能改图", exact: true });
  const openSmartEdit = async () => {
    await layerTools.getByRole("button", { name: "智能改图", exact: true }).click();
    await expect(smart.getByLabel("涂抹修改区域")).toHaveJSProperty("width", 850);
    if (await smart.getByLabel("编辑模型").count()) await smart.getByLabel("编辑模型").selectOption("");
    await smart.getByRole("textbox", { name: "描述你想如何调整图片" }).fill("保留画面构图并调整色调");
  };
  await openSmartEdit();
  const crop = page.getByRole("dialog", { name: "裁剪", exact: true });
  const uploads = "**/api/assets*";
  let resumeUpload!: () => void;
  let accepted = false;
  const holdUpload = new Promise<void>((resolve) => { resumeUpload = resolve; });
  const holdReference = async (route: Route) => {
    if (route.request().method() !== "POST" ||
        new URL(route.request().url()).searchParams.get("kind") !== "fusion-png") return route.fallback();
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    accepted = true;
    await holdUpload;
    await route.fulfill({ response });
  };
  await page.route(uploads, holdReference);
  try {
    await smart.getByRole("button", { name: "创建生成节点" }).click();
    await expect.poll(() => accepted, { timeout: 60000 }).toBe(true);
    await smart.getByRole("button", { name: "关闭图层编辑工具", exact: true }).click();
    await layerTools.getByRole("button", { name: "裁剪", exact: true }).click();
    const late = waitForUpload();
    resumeUpload();
    const response = await late;
    assert.equal(response.status(), 200);
    await response.finished();
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    await expect(crop).toBeVisible();
    assert.ok(!(await read()).document.nodes.some(node => node.title === "图层编辑参考图"));
    await crop.getByRole("button", { name: "关闭图层编辑工具", exact: true }).click();
  } finally {
    resumeUpload();
    await page.unroute(uploads, holdReference);
  }
  await openSmartEdit();
  const [reference] = await Promise.all([waitForUpload(), smart.getByRole("button", { name: "创建生成节点" }).click()]);
  assert.equal(reference.status(), 200);
  await expect(fusion).toHaveCount(0, { timeout: 60000 });
  const template = async () => (await read()).document.nodes.find(node => node.title === "图层编辑参考图")?.media_id;
  await expect.poll(template).toBeTruthy();
  await verifyPng((await template())!, [4096, 2731]);

  const board = async () => (await read()).document.nodes.find(node => node.workbench?.fusion);
  const boardId = (await board())!.id;
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Shift+1");
  await page.locator(`[data-id="${boardId}"]`).getByRole("button", { name: "打开图层编辑" }).click();
  await selectLayer();
  await layerTools.getByRole("button", { name: "裁剪", exact: true }).click();
  const editPreview = crop.getByLabel("编辑预览");
  await expect(editPreview).toBeVisible();
  const region = (await editPreview.boundingBox())!;
  await page.mouse.move(region.x + region.width * 0.05, region.y + region.height * 0.05);
  await page.mouse.down();
  await page.mouse.move(region.x + region.width * 0.95, region.y + region.height * 0.95, { steps: 5 });
  await page.mouse.up();
  const [cropped] = await Promise.all([waitForUpload(), crop.getByRole("button", { name: "保存到画布", exact: true }).click()]);
  assert.equal(cropped.status(), 200);
  assert.equal(new URL(cropped.url()).searchParams.get("kind"), "canvas-png");
  await expect(crop).toHaveCount(0, { timeout: 60000 });
  const croppedMedia = async () => (await board())?.workbench?.items?.[0].media;
  await expect.poll(async () => {
    const media = await croppedMedia();
    return Boolean(media && media !== asset.id);
  }).toBe(true);
  const cropHeader = await api.get("/media/" + await croppedMedia(), { headers: { ...headers, Range: "bytes=0-23" } });
  assert.equal(cropHeader.status(), 206);
  assert.ok((await cropHeader.body()).readUInt32BE(16) > 4096);
  await fusion.getByRole("button", { name: "关闭", exact: true }).click();
  await expect.poll(async () => (await board())?.media_id, { timeout: 60000 }).toBeTruthy();
  console.log("PASS large fusion layers use a compact unmasked model reference and save private full-size crop pixels");

  await selectPhoto();
  await page.getByRole("button", { name: "图层分离", exact: true }).click();
  const cutout = page.getByRole("dialog", { name: "图层分离", exact: true });
  await cutout.getByRole("button", { name: "补选", exact: true }).click();
  const mask = cutout.getByLabel("主体选区");
  await expect(mask).toHaveJSProperty("width", 960, { timeout: 15000 });
  await mask.click();
  await cutout.getByRole("button", { name: "保存主体与背景图层" }).click();
  const layers = page.getByRole("dialog", { name: "图层编辑", exact: true });
  await layers.getByRole("button", { name: "返回画布" }).click({ timeout: 60000 });
  const layerNode = async () => (await read()).document.nodes.find((node) => node.workbench?.layerSize);
  await expect.poll(async () => (await layerNode())?.workbench?.items?.length).toBe(2);
  const tool = (await layerNode())!;
  const [background, subject] = tool.workbench!.items!;
  assert.ok(await verifyPng(background.media) > 16 * 1024 * 1024);
  await verifyPng(subject.media);
  await expect(page.locator(".save-state")).toHaveText("已保存");
  await page.reload();
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Shift+1");
  await page.locator(`[data-id="${tool.id}"]`).getByRole("button", { name: "打开图层编辑" }).click();
  const canvas = layers.getByLabel("合成预览");
  await expect.poll(() => canvas.evaluate((preview: HTMLCanvasElement) =>
    preview.getContext("2d")!.getImageData(preview.width / 3, preview.height / 3, 1, 1).data[3],
  ), { timeout: 30000 }).toBeGreaterThan(0);
  const composed = waitForUpload();
  await layers.getByRole("button", { name: "发送到画布", exact: true }).click();
  const compositionResponse = await composed;
  assert.equal(compositionResponse.status(), 200);
  await expect(layers).toHaveCount(0, { timeout: 60000 });
  await expect(page.locator(".save-state")).toHaveText("已保存", { timeout: 20000 });
  await expect.poll(async () => (await layerNode())?.media_id).toBeTruthy();
  assert.ok(await verifyPng((await layerNode())!.media_id!) > 16 * 1024 * 1024);
  assert.equal(new URL(compositionResponse.url()).searchParams.get("kind"), "canvas-png");
  console.log("PASS 6000×4000 image grading, repaint, split layers and composition save linked full-size PNGs");
}
