import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { join } from "node:path";
import { chromium, expect, type Browser } from "@playwright/test";
import sharp from "sharp";
import { newNode, type CanvasNode } from "../../apps/web/canvas-editor/types.js";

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
      const imported: CanvasNode = saved.document.nodes.find((n: CanvasNode) => n.id !== original.id);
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
        return files;
      }, [...droppedBytes]);
      const pasteFiles = (target: Element, files: DataTransfer) =>
        target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: files, bubbles: true, cancelable: true }));
      await root.evaluate(pasteFiles, batch);
      await expect(nodes).toHaveCount(4);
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
    } finally {
      await context.close();
    }
  },
);
