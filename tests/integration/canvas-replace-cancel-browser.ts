import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { after, before, test, type TestContext } from "node:test";
import { join } from "node:path";
import { chromium, expect, type Browser, type Page } from "@playwright/test";
import sharp from "sharp";
import { newNode, type CanvasNode, type Project, type Studio } from "../../apps/web/canvas-editor/types.js";
import { assetClip } from "../../apps/web/canvas-editor/workbench/sequence.js";
import { textContrast } from "../helpers/text-contrast.js";
import { dismissDuringUpload } from "./canvas-dismiss-upload.js";

let baseURL: string;
let username: string;
let password: string;
let harness: ChildProcess;
let browser: Browser;
before(
  async () => {
    harness = spawn(
      process.execPath,
      ["--import", "tsx", "tests/integration/smoke-studio-nest.ts", "--serve"],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    await new Promise<void>((resolve, reject) => {
      let output = "";
      const timer = setTimeout(
        () => failed(new Error("Studio harness startup timed out")),
        180_000,
      );
      const cleanup = () => {
        clearTimeout(timer);
        harness.stdout!.off("data", read);
        harness.stderr!.off("data", read);
        harness.off("error", failed);
        harness.off("exit", exited);
      };
      const failed = (error: Error) => {
        cleanup();
        reject(error);
      };
      const exited = (code: number | null) =>
        failed(
          new Error(
            `Studio harness exited with ${code}: ${output.replace(/^Synthetic login .*$/gm, "Synthetic login [redacted]")}`,
          ),
        );
      const read = (chunk: Buffer) => {
        output = (output + chunk.toString()).slice(-16000);
        const origin = output.match(
          /Isolated Studio (http:\/\/[^\s]+)\/studio/,
        );
        const login = output.match(/Synthetic login (\S+) \/ (\S+)\r?\n/);
        if (!origin || !login) return;
        [baseURL, username, password] = [origin[1], login[1], login[2]];
        cleanup();
        resolve();
      };
      harness.stdout!.on("data", read);
      harness.stderr!.on("data", read);
      harness.once("error", failed);
      harness.once("exit", exited);
    });
    console.log("Started isolated Studio harness");
    browser = await chromium.launch({
      headless: !process.env.STUDIO_NATIVE_PICKER,
    });
  },
  { timeout: 190_000 },
);
after(
  async () => {
    try {
      await browser?.close();
    } finally {
      if (
        harness?.pid &&
        harness.exitCode === null &&
        harness.signalCode === null
      ) {
        const closed = once(harness, "exit");
        const timer = setTimeout(() => harness.kill("SIGKILL"), 30_000);
        harness.kill("SIGTERM");
        try {
          await closed;
        } finally {
          clearTimeout(timer);
        }
        console.log("Stopped isolated Studio harness");
      }
    }
  },
  { timeout: 40_000 },
);

async function canvasSession(t: TestContext, sharedTeam = false) {
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  t.after(() => context.close());
  const login = await context.request.post("/api/login", { data: { name: username, password } });
  assert.equal(login.status(), 200);
  const state: Studio = await (await context.request.get("/api/state")).json();
  const workspace = sharedTeam ? state.workspaces.find(w => w.kind === "team")?.id : state.workspace_id;
  assert.ok(workspace);
  const headers = { Origin: baseURL, "X-Workspace-Id": String(workspace) };
  const create = async (title: string, nodes: CanvasNode[] = []): Promise<Project> => {
    const created = await context.request.post("/api/canvases", { headers, data: { title } });
    assert.ok(created.ok(), await created.text());
    const project: Project = await created.json();
    if (!nodes.length) return project;
    const seeded = await context.request.put(`/api/canvases/${project.id}/document`, { headers, data: {
      title, expected_revision: project.revision, document: { ...project.document, nodes },
    } });
    assert.ok(seeded.ok(), await seeded.text());
    return { ...project, ...await seeded.json() };
  };
  const read = async (project: Pick<Project, "id">): Promise<Project> => {
    const response = await context.request.get("/api/canvases/" + project.id, { headers });
    assert.ok(response.ok(), await response.text());
    return response.json();
  };
  const page = await context.newPage();
  const open = async (project: Project) => {
    await page.goto(`/canvas/${project.id}?workspace=${workspace}`);
    await expect(page.getByRole("textbox", { name: "画布名称" })).toHaveValue(project.title);
  };
  return { context, headers, create, read, page, open };
}

test(
  "cancelled image replacement does not capture a canvas drop",
  { timeout: 30000 },
  async (t) => {
      const { context, headers, create, read, page, open } = await canvasSession(t);
      const originalBytes = await sharp({
        create: { width: 240, height: 160, channels: 3, background: "#537ec5" },
      })
        .png()
        .toBuffer();
      const droppedBytes = await sharp({
        create: { width: 240, height: 160, channels: 3, background: "#e7a34c" },
      })
        .png()
        .toBuffer();
      const uploaded = await context.request.post("/api/assets", {
        headers: { ...headers, "Content-Type": "image/png" },
        data: originalBytes,
      });
      assert.equal(uploaded.status(), 200, await uploaded.text());
      const originalMedia = (await uploaded.json()).id;
      const original = {
        ...newNode("image", 40, 80, 1),
        title: "Original image",
        width: 360,
        height: 240,
        media_id: originalMedia,
      };
      const project = await create("Replace cancel regression", [original]);
      await open(project);
      const node = page
        .locator(".react-flow__node")
        .filter({ has: page.getByAltText("Original image", { exact: true }) });
      await expect(
        page.getByAltText("Original image", { exact: true }),
      ).toHaveJSProperty("naturalWidth", 240);
      await node.click();
      const expand = page.getByRole("button", { name: "展开生成器" });
      await expand.click();
      const collapse = page.getByRole("button", { name: "收起生成器" });
      await collapse.press("Delete");
      await expect(node).toHaveClass(/selected/);
      await collapse.press("Escape");
      await expect(expand).toBeFocused();
      await expect(node).toHaveClass(/selected/);
      await node.click({button:"right"});
      await page.locator(".wb-context-media summary").click();
      await page.getByRole("button", { name: "替换内容", exact: true }).click();
      const input = page.locator('input[type="file"]').first();
      await input.evaluate((input) => {
        input.addEventListener(
          "cancel",
          () => input.setAttribute("data-cancelled", "true"),
          { once: true },
        );
      });
      if (process.env.STUDIO_NATIVE_PICKER) {
        await page
          .locator(".picker-filter")
          .getByRole("button", { name: "上传图片" })
          .click();
        const window = execFileSync(
          "xdotool",
          ["search", "--sync", "--onlyvisible", "--name", "Open File"],
          { timeout: 10000 },
        )
          .toString()
          .trim()
          .split("\n")
          .at(-1)!;
        execFileSync("xdotool", ["windowactivate", "--sync", window]);
        execFileSync("xdotool", ["key", "Escape"]);
      } else {
        const chooserPromise = page.waitForEvent("filechooser");
        await page
          .locator(".picker-filter")
          .getByRole("button", { name: "上传图片" })
          .click();
        await chooserPromise;
        await input.dispatchEvent("cancel");
      }
      await expect(input).toHaveAttribute("data-cancelled", "true");
      console.log("Replacement picker cancelled (input cancel event observed)");
      const transfer = await page.evaluateHandle(
        ({ bytes }) => {
          const dt = new DataTransfer();
          dt.items.add(
            new File([new Uint8Array(bytes)], "dropped.png", {
              type: "image/png",
            }),
          );
          return dt;
        },
        { bytes: [...droppedBytes] },
      );
      const viewport = await page.locator(".react-flow__viewport").evaluate(el => {
        const matrix = new DOMMatrix(getComputedStyle(el).transform);
        const bounds = el.closest(".react-flow")!.getBoundingClientRect();
        return { x: bounds.x + matrix.e, y: bounds.y + matrix.f, zoom: matrix.a };
      });
      await page.locator(".react-flow__pane").dispatchEvent("drop", {
        dataTransfer: transfer,
        clientX: 1000,
        clientY: 650,
      });
      await expect.poll(async () => (await read(project)).revision).toBeGreaterThan(project.revision);
      const saved = await read(project);
      const unchanged =
        saved.document.nodes.find((n: { id: string }) => n.id === original.id)
          ?.media_id === originalMedia;
      console.log(
        `After drop: nodes=${saved.document.nodes.length}, original image unchanged=${unchanged}`,
      );
      await page.mouse.move(1400, 950);
      await page
        .locator("input")
        .first()
        .evaluate((el) => (el as HTMLElement).blur());
      if (process.env.STUDIO_EVIDENCE)
        await page.screenshot({
          path: join(
            process.env.STUDIO_EVIDENCE,
            process.env.STUDIO_BEFORE
              ? "canvas-replace-before.png"
              : "canvas-replace-after.png",
          ),
          fullPage: true,
        });
      assert.equal(
        saved.document.nodes.length,
        2,
        "drop after cancellation must add a second node",
      );
      assert.equal(unchanged, true, "original image must not be replaced");
      const imported = saved.document.nodes.find(n => n.id !== original.id)!;
      const left = viewport.x + (imported.x + imported.width / 2) * viewport.zoom;
      const top = viewport.y + (imported.y + imported.height / 2) * viewport.zoom;
      assert.ok(Math.abs(left - 1000) < 2 && Math.abs(top - 650) < 2, "image center follows the drop");
      const nodes = page.locator(".react-flow__node");
      const undo = page.getByRole("button", { name: "撤销画布操作" });
      const redo = page.getByRole("button", { name: "重做画布操作" });
      await undo.click();
      await expect(nodes).toHaveCount(1);
      await redo.click();
      await expect(page.locator(`.react-flow__node[data-id="${imported.id}"] img`).first()).toHaveJSProperty("naturalWidth", 240);
      const root = page.locator(".canvas-workspace");
      const batch = await page.evaluateHandle(bytes => {
        const files = new DataTransfer();
        for (const name of ["第一张.png", "第二张.png"])
          files.items.add(new File([Uint8Array.from(bytes)], name, { type: "image/png" }));
        files.items.add(new File(["note"], "笔记.txt", { type: "text/plain" }));
        return files;
      }, [...droppedBytes]);
      const pasteFiles = (target: Element, files: DataTransfer) =>
        target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: files, bubbles: true, cancelable: true }));
      await root.evaluate(pasteFiles, batch);
      await expect(nodes).toHaveCount(4);
      const report = page.locator(".canvas-toast");
      await expect(report).toContainText("已导入 2/3 项");
      await expect(report).toContainText("笔记.txt");
      await report.getByRole("button", { name: "关闭提示" }).click();
      await undo.click();
      await expect(nodes).toHaveCount(2);
      await page.getByRole("button", { name: "搜索节点", exact: true }).click();
      const search = page.getByRole("dialog", { name: "搜索节点" });
      await search.getByRole("searchbox").fill(original.title);
      await search.getByRole("searchbox").press("Enter");
      await expect(node).toHaveClass(/selected/);
      await root.focus();
      await page.keyboard.press("ControlOrMeta+c");
      await page.keyboard.press("ControlOrMeta+v");
      await expect(nodes).toHaveCount(3);
      await page.getByRole("button", { name: "搜索节点", exact: true }).click();
      await search.getByRole("button", { name: "关闭" }).focus();
      await page.keyboard.press("Delete");
      await search.evaluate(pasteFiles, batch);
      await page.keyboard.press("Escape");
      await expect(nodes).toHaveCount(3);
      await undo.click();
      await expect(nodes).toHaveCount(2);
  },
);

