import assert from "node:assert/strict";
import { expect, request, type Locator, type Page, type Request, type Route } from "@playwright/test";
import sharp from "sharp";
import { dismissDuringUpload, holdJsonResponse } from "./canvas-dismiss-upload.js";
import type { CanvasNode, Doc, Project } from "../../apps/web/canvas-editor/types.js";

const width = 420,
  height = 320;
const button = (scope: Locator | Page, name: string) =>
  scope.getByRole("button", { name, exact: true });
const inlineBoard = (page: Page) => page.getByRole("dialog", { name: "多图融合", exact: true });
const fullscreenBoard = (page: Page) => page.getByRole("dialog", { name: "图层编辑", exact: true });
const card = (page: Page, id: string) => page.locator('.react-flow__node[data-id="' + id + '"]');

async function fit(page: Page) {
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+1");
}

async function openFullscreen(page: Page, boardId: string) {
  const full = fullscreenBoard(page),
    inline = inlineBoard(page);
  if (await full.isVisible()) return full;
  if (!(await inline.isVisible())) {
    await fit(page);
    await button(card(page, boardId), "打开图层编辑").click();
  }
  await expect(inline.or(full).first()).toBeVisible();
  if (!(await full.isVisible())) await button(inline, "全屏编辑").click();
  await expect(full).toBeVisible();
  return full;
}

async function drag(page: Page, surface: Locator, x: number, y: number, dx: number, dy: number) {
  const box = await surface.boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + x * box.width, box.y + y * box.height);
  await page.mouse.down();
  await page.mouse.move(box.x + (x + dx) * box.width, box.y + (y + dy) * box.height, { steps: 6 });
  await page.mouse.up();
}

async function markerPng() {
  const canvas = sharp({
    create: { width, height, channels: 4, background: "#0000" },
  });
  return canvas
    .composite([
      {
        input: {
          create: { width: 32, height: 32, channels: 4, background: "#ff00ff" },
        },
        left: 124,
        top: 144,
      },
      {
        input: {
          create: {
            width: 32,
            height: 32,
            channels: 4,
            background: { r: 0, g: 255, b: 255, alpha: 128 / 255 },
          },
        },
        left: 194,
        top: 186,
      },
    ])
    .png()
    .toBuffer();
}

async function readPng(page: Page, media: string) {
  const response = await page.request.get("/media/" + media);
  assert.equal(response.status(), 200);
  assert.equal(response.headers()["content-type"], "image/png");
  const bytes = await response.body();
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [width, height, 4]);
  return {
    pixel(x: number, y: number) {
      const offset = (Math.round(y) * width + Math.round(x)) * 4;
      return Array.from(data.subarray(offset, offset + 4));
    },
  };
}

const linked = (graph: Doc, source: string, target: string) =>
  graph.edges.some((e) => e.source === source && e.target === target);

async function verifyEmptyBoard(page: Page, source: CanvasNode, read: () => Promise<Project>) {
  const ids = new Set((await read()).document.nodes.map((n) => n.id));
  await button(page.getByRole("complementary", { name: "添加节点" }), "图层编辑").click();
  const panel = inlineBoard(page);
  await expect(panel.getByText("添加图片，创作融合画面")).toBeVisible();
  await expect(panel.getByRole("toolbar", { name: "融合画板工具" })).toHaveCount(0);
  await button(panel, "添加图片").click();
  await button(panel, "从资产库添加").click();
  const picker = page.getByRole("dialog", { name: "从资产库添加" });
  await picker.getByRole("textbox", { name: "搜索图片" }).fill(source.title);
  await button(picker, source.title).click();
  const created = () =>
    read().then((p) => p.document.nodes.find((n) => !ids.has(n.id) && n.workbench?.fusion));
  await expect
    .poll(async () => (await created())?.workbench?.items?.map((i) => [i.media, i.scale]))
    .toEqual([[source.media_id, 1]]);
  const board = (await created())!;
  assert.deepEqual([board.workbench!.fusion!.width, board.workbench!.fusion!.height], [width, height]);
  const generate = button(panel, "融合图片");
  await expect(generate).toBeDisabled();
  await expect(generate).toHaveAttribute("title", /至少 2 张/);
  const draft = button(panel, "仅创建节点");
  if (await draft.count()) await expect(draft).toBeDisabled();
  await button(panel, "生成方式").click();
  await button(panel.getByRole("group", { name: "生成方式", exact: true }), "合并图层").click();
  await button(panel, "合并图层").click();
  await expect
    .poll(async () => {
      const graph = (await read()).document;
      return graph.nodes.some(
        (n) => n.title === "合并图层" && !!n.media_id && linked(graph, board.id, n.id),
      );
    })
    .toBe(true);
}

