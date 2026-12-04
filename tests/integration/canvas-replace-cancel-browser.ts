import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { join } from "node:path";
import { chromium, expect, type Browser } from "@playwright/test";
import sharp from "sharp";
import { assetClip } from "../../apps/web/canvas-editor/workbench/sequence.js";
import { newNode } from "../../apps/web/canvas-editor/types.js";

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

test(
  "cancelled image replacement does not capture a canvas drop",
  { timeout: 30000 },
  async () => {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 1440, height: 1000 },
    });
    try {
      const login = await context.request.post("/api/login", {
        data: { name: username, password },
      });
      assert.equal(login.status(), 200);
      const { workspace_id: workspace } = await (
        await context.request.get("/api/state")
      ).json();
      const headers = { Origin: baseURL, "X-Workspace-Id": String(workspace) };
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
      const created = await context.request.post("/api/canvases", {
        headers,
        data: { title: "Replace cancel regression" },
      });
      assert.equal(created.status(), 200, await created.text());
      const { id } = await created.json();
      const path = "/api/canvases/" + id;
      const project = await (
        await context.request.get(path, { headers })
      ).json();
      const original = {
        ...newNode("image", 40, 80, 1),
        title: "Original image",
        width: 360,
        height: 240,
        media_id: originalMedia,
      };
      const seeded = await context.request.put(path + "/document", {
        headers,
        data: {
          title: project.title,
          expected_revision: project.revision,
          document: { ...project.document, nodes: [original] },
        },
      });
      assert.equal(seeded.status(), 200, await seeded.text());
      const page = await context.newPage();
      await page.goto(`/canvas/${id}?workspace=${workspace}`);
      const node = page
        .locator(".react-flow__node")
        .filter({ has: page.getByAltText("Original image", { exact: true }) });
      await expect(
        page.getByAltText("Original image", { exact: true }),
      ).toHaveJSProperty("naturalWidth", 240);
      await node.click();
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
      await page.locator(".react-flow__pane").dispatchEvent("drop", {
        dataTransfer: transfer,
        clientX: 1000,
        clientY: 650,
      });
      await expect
        .poll(async () => {
          const saved = await (
            await context.request.get(path, { headers })
          ).json();
          return saved.revision;
        })
        .toBeGreaterThan(project.revision + 1);
      const saved = await (await context.request.get(path, { headers })).json();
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
      await expect(page.locator(".react-flow__node")).toHaveCount(2);
    } finally {
      await context.close();
    }
  },
);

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
      : execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=96x64:r=24:d=3",
          "-c:v", "libx264", "-pix_fmt", "yuv420p", "-f", "mp4", "-movflags", "frag_keyframe+empty_moov", "pipe:1"]);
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