const pngFile = async () => sharp({
  create: { width: 32, height: 24, channels: 3, background: "#718db2" },
}).png().toBuffer();

const shortVideo = () => execFileSync("ffmpeg", [
  "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=96x64:r=24:d=3",
  "-c:v", "libx264", "-pix_fmt", "yuv420p", "-f", "mp4", "-movflags", "frag_keyframe+empty_moov", "pipe:1",
]);

async function uploadMedia({ context, headers }: Awaited<ReturnType<typeof canvasSession>>, kind: "image" | "video") {
  const video = kind === "video";
  const upload = await context.request.post(video ? "/api/assets?kind=video" : "/api/assets", {
    headers: { ...headers, "Content-Type": video ? "video/mp4" : "image/png" },
    data: video ? shortVideo() : await pngFile(),
  });
  assert.equal(upload.status(), 200, await upload.text());
  return (await upload.json()).id as string;
}

async function selectFinishedMedia(t: TestContext, kind: "image" | "video") {
  const session = await canvasSession(t);
  const { page, create, open, read } = session;
  const node = {
    ...newNode(kind, 100, 150, 1), title: kind === "video" ? "短片" : "商品图",
    media_id: await uploadMedia(session, kind), use_media: true,
  };
  const project = await create("媒体节点操作", [node]);
  await open(project);
  const card = page.locator(`.react-flow__node[data-id="${node.id}"]`);
  const picture = card.getByAltText(node.title, { exact: true });
  if (kind === "image") await expect(picture).toHaveJSProperty("naturalWidth", 32);
  await card.click({ position: { x: 20, y: 20 } });
  return { page, card, picture, toolbar: page.getByRole("toolbar", { name: "节点操作" }), read: () => read(project) };
}

