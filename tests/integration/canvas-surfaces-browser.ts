import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import { OriginalCanvases, canvasConflict } from "@fumiao/original-api/canvases.js";
import sharp from "sharp";
import { OriginalPacks } from "@fumiao/original-api/packs.js";
import { OriginalScriptDocuments } from "@fumiao/original-api/script-documents.js";
import { newNode, type CanvasNode } from "../../apps/web/canvas-editor/types.js";
import { chatsFixture } from "../helpers/chats.js";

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

  const browser = await chromium.launch();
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
    await page.setViewportSize({ width, height });
    await page.reload();
    await expect(nav.getByRole("tab")).toHaveText(["画布", "文档"]);
    await expect(nav.getByRole("tab", { name: "画布" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".fm-view-switch, .fm-docked-storyboard, .fm-director-desk")).toHaveCount(0);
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
    await nav.getByRole("tab", { name: "画布" }).click();
    await expect(shot).toBeVisible();
  }
  assert.ok(!submitted.some((path) => /batch|export|compose|generate/.test(path)));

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
  await expect(textCaption).toHaveCSS("transition-property", /opacity/);
  assert.deepEqual(await textTool.boundingBox(), beforeHover, "悬停时图标的点击位置保持稳定");
  await directorCaption.hover();
  await expect(directorCaption).toHaveCSS("opacity", "1");
  await page.mouse.move(850, 110);
  await expect(textCaption).toHaveCSS("opacity", "0");
  await expect(textCaption).toHaveCSS("pointer-events", "none");
  await textTool.focus();
  await page.keyboard.press("Tab");
  await expect(rail.getByRole("button", { name: "添加图片", exact: true })).toBeFocused();
  await expect(directorCaption).toHaveCSS("opacity", "1");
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
  await director.getByRole("button", { name: "男性 · 标准", exact: true }).click();
  await director.getByRole("tab", { name: "动态预演" }).click();
  await director.getByLabel("确认覆盖动态预演场景").check();
  await director.getByRole("button", { name: "覆盖并切换" }).click();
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
});