export async function verifyFusionBoard(page: Page, source: CanvasNode, read: () => Promise<Project>) {
  const before = (await read()).document;
  const oldIds = new Set(before.nodes.map((n) => n.id));
  await fit(page);
  await card(page, source.id).click({ position: { x: 20, y: 20 } });
  const toolbar = page.getByRole("toolbar", { name: "节点操作", exact: true });
  await button(toolbar, "更多工具").click();
  await button(toolbar, "多图融合").click();
  const created = () =>
    read().then((p) => p.document.nodes.find((n) => n.title === "多图融合" && !oldIds.has(n.id)));
  await expect.poll(async () => (await created())?.type).toBe("image");
  const board = (await created())!;
  assert.equal(
    board.workbench?.kind,
    "layers",
    "多图融合 created a plain image with prompt " + board.prompt,
  );
  const initial = board.workbench!;
  assert.deepEqual([initial.fusion?.width, initial.fusion?.height], [width, height]);
  assert.deepEqual(
    initial.items?.map((i) => i.media),
    [source.media_id],
  );
  assert.ok(linked((await read()).document, source.id, board.id));
  const saved = async () => (await read()).document.nodes.find((n) => n.id === board.id)!.workbench!;
  const items = async () => (await saved()).items!;
  const panel = inlineBoard(page),
    preview = panel.locator(".wb-fusion-preview");
  await button(preview, "添加图片").click();
  await expect(button(panel, "从资产库添加")).toBeVisible();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    button(panel, "上传图片").click(),
  ]);
  const namePrefix = ("marks-" + board.id).padEnd(75, "x");
  const name = namePrefix + "🎬";
  await chooser.setFiles({
    name,
    mimeType: "image/png",
    buffer: await markerPng(),
  });
  await expect.poll(async () => (await items()).length).toBe(2);
  const overlay = (await items())[1];
  assert.deepEqual([overlay.name, overlay.x, overlay.y], [name, 0, 0]);
  assert.notEqual(overlay.media, source.media_id);
  await page.reload();
  await fit(page);
  await button(card(page, board.id), "打开图层编辑").click();
  await button(panel, "添加图片").first().click();
  await button(panel, "从资产库添加").click();
  const picker = page.getByRole("dialog", {
    name: "从资产库添加",
    exact: true,
  });
  await picker.getByRole("textbox", { name: "搜索图片" }).fill(name);
  await button(picker, name).click();
  await expect
    .poll(async () => (await items()).map((i) => i.media))
    .toEqual([source.media_id, overlay.media, overlay.media]);
  await button(panel, "撤销").click();
  await expect.poll(async () => (await items()).length).toBe(2);

  // Select the opaque landmark on the uploaded layer.
  const surface = panel.getByLabel("融合画布预览");
  const box = await surface.boundingBox();
  assert.ok(box);
  await surface.click({
    position: {
      x: box.width * (0.5 - (70 * overlay.scale) / width),
      y: box.height * 0.5,
    },
  });
  const controls = panel.getByRole("toolbar", { name: "图层操作" });
  await button(controls, "旋转90°").click();
  await button(controls, "水平翻转").click();
  await expect.poll(async () => (await items())[1]).toMatchObject({ rotation: 90, flipX: true });
  await drag(page, surface, 0.5, 0.5 + (70 * overlay.scale) / height, 0.08, -0.06);
  const position = async () => {
    const i = (await items())[1];
    return [i.x, i.y];
  };
  await expect
    .poll(async () => {
      const [x, y] = await position();
      return Math.abs(x - 0.08) < 0.012 && Math.abs(y + 0.06) < 0.012;
    })
    .toBe(true);
  const moved = await position();
  await button(panel, "撤销").click();
  await expect.poll(position).toEqual([0, 0]);
  await button(panel, "重做").click();
  await expect.poll(position).toEqual(moved);

  await button(panel, "画笔").click();
  await drag(page, surface, 0.1, 0.18, 0.14, 0);
  await expect.poll(async () => (await saved()).fusion?.marks?.map((m) => m.kind)).toEqual(["pen"]);
  await button(panel, "全屏编辑").click();
  const full = fullscreenBoard(page),
    list = full.getByRole("group", { name: "图层列表" });
  await button(list, "选择图层 " + name).click();
  await button(full, "更多图层操作").click();
  await button(full, "复制图层").click();
  await expect.poll(async () => (await items()).length).toBe(3);
  const duplicate = (await items()).find((i) => i.id !== overlay.id && i.media === overlay.media)!;
  assert.ok(duplicate);
  assert.equal(duplicate.name, namePrefix + " 副本");
  await button(list, "隐藏图层 " + duplicate.name).click();
  await button(list, "隐藏图层 " + initial.items![0].name).click();
  await expect
    .poll(async () => (await items()).filter((i) => !i.hidden).map((i) => i.id))
    .toEqual([overlay.id]);
  const retained = await saved();

  await page.reload();
  await openFullscreen(page, board.id);
  await expect(button(list, "显示图层 " + duplicate.name)).toBeVisible();
  await expect(button(list, "显示图层 " + initial.items![0].name)).toBeVisible();
  await expect(button(list, "隐藏图层 " + overlay.name)).toBeVisible();
  assert.deepEqual(await saved(), retained);
  await button(full, "融合选项").click();
  await button(full, "合并图层").click();
  const output = () =>
    read().then((p) =>
      p.document.nodes.find(
        (n) => n.title === "合并图层" && !!n.media_id && linked(p.document, board.id, n.id),
      ),
    );
  await expect.poll(async () => (await output())?.media_id).toBeTruthy();
  const merged = (await output())!;
  const png = await readPng(page, merged.media_id!);
  const edited = retained.items!.find((i) => i.id === overlay.id)!;
  const centerX = width * (0.5 + edited.x),
    centerY = height * (0.5 + edited.y);
  // After a horizontal flip and clockwise quarter turn, the left landmark is below center.
  assert.deepEqual(png.pixel(centerX, centerY + 70 * edited.scale), [255, 0, 255, 255]);
  assert.deepEqual(png.pixel(centerX - 42 * edited.scale, centerY), [0, 255, 255, 128]);
  assert.deepEqual(png.pixel(0, 0), [0, 0, 0, 0]);
  const points = retained.fusion!.marks![0].points;
  const [sx, sy] = points[Math.floor(points.length / 2)];
  assert.ok(png.pixel(sx * width, sy * height)[3] > 0, "brush stroke missing from the merged PNG");
  const final = (await read()).document;
  assert.deepEqual(
    final.nodes.filter((n) => oldIds.has(n.id)),
    before.nodes,
  );
  assert.deepEqual(
    final.edges.filter((e) => oldIds.has(e.source) && oldIds.has(e.target)),
    before.edges,
  );
  assert.deepEqual(await saved(), retained);
  await page.reload();
  await verifyEmptyBoard(page, source, read);
  console.log(
    "PASS multi-image board creation, upload and asset picker, transforms, layer history, reload and exact transparent PNG landmarks",
  );
  return {
    id: board.id,
    merged: merged.media_id!,
    base: initial.items![0],
    overlay: edited,
  };
}