test("dragging an image on a 187-node media canvas updates on screen before release and saves only that move", { timeout: 30_000 }, async t => {
  const session = await canvasSession(t);
  const { page, create, open, read } = session;
  const image = await uploadMedia(session, "image");
  const video = await uploadMedia(session, "video");
  const nodes = Array.from({ length: 187 }, (_, i) => ({
    ...newNode(i % 2 ? "video" : "image", (i % 17) * 400, Math.floor(i / 17) * 320, i + 1),
    title: `素材${i + 1}`, media_id: i % 2 ? video : image, use_media: true,
  }));
  const project = await create("媒体画布拖动", nodes);
  const before = await read(project);
  // Return at 100% zoom with the first image and video in view.
  await page.addInitScript(id => localStorage.setItem("fm-canvas-view-" + id, JSON.stringify({
    x: 160, y: 160, zoom: 1, screenWidth: innerWidth, screenHeight: innerHeight,
  })), project.id);
  await open(project);
  await expect(page.locator(".wb-summary .node-count")).toHaveText("节点 187");
  const card = page.locator(`.react-flow__node[data-id="${nodes[0].id}"]`);
  await expect(card.getByRole("img")).toHaveJSProperty("naturalWidth", 32);
  await expect(page.getByRole("button", { name: "播放 素材2", exact: true })).toBeVisible();
  const start = await card.boundingBox();
  assert.ok(start);
  await page.mouse.move(start.x + 32, start.y + 32);
  await page.mouse.down();
  try {
    // React Flow takes its drag origin from the first move past the drag threshold.
    await page.mouse.move(start.x + 40, start.y + 40);
    for (const offset of [16, 32, 48, 64]) {
      await page.mouse.move(start.x + 40 + offset, start.y + 40 + offset, { steps: 4 });
      await expect.poll(async () => {
        const box = await card.boundingBox();
        return box && [box.x - start.x, box.y - start.y];
      }).toEqual([offset, offset]);
      // Four columns and three rows intersect this viewport, even with an image loaded.
      await expect(page.locator(".react-flow__node")).toHaveCount(12);
    }
  } finally {
    await page.mouse.up();
  }
  await expect.poll(async () => (await read(project)).revision).toBeGreaterThan(before.revision);
  const expected = before.document.nodes.map(node =>
    node.id === nodes[0].id ? { ...node, x: node.x + 64, y: node.y + 64 } : node);
  assert.deepEqual((await read(project)).document.nodes, expected);
});

test("the marketing menu aligns all seven icons, labels and descriptions in compact rows", async t => {
  const { toolbar } = await selectFinishedMedia(t, "image");
  await toolbar.getByRole("button", { name: "营销", exact: true }).click();
  const menu = toolbar.locator('[data-tools="营销"]');
  const buttons = menu.getByRole("button");
  await expect(buttons).toHaveCount(7);
  await expect(menu).toHaveCSS("width", "264px");
  const rows = await buttons.evaluateAll(items => items.map(button => {
    const icon = button.querySelector("svg")!.getBoundingClientRect();
    const label = button.querySelector(".wb-marketing-item > span")!.getBoundingClientRect();
    const description = button.querySelector("small")!;
    const box = button.getBoundingClientRect();
    return {
      height: box.height,
      iconInset: icon.left - box.left,
      iconSize: [icon.width, icon.height],
      gap: label.left - icon.right,
      indent: description.getBoundingClientRect().left - label.left,
      clipped: description.scrollWidth > description.clientWidth,
    };
  }));
  for (const row of rows) {
    assert.deepEqual(row, { height: 44, iconInset: 8, iconSize: [28, 28], gap: 8, indent: 0, clipped: false });
  }
});

test("a finished image can be deleted from its toolbar and restored with the advertised shortcut", async t => {
  const { page, picture, toolbar } = await selectFinishedMedia(t, "image");
  const src = await picture.getAttribute("src");
  assert.ok(src);
  const remove = toolbar.getByRole("button", { name: "删除节点", exact: true });
  await expect(remove).toBeVisible();
  await remove.click();
  await expect(picture).toHaveCount(0);
  const notice = page.locator(".canvas-toast");
  await expect(notice).toHaveText(/^已删除 1 个节点，按 (⌘Z|Ctrl\+Z) 撤销$/);
  await page.keyboard.press((await notice.innerText()).includes("⌘") ? "Meta+z" : "Control+z");
  await expect(picture).toHaveAttribute("src", src);
});

test("a small assistant window keeps the first and last mention reachable above a multiline draft", async t => {
  const { page, create, open } = await canvasSession(t);
  const nodes = Array.from({ length: 8 }, (_, index) => ({
    ...newNode("text", 100, index * 250, index + 1), title: `场景${index + 1}`,
  }));
  await page.setViewportSize({ width: 900, height: 312 });
  await open(await create("小窗引用", nodes));
  await page.getByRole("button", { name: "AI 创作助手", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "AI 创作助手" });
  await expect(panel).toHaveCSS("height", "280px");
  const input = panel.getByRole("textbox", { name: "发送消息" });
  const draft = "分镜说明\n".repeat(10);
  await input.fill(draft);
  await panel.getByRole("button", { name: "引用剧本或画布节点" }).click();
  const choices = panel.getByRole("listbox", { name: "引用剧本或画布节点" });
  const selected = choices.getByRole("option", { selected: true });
  await expect(selected).toContainText("场景1");
  await expect(selected).toBeInViewport({ ratio: 0.99 });
  for (let i = 1; i < nodes.length; i++) await input.press("ArrowDown");
  await expect(selected).toContainText("场景8");
  await expect(selected).toBeInViewport({ ratio: 0.99 });
  await selected.click();
  await expect(input).toHaveValue(draft + "@场景8 ");
});

type DroppedFile = { name: string; type: string; bytes: number[] };

async function dropFiles(page: Page, files: DroppedFile[]) {
  await page.locator(".react-flow__pane").evaluate((pane, files) => {
    const dataTransfer = new DataTransfer();
    for (const file of files) {
      dataTransfer.items.add(new File([Uint8Array.from(file.bytes)], file.name, { type: file.type }));
    }
    pane.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer, clientX: 800, clientY: 440 }));
  }, files);
}

async function openFromStudio(page: Page, project: Project) {
  await page.goto("/studio");
  await page.getByRole("button", { name: "画布", exact: true }).click();
  await page.getByRole("link", { name: "打开画布 " + project.title, exact: true }).click();
}

async function switchProject(page: Page, project: Project) {
  await page.getByRole("button", { name: "项目菜单" }).click();
  await page.getByRole("group", { name: "工作区画布列表" }).getByText(project.title, { exact: true }).click();
}

async function whileUploading(page: Page, uploadNumber: number, files: DroppedFile[], interact: () => Promise<void>) {
  let uploads = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/assets", async route => {
    if (route.request().method() === "POST" && ++uploads === uploadNumber) await held;
    await route.continue();
  });
  try {
    await dropFiles(page, files);
    await expect.poll(() => uploads).toBe(uploadNumber);
    await interact();
  } finally {
    release();
  }
}

