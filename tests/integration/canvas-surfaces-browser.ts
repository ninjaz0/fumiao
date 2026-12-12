import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { chromium, expect, type Locator } from "@playwright/test";
import { build } from "esbuild";
import { OriginalCanvases, canvasConflict } from "@fumiao/original-api/canvases.js";
import { ensureBuiltinEdgeTts } from "@fumiao/platform/tts/edge-plugin.js";
import { emptyStage, type Stage, type StageObject } from "@fumiao/web-compat/canvas-workbench.js";
import sharp from "sharp";
import { OriginalPacks } from "@fumiao/original-api/packs.js";
import { OriginalScriptDocuments } from "@fumiao/original-api/script-documents.js";
import { parseScriptBreakdown, stampScriptShotIds, syncScriptBreakdownToCanvas } from "../../apps/web/canvas-editor/script-fusion.js";
import { newNode, type CanvasNode } from "../../apps/web/canvas-editor/types.js";
import { assetClip } from "../../apps/web/canvas-editor/workbench/sequence.js";
import { sampleStage, stageFrame } from "../../apps/web/canvas-editor/workbench/stage-animation.js";
import type { createStageView } from "../../apps/web/canvas-editor/workbench/stage-renderer.js";
import { chatsFixture } from "../helpers/chats.js";
import { activateCanvasRunPlugins } from "../helpers/canvas-runs.js";
import { wavFixture } from "../helpers/timing.js";