type FusionFixture = Awaited<ReturnType<typeof verifyFusionBoard>>;

export async function verifyFusionDragConflict(
  page: Page,
  source: CanvasNode,
  origin: string,
  workspace: number,
) {
  const headers = { Origin: origin, "X-Workspace-Id": String(workspace) };
  const peer = await request.newContext({
    baseURL: origin,
    storageState: await page.context().storageState(),
  });
  const editor = await page.context().newPage();
  try {
    const created = await peer.post("/api/canvases", {
      headers,
      data: { title: "融合图层并发 " + Date.now() },
    });
    assert.ok(created.ok());
    const project: Project = await created.json();
    const path = "/api/canvases/" + project.id;
    const saved = await peer.put(path + "/document", {
      headers,
      data: {
        expected_revision: project.revision,
        title: project.title,
        document: { schemaVersion: 1, nodes: [source], edges: [] },
      },
    });
    assert.ok(saved.ok());
    const read = async (): Promise<Project> => (await peer.get(path, { headers })).json();
    await editor.setViewportSize({ width: 1494, height: 900 });
    await editor.goto("/canvas/" + project.id + "?workspace=" + workspace);
    await editor.bringToFront();
    await fit(editor);
    await card(editor, source.id).click({ position: { x: 20, y: 20 } });
    const tools = editor.getByRole("toolbar", { name: "节点操作" });
    await button(tools, "更多工具").click();
    await button(tools, "多图融合").click();
    const surface = inlineBoard(editor).getByLabel("融合画布预览");
    await expect
      .poll(() =>
        surface.evaluate(
          (c: HTMLCanvasElement) =>
            c.getContext("2d")!.getImageData(c.width * 0.25, c.height * 0.35, 1, 1).data[3],
        ),
      )
      .toBe(255);
    await expect.poll(async () => (await read()).document.nodes.length).toBe(2);
    const before = await read();
    const board = before.document.nodes.find((n) => n.workbench?.fusion)!;
    const box = (await surface.boundingBox())!;
    await editor.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.35);
    await editor.mouse.down();
    await editor.mouse.move(box.x + box.width * 0.37, box.y + box.height * 0.43, { steps: 4 });
    await expect(inlineBoard(editor).getByRole("toolbar", { name: "图层操作" })).toBeVisible();
    const moved = await peer.put(path + "/document", {
      headers,
      data: {
        expected_revision: before.revision,
        title: before.title,
        document: {
          ...before.document,
          nodes: before.document.nodes.map((n) =>
            n.id !== board.id
              ? n
              : {
                  ...n,
                  workbench: {
                    ...n.workbench,
                    items: n.workbench!.items!.map((i) => ({ ...i, x: -0.32, y: 0.21 })),
                  },
                },
          ),
        },
      },
    });
    assert.equal(moved.status(), 200);
    // Keep the pointer down through the canvas's 2.5-second collaborator refresh interval.
    await editor.waitForTimeout(3200);
    const [conflict] = await Promise.all([
      editor.waitForResponse(
        (r) => new URL(r.url()).pathname === path + "/document" && r.request().method() === "PUT",
      ),
      editor.mouse.up(),
    ]);
    assert.equal(conflict.status(), 409);
    await expect(button(editor, "保存冲突")).toBeVisible();
    const server = (await read()).document.nodes.find((n) => n.id === board.id)!.workbench!.items![0];
    assert.deepEqual([server.x, server.y], [-0.32, 0.21]);
    const local = await editor.evaluate(
      ({ project, board }) => {
        const session = sessionStorage.getItem("fm-canvas-editor");
        const key = Object.keys(localStorage).find((k) => k.endsWith("-" + project + "-" + session));
        if (!key) return null;
        const saved = JSON.parse(localStorage.getItem(key)!) as {
          revision: number;
          draft: { document: Doc };
        };
        const layer = saved.draft.document.nodes.find((n) => n.id === board)?.workbench?.items?.[0];
        return layer && { revision: saved.revision, x: layer.x, y: layer.y };
      },
      { project: project.id, board: board.id },
    );
    assert.ok(local);
    assert.equal(local.revision, before.revision);
    assert.ok(Math.abs(local.x - 0.12) < 0.012 && Math.abs(local.y - 0.08) < 0.012);
    console.log(
      "PASS two clients moved the same fusion layer during a held drag: conflict shown, remote position preserved, local draft retained",
    );
  } finally {
    await editor.close({ runBeforeUnload: false });
    await peer.dispose();
  }
}