test("mixed file drops fill the last slot with a successful upload and report every failure", async t => {
  const { page, create, read } = await canvasSession(t);
  const nodes = Array.from({ length: 399 }, (_, i) => newNode("sticky", i * 40, 0, i + 1));
  const project = await create("最后一个素材位置", nodes);
  await openFromStudio(page, project);
  let requests = 0;
  page.on("request", req => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/api/assets") requests++;
  });
  const bytes = [...await pngFile()];
  await dropFiles(page, [
    { name: "损坏.png", type: "image/png", bytes: [1, 2, 3] },
    { name: "镜头.png", type: "image/png", bytes },
    { name: "摘要.txt", type: "text/plain", bytes: [] },
    { name: "更多.png", type: "image/png", bytes },
  ]);
  const notice = page.locator(".canvas-toast");
  await expect(notice).toContainText("已导入 1/4 项");
  for (const reason of ["损坏.png", "摘要.txt：不支持", /更多.png.*400/]) await expect(notice).toContainText(reason);
  assert.equal(requests, 2);
  await expect.poll(async () => (await read(project)).document.nodes.at(-1)?.title).toBe("镜头.png");
  await page.getByRole("button", { name: "撤销画布操作" }).click();
  await expect.poll(async () => (await read(project)).document.nodes.length).toBe(399);
  assert.deepEqual((await read(project)).document, project.document);
});

test("cancelling a batch upload keeps the completed file and accepts the next drop", async t => {
  const { page, create, read } = await canvasSession(t);
  const project = await create("取消素材上传");
  await openFromStudio(page, project);
  const bytes = [...await pngFile()];
  const files = ["已完成.png", "传输中.png", "尚未开始.png"].map(name => ({ name, type: "image/png", bytes }));
  await whileUploading(page, 2, files, async () => {
    const cancel = page.getByRole("button", { name: "取消上传" });
    await page.setViewportSize({ width: 375, height: 667 });
    const contrasts: number[] = [];
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      await expect(cancel).toBeInViewport({ ratio: 1 });
      const colors = await cancel.evaluate(button => {
        const style = getComputedStyle(button);
        return [style.color, style.backgroundColor];
      });
      const contrast = textContrast(colors);
      t.diagnostic(`${colorScheme} upload cancellation contrast: ${contrast.toFixed(2)}:1`);
      contrasts.push(contrast);
    }
    assert.ok(Math.min(...contrasts) >= 4.5, "upload cancellation must stay readable in both themes");
    await cancel.click();
    await expect(page.locator(".canvas-toast")).toContainText("已取消上传，已导入 1/3 项");
  });
  await dropFiles(page, [{ ...files[2], name: "新上传.png" }]);
  await expect.poll(async () => (await read(project)).document.nodes.map(n => n.title)).toEqual(["已完成.png", "新上传.png"]);
});

test("a subject image upload shows progress and can be cancelled, retried and replaced", async t => {
  const { page, create } = await canvasSession(t);
  await openFromStudio(page, await create("主体参考图上传"));
  await page.getByRole("complementary", { name: "添加节点" }).getByRole("button", { name: "主体", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "主体", exact: true });
  const input = dialog.locator('input[type="file"]');
  const file = { name: "主体.png", mimeType: "image/png", buffer: await pngFile() };
  await dialog.getByLabel("主体描述").fill("保留这个描述");
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/assets", async route => {
    await held;
    await route.fulfill({ status: 503, json: { detail: "已取消的请求" } });
  }, { times: 1 });
  try {
    await Promise.all([page.waitForRequest("**/api/assets"), input.setInputFiles(file)]);
    await expect(dialog.getByRole("status")).toHaveText("正在上传主体图…");
    await dialog.getByRole("button", { name: "取消上传" }).click();
    await expect(dialog.getByRole("button", { name: "上传主体图" })).toBeFocused();
    await expect(dialog.getByLabel("选择主体参考图")).toHaveValue("");
  } finally {
    release();
  }
  await page.route("**/api/assets", route => route.fulfill({
    status: 503, json: { detail: "素材暂时无法上传" },
  }), { times: 1 });
  await input.setInputFiles(file);
  const alert = dialog.getByRole("alert");
  await expect(alert).toHaveText("素材暂时无法上传");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
    const colors = await alert.evaluate(node => [
      getComputedStyle(node).color, getComputedStyle(node.closest("dialog")!).backgroundColor,
    ]);
    const contrast = textContrast(colors);
    t.diagnostic(`${colorScheme} subject upload error contrast: ${contrast.toFixed(2)}:1`);
    assert.ok(contrast >= 4.5, `${colorScheme} upload error must remain readable`);
  }
  await input.setInputFiles(file);
  await expect(dialog.locator("img.wb-subject-preview")).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.getByLabel("主体描述")).toHaveValue("保留这个描述");
});

test("undoing a batch drop preserves a canvas rename made during the final upload", async t => {
  const { page, create, read } = await canvasSession(t);
  const project = await create("导入前的名称");
  await openFromStudio(page, project);
  const title = page.getByRole("textbox", { name: "画布名称" });
  const renamed = "上传期间的新名称";
  const bytes = [...await pngFile()];
  const names = ["画面一.png", "画面二.png"];
  await whileUploading(page, 2, [
    ...names.map(name => ({ name, type: "image/png", bytes })),
    { name: "说明.txt", type: "text/plain", bytes: [] },
  ], () => title.fill(renamed));
  await expect(page.locator(".canvas-toast")).toContainText("已导入 2/3 项");
  await expect(title).toBeFocused();
  await title.press("Enter");
  const saved = async () => {
    const { title, document } = await read(project);
    return { title, names: document.nodes.map(n => n.title) };
  };
  await expect.poll(saved).toEqual({ title: renamed, names });
  const undo = page.getByRole("button", { name: "撤销画布操作" });
  const redo = page.getByRole("button", { name: "重做画布操作" });
  const nodes = page.locator(".react-flow__node");
  await undo.click();
  await expect(nodes).toHaveCount(0);
  await expect(title).toHaveValue(renamed);
  await expect.poll(saved).toEqual({ title: renamed, names: [] });
  await undo.click();
  await expect(title).toHaveValue(project.title);
  await expect(nodes).toHaveCount(0);
  await expect(undo).toBeDisabled();
  await redo.click();
  await expect(title).toHaveValue(renamed);
  await expect(nodes).toHaveCount(0);
  await redo.click();
  await expect(nodes).toHaveCount(2);
  await expect(title).toHaveValue(renamed);
  await expect.poll(saved).toEqual({ title: renamed, names });
  await expect(redo).toBeDisabled();
});