test("旧画布直接进入画布，双标签可往返文档，保存保留历史镜头与导演台数据", async (t) => {
  const f = await chatsFixture();
  let closeBrowser: (() => Promise<void>) | undefined;
  t.after(async () => {
    await closeBrowser?.();
    await f.cleanup();
  });
  await f.db.query(
    "INSERT INTO studio_plugin_profile(mode) VALUES('compatible') ON CONFLICT DO NOTHING",
  );

  const canvases = new OriginalCanvases(f.p);
  const created = await canvases.create(
    f.admin,
    { title: "旧画布双标签验收" },
    String(f.workspace.public_id),
  );
  const script = await new OriginalScriptDocuments(f.p).create(f.admin, { path: "开场.md", body_md: "雨后的街灯" }, String(f.workspace.public_id));
  const image = await sharp({ create: { width: 24, height: 24, channels: 3, background: "#456" } }).png().toBuffer();
  const uploaded = await f.p.upload(f.admin, f.workspace.id, image, "image/png");
  const { rows: [asset] } = await f.db.query("SELECT public_id FROM assets WHERE id=$1", [uploaded.id]);
  const oldPack = await new OriginalPacks(f.p).save(f.admin, {
    name: "旧场景参考", purpose: "scene", media: [asset.public_id],
  }, String(f.workspace.public_id));
  const selection = { id: oldPack.id, revision: oldPack.revision };
  const saved = await canvases.save(
    f.admin,
    created.id,
    {
      title: created.title,
      expected_revision: created.revision,
      document: {
        schemaVersion: 1,
        nodes: [
          { ...newNode("text", -640, 160, 1), id: "scene", title: "场记", text: "雨后的街灯" },
          {
            id: "shot_1",
            type: "video",
            title: "S01-01 开场",
            x: -120,
            y: 160,
            width: 320,
            height: 240,
            text: "",
            prompt: "雨夜街道",
            asset_packs: [selection],
            narration_text: "",
            color: "none",
            params: {},
          } as any,
        ],
        edges: [{ id: "scene-shot", source: "scene", target: "shot_1" }],
        shots: ["shot_1"],
        director: { script_id: script.id, script_revision: script.revision, shot_ids: ["shot_1"] },
      },
    },
  );
  assert.equal(saved.revision, 2);

  const bundle = await build({
    stdin: {
      loader: "tsx",
      resolveDir: join(process.cwd(), "apps/web"),
      contents: `
        import { createRoot } from "react-dom/client";
        import CanvasEditor from "./canvas-editor/CanvasEditor";
        import { createStageView } from "./canvas-editor/workbench/stage-renderer";
        window.createStageViewForTest = createStageView;
        createRoot(document.getElementById("root")).render(<CanvasEditor loadingLogo="" />);
      `,
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    outdir: "browser",
    external: ["/static/*"],
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const baseline = await readFile("baseline/production/static/canvas.css", "utf8");

  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  closeBrowser = async () => {
    await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
    await browser.close();
  };

  let nextSaveOverride: { status: number; detail: string } | null = null;

  await page.route("https://canvas-surfaces.test/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    if (path === "/editor.js") {
      return route.fulfill({
        contentType: "application/javascript",
        body: bundle.outputFiles.find((o) => o.path.endsWith(".js"))!.text,
      });
    }
    if (path === "/editor.css") {
      return route.fulfill({
        contentType: "text/css",
        body: baseline + bundle.outputFiles.find((o) => o.path.endsWith(".css"))!.text,
      });
    }
    if (path.startsWith("/canvas/")) {
      return route.fulfill({
        contentType: "text/html",
        body: '<meta charset="utf-8"><link rel="stylesheet" href="/editor.css"><div id="root"></div><script src="/editor.js"></script>',
      });
    }
    if (!path.startsWith("/api/")) {
      return route.fulfill({ status: 404, body: "" });
    }
    if (path === `/api/canvases/${created.id}/document` && req.method() === "PUT" && nextSaveOverride) {
      const override = nextSaveOverride;
      nextSaveOverride = null;
      return route.fulfill({ status: override.status, json: { detail: override.detail } });
    }
    const body = req.method() === "GET" ? undefined : (req.postDataJSON() ?? undefined);
    const result = await f.request(req.method(), path + url.search, body, 0);
    return route.fulfill({ status: result.status, json: result.body });
  });

  const url = `https://canvas-surfaces.test/canvas/${created.id}`;
  const nav = page.locator(".fm-surface-switcher");
  const shot = page.locator('.react-flow__node[data-id="shot_1"]');
  const submitted: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") submitted.push(new URL(request.url()).pathname);
  });
  await page.goto(url);
  for (const [mode, width, height] of [
    ["split", 320, 568],
    ["list", 375, 812],
    ["list", 1440, 900],
  ] as const) {
    await page.evaluate((value) => localStorage.setItem("fm-canvas-view-mode", value), mode);
    if (width === 320) await page.evaluate(id => {
      localStorage.setItem("fm-canvas-view-" + id, JSON.stringify({ x: -8000, y: -5000, zoom: 1 }));
    }, created.id);
    await page.setViewportSize({ width, height });
    await page.reload();
    await expect(nav.getByRole("tab")).toHaveText(["画布", "文档"]);
    await expect(nav.getByRole("tab", { name: "画布" })).toHaveAttribute("aria-selected", "true");
    const searchTool = page.getByRole("button", { name: "搜索节点", exact: true });
    assert.ok(await searchTool.evaluate(button => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }), `搜索按钮被其他工具遮挡 · ${width}px`);
    await expect(page.locator(".fm-view-switch, .fm-docked-storyboard, .fm-director-desk")).toHaveCount(0);
    await expect(shot).toBeInViewport({ ratio: 0.1 });
    await shot.click();
    await expect(page.locator(".canvas-workspace")).toHaveAttribute("data-composer-open", "true");
    await expect(page.getByRole("button", { name: /镜头列表|在导演台查看/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "移除历史参考 旧场景参考" })).toBeVisible();
    await expect(page.getByRole("button", { name: "素材包", exact: true })).toHaveCount(0);
    const switcher = await nav.boundingBox();
    const orb = await page.locator(".fm-agent-orb").boundingBox();
    assert.ok(switcher && orb);
    assert.ok(switcher.x + switcher.width <= orb.x || orb.x + orb.width <= switcher.x ||
      switcher.y + switcher.height <= orb.y || orb.y + orb.height <= switcher.y, `导航与助手重叠 · ${width}px`);
    await nav.getByRole("tab", { name: "文档" }).click();
    await expect(page.locator(".fm-doc-workspace")).toBeVisible();
    await expect(shot).toBeHidden();
    await searchTool.click();
    const search = page.getByRole("dialog", { name: "搜索节点" });
    const query = search.getByRole("searchbox");
    await expect(query).toBeFocused();
    await query.fill("找不到这个节点");
    await expect(search.getByRole("status")).toHaveText("没有匹配的节点");
    await query.fill("  雨夜街道  ");
    await query.press("Enter");
    await expect(nav.getByRole("tab", { name: "画布" })).toHaveAttribute("aria-selected", "true");
    await expect(shot).toBeVisible();
  }
  assert.ok(!submitted.some((path) => /batch|export|compose|generate/.test(path)));

  await page.setViewportSize({ width: 1280, height: 800 });
  // Search centers the shot. Restore a view where its copy button sits beneath the image caption.
  await page.evaluate(id => localStorage.setItem("fm-canvas-view-" + id,
    JSON.stringify({ x: 200, y: 124, zoom: 1 })), created.id);
  await page.reload();
  await shot.click();
  const rail = page.getByRole("complementary", { name: "添加节点" });
  const textTool = rail.getByRole("button", { name: "添加文本", exact: true });
  const textCaption = rail.getByText("文本", { exact: true });
  const directorCaption = rail.getByText("3D 导演台", { exact: true });
  await expect(rail.getByRole("button", { name: "导演工具箱" })).toHaveCount(0);
  await expect(textTool).not.toHaveAttribute("title", /./);
  await expect(textCaption).toHaveCSS("opacity", "0");
  const beforeHover = await textTool.boundingBox();
  await textTool.hover();
  await expect(textCaption).toHaveCSS("opacity", "1");
  await expect(directorCaption).toHaveCSS("opacity", "1");
  await expect(textCaption).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const captionPoint = await textCaption.evaluate((label) => {
    const range = document.createRange();
    range.selectNodeContents(label);
    const { left, top, height } = range.getBoundingClientRect();
    return { x: left, y: top + height / 2 };
  });
  const railBounds = await rail.boundingBox();
  assert.ok(railBounds && captionPoint.x >= railBounds.x + railBounds.width + 12, "工具名与图标栏之间留有间距");
  await page.mouse.move(captionPoint.x + 2, captionPoint.y, { steps: 12 });
  await expect(textCaption).toHaveCSS("opacity", "1");
  await expect(textCaption).toHaveCSS("transition-property", /opacity/);
  assert.deepEqual(await textTool.boundingBox(), beforeHover, "悬停时图标的点击位置保持稳定");
  const activeColor = await textCaption.evaluate((label) => getComputedStyle(label).color);
  await directorCaption.hover();
  await expect(directorCaption).toHaveCSS("opacity", "1");
  await expect(directorCaption).toHaveCSS("color", activeColor);
  await expect(textCaption).not.toHaveCSS("color", activeColor);
  await page.mouse.move(850, 110);
  await expect(textCaption).toHaveCSS("opacity", "0");
  await expect(textCaption).toHaveCSS("pointer-events", "none");
  await textTool.focus();
  await page.keyboard.press("Tab");
  await expect(rail.getByRole("button", { name: "添加图片", exact: true })).toBeFocused();
  await expect(directorCaption).toHaveCSS("opacity", "1");
  const imageCaption = rail.getByText("图片", { exact: true });
  await expect(imageCaption).toHaveCSS("pointer-events", "auto");
  const imageCaptionPoint = await imageCaption.evaluate((label) => {
    const range = document.createRange();
    range.selectNodeContents(label);
    const { left, top, width, height } = range.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  });
  assert.ok(await page.evaluate(({ x, y }) => document.elementsFromPoint(x, y)
    .some(el => el.closest('button[aria-label="复制副本"]')), imageCaptionPoint),
    "回归场景要求复制副本按钮正好位于图片文字下方");
  await page.mouse.click(imageCaptionPoint.x, imageCaptionPoint.y);
  await expect.poll(async () => (await canvases.get(f.admin, created.id)).document.nodes.map((n: CanvasNode) => n.type))
    .toEqual(["text", "video", "image"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await canvases.get(f.admin, created.id)).document.nodes.length).toBe(2);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(textCaption).toHaveCSS("transition-duration", "0s");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator(".react-flow__pane").click({ button: "right", position: { x: 800, y: 160 } });
  const addMenu = page.locator(".context-menu");
  await expect(addMenu.getByRole("button", { name: "3D 导演台", exact: true })).toBeVisible();
  await expect(addMenu.getByRole("button", { name: /^(相机|配色|风格|运镜)$/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // An unrelated 409 stays retryable. Only an actual revision conflict blocks saving.
  const titleInput = page.getByRole("textbox", { name: "画布名称" });
  nextSaveOverride = { status: 409, detail: "主剧本文档版本不存在" };
  await titleInput.fill("旧画布双标签验收 · 可重试修改");
  await titleInput.blur();
  await expect(page.locator(".save-state")).toHaveText("保存失败，重试");
  await page.locator(".save-state").click();
  await expect(page.locator(".save-state")).toHaveText("已保存");

  const reopened = await canvases.get(f.admin, created.id);
  assert.deepEqual(reopened.document.director, saved.document.director);
  assert.deepEqual(reopened.document.shots, saved.document.shots);

  assert.deepEqual(reopened.document.nodes.find((n: CanvasNode) => n.id === "shot_1")?.asset_packs, [selection]);
  const detach = page.getByRole("button", { name: "移除历史参考 旧场景参考" });
  if (!(await detach.isVisible())) await shot.click();
  await detach.click();
  await expect(detach).toHaveCount(0);
  await expect(page.locator(".save-state")).toHaveText("已保存");
  const detached = await canvases.get(f.admin, created.id);
  assert.deepEqual(detached.document.nodes.find((n: CanvasNode) => n.id === "shot_1")?.asset_packs, []);
  assert.deepEqual(detached.document.edges, saved.document.edges);
  assert.deepEqual(detached.document.director, saved.document.director);

  nextSaveOverride = { status: 409, detail: canvasConflict };
  await titleInput.fill("旧画布双标签验收 · 真并发冲突");
  await titleInput.blur();
  await expect(page.locator(".save-state")).toHaveText("保存冲突");

  // A legacy tab may have stopped between saving the script and saving its canvas.
  await new OriginalScriptDocuments(f.p).update(f.admin, script.id, {
    expected_revision: script.revision,
    body_md: "协作者更新了源文档",
  }, String(f.workspace.public_id));
  const state = await f.request("GET", "/api/state", undefined, 0);
  await page.evaluate(({ userId, project, scriptId, scriptRevision }) => {
    sessionStorage.setItem("fm-canvas-editor", "legacy");
    localStorage.setItem(`fm-canvas-${userId}-${project.id}-legacy`, JSON.stringify({
      revision: project.revision,
      draft: { title: "未保存的画布草稿", document: { ...project.document,
        nodes: project.document.nodes.map((node: CanvasNode) => node.id === "shot_1" ? { ...node, params: { ...node.params, resolution: "原生" } } : node),
      } },
      scriptGuard: { script_id: scriptId, script_revision: scriptRevision },
    }));
  }, { userId: state.body.me.id, project: detached, scriptId: script.id, scriptRevision: script.revision });
  await page.reload();
  await expect(titleInput).toHaveValue("未保存的画布草稿");
  const conflict = page.locator(".save-banner");
  await expect(conflict).toContainText("源剧本已更新");
  const download = page.waitForEvent("download");
  await conflict.getByRole("button", { name: "下载本地副本" }).click();
  const backup = JSON.parse(await readFile((await (await download).path())!, "utf8"));
  assert.equal(backup.title, "未保存的画布草稿");
  assert.equal(backup.document.nodes.find((node: CanvasNode) => node.id === "shot_1").params.resolution, "1K");
  assert.deepEqual(backup.document.director, saved.document.director);
  await conflict.getByRole("button", { name: "重新载入" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "重新载入" }).click();
  await expect(titleInput).toHaveValue(reopened.title);
  await expect(page.locator(".save-state")).toHaveText("已保存");

  await page.getByRole("button", { name: "3D 导演台", exact: true }).click();
  const director = page.getByRole("dialog", { name: "3D 导演台", exact: true });
  await expect(director).toHaveCount(0);
  await page.locator(".react-flow__node.selected").getByRole("button", { name: "进入导演台" }).click();
  await director.getByRole("button", { name: "知道了" }).click();
  const stageChat = director.getByRole("button", { name: "描述场景、角色走位和运镜" });
  await stageChat.click();
  await expect(stageChat).toHaveAttribute("aria-expanded", "true");
  const assistant = director.getByRole("complementary", { name: "AI 创作助手" });
  const assistantDraft = assistant.getByRole("textbox", { name: "发送消息" });
  const grip = await assistant.getByRole("button", { name: "调整助手窗口大小" }).boundingBox();
  const beforeResize = await assistant.boundingBox();
  const viewport = page.viewportSize();
  assert.ok(grip && beforeResize && viewport);
  const gripX = grip.x + grip.width / 2, gripY = grip.y + grip.height / 2;
  await page.mouse.move(gripX, gripY);
  await page.mouse.down();
  await page.mouse.move(viewport.width - 1, viewport.height - 1);
  await page.mouse.up();
  const atEdge = await assistant.boundingBox();
  assert.ok(atEdge && atEdge.x === beforeResize.x && atEdge.y === beforeResize.y);
  assert.ok(atEdge.width > beforeResize.width && Math.abs(atEdge.x + atEdge.width - (viewport.width - 16)) <= 1);
  assert.ok(Math.abs(atEdge.y + atEdge.height - (viewport.height - 16)) <= 1);
  await assistantDraft.fill("保留这个机位");
  await assistantDraft.press("Escape");
  await expect(assistant).toHaveCount(0);
  await expect(stageChat).toHaveAttribute("aria-expanded", "false");
  await expect(stageChat).toBeFocused();
  await stageChat.press("Enter");
  await expect(assistantDraft).toBeFocused();
  await expect(assistantDraft).toHaveValue("保留这个机位");
  await assistantDraft.press("Escape");
  await director.getByRole("button", { name: "男性 · 标准", exact: true }).click();
  // The first switch has nothing to overwrite, so it brings the layout along at once.
  await director.getByRole("tab", { name: "动态预演" }).click();
  await expect(director.getByRole("alertdialog", { name: "同步预演场景" })).toHaveCount(0);
  await director.getByLabel("总时长", { exact: true }).fill("4");
  await director.getByLabel("帧率", { exact: true }).selectOption("24");
  await director.getByRole("button", { name: "记录机位" }).click();
  await director.getByRole("button", { name: "时间轴", exact: true }).click();
  await expect(director.getByRole("button", { name: "机位 0 秒关键帧" })).toBeVisible();
  await director.getByRole("button", { name: "返回画布" }).click();
  await expect(page.locator(".save-state")).toHaveText("已保存");
  const withScene = (await canvases.get(f.admin, created.id)).document;
  const rig = withScene.nodes.find((n: CanvasNode) => n.workbench?.kind === "director")!.workbench!;
  assert.equal(rig.scene!.objects.length, 1);
  assert.equal(rig.scene!.duration, 20);
  assert.equal(rig.rehearsal!.duration, 4);
  assert.equal(rig.rehearsal!.fps, 24);
  assert.equal(rig.rehearsal!.frames!.length, 1);
  assert.deepEqual(withScene.director, saved.document.director);
  await page.getByRole("button", { name: "资产管理", exact: true }).click();
  const manager = page.getByRole("complementary", { name: "资产管理" });
  await manager.getByRole("searchbox", { name: "搜索资产" }).fill("导演台");
  await expect(manager.getByRole("button", { name: "导演台 1", exact: true })).toBeVisible();
  await manager.getByRole("button", { name: "资产布局" }).click();
  await manager.getByRole("button", { name: "列表视图" }).click();
  await manager.getByRole("button", { name: "导演台 1的操作" }).click();
  await manager.getByRole("menuitem", { name: "重命名" }).click();
  await manager.getByRole("textbox", { name: "资产名称" }).fill("取景草案");
  await manager.getByRole("button", { name: "保存名称" }).click();
  await manager.getByRole("searchbox", { name: "搜索资产" }).fill("取景草案");
  await expect(manager.getByRole("button", { name: "取景草案", exact: true })).toBeVisible();
  const splitter = manager.getByRole("separator", { name: "资产管理宽度" });
  await splitter.press("ArrowRight");
  await expect(splitter).toHaveAttribute("aria-valuenow", "332");
  await manager.getByRole("tab", { name: "全部资产" }).click();
  await manager.getByRole("button", { name: "关闭资产管理" }).click();
  await nav.getByRole("tab", { name: "文档" }).click();
  await expect(nav.getByRole("tab", { name: "文档" })).toHaveAttribute("aria-selected", "true");

  const files = page.getByRole("complementary", { name: "工作区文件与画布节点树" });
  const divider = page.getByRole("separator", { name: "调整工作区文件栏宽度" });
  await divider.press("ArrowRight");
  await expect(files).toHaveCSS("width", "280px");
  const box = await divider.boundingBox();
  assert.ok(box);
  const touch = await page.context().newCDPSession(page);
  try {
    const first = { x: box.x + box.width / 2, y: box.y + 40, id: 1 };
    const second = { ...first, y: first.y + 60, id: 2 };
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [first] });
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [first, second] });
    await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [
      { ...first, x: first.x + 40 }, { ...second, x: second.x + 95 },
    ] });
    await expect(files).toHaveCSS("width", "320px");
    await touch.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await divider.press("ArrowLeft");
    await expect(files).toHaveCSS("width", "308px");
  } finally {
    await touch.detach();
  }

  const framedCube: StageObject = {
    id: "painted-cube", name: "移动红色方块", kind: "cube", color: "#ff120a",
    position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], pose: "standing",
  };
  await t.test("同一机位在预览、拍照和录制中保持取景范围", async () => {
    const stage: Stage = {
      ...emptyStage(), objects: [framedCube], eye: [0, 0.5, 9], target: [0, 0.5, 0], lens: 50,
      background: "#000000", showFloor: false, grid: false, shadows: false,
    };
    const spans = await page.evaluate(async scene => {
      const host = document.createElement("div");
      host.style.cssText = "width:640px;height:320px;position:absolute;inset:0";
      document.body.append(host);
      const create = (window as Window & { createStageViewForTest?: typeof createStageView }).createStageViewForTest!;
      const view = create(host, { select() {}, move() {}, camera() {} });
      const canvas = document.createElement("canvas"),
        video = document.createElement("canvas"),
        photo = document.createElement("canvas");
      try {
        view.update(scene, null, "translate");
        view.update(scene, null, "translate");
        view.preview(canvas, scene, "1:1");
        video.width = video.height = 512;
        view.recordFrame(video);
        const image = await createImageBitmap(await view.capture("1:1"));
        photo.width = image.width;
        photo.height = image.height;
        photo.getContext("2d")!.drawImage(image, 0, 0);
        image.close();
        const spans = [];
        for (const frame of [canvas, video, photo]) {
          const { width, height } = frame;
          const pixels = frame.getContext("2d")!.getImageData(0, 0, width, height).data;
          let top = height, bottom = -1;
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
              const i = (y * width + x) * 4;
              if (pixels[i] > 80 && pixels[i] > 2 * Math.max(pixels[i + 1], pixels[i + 2])) {
                top = Math.min(top, y);
                bottom = Math.max(bottom, y);
              }
            }
          }
          spans.push((bottom - top + 1) / height);
        }
        return spans;
      } finally {
        view.dispose();
        host.remove();
      }
    }, stage);
    assert.ok(spans[0] > 0.1, JSON.stringify(spans));
    assert.ok(spans.slice(1).every(span => Math.abs(span - spans[0]) < 0.03), JSON.stringify(spans));
  });

  await t.test("预演中记录机位保留演员轨道并使用当前位置", async () => {
    const project = await canvases.create(f.admin, { title: "预演记机位" });
    const scene: Stage = { ...emptyStage(), duration: 8, objects: [framedCube], lens: 30 };
    const end: Stage = { ...scene, lens: 70, objects: [{ ...framedCube, position: [4, 0, 0] }] };
    const frames = [stageFrame(scene, 0), stageFrame(end, 8)];
    await canvases.save(f.admin, project.id, {
      title: project.title, expected_revision: project.revision,
      document: { nodes: [{ ...newNode("image", 0, 0, 1), id: "moving-camera", workbench: {
        kind: "director", scene, rehearsal: { ...scene, frames }, mode: "dynamic",
      } }] },
    });
    await page.goto(new URL("/canvas/" + project.id, url).href);
    await page.getByRole("button", { name: "进入导演台" }).click();
    await director.getByRole("button", { name: "播放预演" }).click();
    const time = director.getByLabel("预演时间");
    await expect.poll(async () => Number(await time.inputValue())).toBeGreaterThan(0.8);
    await director.getByRole("button", { name: "记录机位" }).click();
    await director.getByRole("button", { name: "暂停预演" }).click();
    await director.getByRole("button", { name: "保存场景" }).click();
    await expect(director.getByRole("button", { name: "保存场景" })).toHaveText("已保存");
    const { document } = await canvases.get(f.admin, project.id);
    const [first, sampled, last] = document.nodes[0].workbench!.rehearsal!.frames!;
    assert.deepEqual([first, last], frames);
    assert.ok(sampled.time > 0 && sampled.time < 8);
    assert.deepEqual(sampled.actors, []);
    assert.ok(Math.abs(sampled.lens - (30 + sampled.time * 5)) < 0.001, JSON.stringify(sampled));
  });

  await t.test("窄屏可绘制路线、编辑关键帧并保留静态预演，拖动播放头不写入画布", async () => {
    const project = await canvases.create(f.admin, { title: "手动走位和运镜" });
    const scene = { ...emptyStage(), objects: [framedCube], duration: 6 };
    await canvases.save(f.admin, project.id, {
      title: project.title,
      expected_revision: project.revision,
      document: { nodes: [{ ...newNode("image", 0, 0, 1), id: "manual-stage", workbench: { kind: "director", scene } }] },
    });
    await page.setViewportSize({ width: 375, height: 812 });
    try {
      await page.goto(new URL("/canvas/" + project.id, url).href);
      await page.getByRole("button", { name: "进入导演台" }).click();
      await expect(director.getByLabel("预设运镜")).toHaveCount(0);
      const viewport = director.getByLabel("3D 场景视口");
      assert.ok((await viewport.boundingBox())!.height > 400);
      await director.getByRole("button", { name: "展开资产面板" }).click();
      await expect(director.getByRole("tab", { name: "角色" })).toBeVisible();
      await director.getByRole("button", { name: "收起资产面板" }).click();
      await director.getByRole("tab", { name: "动态预演" }).click();
      await director.getByRole("button", { name: "展开对象与属性面板" }).click();
      await director.getByRole("button", { name: framedCube.name, exact: true }).click();
      await director.getByRole("button", { name: "收起对象与属性面板" }).click();
      await director.getByRole("button", { name: "绘制轨迹" }).click();
      const area = (await director.getByLabel("运动轨迹绘图区").boundingBox())!;
      await page.mouse.move(area.x + area.width * 0.34, area.y + area.height * 0.55);
      await page.mouse.down();
      await page.mouse.move(area.x + area.width * 0.58, area.y + area.height * 0.63, { steps: 4 });
      await page.mouse.up();
      await director.getByRole("button", { name: "应用轨迹" }).click();
      const timeline = director.getByRole("region", { name: "预演轨道" });
      const firstKey = timeline.getByRole("button", { name: framedCube.name + " 0 秒关键帧" });
      const lastKey = timeline.getByRole("button", { name: framedCube.name + " 3 秒关键帧" });
      await expect(firstKey).toBeVisible();
      await lastKey.press("Enter");
      await expect(director.getByLabel("预演时间")).toHaveValue("3");
      await lastKey.press("Shift+ArrowRight");
      await expect(timeline.getByRole("button", { name: framedCube.name + " 3.1 秒关键帧" })).toBeVisible();
      await director.getByRole("button", { name: "撤销场景操作" }).click();
      await expect(lastKey).toBeVisible();
      await firstKey.press("Enter");
      await director.getByLabel("预设运镜").selectOption("环绕");
      await expect(timeline.getByRole("button", { name: "机位 3 秒关键帧" })).toBeVisible();
      const save = director.getByRole("button", { name: "保存场景" });
      await save.click();
      await expect(save).toHaveText("已保存");
      const before = await canvases.get(f.admin, project.id);
      const workbench = before.document.nodes[0].workbench!;
      assert.deepEqual(workbench.scene, scene);
      const position = (stage: Stage, time: number) => sampleStage(stage, time).objects[0].position;
      assert.notDeepEqual(position(workbench.rehearsal!, 0), position(workbench.rehearsal!, 3));

      await director.getByLabel("预演时间").fill("2");
      await director.getByRole("button", { name: "展开对象与属性面板" }).click();
      await expect(director.getByLabel("位置X", { exact: true })).toHaveValue(
        String(Number(position(workbench.rehearsal!, 2)[0].toFixed(2))),
      );
      await save.click();
      assert.equal((await canvases.get(f.admin, project.id)).revision, before.revision);
      await director.getByLabel("位置X", { exact: true }).fill("5");
      await save.click();
      await expect.poll(async () => {
        const next = (await canvases.get(f.admin, project.id)).document.nodes[0].workbench!;
        return position(next.rehearsal!, 2)[0];
      }).toBe(5);
      await director.getByRole("button", { name: "返回画布" }).click();
      await page.reload();
      await page.getByRole("button", { name: "进入导演台" }).click();
      await expect(director.getByRole("tab", { name: "动态预演" })).toHaveAttribute("aria-selected", "true");
      await expect(director.getByRole("button", { name: framedCube.name + " 2 秒关键帧" })).toBeVisible();
    } finally {
      await page.setViewportSize({ width: 1280, height: 800 });
    }
  });

  await t.test("导演台撤销和重做以协作者最新场景为起点", async () => {
    const { rows: [team] } = await f.db.query("SELECT id,public_id FROM workspaces WHERE kind='team'");
    await f.db.query("INSERT INTO members(workspace_id,user_id) VALUES($1,$2)", [team.id, f.member.id]);
    const project = await canvases.create(f.admin, { title: "共享导演台" }, String(team.public_id));
    const rigNode = { ...newNode("image", 0, 0, 1), id: "stage", workbench: { kind: "director", scene: emptyStage() } };
    await canvases.save(f.admin, project.id, {
      title: project.title,
      expected_revision: project.revision,
      document: { nodes: [rigNode] },
    });
    await page.goto(new URL("/canvas/" + project.id, url).href);
    await page.getByRole("button", { name: "进入导演台" }).click();
    const undo = director.getByRole("button", { name: "撤销场景操作" });
    const redo = director.getByRole("button", { name: "重做场景操作" });
    const save = director.getByRole("button", { name: "保存场景" });
    const camera = director.getByLabel("预览机位");
    await director.getByRole("button", { name: "男性 · 标准", exact: true }).click();
    await director.getByRole("button", { name: "女性 · 标准", exact: true }).click();
    await save.click();
    await expect(save).toHaveText("已保存");
    await expect(undo).toBeEnabled();
    await undo.click();
    await save.click();
    await expect(save).toHaveText("已保存");
    await expect(undo).toBeEnabled();
    await expect(redo).toBeEnabled();

    const local = await canvases.get(f.admin, project.id);
    const [node]: CanvasNode[] = local.document.nodes;
    const scene = node.workbench!.scene!;
    assert.equal(scene.objects.length, 1);
    const reordered = Object.fromEntries(Object.entries(scene).reverse());
    const sameScene = await canvases.save(f.member, project.id, {
      title: "协作者改了标题",
      expected_revision: local.revision,
      document: { ...local.document, nodes: [{ ...node, workbench: { kind: "director", scene: reordered } }] },
    });
    await expect(page.locator('input[aria-label="画布名称"]')).toHaveValue(sameScene.title);
    await expect(undo).toBeEnabled();
    await expect(redo).toBeEnabled();
    await redo.click();
    await save.click();
    await expect(save).toHaveText("已保存");
    await undo.click();
    await save.click();
    await expect(save).toHaveText("已保存");

    const beforeRemote = await canvases.get(f.member, project.id);
    const [remoteNode]: CanvasNode[] = beforeRemote.document.nodes;
    const remoteScene = remoteNode.workbench!.scene!;
    const remoteCamera = { ...remoteScene.cameras![0], id: "shared-camera", name: "协作者机位" };
    await canvases.save(f.member, project.id, {
      title: beforeRemote.title,
      expected_revision: beforeRemote.revision,
      document: {
        ...beforeRemote.document,
        nodes: [{
          ...remoteNode,
          workbench: { kind: "director", scene: { ...remoteScene, cameras: [...remoteScene.cameras!, remoteCamera] } },
        }],
      },
    });
    await expect(camera.locator('option[value="shared-camera"]')).toHaveText(remoteCamera.name);
    await expect(undo).toBeDisabled();
    await expect(redo).toBeDisabled();
    await save.press("Control+z");
    await save.press("Control+Shift+z");
    await expect(camera.locator('option[value="shared-camera"]')).toHaveText(remoteCamera.name);
    await director.getByRole("button", { name: "女性 · 标准", exact: true }).click();
    await undo.click();
    await save.click();
    await expect(save).toHaveText("已保存");
    const [afterUndo]: CanvasNode[] = (await canvases.get(f.member, project.id)).document.nodes;
    assert.deepEqual(afterUndo.workbench?.scene?.cameras, [...remoteScene.cameras!, remoteCamera]);
    assert.equal(afterUndo.workbench?.scene?.objects.length, 1);
    await director.getByRole("button", { name: "返回画布" }).click();
  });

  await t.test("全景图上传完成时保留切换模式后的场景编辑", async () => {
    const png = await sharp({ create: { width: 64, height: 32, channels: 3, background: "#481" } }).png().toBuffer();
    const project = await canvases.create(f.admin, { title: "全景上传时切换场景" }, String(f.workspace.public_id));
    await canvases.save(f.admin, project.id, {
      title: project.title,
      expected_revision: project.revision,
      document: { nodes: [{
        ...newNode("image", 0, 0, 1), id: "importing-stage",
        workbench: { kind: "director", mode: "dynamic", scene: emptyStage(), rehearsal: emptyStage() },
      }] },
    });
    let release!: () => void;
    let uploadedId: string;
    const delayed = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/assets", async (route) => {
      await delayed;
      const stored = await f.p.upload(f.admin, f.workspace.id, png, "image/png");
      const { rows: [asset] } = await f.db.query("SELECT public_id FROM assets WHERE id=$1", [stored.id]);
      uploadedId = asset.public_id;
      await route.fulfill({ json: { id: asset.public_id, w: 64, h: 32, kind: "ref" } });
    }, { times: 1 });
    try {
      await page.goto(new URL("/canvas/" + project.id, url).href);
      await page.getByRole("button", { name: "进入导演台" }).click();
      await director.getByText("相机与全景", { exact: true }).click();
      const upload = page.waitForRequest("**/api/assets");
      const chooser = page.waitForEvent("filechooser");
      await director.locator(".wb-stage-camera-options").getByRole("button", { name: "导入全景图", exact: true }).click();
      await (await chooser).setFiles({ name: "晚到的全景图.png", mimeType: "image/png", buffer: png });
      await upload;
      await director.getByRole("tab", { name: "静态预演" }).click();
      await director.getByRole("button", { name: "女性 · 标准", exact: true }).click();
      const completed = page.waitForResponse("**/api/assets");
      release();
      await completed;
      await expect(director.getByLabel("全景背景").locator(`option[value="${uploadedId!}"]`)).toHaveCount(1);
      await expect(director.getByRole("tab", { name: "静态预演" })).toHaveAttribute("aria-selected", "true");
      await director.getByRole("button", { name: "保存场景" }).click();
      await expect(director.getByRole("button", { name: "保存场景" })).toHaveText("已保存");
      const stage = (await canvases.get(f.admin, project.id)).document.nodes[0].workbench;
      assert.equal(stage?.mode, "static");
      assert.equal(stage?.scene?.objects.length, 1);
      assert.equal(stage?.rehearsal?.panorama, undefined);
    } finally {
      release();
    }
  });

  await t.test("等待私有全景背景加载才能拍照，重试导出实际背景像素", async () => {
    const red = await sharp({ create: { width: 64, height: 32, channels: 3, background: "#f00000" } }).png().toBuffer();
    const stored = await f.p.upload(f.admin, f.workspace.id, red, "image/png");
    const { rows: [panorama] } = await f.db.query("SELECT public_id FROM assets WHERE id=$1", [stored.id]);
    const project = await canvases.create(f.admin, { title: "慢速全景背景" }, String(f.workspace.public_id));
    await canvases.save(f.admin, project.id, {
      title: project.title,
      expected_revision: project.revision,
      document: { nodes: [{
        ...newNode("image", 0, 0, 1), id: "panorama-stage",
        workbench: {
          kind: "director",
          scene: { ...emptyStage(), panorama: panorama.public_id, grid: false, showFloor: false, background: "#000000" },
        },
      }] },
    });
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => { release = resolve; });
    const mediaPath = "**/media/" + panorama.public_id;
    let loads = 0;
    await page.route(mediaPath, async (route) => {
      if (++loads === 1) {
        await delayed;
        await route.fulfill({ status: 503 });
      } else {
        await route.fulfill({ body: red, contentType: "image/png" });
      }
    });
    let png: Buffer | undefined;
    await page.route("**/api/assets", async (route) => {
      png = route.request().postDataBuffer()!;
      const out = await f.p.upload(f.admin, f.workspace.id, png, "image/png");
      const { rows: [output] } = await f.db.query("SELECT public_id FROM assets WHERE id=$1", [out.id]);
      await route.fulfill({ json: { id: output.public_id, w: 1280, h: 720, kind: "ref" } });
    }, { times: 1 });
    await page.goto(new URL("/canvas/" + project.id, url).href);
    const requested = page.waitForRequest(mediaPath);
    await page.getByRole("button", { name: "进入导演台" }).click();
    const photo = director.getByRole("button", { name: "拍照到画布", exact: true });
    try {
      await requested;
      await director.getByRole("button", { name: "拍摄", exact: true }).click();
      await photo.click();
      await expect(director.getByRole("alert")).toContainText("全景背景正在加载");
      assert.equal(png, undefined);
    } finally {
      release();
    }
    await expect.poll(async () => {
      if (!png) await photo.click();
      return Boolean(png);
    }).toBe(true);
    assert.equal(loads, 2);
    const pixel = await sharp(png!).extract({ left: 640, top: 360, width: 1, height: 1 }).raw().toBuffer();
    assert.ok(pixel[0] > 180 && pixel[1] < 15 && pixel[2] < 15, `全景中心像素 = ${[...pixel]}`);
    await expect(director).toHaveCount(0);
  });

  await t.test("音频接单、失败和取消期间可以保存画布，已完成版本可采用", async () => {
    await ensureBuiltinEdgeTts(f.p);
    const project = await canvases.create(f.admin, { title: "音频任务" }, String(f.workspace.public_id));
    const audio = newNode("audio", 0, 0, 1);
    const linkedText = { ...newNode("text", -420, 0, 1), id: "speech-text", text: "引导" };
    await canvases.save(f.admin, project.id, {
      title: project.title,
      expected_revision: project.revision,
      document: {
        nodes: [{ ...audio, id: "speech", params: { ...audio.params, model: "edge-tts" }, prompt: "开场台词" }, linkedText],
        edges: [{ id: "linked-text", source: linkedText.id, target: "speech" }],
      },
    });
    await page.goto(new URL("/canvas/" + project.id, url).href);
    await page.locator('.react-flow__node[data-id="speech"]').click();
    const composer = page.getByRole("region", { name: "音频生成器" });
    const prompt = composer.getByRole("textbox", { name: "音频提示词" });
    const model = page.getByLabel("音频模型", { exact: true });
    const generate = page.getByRole("button", { name: "生成音频" });
    await expect(composer.getByText("0 积分", { exact: true })).toBeVisible();
    await prompt.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(prompt).toBeFocused();
    await expect(prompt).not.toHaveCSS("outline-style", "none");
    await prompt.fill("😀".repeat(296));
    await expect(composer.getByText("300 / 300 字")).toBeVisible();
    await expect(generate).toBeEnabled();
    await prompt.fill("😀".repeat(297));
    await expect(composer.getByText("301 / 300 字")).toBeVisible();
    await expect(generate).toBeDisabled();
    await expect(prompt).toHaveValue("😀".repeat(297));
    await prompt.fill("开场台词");
    const runPath = `/api/canvases/${project.id}/nodes/speech/runs`;
    let runs = 0;
    page.on("request", (req) => {
      if (req.method() === "POST" && new URL(req.url()).pathname === runPath) runs++;
    });
    let releaseSave!: () => void;
    const heldSave = new Promise<void>((resolve) => { releaseSave = resolve; });
    const docPath = `/api/canvases/${project.id}/document`;
    const waiting = page.waitForRequest((req) => req.method() === "PUT" && new URL(req.url()).pathname === docPath);
    await page.route("**" + docPath, async (route) => {
      await heldSave;
      await route.fallback();
    }, { times: 1 });
    await prompt.fill("保存中的台词");
    await generate.click();
    try {
      await waiting;
      await expect(model).toBeDisabled();
      await page.locator(".canvas-workspace").focus();
      await page.keyboard.press("Control+z");
    } finally {
      releaseSave();
    }
    await expect(composer.getByRole("alert")).toContainText("画布已更新，请重新核对节点和报价");
    await expect(prompt).toHaveValue("开场台词");
    assert.equal(runs, 0);
    const submit = async (button = generate, original?: unknown) => {
      await expect(button).toBeEnabled({ timeout: 12000 });
      const accepted = page.waitForResponse((res) =>
        new URL(res.url()).pathname === runPath &&
        res.request().method() === "POST",
      );
      await button.click();
      const response = await accepted;
      assert.equal(response.status(), 200, await response.text());
      assert.equal(response.request().postDataJSON().max_charge, "0");
      if (original) assert.deepEqual(response.request().postDataJSON(), original);
      const { id } = await response.json();
      const { rows: [job] } = await f.db.query("SELECT * FROM jobs WHERE public_id=$1", [id]);
      assert.equal(job.state, "queued");
      await expect(generate).toBeDisabled();
      return job;
    };
    const savedAudio = async () => {
      const [node]: CanvasNode[] = (await canvases.get(f.admin, project.id)).document.nodes;
      return node;
    };
    const savePrompt = async (text: string) => {
      await prompt.fill(text);
      await expect.poll(savedAudio).toMatchObject({ prompt: text, active_job: null, use_media: false });
    };

    let original: unknown;
    await page.route("**" + runPath, async (route) => {
      original = route.request().postDataJSON();
      await route.fulfill({ status: 503, json: { detail: "模拟提交响应丢失" } });
    }, { times: 1 });
    await generate.click();
    await expect(composer.getByRole("alert")).toContainText("模拟提交响应丢失");
    assert.ok(original);
    await page.reload();
    await page.locator('.react-flow__node[data-id="speech"]').click();
    const first = await submit(composer.getByRole("button", { name: "重试上次音频提交" }), original);
    await savePrompt("排队时的修改");
    await f.db.query("UPDATE jobs SET state='running' WHERE id=$1", [first.id]);
    await savePrompt("运行时的修改");
    await f.db.transaction((sql) => f.p.settle(sql, first, "failed", undefined, "模拟合成失败"));
    await expect(page.getByRole("alert").filter({ hasText: "模拟合成失败" })).toBeVisible({ timeout: 12000 });
    await savePrompt("失败后的修改");
    const second = await submit();
    assert.deepEqual(await f.p.cancel(f.admin, second.id), { state: "cancelled" });
    await expect(generate).toBeEnabled({ timeout: 12000 });
    await savePrompt("取消后的修改");

    let holdRunList = false;
    await page.route(`**/api/canvases/${project.id}/runs`, async (route) => {
      if (holdRunList) await route.fulfill({ status: 503, json: { detail: "模拟任务列表加载失败" } });
      else await route.fallback();
    });
    await page.route("**" + runPath, async (route) => {
      const result = await f.request("POST", runPath, route.request().postDataJSON(), 0);
      holdRunList = true;
      await route.fulfill({ status: result.status, json: result.body });
    }, { times: 1 });
    const accepted = page.waitForResponse((res) =>
      new URL(res.url()).pathname === runPath && res.request().method() === "POST",
    );
    const before = runs;
    await generate.click();
    const receipt = await accepted;
    assert.equal(receipt.status(), 200);
    const { id } = await receipt.json();
    const { rows: [third] } = await f.db.query("SELECT * FROM jobs WHERE public_id=$1", [id]);
    const reloadRun = composer.getByRole("button", { name: "重新加载音频任务" });
    await expect(reloadRun).toBeEnabled();
    await expect(composer.getByRole("alert")).toContainText("音频已提交");
    const audioFile = await f.p.upload(f.admin, f.workspace.id, wavFixture(), "audio/wav");
    await f.db.transaction(async (sql) => {
      await sql.query("INSERT INTO job_assets(job_id,asset_id,role) VALUES($1,$2,'output')", [third.id, audioFile.id]);
      await f.p.settle(sql, third, "completed", { assets: [audioFile.id] });
    });
    holdRunList = false;
    await reloadRun.click();
    const versions = page.getByRole("button", { name: "版本", exact: true });
    await expect(versions).toBeVisible({ timeout: 12000 });
    assert.equal(runs, before + 1);
    assert.equal((await savedAudio()).active_job, null);
    await versions.click();
    await page.getByRole("button", { name: new RegExp("采用 #" + third.public_id) }).click();
    await expect.poll(savedAudio).toMatchObject({ active_job: Number(third.public_id), use_media: false });
    await page.getByRole("button", { name: "已采用", exact: true }).click();
    await page.getByRole("button", { name: "跟随最新版本" }).click();
    await expect.poll(savedAudio).toMatchObject({ active_job: null, use_media: false });
    await nav.getByRole("tab", { name: "文档" }).click();
    await page.getByRole("button", { name: "生成历史", exact: true }).click();
    const history = page.getByRole("dialog", { name: "生成历史" });
    await history.getByRole("button", { name: "音频", exact: true }).click();
    await history.getByRole("button", { name: new RegExp("#" + third.public_id + " · 音频") }).click();
    await expect(nav.getByRole("tab", { name: "画布" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator('.react-flow__node[data-id="speech"]')).toHaveClass(/selected/);
  });

  await t.test("浏览器保存普通旧画布时移除之前写入的空标签和排序", async () => {
    const project = await canvases.create(f.admin, { title: "旧格式画布" }, String(f.workspace.public_id));
    const text = { ...newNode("text", 0, 0, 1), id: "legacy", text: "旧节点" };
    await f.db.query(
      `UPDATE canvas_documents c SET document=$2 FROM documents d WHERE c.project_id=d.id AND d.public_id=$1`,
      [project.id, Buffer.from(JSON.stringify({
        schemaVersion: 1, edges: [], nodes: [{ ...text, tags: [], reference_order: [] }],
      }))],
    );
    await page.goto(new URL("/canvas/" + project.id, url).href);
    const save = page.waitForResponse((res) =>
      new URL(res.url()).pathname === `/api/canvases/${project.id}/document` && res.request().method() === "PUT",
    );
    await titleInput.fill("旧格式画布已修改");
    await titleInput.blur();
    const receipt = await save;
    assert.equal(receipt.status(), 200);
    for (const n of [receipt.request().postDataJSON().document.nodes[0], (await receipt.json()).document.nodes[0]]) {
      assert.equal(Object.hasOwn(n, "tags"), false);
      assert.equal(Object.hasOwn(n, "reference_order"), false);
    }
  });

  await t.test("时间线换源后导出新素材，后台退出可重试，协作者改画幅时保留导出尺寸", async () => {
    const { rows: [team] } = await f.db.query("SELECT id,public_id FROM workspaces WHERE kind='team'");
    await f.db.query("INSERT INTO members(workspace_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING", [team.id, f.member.id]);
    const red = await sharp({ create: { width: 160, height: 90, channels: 3, background: "#e02020" } }).png().toBuffer();
    const blue = await sharp({ create: { width: 160, height: 90, channels: 3, background: "#2040e0" } }).png().toBuffer();
    const store = async (bytes: Buffer, mime: string) => {
      const { id } = await f.p.upload(f.admin, team.id, bytes, mime);
      const { rows: [asset] } = await f.db.query("SELECT public_id FROM assets WHERE id=$1", [id]);
      return asset.public_id as string;
    };
    const redId = await store(red, "image/png");
    const delayedId = await store(wavFixture(), "audio/wav");
    const imageId = await store(blue, "image/png");
    await page.route("**/media/" + redId, (route) => route.fulfill({ body: red, contentType: "image/png" }));
    await page.route("**/media/" + imageId, (route) => route.fulfill({ body: blue, contentType: "image/png" }));
    let release!: () => void;
    let finish!: () => void;
    const delayed = new Promise<void>((resolve) => { release = resolve; });
    const finished = new Promise<void>((resolve) => { finish = resolve; });
    await page.route("**/media/" + delayedId, async (route) => {
      await delayed;
      await route.fulfill({ status: 404 }).catch(() => {});
      finish();
    });
    const project = await canvases.create(f.admin, { title: "共享时间线" }, String(team.public_id));
    const clip = { ...assetClip({ id: redId, kind: "image", title: "旧图片", seconds: 3.5 }), id: "stable-clip" };
    const timeline = {
      ...newNode("video", 0, 0, 1), id: "timeline",
      workbench: { kind: "timeline", ratio: "16:9", items: [clip] },
    };
    const save = (actor: typeof f.admin, revision: number, item: typeof clip, ratio = "16:9") =>
      canvases.save(actor, project.id, {
        title: project.title, expected_revision: revision,
        document: { nodes: [{ ...timeline, workbench: { ...timeline.workbench, ratio, items: [item] } }] },
      });
    const first = await save(f.admin, project.revision, clip);
    await page.goto(new URL("/canvas/" + project.id, url).href);
    await page.locator('.react-flow__node[data-id="timeline"]').getByRole("button", { name: "打开时间线" }).click();
    const dialog = page.getByRole("dialog", { name: "时间线", exact: true });
    const preview = dialog.getByLabel("合成预览");
    const color = () => preview.evaluate((el) => {
      const canvas = el as HTMLCanvasElement;
      return [...canvas.getContext("2d")!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data].slice(0, 3);
    });
    await expect.poll(async () => (await color())[0]).toBeGreaterThan(190);
    const image = { ...clip, media: imageId, kind: "image" as const, name: "协作者换成图片" };
    const changed = await save(f.member, first.revision, image);
    await expect(dialog.getByRole("button", { name: image.name, exact: true })).toBeVisible();
    await expect.poll(color).toEqual([32, 64, 224]);
    const request = page.waitForRequest("**/media/" + delayedId);
    let latest = changed;
    try {
      const pending = await save(f.member, changed.revision, { ...clip, media: delayedId, kind: "audio", name: "尚未载入的音频" });
      await request;
      latest = await save(f.member, pending.revision, image);
      await expect(dialog.getByRole("button", { name: image.name, exact: true })).toBeVisible();
      await expect.poll(color).toEqual([32, 64, 224]);
    } finally {
      release();
    }
    await finished;
    await expect(dialog.getByText("素材读取失败，检查素材权限后重试")).toHaveCount(0);

    let uploads = 0;
    await page.route("**/api/assets?kind=video", async (route) => {
      uploads++;
      const bytes = route.request().postDataBuffer()!;
      const id = await store(bytes, "video/mp4");
      await route.fulfill({ json: { id, w: 1280, h: 720, seconds: clip.duration, kind: "ref_video" } });
    });
    const publish = dialog.getByRole("button", { name: "发送到画布", exact: true });
    await page.evaluate(() => {
      const capture = HTMLCanvasElement.prototype.captureStream;
      HTMLCanvasElement.prototype.captureStream = function (rate) {
        const stream = capture.call(this, rate);
        HTMLCanvasElement.prototype.captureStream = capture;
        queueMicrotask(() => {
          Object.defineProperty(document, "hidden", { configurable: true, value: true });
          document.dispatchEvent(new Event("visibilitychange"));
        });
        return stream;
      };
    });
    try {
      await publish.click();
      await expect(dialog.getByRole("alert")).toContainText("录制需要保持当前标签页可见");
      assert.equal(uploads, 0);
    } finally {
      await page.evaluate(() => {
        Reflect.deleteProperty(document, "hidden");
        document.dispatchEvent(new Event("visibilitychange"));
      });
    }
    await publish.click();
    // The export button counts up while the timeline records.
    const exporting = dialog.getByRole("button", { name: /^正在导出 \d+%$/ });
    await expect(exporting).toBeVisible();
    const resized = { ...image, name: "协作者改成竖屏" };
    await save(f.member, latest.revision, resized, "9:16");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(dialog.getByRole("button", { name: resized.name, exact: true })).toBeVisible();
    await expect(exporting).toBeVisible();
    assert.deepEqual(await preview.evaluate((el: HTMLCanvasElement) => [el.width, el.height]), [1280, 720]);
    await expect(dialog.getByLabel("合成画幅")).toBeDisabled();
    const rendered = await page.waitForRequest("**/api/assets?kind=video");
    const bytes = rendered.postDataBuffer()!;
    const resolution = execFileSync("ffprobe", [
      "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", "pipe:0",
    ], { input: bytes, encoding: "utf8" });
    assert.equal(resolution.trim(), "1280,720");
    const rgb = execFileSync("ffmpeg", [
      "-v", "error", "-xerror", "-i", "pipe:0", "-ss", "3.0", "-frames:v", "1",
      "-vf", "scale=1:1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
    ], { input: bytes });
    assert.ok(rgb.length === 3 && rgb[2] > 190 && rgb[0] < 60, `导出像素 = ${[...rgb]}`);
    await expect(dialog).toHaveCount(0);
  });

  await t.test("普通剧本同步等待保存，源剧本过期时保留画布草稿", async () => {
    const scripts = new OriginalScriptDocuments(f.p);
    const workspace = String(f.workspace.public_id);
    const script = await scripts.create(f.admin, {
      path: "并发取景.md",
      body_md: stampScriptShotIds("# EP01\n\n### S01 车站 夜 内\n\n△镜头扫过空站台。").markdown.replaceAll("\n", "\r\n"),
    }, workspace);
    const project = await canvases.create(f.admin, { title: "剧本同步冲突" }, workspace);
    const path = `/api/canvases/${project.id}/document`;
    let releaseSave!: () => void;
    const held = new Promise<void>((resolve) => { releaseSave = resolve; });
    await page.route("**" + path, async (route) => {
      await held;
      await route.fallback();
    });
    await page.goto(new URL("/canvas/" + project.id, url).href);
    await nav.getByRole("tab", { name: "文档" }).click();
    await page.getByRole("treeitem").filter({ hasText: script.name }).dblclick();
    await page.getByRole("button", { name: "同步分镜到画布" }).click();
    const dialog = page.getByRole("dialog", { name: "从剧本拆解并同步至画布" });
    const isSave = (url: string, method: string) => new URL(url).pathname === path && method === "PUT";
    const started = page.waitForRequest((req) => isSave(req.url(), req.method()));
    const response = page.waitForResponse((res) => isSave(res.url(), res.request().method()));
    await dialog.getByRole("button", { name: "同步，留在文档" }).click();
    let stillWaiting = false;
    try {
      await started;
      await expect(dialog.getByRole("button", { name: "同步并查看画布" })).toBeDisabled();
      await page.keyboard.press("Escape");
      stillWaiting = await dialog.getByRole("button", { name: "正在同步…" }).isVisible();
      assert.equal((await scripts.get(f.admin, script.id, workspace)).revision, script.revision);
      await scripts.update(f.admin, script.id, {
        expected_revision: script.revision,
        body_md: script.body_md + "\n\n△协作者补写了到站列车。",
      }, workspace);
    } finally {
      releaseSave();
    }
    const saved = await response;
    assert.equal(saved.status(), 409, await saved.text());
    assert.ok(stillWaiting, "同步确认期间应保留剧本预览和进度提示");
    assert.deepEqual({
      id: saved.request().postDataJSON().expected_script_id,
      revision: saved.request().postDataJSON().expected_script_revision,
    }, { id: script.id, revision: script.revision });
    await expect(nav.getByRole("tab", { name: "文档" })).toHaveAttribute("aria-selected", "true");
    await expect(dialog.getByRole("alert")).toContainText("并发取景.md");
    await expect(dialog.getByRole("alert")).toContainText("已更新");
    await expect(page.locator(".save-banner")).toContainText("草稿保存在本机");
    const draft = await page.evaluate((id) => {
      const key = Object.keys(localStorage).find((value) => value.startsWith("fm-canvas-") && value.includes("-" + id + "-"));
      return key ? JSON.parse(localStorage.getItem(key)!) : null;
    }, project.id);
    assert.ok(draft.draft.document.nodes.some((node: CanvasNode) => node.extra_params?.script_doc_id === script.id));
    assert.deepEqual(await canvases.get(f.admin, project.id), project);
  });
  await t.test("容量不足时保留未写入镜头标记的剧本和画布版本", async () => {
    const workspace = String(f.workspace.public_id);
    const project = await canvases.create(f.admin, { title: "已用 399 个节点" }, workspace);
    const nodes = Array.from({ length: 399 }, (_, i) => newNode("sticky", i * 40, 0, i + 1));
    const seeded = await canvases.save(f.admin, project.id, {
      title: project.title, expected_revision: project.revision, document: { nodes, edges: [] },
    });
    const scripts = new OriginalScriptDocuments(f.p);
    const script = await scripts.create(f.admin, {
      path: "容量检查.md", canvas_id: project.id, body_md: "# EP01\n\n### S01 车站 夜 内\n\n△镜头扫过空站台。",
    }, workspace);
    await page.goto(new URL("/canvas/" + project.id, url).href);
    await nav.getByRole("tab", { name: "文档" }).click();
    await page.getByRole("treeitem").filter({ hasText: script.name }).dblclick();
    await page.getByRole("button", { name: "同步分镜到画布" }).click();
    const dialog = page.getByRole("dialog", { name: "从剧本拆解并同步至画布" });
    await dialog.getByRole("button", { name: "同步并查看画布" }).click();
    await expect(dialog.getByRole("alert")).toContainText("400");
    const stored = await scripts.get(f.admin, script.id, workspace);
    assert.equal(stored.body_md, script.body_md);
    assert.equal(stored.revision, script.revision);
    const canvas = await canvases.get(f.admin, project.id);
    assert.equal(canvas.revision, seeded.revision);
    assert.deepEqual(canvas.document, seeded.document);

    await dialog.getByRole("button", { name: "关闭同步窗口" }).click();
    await page.getByRole("button", { name: "原文", exact: true }).click();
    const editor = page.getByRole("textbox", { name: "剧本文档原文编辑器" });
    const edited = script.body_md + " 天快亮了。";
    await editor.fill(edited);
    await page.getByRole("button", { name: "同步分镜到画布" }).click();
    await dialog.getByRole("button", { name: "同步并查看画布" }).click();
    await expect(dialog.getByRole("alert")).toContainText("400");
    await expect(editor).toHaveValue(edited);
    await expect.poll(async () => (await scripts.get(f.admin, script.id, workspace)).body_md).toBe(edited);
    assert.equal((await scripts.get(f.admin, script.id, workspace)).revision, script.revision + 1);
    assert.equal((await canvases.get(f.admin, project.id)).revision, seeded.revision);

    // There is room at submit time. Hold the write while a collaborator fills it again.
    const trimmed = await canvases.save(f.admin, project.id, {
      title: project.title, expected_revision: seeded.revision, document: { nodes: [nodes[0]], edges: [] },
    });
    const nodeCount = page.locator(".canvas-header .node-count");
    await expect(nodeCount).toHaveText("节点 1");
    const submitDuringEdit = async (edit: () => Promise<void>) => {
      const path = "/api/canvases/" + project.id + "/document";
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      await page.route("**" + path, async route => {
        await held;
        await route.fallback();
      });
      try {
        const writing = page.waitForRequest("**" + path);
        await dialog.getByRole("button", { name: "同步并查看画布" }).click();
        await writing;
        await edit();
      } finally {
        release();
        await page.unroute("**" + path);
      }
    };
    const sourceBeforeRace = await scripts.get(f.admin, script.id, workspace);
    await submitDuringEdit(async () => {
      await canvases.save(f.admin, project.id, {
        title: project.title, expected_revision: trimmed.revision, document: { nodes, edges: [] },
      });
    });
    await expect(dialog.getByRole("alert")).toBeVisible();
    assert.deepEqual(await scripts.get(f.admin, script.id, workspace), sourceBeforeRace);
    const full = await canvases.get(f.admin, project.id);
    assert.equal(full.revision, trimmed.revision + 1);
    assert.deepEqual(full.document, seeded.document);
    await expect(editor).toHaveValue(edited);
    await expect(dialog.getByRole("alert")).toContainText("400");

    // Retry with room and include another collaborator edit in the committed graph and undo baseline.
    const available = await canvases.save(f.admin, project.id, {
      title: project.title, expected_revision: full.revision, document: { nodes: [nodes[0]], edges: [] },
    });
    await expect(nodeCount).toHaveText("节点 1");
    await submitDuringEdit(async () => {
      await canvases.save(f.admin, project.id, {
        title: project.title, expected_revision: available.revision, document: { nodes: nodes.slice(0, 2), edges: [] },
      });
    });
    await expect(dialog).toBeHidden();
    const synced = await canvases.get(f.admin, project.id);
    assert.ok(synced.document.nodes.some((n: CanvasNode) => n.id === nodes[1].id));
    const marked = await scripts.get(f.admin, script.id, workspace);
    assert.equal(marked.revision, sourceBeforeRace.revision + 1);
    const markers = [...marked.body_md.matchAll(/<!-- fm-shot:([\w-]+) -->/g)];
    assert.equal(markers.length, 1);
    assert.ok(synced.document.nodes.some((n: CanvasNode) => n.extra_params?.script_shot_id === markers[0][1]));
    await page.locator(".canvas-workspace").focus();
    await page.keyboard.press("Control+z");
    await expect(nodeCount).toHaveText("节点 2");
    await expect.poll(async () => (await canvases.get(f.admin, project.id)).document.nodes.map((n: CanvasNode) => n.id))
      .toEqual(nodes.slice(0, 2).map(n => n.id));
    await page.keyboard.press("Control+Shift+z");
    await expect.poll(async () => (await canvases.get(f.admin, project.id)).document).toEqual(synced.document);

    await nav.getByRole("tab", { name: "文档" }).click();
    await expect(editor).toHaveValue(marked.body_md);
    await page.getByRole("button", { name: "同步分镜到画布" }).click();
    await dialog.getByRole("button", { name: "同步并查看画布" }).click();
    await expect(dialog).toBeHidden();
    assert.deepEqual(await scripts.get(f.admin, script.id, workspace), marked);
    const repeated = await canvases.get(f.admin, project.id);
    assert.deepEqual(repeated.document.nodes.map((n: CanvasNode) => n.id), synced.document.nodes.map((n: CanvasNode) => n.id));

    await page.reload();
    const undo = page.getByRole("button", { name: "撤销画布操作" });
    await expect(undo).toBeDisabled();
    await nav.getByRole("tab", { name: "文档" }).click();
    await page.getByRole("treeitem").filter({ hasText: script.name }).dblclick();
    await page.getByRole("button", { name: "同步分镜到画布" }).click();
    await dialog.getByRole("button", { name: "同步并查看画布" }).click();
    await expect(dialog).toBeHidden();
    const stable = await canvases.get(f.admin, project.id);
    assert.deepEqual(stable.document, repeated.document);
    await expect(undo).toBeDisabled();

    // A reviewed source node itself changed. Replaying the sync would replace the collaborator's text.
    await nav.getByRole("tab", { name: "文档" }).click();
    await page.getByRole("button", { name: "同步分镜到画布" }).click();
    const changedNodes = repeated.document.nodes.map((n: CanvasNode) =>
      n.type === "text" && n.extra_params?.script_doc_id === script.id ? { ...n, text: "协作者的分镜提示词" } : n);
    assert.ok(changedNodes.some((n: CanvasNode) => n.text === "协作者的分镜提示词"));
    await submitDuringEdit(async () => {
      await canvases.save(f.admin, project.id, {
        title: project.title, expected_revision: stable.revision, document: { ...stable.document, nodes: changedNodes },
      });
    });
    await expect(dialog.getByRole("alert")).toContainText("重新检查同步预览");
    const kept = await canvases.get(f.admin, project.id);
    assert.equal(kept.revision, stable.revision + 1);
    assert.deepEqual(kept.document.nodes, changedNodes);
    assert.deepEqual(await scripts.get(f.admin, script.id, workspace), marked);
  });

  await t.test("320px 宽视口使用折叠后的封面尺寸取景", async () => {
    const project = await canvases.create(f.admin, { title: "折叠的宽堆栈" }, String(f.workspace.public_id));
    const stack = { ...newNode("group", 4100, 600, 1), width: 3200, height: 1600, stack_collapsed: true };
    await canvases.save(f.admin, project.id, {
      title: project.title, expected_revision: project.revision,
      document: { nodes: [stack, { ...newNode("image", 7000, 800, 1), parent_id: stack.id }], edges: [] },
    });
    await page.setViewportSize({ width: 320, height: 812 });
    await page.goto(new URL("/canvas/" + project.id, url).href);
    await expect(page.locator(".wb-stack")).toBeInViewport({ ratio: 0.9 });
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await t.test("同步删除首句后，生成历史可恢复该句音频并定位仍在镜头中的第二句", async () => {
    await activateCanvasRunPlugins(f);
    await ensureBuiltinEdgeTts(f.p);
    const workspace = String(f.workspace.public_id);
    const project = await canvases.create(f.admin, { title: "对白历史" }, workspace);
    const script = await new OriginalScriptDocuments(f.p).create(f.admin, {
      path: "发车.md", canvas_id: project.id,
      body_md: "△列车进站。 <!-- fm-shot:sh_train -->\n站长：车到了。\n站长：请上车。",
    }, workspace);
    const { document, shotNodeIds: [shotId] } = syncScriptBreakdownToCanvas(
      { schemaVersion: 1, nodes: [], edges: [] },
      parseScriptBreakdown(script.body_md, { docId: script.id, docPath: script.path }), { videoModel: "" },
    );
    const seeded = await canvases.save(f.admin, project.id, {
      title: project.title, expected_revision: project.revision, document,
    });
    const generated = await f.request("POST", `/api/canvases/${project.id}/nodes/${shotId}/dialogue`, {
      expected_revision: seeded.revision, uid: crypto.randomUUID(),
    });
    assert.equal(generated.status, 200, JSON.stringify(generated.body));
    const lines = document.nodes.find(node => node.id === shotId)!.dialogue_lines!;
    const mediaIds: string[] = [];
    for (const [i, line] of lines.entries()) {
      const { id } = generated.body.items.find((item: { line_id: string }) => item.line_id === line.id);
      const { rows: [job] } = await f.db.query("SELECT * FROM jobs WHERE public_id=$1", [id]);
      const wav = wavFixture();
      wav.writeInt16LE(i + 1, 44);
      const audio = await f.p.upload(f.admin, f.workspace.id, wav, "audio/wav");
      const { rows: [asset] } = await f.db.query("SELECT public_id FROM assets WHERE id=$1", [audio.id]);
      await f.db.transaction(async sql => {
        await sql.query("INSERT INTO job_assets(job_id,asset_id,role) VALUES($1,$2,'output')", [job.id, audio.id]);
        await f.p.settle(sql, job, "completed", { assets: [audio.id] });
      });
      line.audio_job = id;
      mediaIds.push(asset.public_id);
    }
    const voiced = await canvases.save(f.admin, project.id, { title: project.title, expected_revision: seeded.revision, document });
    const survivingLine = voiced.document.nodes.find(node => node.id === shotId)?.dialogue_lines?.[1];
    assert.ok(survivingLine?.audio_job);

    await page.goto(new URL("/canvas/" + project.id, url).href);
    await nav.getByRole("tab", { name: "文档" }).click();
    await page.getByRole("treeitem").filter({ hasText: script.name }).dblclick();
    await page.getByRole("button", { name: "原文", exact: true }).click();
    await page.getByRole("textbox", { name: "剧本文档原文编辑器" }).fill(script.body_md.replace("站长：车到了。\n", ""));
    await page.getByRole("button", { name: "同步分镜到画布" }).click();
    const sync = page.getByRole("dialog", { name: "从剧本拆解并同步至画布" });
    await sync.getByRole("button", { name: "同步并查看画布" }).click();
    await expect(sync).toBeHidden();
    const readGraph = async () => (await canvases.get(f.admin, project.id)).document;
    const synced = await readGraph();
    await page.reload();
    await nav.getByRole("tab", { name: "文档" }).click();
    await page.getByRole("button", { name: "生成历史", exact: true }).click();
    const history = page.getByRole("dialog", { name: "生成历史" });
    await history.getByRole("button", { name: /车到了/ }).click();
    await expect(nav.getByRole("tab", { name: "画布" })).toHaveAttribute("aria-selected", "true");
    await expect.poll(async () => (await readGraph()).nodes.filter((node: CanvasNode) => node.type === "audio")).toEqual([
      expect.objectContaining({ media_id: mediaIds[0], use_media: true }),
    ]);
    const restored = await readGraph();
    assert.deepEqual(restored.nodes.filter((node: CanvasNode) => node.type !== "audio"), synced.nodes);
    assert.deepEqual(restored.nodes.find((node: CanvasNode) => node.id === shotId).dialogue_lines, [survivingLine]);
    await nav.getByRole("tab", { name: "文档" }).click();
    await page.getByRole("button", { name: "生成历史", exact: true }).click();
    await history.getByRole("button", { name: /请上车/ }).click();
    await expect(page.locator(`.react-flow__node[data-id="${shotId}"]`)).toHaveClass(/selected/);
    assert.deepEqual(await readGraph(), restored);
  });
  await t.test("工作台退出时立即交还交互，嵌套素材库只关闭一层", async () => {
    const project = await canvases.create(f.admin, { title: "工作台关闭" }, String(f.workspace.public_id));
    await page.goto(new URL("/canvas/" + project.id, url).href);
    const motion = await readFile("apps/web/app/motion.css", "utf8");
    await page.addStyleTag({ content: motion + "\n:root { --motion-exit: 2s; }" });
    const tools = page.getByRole("complementary", { name: "添加节点" });
    const leaves = async (panel: Locator, action: () => Promise<void>) => {
      const element = await panel.elementHandle();
      assert.ok(element);
      await action();
      assert.equal(await element.evaluate(el => el.isConnected && !(el as HTMLDialogElement).open), true);
      await page.keyboard.press("Shift");
      await expect.poll(() => element.evaluate(el => el.isConnected)).toBe(false);
      await element.dispose();
    };
    await tools.getByRole("button", { name: "主体", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "主体", exact: true });
    const box = await settings.boundingBox();
    assert.ok(box && box.x > 2);
    await page.mouse.move(box.x + 8, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(1, 1);
    await page.mouse.up();
    await expect(settings).toHaveJSProperty("open", true);
    await leaves(settings, () => page.mouse.click(1, 1));

    await tools.getByRole("button", { name: "3D 导演台", exact: true }).click();
    await page.getByRole("button", { name: "进入导演台", exact: true }).click();
    await director.locator('input[type=file]').first().dispatchEvent("cancel", { bubbles: true });
    await expect(director).toHaveJSProperty("open", true);
    await leaves(director, () => director.getByRole("button", { name: "返回画布" }).click());

    await tools.getByRole("button", { name: "时间线", exact: true }).click();
    const timeline = page.getByRole("dialog", { name: "时间线", exact: true });
    await timeline.locator('input[type=file][accept*="video"]').dispatchEvent("cancel", { bubbles: true });
    await expect(timeline).toHaveJSProperty("open", true);
    await leaves(timeline, () => page.keyboard.press("Escape"));

    await tools.getByRole("button", { name: "图层编辑", exact: true }).click();
    const fusion = page.getByRole("dialog", { name: "多图融合", exact: true });
    await fusion.getByRole("button", { name: "添加图片", exact: true }).click();
    await fusion.getByRole("button", { name: "从资产库添加", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "从资产库添加", exact: true });
    await leaves(picker, () => page.keyboard.press("Escape"));
    await expect(fusion).toHaveJSProperty("open", true);
  });

  async function openCanvas(title: string, nodes: CanvasNode[] = []) {
    const project = await canvases.create(f.admin, { title }, String(f.workspace.public_id));
    if (nodes.length) {
      await canvases.save(f.admin, project.id, {
        title, expected_revision: project.revision, document: { nodes, edges: [] },
      });
    }
    await page.goto(new URL("/canvas/" + project.id, url).href);
    await expect(nav.getByRole("tab", { name: "画布" })).toHaveAttribute("aria-selected", "true");
    return project;
  }

  await t.test("文档旁白每次失焦只留一步撤销，保留先前画布操作", async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const initial = "原有旁白。";
    const shot = { ...newNode("video", 160, 160, 1), title: "站台全景", narration_text: initial };
    const project = await openCanvas("旁白撤销", [shot]);
    const canvasTab = nav.getByRole("tab", { name: "画布" });
    const documentTab = nav.getByRole("tab", { name: "文档" });
    const undo = page.getByRole("button", { name: "撤销画布操作" });
    const redo = page.getByRole("button", { name: "重做画布操作" });
    const note = page.getByRole("group", { name: /^便签节点 / });
    const narration = page.getByPlaceholder("输入该镜头的旁白配音或字幕文本…");
    await expect(undo).toBeDisabled();
    await rail.getByRole("button", { name: "添加便签", exact: true }).click();
    await expect(note).toBeVisible();
    await documentTab.click();
    const tree = page.getByRole("treeitem", { name: /^旁白撤销 / });
    if (await tree.getAttribute("aria-expanded") === "false") await tree.click();
    await page.getByRole("treeitem", { name: /站台全景/ }).click();
    await expect(narration).toHaveValue(initial);
    await narration.press("ControlOrMeta+a");
    const firstLine = "The train is approaching. ".repeat(4).trimEnd();
    await narration.pressSequentially(firstLine);
    await narration.press("Enter");
    await page.keyboard.insertText("请站在黄线后。");
    const firstEdit = firstLine + "\n请站在黄线后。";
    await expect(narration).toHaveValue(firstEdit);
    await narration.press("Tab");
    await expect(narration).not.toBeFocused();
    await narration.press("End");
    await narration.pressSequentially(" Next stop!");
    const secondEdit = firstEdit + " Next stop!";
    await expect(narration).toHaveValue(secondEdit);
    await expect(narration).toBeFocused();
    await canvasTab.evaluate((tab: HTMLElement) => tab.click());

    const savedNarration = async () =>
      (await canvases.get(f.admin, project.id)).document.nodes
        .find((node: CanvasNode) => node.id === shot.id)?.narration_text;
    await expect.poll(savedNarration).toBe(secondEdit);
    await undo.click();
    await expect(note).toBeVisible();
    await documentTab.click();
    await expect(narration).toHaveValue(firstEdit);
    await canvasTab.click();
    await page.locator(".canvas-workspace").press("ControlOrMeta+z");
    await documentTab.click();
    await expect(narration).toHaveValue(initial);
    await canvasTab.click();
    await expect(note).toBeVisible();
    await undo.click();
    await expect(note).toHaveCount(0);
    await expect(undo).toBeDisabled();

    await redo.click();
    await expect(note).toBeVisible();
    await redo.click();
    await documentTab.click();
    await expect(narration).toHaveValue(firstEdit);
    await canvasTab.click();
    await redo.click();
    await expect.poll(savedNarration).toBe(secondEdit);
    await expect(redo).toBeDisabled();
  });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await t.test("手机图片和视频生成器打开时工具栏、小地图和边缘色块可操作", async () => {
    const selection = page.getByRole("toolbar", { name: "节点操作" });
    const mapButton = page.getByRole("button", { name: "小地图", exact: true });
    const map = page.getByTestId("rf__minimap").getByRole("img");
    const viewport = page.locator(".react-flow__viewport");
    const transform = () => viewport.evaluate((element) => getComputedStyle(element).transform);
    const library = page.getByRole("dialog", { name: "资产库", exact: true });
    const colors = selection.locator(".color-menu").getByRole("button");
    for (const { width, height } of [{ width: 390, height: 844 }, { width: 360, height: 760 }]) {
      await page.setViewportSize({ width, height });
      const project = await openCanvas(`移动端画布 ${width}`);
      await mapButton.click();
      for (const [type, label] of [["image", "图片"], ["video", "视频"]] as const) {
        await rail.getByRole("button", { name: "添加" + label, exact: true }).click();
        const composer = page.getByRole("region", { name: label + "生成器", exact: true });
        await expect(composer).toBeVisible();
        await expect(mapButton).toHaveAttribute("aria-pressed", "true");
        await expect(map).toBeInViewport({ ratio: 1 });
        await map.hover();
        const bounds = await map.boundingBox();
        const composerBounds = await composer.boundingBox();
        assert.ok(bounds && composerBounds);
        assert.ok(bounds.y + bounds.height <= composerBounds.y, `${label}生成器遮挡小地图 · ${width}px`);
        const x = bounds.x + bounds.width / 2;
        const y = bounds.y + bounds.height / 2;
        const before = await transform();
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 24, y + 8, { steps: 4 });
        await page.mouse.up();
        await expect.poll(transform).not.toBe(before);
        await expect(composer).toBeVisible();

        await rail.getByRole("button", { name: "资产库", exact: true }).click();
        await expect(library).toBeVisible();
        await library.getByRole("button", { name: "关闭", exact: true }).click();
        await expect(composer).toBeVisible();
        const chooser = page.waitForEvent("filechooser");
        await rail.getByRole("button", { name: "上传素材", exact: true }).click();
        await (await chooser).setFiles([]);

        const colorButton = selection.getByRole("button", { name: "颜色标签" });
        await colorButton.click();
        await expect(colors).toHaveCount(6);
        for (const chip of await colors.all()) await expect(chip).toBeInViewport({ ratio: 1 });
        const yellow = selection.getByRole("button", { name: "黄色", exact: true });
        await expect(yellow).toHaveAttribute("aria-pressed", "false");
        await yellow.click();
        await expect(yellow).toHaveAttribute("aria-pressed", "true");
        await expect.poll(async () => (await canvases.get(f.admin, project.id)).document.nodes
          .find((node: CanvasNode) => node.type === type)?.tags).toEqual(["yellow"]);
        await colorButton.click();
      }
    }
  });

  await t.test("画布空选时保留剪贴板和视口，下载使用实时标题和选区", async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(url).origin });
    const text = { ...newNode("text", 140, 180, 1), title: "场记", text: "灯光渐暗" };
    const note = { ...newNode("sticky", 530, 180, 1), title: "便签草稿", text: "保留这条备注" };
    const image = newNode("image", 140, 455, 1);
    const video = newNode("video", 530, 455, 1);
    const project = await openCanvas("导出旧标题", [text, note, image, video]);
    const root = page.locator(".canvas-workspace");
    const pane = page.locator(".react-flow__pane");
    const menu = page.locator(".context-menu");
    const paste = menu.getByRole("button", { name: /^粘贴/ });
    const download = menu.getByRole("button", { name: "下载", exact: true });
    const selection = page.getByRole("toolbar", { name: "节点操作" });
    const multi = page.getByRole("toolbar", { name: "多选批量操作" });
    const toast = page.locator(".canvas-toast");
    const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
    const nodeBody = (id: string) => node(id).locator(".node-content");
    const blankMenu = () => pane.click({ button: "right", position: { x: 1140, y: 320 } });
    const clearSelection = async () => {
      await root.press("Escape");
      await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
    };
    const savedNodes = async (): Promise<CanvasNode[]> => (await canvases.get(f.admin, project.id)).document.nodes;

    await root.press("ControlOrMeta+c");
    await blankMenu();
    await expect(paste).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(toast).toHaveCount(0);
    for (const [original, action] of [[note, "keyboard"], [text, "menu"]] as const) {
      await nodeBody(original.id).click();
      await expect(node(original.id)).toHaveClass(/\bselected\b/);
      await root.press("ControlOrMeta+c");
      await expect(toast).toContainText("已复制 1 个节点");
      await clearSelection();
      await root.press("ControlOrMeta+c");
      await expect(toast.filter({ hasText: "已复制 0 个节点" })).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(original.text);
      await blankMenu();
      await expect(paste).toBeEnabled();
      if (action === "menu") await paste.click();
      else {
        await page.keyboard.press("Escape");
        await root.press("ControlOrMeta+v");
      }
      await expect(page.locator(".react-flow__node")).toHaveCount(5);
      await expect.poll(async () => (await savedNodes()).slice(4)).toEqual([
        expect.objectContaining({ title: original.title, text: original.text, type: original.type }),
      ]);
      await root.press("ControlOrMeta+z");
      await expect(page.locator(".react-flow__node")).toHaveCount(4);
    }

    for (const empty of [image, video]) {
      await nodeBody(empty.id).click({ button: "right" });
      await expect(download).toBeDisabled();
      await expect(selection.getByRole("button", { name: "下载", exact: true })).toHaveCount(0);
      await page.keyboard.press("Escape");
    }
    await clearSelection();
    await nodeBody(image.id).click();
    await nodeBody(video.id).click({ modifiers: ["Shift"] });
    const batchDownload = multi.getByRole("button", { name: "批量下载" });
    await expect(multi.getByLabel("已选 2 个节点")).toBeVisible();
    await expect(batchDownload).toBeDisabled();
    await nodeBody(note.id).click({ modifiers: ["Shift"] });
    await expect(multi.getByLabel("已选 3 个节点")).toBeVisible();
    await expect(batchDownload).toBeEnabled();
    await clearSelection();

    for (const [original, title] of [[text, "灯光记录"], [note, "Scene notes 02"]] as const) {
      await titleInput.fill(title);
      await titleInput.press("Enter");
      await expect(titleInput).toHaveValue(title);
      await nodeBody(original.id).click({ button: "right" });
      await expect(download).toBeEnabled();
      const started = page.waitForEvent("download");
      await download.click();
      await expect(menu).toHaveCount(0);
      const file = await started;
      assert.equal(file.suggestedFilename(), title + ".txt");
      const path = await file.path();
      assert.ok(path);
      assert.equal(await readFile(path, "utf8"), original.title + "\n" + original.text);
    }

    const zoom = page.getByRole("button", { name: "缩放菜单" });
    const fitSelected = page.getByRole("button", { name: /^缩放至选中项/ });
    const viewport = page.locator(".react-flow__viewport");
    const transform = () => viewport.evaluate((element) => getComputedStyle(element).transform);
    const finishedZoom = (zoom: number) => viewport.evaluate((element, { id, zoom }) => {
      const saved = JSON.parse(localStorage.getItem("fm-canvas-view-" + id) ?? "null");
      if (saved?.zoom !== zoom) return false;
      const matrix = new DOMMatrixReadOnly(getComputedStyle(element).transform);
      return matrix.a === zoom && Math.abs(matrix.e - saved.x) < 0.001 && Math.abs(matrix.f - saved.y) < 0.001;
    }, { id: project.id, zoom });
    for (const reducedMotion of ["reduce", "no-preference"] as const) {
      await page.emulateMedia({ reducedMotion });
      await clearSelection();
      await zoom.click();
      await page.getByRole("button", { name: "50%", exact: true }).click();
      await expect(zoom).toHaveText("50%");
      await expect.poll(() => finishedZoom(0.5)).toBe(true);
      const zoomed = await transform();
      await nodeBody(image.id).click();
      await zoom.click();
      await expect(fitSelected).toBeEnabled();
      await page.keyboard.press("Escape");
      assert.equal(await transform(), zoomed);
      await root.press("Shift+Digit2");
      await expect.poll(transform).not.toBe(zoomed);
      await expect(node(image.id)).toBeInViewport({ ratio: 0.9 });
      await expect.poll(() => finishedZoom(1)).toBe(true);
      const focused = await transform();
      await clearSelection();
      await zoom.click();
      await expect(fitSelected).toBeDisabled();
      await page.keyboard.press("Escape");
      assert.equal(await transform(), focused);
      await root.press("Shift+Digit2");
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      assert.equal(await transform(), focused);
      await expect(node(image.id)).toBeInViewport({ ratio: 0.9 });
    }
  });
});