type QuoteItem = {
  model: string;
  params: Record<string, unknown>;
  refs: string[];
  count: number;
};
const isCandidate = (r: Request) =>
  r.method() === "POST" && new URL(r.url()).pathname.endsWith("/candidates");

function generationInput(graph: Doc, boardId: string, target: CanvasNode) {
  assert.equal(target.type, "image");
  assert.equal(target.title, "融合图片");
  const guide = graph.nodes.find((n) => n.title === "融合参考图" && linked(graph, n.id, target.id));
  assert.ok(guide?.media_id && guide.use_media && !guide.workbench && linked(graph, boardId, guide.id));
  return guide.media_id;
}

function pauseRequest() {
  let resume!: () => void;
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  return { wait, resume };
}

async function verifyPendingFusion(
  page: Page,
  fixture: FusionFixture,
  read: () => Project,
  submissions: () => number,
) {
  const count = submissions();
  const original = "等待保存的融合节点";
  const edited = "保存期间由用户修改的提示词";
  const documentRoute = "**/canvases/*/document*";
  const save = pauseRequest();
  const creatingTarget = (r: Request) =>
    r.method() === "PUT" &&
    new URL(r.url()).pathname.endsWith("/document") &&
    (r.postDataJSON().document as Doc).nodes.some(
      (n) => n.title === "融合图片" && n.prompt === original,
    );
  const holdSave = async (route: Route) => {
    if (creatingTarget(route.request())) await save.wait;
    await route.fallback();
  };
  await page.route(documentRoute, holdSave);
  try {
    const full = await openFullscreen(page, fixture.id);
    await button(full, "融合图片").click();
    const prompt = full.getByRole("group", { name: "融合生成设置" });
    await prompt.getByRole("textbox").fill(original);
    await Promise.all([page.waitForRequest(creatingTarget), button(prompt, "融合图片").click()]);
    const composer = page.getByRole("textbox", { name: "生成提示词", exact: true });
    await expect(composer).toHaveValue(original);
    await composer.fill(edited);
    await composer.blur();
  } finally {
    save.resume();
    await page.unroute(documentRoute, holdSave);
  }
  await expect(page.getByText(/画布已更新，请重新核对节点和报价/)).toBeVisible();
  await expect
    .poll(() => read().document.nodes.some((n) => n.title === "融合图片" && n.prompt === edited))
    .toBe(true);
  assert.equal(submissions(), count);

  const other = read().document.nodes.find((n) => n.workbench?.fusion && n.id !== fixture.id);
  assert.ok(other);
  const nodeIds = read().document.nodes.map(node => node.id);
  await fit(page);
  await button(card(page, fixture.id), "打开图层编辑").click();
  await dismissDuringUpload(page, "多图融合", "融合图片", false);
  assert.deepEqual(read().document.nodes.map(node => node.id), nodeIds);
  assert.equal(submissions(), count);
  await fit(page);
  await button(card(page, fixture.id), "打开图层编辑").click();
  const inline = inlineBoard(page);
  const prompt = inline.getByRole("group", { name: "融合生成设置" });
  await prompt.getByRole("textbox").fill("关闭后取消的融合");
  const upload = pauseRequest();
  const uploadRoute = (url: URL) =>
    url.pathname === "/api/assets" && url.searchParams.get("kind") === "fusion-png";
  const uploadingPng = (r: Request) => r.method() === "POST" && uploadRoute(new URL(r.url()));
  let uploadHeld = false;
  const holdUpload = async (route: Route) => {
    if (uploadingPng(route.request())) {
      uploadHeld = true;
      await upload.wait;
    }
    await route.fallback();
  };
  await page.route(uploadRoute, holdUpload);
  await page.bringToFront();
  const state = await holdJsonResponse(page, "GET", "/api/state");
  try {
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect.poll(() => state.evaluate(gate => gate.accepted()), { timeout: 15000 }).toBe(true);
    const [pending] = await Promise.all([
      page.waitForRequest(uploadingPng),
      button(prompt, "融合图片").click(),
    ]);
    await expect.poll(() => uploadHeld).toBe(true);
    await button(inline, "关闭").click();
    await expect(inline).toHaveCount(0);
    await fit(page);
    await button(card(page, other.id), "打开图层编辑").click();
    await expect(button(inline, "融合图片")).toHaveAttribute("title", /至少 2 张/);
    upload.resume();
    const response = await pending.response();
    assert.ok(response && response.ok());
    const asset = await response.json();
    // Seeing the upload in the other board's picker proves the browser handled the delayed response.
    await button(inline.locator(".wb-fusion-preview"), "添加图片").click();
    await button(inline, "从资产库添加").click();
    const picker = page.getByRole("dialog", { name: "从资产库添加" });
    const acceptedAsset = picker.locator('[data-asset-id="' + asset.id + '"]');
    await expect(acceptedAsset).toBeVisible();
    await state.evaluate(gate => gate.release());
    await expect.poll(() => state.evaluate(gate => gate.processed())).toBe(true);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert.equal(await acceptedAsset.isVisible(), true, "An older state read must retain the accepted upload");
    assert.equal(submissions(), count);
    await button(picker, "关闭资产库").click();
    await button(inline, "关闭").click();
    await expect(inline).toHaveCount(0);
  } finally {
    upload.resume();
    await page.unroute(uploadRoute, holdUpload);
    await state.evaluate(gate => gate.restore());
    await state.dispose();
  }
}