test("switching projects during a mixed drop reports each failure once in the destination", async t => {
  const { page, create, read } = await canvasSession(t);
  const nodes = Array.from({ length: 399 }, (_, i) => newNode("sticky", i * 40, 0, i + 1));
  const source = await create("接收素材的画布", nodes);
  const destination = await create("查看导入结果的画布");
  await openFromStudio(page, source);
  const bytes = [...await pngFile()];
  await whileUploading(page, 1, [
    { name: "封面.png", type: "image/png", bytes },
    { name: "旁注.txt", type: "text/plain", bytes: [] },
    { name: "溢出.png", type: "image/png", bytes },
  ], () => switchProject(page, destination));
  const title = page.getByRole("textbox", { name: "画布名称" });
  await expect(title).toHaveValue(destination.title);
  const imported = (await read(source)).document.nodes;
  assert.equal(imported.length, 400);
  assert.equal(imported.at(-1)?.title, "封面.png");
  assert.deepEqual((await read(destination)).document, destination.document);
  const report = page.locator(".canvas-toast");
  await expect(report).toContainText(source.title);
  await expect(report).toContainText("已导入 1/3 项");
  await expect(report.getByRole("listitem")).toHaveText([/旁注\.txt：不支持/, /溢出\.png：.*400/]);
  await page.reload();
  await expect(title).toHaveValue(destination.title);
  await expect(report).toHaveCount(0);
});

for (const fullStore of [false, true]) {
  test(`a different member cannot see upload filenames with ${fullStore ? "full" : "available"} session storage`, async t => {
    const { context, headers, page, create, open } = await canvasSession(t, true);
    if (fullStore) await fillUploadReportStorage(page);
    const source = await create(fullStore ? "存储已满的团队来源" : "团队上传来源");
    const destination = await create(fullStore ? "存储已满的团队目的地" : "团队上传目的地");
    const invite = await context.request.post("/api/invite-codes", { headers, data: {
      name: "上传报告验证", expires: null, grant_credits: false, initial_credits: 0, team_id: source.workspace,
    } });
    assert.ok(invite.ok(), await invite.text());
    const { code } = await invite.json();
    const nickname = "另一位团队成员";
    // Change the real session only once the source has saved and navigation has started.
    await page.route(url => url.pathname === "/canvas/" + destination.id, async route => {
      const registered = await context.request.post("/api/register", { headers: { Origin: baseURL }, data: {
        name: fullStore ? "report-reader-full" : "report-reader", nickname, password: crypto.randomUUID(), code,
      } });
      assert.ok(registered.ok(), await registered.text());
      await route.continue();
    }, { times: 1 });
    await open(source);
    await whileUploading(page, 1, [
      { name: "可用.png", type: "image/png", bytes: [...await pngFile()] },
      { name: "私有备注.txt", type: "text/plain", bytes: [] },
    ], () => switchProject(page, destination));
    if (fullStore) {
      const notice = page.getByRole("dialog", { name: "素材导入结果" });
      await expect(notice.getByRole("listitem")).toHaveText(/私有备注\.txt：不支持/);
      await notice.getByRole("button", { name: "继续切换画布" }).click();
    }
    await expect(page.getByRole("textbox", { name: "画布名称" })).toHaveValue(destination.title);
    await expect(page.getByRole("button", { name: "账号设置" })).toHaveAttribute("title", nickname);
    await expect(page.locator(".canvas-toast")).toHaveCount(0);
  });
}

async function fillUploadReportStorage(page: Page, failFrom = 1) {
  await page.addInitScript(failFrom => {
    let writes = 0;
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (this === sessionStorage && key === "fm-canvas-upload-report" && ++writes >= failFrom)
        throw new DOMException("Upload report storage is full", "QuotaExceededError");
      setItem.call(this, key, value);
    };
  }, failFrom);
}

for (const [availability, failFrom, retry] of [
  ["available", 0, false], ["full", 1, false], ["full and the user retries", 1, true], ["full after creation", 2, false],
] as const) {
  test(`a mixed upload creates one copy and reports failures with storage ${availability}`, async t => {
    const { context, headers, page, create, read } = await canvasSession(t);
    const source = await create("上传期间复制 " + availability);
    if (failFrom) await fillUploadReportStorage(page, failFrom);
    await openFromStudio(page, source);
    const addresses: string[] = [];
    page.on("framenavigated", frame => {
      if (frame === page.mainFrame()) addresses.push(decodeURI(frame.url()));
    });
    const duplicate = async () => {
      await page.getByRole("button", { name: "项目菜单" }).click();
      await page.getByRole("button", { name: "复制画布", exact: true }).click();
    };
    const copyPath = "/api/canvases/" + source.id + "/duplicate";
    let requests = 0;
    page.on("request", req => {
      if (req.method() === "POST" && new URL(req.url()).pathname === copyPath) requests++;
    });
    const copied = page.waitForResponse(res => res.request().method() === "POST" && new URL(res.url()).pathname === copyPath);
    await whileUploading(page, 1, [
      { name: "封面.png", type: "image/png", bytes: [...await pngFile()] },
      { name: "私有说明.txt", type: "text/plain", bytes: [] },
    ], duplicate);
    const title = page.getByRole("textbox", { name: "画布名称" });
    const notice = page.getByRole("dialog", { name: "素材导入结果" });
    if (failFrom) {
      await expect(notice).toBeVisible();
      assert.equal(requests, failFrom === 1 ? 0 : 1);
      await expect(notice).toContainText(source.title);
      await expect(notice).toContainText("已导入 1/2 项");
      await expect(notice.getByRole("listitem")).toHaveText(/私有说明\.txt：不支持/);
      if (retry) {
        await notice.getByRole("button", { name: "留在当前画布" }).click();
        await expect(title).toHaveValue(source.title);
        await duplicate();
      } else {
        await notice.getByRole("button", { name: failFrom === 1 ? "继续复制画布" : "打开已创建的画布" }).click();
      }
    }
    assert.ok((await copied).ok());
    const copyTitle = source.title + " 副本";
    const all = await context.request.get("/api/canvases", { headers });
    assert.ok(all.ok());
    const projects: Pick<Project, "id" | "title">[] = (await all.json()).projects;
    const copies = projects.filter(p => p.title === copyTitle);
    assert.equal(copies.length, 1, "only one copy should be created");
    const [copy] = copies;
    await expect(title).toHaveValue(copyTitle);
    assert.equal(new URL(page.url()).pathname, "/canvas/" + copy.id);
    const report = page.locator(".canvas-toast");
    if (failFrom) await expect(report).toHaveCount(0);
    else {
      await expect(report).toContainText(source.title);
      await expect(report).toContainText("已导入 1/2 项");
      await expect(report.getByRole("listitem")).toHaveText(/私有说明\.txt：不支持/);
    }
    assert.deepEqual((await read(source)).document.nodes.map(n => n.title), ["封面.png"]);
    assert.deepEqual((await read(copy)).document.nodes.map(n => n.title), ["封面.png"]);
    assert.ok(addresses.every(url => !url.includes("私有说明.txt") && !url.includes("封面.png")));
    assert.equal(await page.evaluate(() => sessionStorage.getItem("fm-canvas-upload-report")), null);
    await page.reload();
    await expect(title).toHaveValue(copy.title);
    await expect(report).toHaveCount(0);
    await page.goBack();
    await expect(title).toHaveValue(source.title);
    await page.goForward();
    await expect(title).toHaveValue(copyTitle);
    await expect(report).toHaveCount(0);
    assert.equal(requests, 1);
  });
}

for (const [saveAction, reportAction] of [
  ["重试保存", "留在当前画布"], ["重试保存", "打开已创建的画布"],
  ["仍要离开", "留在当前画布"], ["仍要离开", "打开已创建的画布"],
] as const) {
  test(`a 503 before duplication consumes ${saveAction} when the user chooses ${reportAction}`, async t => {
    const { context, headers, page, create, read } = await canvasSession(t);
    const source = await create(saveAction + reportAction);
    await openFromStudio(page, source);
    const title = page.getByRole("textbox", { name: "画布名称" });
    await expect(title).toHaveValue(source.title);
    await page.route(`**/api/canvases/${source.id}/document`, route =>
      route.fulfill({ status: 503, json: { detail: "本次保存暂时不可用" } }), { times: 1 });

    const copyIds: string[] = [];
    let release!: () => void;
    const clickedTwice = new Promise<void>(resolve => { release = resolve; });
    await page.route(`**/api/canvases/${source.id}/duplicate`, async route => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      copyIds.push((await response.json()).id);
      if (copyIds.length === 1) {
        await page.evaluate(() => {
          // Fill the real quota after the server creates the copy, before its response reaches the editor.
          for (let block = 1024 * 1024; block > 0;) {
            try {
              const used = sessionStorage.getItem("test-late-quota") ?? "";
              sessionStorage.setItem("test-late-quota", used + "x".repeat(block));
            } catch (error) {
              if (!(error instanceof DOMException && error.name === "QuotaExceededError")) throw error;
              block = Math.floor(block / 2);
            }
          }
        });
      }
      await clickedTwice;
      await route.fulfill({ response });
    });
    await whileUploading(page, 1, [
      { name: "场景图.png", type: "image/png", bytes: [...await pngFile()] },
      { name: "失败说明.txt", type: "text/plain", bytes: [] },
    ], async () => {
      await page.getByRole("button", { name: "项目菜单" }).click();
      await page.getByRole("button", { name: "复制画布", exact: true }).click();
    });
    const failure = page.getByRole("dialog", { name: "保存失败，仍要离开？" });
    try {
      await expect(failure).toBeVisible();
      assert.equal(copyIds.length, 0);
      await failure.getByRole("button", { name: saveAction }).dblclick();
    } finally {
      release();
    }
    const report = page.getByRole("dialog", { name: "素材导入结果" });
    await expect(report).toContainText("目标画布已创建");
    await expect(report).toContainText(source.title);
    await expect(report.getByRole("listitem")).toHaveText(/失败说明\.txt：不支持/);
    await report.getByRole("button", { name: reportAction }).click();
    await expect(report).toHaveCount(0);
    await page.evaluate(() => sessionStorage.removeItem("test-late-quota"));
    const copyTitle = source.title + " 副本";
    const stay = reportAction === "留在当前画布";
    await expect(title).toHaveValue(stay ? source.title : copyTitle);
    await expect(failure).toHaveCount(0);
    assert.equal(new URL(page.url()).pathname, "/canvas/" + (stay ? source.id : copyIds[0]));
    const projects = await context.request.get("/api/canvases", { headers });
    assert.ok(projects.ok());
    const copies = (await projects.json()).projects.filter((p: Project) => p.title === copyTitle);
    assert.equal(copyIds.length, 1);
    assert.deepEqual(copies.map((p: Project) => p.id), copyIds);
    const savedNames = saveAction === "重试保存" ? ["场景图.png"] : [];
    assert.deepEqual((await read(source)).document.nodes.map(n => n.title), savedNames);
    assert.deepEqual((await read({ id: copyIds[0] })).document.nodes.map(n => n.title), savedNames);
  });
}

test("a pending canvas save is reachable by Tab and saves the title with Enter", async t => {
  const { page, create, open, read } = await canvasSession(t);
  const project = await create("键盘保存");
  await open(project);
  const status = page.locator(".save-state");
  const title = page.getByRole("textbox", { name: "画布名称" });
  await expect(status).toHaveText("已保存");
  await expect(status).toBeDisabled();
  await expect(status).toHaveJSProperty("tabIndex", -1);
  // Keep the autosave deadline pending while the keyboard activates the button.
  const now = Date.now();
  await page.clock.install({ time: new Date(now) });
  await page.clock.pauseAt(new Date(now + 1000));
  await title.fill("使用键盘保存的画布");
  await expect(status).toHaveText("待保存");
  await expect(status).toBeEnabled();
  await expect(status).toHaveJSProperty("tabIndex", 0);
  await status.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(status).not.toBeFocused();
  await page.keyboard.press("Tab");
  await expect(status).toBeFocused();
  const saving = page.waitForResponse(response =>
    response.request().method() === "PUT" && new URL(response.url()).pathname === `/api/canvases/${project.id}/document`);
  await page.keyboard.press("Enter");
  assert.ok((await saving).ok());
  await expect(status).toHaveText("已保存");
  await expect(status).toBeDisabled();
  assert.equal((await read(project)).title, "使用键盘保存的画布");
});

test("switching projects waits for the final upload and saves the whole batch in the source", async t => {
  const { page, create, open, read } = await canvasSession(t);
  const source = await create("批量上传来源");
  const destination = await create("批量上传目的地");
  await open(source);
  const bytes = [...await pngFile()];
  const names = ["第一张.png", "第二张.png", "第三张.png"];
  await whileUploading(page, 3, names.map(name => ({ name, type: "image/png", bytes })), () => switchProject(page, destination));
  await expect(page.getByRole("textbox", { name: "画布名称" })).toHaveValue(destination.title);
  assert.deepEqual((await read(source)).document.nodes.map(n => n.title), names);
  assert.deepEqual((await read(destination)).document, destination.document);
});