export async function verifyQuotedFusion(page: Page, fixture: FusionFixture, read: () => Project) {
  const quotes: QuoteItem[] = [];
  let submissions = 0;
  const observe = (r: Request) => {
    if (isCandidate(r)) submissions++;
    else if (!submissions && new URL(r.url()).pathname === "/api/quotes/batch" && r.method() === "POST")
      quotes.push(...r.postDataJSON().items);
  };
  page.on("request", observe);
  const full = await openFullscreen(page, fixture.id);
  // Restore the base layer so the generated image uses both private assets.
  await button(full, "显示图层 " + fixture.base.name).click();
  await button(full, "融合图片").click();
  const prompt = full.locator(".wb-fusion-prompt");
  await button(prompt, "融合模型设置").click();
  await prompt.getByLabel("融合分辨率").selectOption("2K");
  await button(prompt, "融合模型设置").click();
  await prompt.getByRole("textbox").fill("让杯子和双色标记保持现在的构图和光影");
  await expect(prompt.getByText("✦ 2.5", { exact: true })).toBeVisible();
  const [sent] = await Promise.all([
    page.waitForRequest(isCandidate),
    button(prompt, "融合图片").click(),
  ]);
  const doc = read(),
    body = sent.postDataJSON();
  const result = doc.document.nodes.find(
    (n) => n.id === new URL(sent.url()).pathname.split("/").at(-2),
  )!;
  assert.match(result.prompt, /双色标记/);
  assert.equal(result.params.resolution, "2K");
  const media = generationInput(doc.document, fixture.id, result);
  assert.ok(media !== fixture.base.media && media !== fixture.overlay.media);
  assert.deepEqual(
    [
      body.count,
      body.expected_revision,
      body.price_revision,
      body.max_charge,
      body.route_revision,
      body.price_revision_id,
    ],
    [1, doc.revision, 77, "2.5", "sample-route", "sample-price"],
  );
  assert.ok(
    quotes.some(
      (q) =>
        q.model === result.params.model &&
        q.params.ratio === result.params.ratio &&
        q.params.resolution === result.params.resolution &&
        q.count === 1 &&
        q.refs.length === 1 &&
        q.refs[0] === media,
    ),
  );
  const snapshot = await readPng(page, media);
  assert.equal(snapshot.pixel(0, 0)[3], 255);
  assert.equal((await readPng(page, fixture.merged)).pixel(0, 0)[3], 0);
  const anonymous = await request.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const denied = await anonymous.get("/media/" + media, { maxRedirects: 0 });
    assert.ok(
      [401, 403, 404].includes(denied.status()),
      "anonymous reference download returned " + denied.status(),
    );
  } finally {
    await anonymous.dispose();
  }

  await verifyPendingFusion(page, fixture, read, () => submissions);

  const changedPrice = (route: Route) => {
    const items: QuoteItem[] = route.request().postDataJSON().items;
    if (items.every((item) => item.refs[0] === fixture.base.media)) return route.fallback();
    return route.fulfill({
      json: {
        price_revision: 77,
        items: items.map(() => ({
          allowed: true,
          priced: true,
          exact_credits: "9",
          route_revision: "sample-route",
          price_revision_id: "sample-price",
        })),
      },
    });
  };
  await page.route("**/api/quotes/batch*", changedPrice);
  try {
    await openFullscreen(page, fixture.id);
    await button(full, "融合图片").click();
    await prompt.getByRole("textbox").fill("保留重新报价的构图");
    await expect(prompt.getByText("✦ 1", { exact: true })).toBeVisible();
    await button(prompt, "融合图片").click();
    await expect(page.getByText(/融合参考图的报价已变更/)).toBeVisible();
    const changed = read().document.nodes.find((n) => n.prompt.includes("重新报价的构图"));
    assert.ok(changed);
    generationInput(read().document, fixture.id, changed);
    assert.equal(submissions, 1);
  } finally {
    await page.unroute("**/api/quotes/batch*", changedPrice);
  }

  const noQuote = (route: Route) =>
    route.fulfill({
      json: {
        price_revision: 77,
        items: route
          .request()
          .postDataJSON()
          .items.map(() => ({
            allowed: false,
            priced: false,
            reason: "测试线路暂无报价",
          })),
      },
    });
  await page.route("**/api/quotes/batch*", noQuote);
  try {
    await openFullscreen(page, fixture.id);
    await button(full, "选择图层 " + fixture.overlay.name).click();
    await button(full.getByRole("toolbar", { name: "图层操作" }), "水平翻转").click();
    await button(full, "融合图片").click();
    await prompt.getByRole("textbox").fill("保留无报价的融合草稿");
    await expect(prompt.getByText("测试线路暂无报价")).toBeVisible();
    await expect(button(prompt, "融合图片")).toBeDisabled();
    await button(prompt, "仅创建节点").click();
    const draft = () =>
      read().document.nodes.find(
        (n) => n.title === "融合图片" && n.prompt.includes("无报价的融合草稿"),
      );
    await expect.poll(() => draft()?.id).toBeTruthy();
    const graph = read().document;
    const draftMedia = generationInput(graph, fixture.id, draft()!);
    assert.equal(generationInput(graph, fixture.id, result), media);
    assert.notEqual(draftMedia, media);
    const x = width * (0.5 + fixture.overlay.x);
    const y = height * (0.5 + fixture.overlay.y) + 70 * fixture.overlay.scale;
    assert.deepEqual((await readPng(page, media)).pixel(x, y), [255, 0, 255, 255]);
    assert.notDeepEqual((await readPng(page, draftMedia)).pixel(x, y), [255, 0, 255, 255]);
    const persisted = read().document.nodes.find((n) => n.id === fixture.id)?.workbench;
    assert.deepEqual(
      persisted?.items?.filter((i) => !i.hidden).map((i) => i.media),
      [fixture.base.media, fixture.overlay.media],
    );
    assert.equal(submissions, 1);
  } finally {
    await page.unroute("**/api/quotes/batch*", noQuote);
    page.off("request", observe);
  }
  console.log(
    "PASS revision-bound fusion candidate, private raster re-quote and immutable output, plus an unpriced editable draft",
  );
}