test("replacement rechecks the generated take after the file upload finishes", async t => {
  const { page, context, headers, create, open, read } = await canvasSession(t);
  const bytes = await pngFile();
  const upload = async (buffer: Buffer) => {
    const res = await context.request.post("/api/assets", { headers: { ...headers, "Content-Type": "image/png" }, data: buffer });
    assert.ok(res.ok(), await res.text());
    return (await res.json()).id as string;
  };
  const original = await upload(bytes);
  const newer = await upload(await sharp(bytes).negate().png().toBuffer());
  const node = { ...newNode("image", 0, 0, 1), title: "跟随最新生成" };
  const project = await create("生成结果替换", [node]);
  let result = original;
  await page.route(`**/api/canvases/${project.id}/runs`, route => route.fulfill({ json: { runs: [{
    id: result === original ? 1 : 2, canvas_node: node.id, kind: "image", status: "done", result,
    prompt: "场景", refs: [], width: 32, height: 24, created: 100, model: "", note: "",
  }] } }));
  await open(project);
  const image = page.getByAltText(node.title, { exact: true });
  await expect(image).toHaveAttribute("src", new RegExp(original));
  const openPicker = async () => {
    await image.click({ button: "right" });
    await page.locator(".wb-context-media summary").click();
    await page.getByRole("button", { name: "替换内容", exact: true }).click();
  };
  await openPicker();
  await page.route("**/api/assets", async route => {
    const receipt = await route.fetch();
    assert.ok(receipt.ok());
    result = newer;
    await route.fulfill({ response: receipt });
  }, { times: 1 });
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "上传图片", exact: true }).click();
  await (await chooser).setFiles({ name: "替换.png", mimeType: "image/png", buffer: bytes });
  await expect(page.locator(".canvas-toast")).toContainText("节点素材已变更");
  await expect(image).toHaveAttribute("src", new RegExp(newer));
  assert.deepEqual((await read(project)).document, project.document);

  await openPicker();
  const picker = page.getByRole("dialog", { name: "资产库" });
  const libraryItem = picker.locator(".picker-item").filter({ has: page.locator(`img[src*="${newer}"]`) });
  await libraryItem.click();
  result = original;
  await picker.getByRole("button", { name: "替换内容" }).click();
  await expect(picker.getByRole("alert")).toContainText("节点素材已变更");
  await expect(image).toHaveAttribute("src", new RegExp(original));
  assert.deepEqual((await read(project)).document, project.document);
  await picker.getByRole("button", { name: "关闭", exact: true }).click();

  await openPicker();
  await libraryItem.click();
  await picker.getByRole("button", { name: "替换内容" }).click();
  await expect(picker).toBeHidden();
  await expect.poll(async () => (await read(project)).document.nodes[0]).toMatchObject({ id: node.id, media_id: newer, use_media: true });
});

for (const [action, title, submit] of [
  ["编辑图片", "编辑图片", "保存到画布"],
  ["拉片", "视频拉片", "保存拉片图"],
  ["裁剪与旋转", "裁剪与旋转", "确认"],
] as const) {
  test(`dismissing ${title} during an accepted upload leaves the saved document unchanged`, async t => {
    const { card, page, toolbar, read } = await selectFinishedMedia(t, action === "拉片" ? "video" : "image");
    const before = await read();
    const crop = action === "裁剪与旋转";
    if (crop) {
      await toolbar.getByRole("button", { name: "更多工具", exact: true }).click();
      await toolbar.getByRole("button", { name: action, exact: true }).click();
    } else {
      await card.click({ button: "right", position: { x: 20, y: 20 } });
      await page.locator(".wb-context-media summary").click();
      await page.getByRole("button", { name: action, exact: true }).click();
    }
    const editor = page.getByRole("dialog", { name: title, exact: true });
    if (action === "编辑图片") {
      await editor.getByRole("button", { name: "旋转", exact: true }).click();
      await editor.getByRole("button", { name: "向右旋转 90°" }).click();
    } else if (action === "拉片") {
      await editor.getByLabel("采样帧数").selectOption("4");
      await expect(editor.locator(".wb-filmstrip button")).toHaveCount(4);
    } else {
      await editor.getByRole("button", { name: "1:1", exact: true }).click();
    }
    await dismissDuringUpload(page, title, submit, true, crop ? "Escape" : "button");
    const after = await read();
    assert.equal(after.revision, before.revision);
    assert.deepEqual(after.document, before.document);
  });
}

for (const kind of ["fusion-png", "edited-video"] as const) {
  test(`dismissing ${kind} before its accepted upload receipt preserves the graph`, async (t) => {
    const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 900 } });
    t.after(() => page.close());
    const api = page.request;
    assert.equal((await api.post("/api/login", { data: { name: username, password } })).status(), 200);
    const state = await (await api.get("/api/state")).json();
    const headers = { Origin: baseURL, "X-Workspace-Id": String(state.workspace_id) };
    const fusion = kind === "fusion-png";
    const data = fusion
      ? await sharp({ create: { width: 96, height: 64, channels: 3, background: "#a62" } }).png().toBuffer()
      : shortVideo();
    const upload = await api.post(fusion ? "/api/assets" : "/api/assets?kind=video", {
      headers: { ...headers, "Content-Type": fusion ? "image/png" : "video/mp4" }, data,
    });
    assert.equal(upload.status(), 200, await upload.text());
    const media = (await upload.json()).id;
    const node = newNode(fusion ? "image" : "video", 100, 150, 1);
    node.media_id = media;
    node.use_media = true;
    if (fusion) {
      node.workbench = { kind: "layers", fusion: { width: 96, height: 64 }, ratio: "4:3",
        items: ["背景", "前景"].map(title => assetClip({ id: media, kind: "image", title })) };
    }
    const created = await api.post("/api/canvases", { headers, data: { title: "关闭后放行上传回执" } });
    const project = await created.json();
    const path = "/api/canvases/" + project.id;
    const seed = await api.put(path + "/document", { headers, data: {
      title: project.title, expected_revision: project.revision,
      document: { ...project.document, nodes: [node], edges: [] },
    } });
    assert.equal(seed.status(), 200, await seed.text());
    const read = async () => (await api.get(path, { headers })).json();
    const before = await read();

    const model = "receipt-fixture";
    state.model_forms[model] = { fields: {}, references: { min: 1, max: 2, counts: { image: 2, video: 1 } }, tiers: [], canvas: true };
    state.model_access = { [model]: true };
    if (fusion) state.images = { ...state.images, default_model: model, models: { [model]: "融合" } };
    else state.video_models = { [model]: "重拍" };
    state.pricing.published = [{ model, price: { kind: node.type } }];
    await page.route("**/api/state*", route => route.fulfill({ json: state }));
    await page.route("**/api/quotes/batch*", route => route.fulfill({ json: {
      price_revision: state.pricing.revision,
      items: route.request().postDataJSON().items.map(() => ({
        allowed: true, priced: true, exact_credits: "2.5", route_revision: "route", price_revision_id: "price",
      })),
    } }));
    let candidates = 0;
    await page.route("**/nodes/*/candidates*", route => {
      candidates++;
      return route.fulfill({ json: {} });
    });
    await page.goto(`/canvas/${project.id}?workspace=${state.workspace_id}`);
    const card = page.locator(`.react-flow__node[data-id="${node.id}"]`);
    if (fusion) await card.getByRole("button", { name: "打开图层编辑" }).click();
    else {
      await card.click({ position: { x: 20, y: 20 } });
      const reshoot = page.getByRole("button", { name: "局部重拍", exact: true });
      if (!(await reshoot.isVisible())) await page.getByRole("button", { name: "更多工具", exact: true }).click();
      await reshoot.click();
    }
    const title = fusion ? "多图融合" : "局部重拍";
    const dialog = page.getByRole("dialog", { name: title, exact: true });
    if (!fusion) await dialog.getByLabel("重拍要求").fill("保留蓝色背景");
    else await expect(dialog.locator(".wb-fusion-price")).toContainText("2.5");

    // Hold the parsed 200 response, after the server stored the asset. Network abort
    // alone cannot retract these bytes. Release on the close click's own event loop turn.
    await page.evaluate(kind => {
      const parse = Response.prototype.json;
      Response.prototype.json = async function () {
        const body = await parse.call(this);
        if (this.ok && new URL(this.url).pathname === "/api/assets" && new URL(this.url).searchParams.get("kind") === kind) {
          await new Promise<void>(release => {
            document.addEventListener("release-accepted-upload", () => release(), { once: true });
            document.body.dataset.uploadAccepted = "true";
          });
        }
        return body;
      };
    }, kind);
    await dialog.getByRole("button", { name: fusion ? "融合图片" : "创建重拍节点", exact: true }).click();
    await expect(page.locator("body")).toHaveAttribute("data-upload-accepted", "true");
    await dialog.evaluate(element => {
      document.addEventListener("click", () => {
        document.body.dataset.releasedDuringExit = String(element.isConnected && !(element as HTMLDialogElement).open);
        document.dispatchEvent(new Event("release-accepted-upload"));
      }, { once: true });
    });
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(page.locator("body")).toHaveAttribute("data-released-during-exit", "true");
    await expect(page.locator(`dialog[aria-label="${title}"]`)).toHaveCount(0);
    await expect(page.locator(".react-flow__node")).toHaveCount(1);
    await expect(page.locator(".canvas-header")).toContainText("已保存");
    const after = await read();
    assert.deepEqual(after.document, before.document);
    assert.equal(after.revision, before.revision);
    assert.equal(candidates, 0);
  });
}

async function emptyCanvas() {
  const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 900 } });
  const api = page.request;
  assert.equal((await api.post("/api/login", { data: { name: username, password } })).status(), 200);
  const { workspace_id: workspace } = await (await api.get("/api/state")).json();
  const headers = { Origin: baseURL, "X-Workspace-Id": String(workspace) };
  const project = await (await api.post("/api/canvases", { headers, data: { title: "重开与删除" } })).json();
  return { page, headers, url: `/canvas/${project.id}?workspace=${workspace}` };
}

test("node search can reopen from the keyboard during its exit", async (t) => {
  const { page, url } = await emptyCanvas();
  t.after(() => page.close());
  await page.goto(url);
  const search = page.getByRole("button", { name: "搜索节点", exact: true });
  await search.click();
  const dialog = page.getByRole("dialog", { name: "搜索节点" });
  await dialog.getByLabel("搜索名称或文本").fill("旧搜索");
  await dialog.evaluate(old => {
    document.documentElement.style.setProperty("--motion-exit", "750ms");
    window.addEventListener("keydown", event => {
      if (event.key === "Enter") document.body.dataset.reopenedDuringExit = String(old.isConnected && !(old as HTMLDialogElement).open);
    }, { once: true, capture: true });
  });
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  // The opener can receive keyboard input as soon as the native dialog closes.
  await search.press("Enter");
  await expect(page.locator("body")).toHaveAttribute("data-reopened-during-exit", "true");
  await expect(dialog.getByLabel("搜索名称或文本")).toBeFocused();
  await dialog.getByLabel("搜索名称或文本").fill("新搜索");
  await expect(dialog.getByLabel("搜索名称或文本")).toHaveValue("新搜索");
  await page.keyboard.press("Escape");
});

test("generation history reopens from the keyboard before the old exit completes", async (t) => {
  const { page, url } = await emptyCanvas();
  t.after(() => page.close());
  await page.goto(url);
  await page.clock.install();
  await page.addStyleTag({ content: ":root { --motion-exit: 1500ms !important }" });
  const opener = page.getByRole("button", { name: "生成历史", exact: true });
  const history = page.getByRole("dialog", { name: "生成历史" });
  await opener.press("Enter");
  const old = await history.elementHandle();
  assert.ok(old);
  await history.getByRole("button", { name: "关闭", exact: true }).click();
  assert.equal(await old.evaluate(el => el.isConnected && !(el as HTMLDialogElement).open), true);
  await opener.press("Enter");
  await expect(history).toBeVisible();
  await page.clock.fastForward(1600);
  await expect(history).toBeVisible();
  await expect(history.getByRole("button", { name: "全部", exact: true })).toBeEnabled();
});

test("failed script and folder deletions retain their guarded target for an in-place retry", async (t) => {
  const { page, headers, url } = await emptyCanvas();
  t.after(() => page.close());
  const createScript = async (path: string, entry_type: "file" | "directory") => {
    const res = await page.request.post("/api/workspace/scripts", { headers, data: { path, entry_type } });
    assert.equal(res.status(), 200, await res.text());
    return res.json();
  };
  const folder = await createScript("待删文件夹", "directory");
  const file = await createScript("待删文件.md", "file");
  await createScript("待删文件夹/子文档.md", "file");
  await page.goto(url);
  await page.getByRole("tab", { name: "文档", exact: true }).click();
  for (const target of [file, folder]) {
    const row = page.getByRole("treeitem").filter({ has: page.getByTitle(target.name, { exact: true }) });
    await row.hover();
    await row.getByRole("button", { name: "删除 " + target.name, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "确认删除文档" });
    const confirm = dialog.getByRole("button", { name: "删除", exact: true });
    const requests: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const endpoint = "**/api/workspace/scripts/" + target.id + "?*";
    await page.route(endpoint, async route => {
      requests.push(route.request().url());
      if (requests.length === 1) {
        await gate;
        return route.fulfill({ status: 503, json: { detail: "删除请求暂时失败" } });
      }
      return route.continue();
    });
    try {
      await confirm.click();
      await expect(dialog.getByRole("button", { name: "取消" })).toBeDisabled();
      await page.keyboard.press("Escape");
      await dialog.click({ position: { x: 1, y: 1 } });
      await expect(dialog).toBeVisible();
      release();
      await expect(dialog.getByRole("alert")).toHaveText("删除请求暂时失败");
      await confirm.click();
      await expect(dialog).toHaveCount(0);
      await expect(row).toHaveCount(0);
      assert.equal(requests.length, 2);
      assert.equal(requests[0], requests[1]);
      const guards = new URL(requests[1]).searchParams;
      assert.ok(guards.has("expected_revision"));
      if (target.id === folder.id) {
        assert.equal(guards.get("expected_descendants"), "1");
        assert.ok(guards.has("expected_descendant_sig"));
      }
    } finally {
      release();
      await page.unroute(endpoint);
    }
  }
});
