import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chromium, expect, type Browser, type Page } from "@playwright/test";
import { build } from "esbuild";

const origin = "https://chat.test";
const now = Math.floor(Date.now() / 1000);
const mixed = {
  tools: { label: "画布工具模型", provider: "mock", canvas_tools: true },
  chat: { label: "纯对话模型", provider: "mock", canvas_tools: false },
  plugin: { label: "插件模型", provider: "plugin" },
};
const conversation = (extra: Record<string, unknown> = {}) => ({
  id: "c1", title: "镜头构思", model: "tools", revision: 3, active_turn: null,
  can_delete: true, updated: now, ...extra,
});
const message = (id: number, role: "user" | "assistant", content: string, state = "complete") => ({
  id, role, content, state, model: "tools", author_name: role === "user" ? "成员" : "",
  context: "{}", reply_to: role === "assistant" ? id - 1 : null, turn: null,
});
const thread = Array.from({ length: 24 }, (_, index) =>
  message(index + 1, index % 2 ? "assistant" : "user", `第 ${index + 1} 段：镜头缓慢推进，主体位于画面中央。\n\n- 景别：中景\n- 时长：4 秒`),
);
const running = {
  conversation: conversation({ active_turn: "t1", revision: 4 }),
  messages: [...thread, message(25, "user", "继续"), message(26, "assistant", "", "running")],
};
const settled = {
  conversation: conversation({ revision: 5 }),
  messages: [...thread, message(25, "user", "继续"), message(26, "assistant", "镜头一：推进")],
};

// The page replaces EventSource so the test decides when updates and drops arrive.
const fakeEventSource = `
  window.__streams = [];
  window.EventSource = class {
    constructor(url) { this.url = url; this.onmessage = null; this.onerror = null; window.__streams.push(this); }
    addEventListener() {}
    close() { this.closed = true; }
    emit(data) { this.onmessage && this.onmessage({ data: JSON.stringify(data) }); }
    fail() { this.onerror && this.onerror(new Event("error")); }
  };`;

// Callbacks passed to the page stay free of named inner functions: tsx compiles
// those with a name helper that only exists in Node.
const emit = (page: Page, snapshot: unknown) =>
  page.evaluate((data) => (window as unknown as { __streams: { emit(d: unknown): void }[] }).__streams.at(-1)!.emit(data), snapshot);
const scrollUp = (page: Page) =>
  page.evaluate(() => {
    const scroller = document.querySelector(".fm-chat-scroll")!;
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event("scroll"));
  });

/** Freezes the history panel's and backdrop's opacity transitions at `at` of their run. */
function freezeOverlay(page: Page, at: number) {
  return page.evaluate((at) => {
    const parts = [".fm-chat > .fm-chat-history", ".fm-chat > .fm-chat-history-backdrop"].map(
      (selector) => document.querySelector<HTMLElement>(selector)!,
    );
    return parts.map((element) => {
      const fade = element
        .getAnimations()
        .find((animation): animation is CSSTransition =>
          animation instanceof CSSTransition && animation.transitionProperty === "opacity");
      if (!fade) return null;
      fade.pause();
      const duration = Number(fade.effect!.getComputedTiming().duration);
      fade.currentTime = duration * at;
      return { duration, opacity: Number(getComputedStyle(element).opacity) };
    });
  }, at);
}
const settleOverlay = (page: Page) =>
  page.evaluate(() => {
    for (const element of document.querySelectorAll(".fm-chat > :is(.fm-chat-history, .fm-chat-history-backdrop)"))
      for (const animation of element.getAnimations()) animation.finish();
  });

/** Records whether `selector` is marked as leaving before it unmounts, and when it goes. */
function watchExit(page: Page, selector: string) {
  return page.evaluate((selector) => {
    const element = document.querySelector(selector)!;
    const started = performance.now();
    (window as unknown as { __exit: Promise<unknown> }).__exit = new Promise((resolve) => {
      let leaving = -1;
      const observer = new MutationObserver(() => {
        if (leaving < 0 && element.hasAttribute("data-leaving")) leaving = performance.now() - started;
        if (element.isConnected) return;
        observer.disconnect();
        resolve({ leaving, gone: performance.now() - started });
      });
      observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    });
  }, selector);
}
async function exited(page: Page, exitMs: number, name: string) {
  const exit = (await page.evaluate(() => (window as unknown as { __exit: Promise<unknown> }).__exit)) as {
    leaving: number;
    gone: number;
  };
  assert.ok(exit.leaving >= 0, `${name} fades out instead of vanishing`);
  assert.ok(exit.gone >= exitMs, `${name} stays mounted through its ${exitMs}ms exit (gone after ${exit.gone}ms)`);
}

test(
  "Chat history overlay, cues and canvas model capabilities: shared beats, exits, focus and reduced motion",
  { timeout: 120_000 },
  async () => {
    const root = process.cwd();
    const bundle = await build({
      stdin: {
        loader: "tsx",
        resolveDir: join(root, "apps/web"),
        contents: `
          import { createRoot } from "react-dom/client";
          import { ChatWorkspace } from "./canvas-editor/chat/ChatWorkspace";
          const canvas = new URL(location.href).searchParams.get("mode") === "canvas";
          createRoot(document.getElementById("root")).render(canvas
            ? <div style={{ height: "100dvh" }}><ChatWorkspace compact workspace={2} userId={1} project="p1" onCanvasRevision={async () => {}} /></div>
            : <ChatWorkspace workspace={2} userId={1} />);`,
      },
      bundle: true,
      write: false,
      jsx: "automatic",
      outdir: "browser",
      external: ["/static/*"],
      define: { "process.env.NODE_ENV": '"production"' },
    });
    const [motionCss, canvasCss, chatCss] = await Promise.all([
      readFile(join(root, "apps/web/app/motion.css"), "utf8"),
      readFile(join(root, "apps/web/canvas-editor/canvas-overrides.css"), "utf8"),
      readFile(join(root, "baseline/production/static/chat.css"), "utf8"),
    ]);
    // App CSS first and the hash-locked baseline last, as Studio loads them.
    const html = `<!doctype html><html lang="zh-CN" data-theme="light"><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>body{margin:0}${motionCss}\n${canvasCss}</style><style>${chatCss}</style></head>
      <body><div id="root"></div><script>${fakeEventSource}</script><script src="/app.js"></script></body></html>`;
    let config = { default_model: "tools", models: mixed as Record<string, unknown> };
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ headless: true });
      const page = await browser.newPage({ viewport: { width: 375, height: 667 } });
      const keyWarnings: string[] = [];
      page.on("console", (entry) => {
        if (/same key|two children/.test(entry.text())) keyWarnings.push(entry.text());
      });
      await page.route(`${origin}/**`, (route) => {
        const request = route.request();
        const { pathname } = new URL(request.url());
        const method = request.method();
        if (pathname === "/app.js")
          return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles.find((file) => file.path.endsWith(".js"))!.text });
        if (!pathname.startsWith("/api/")) return route.fulfill({ contentType: "text/html", body: html });
        if (pathname === "/api/chat/config")
          return route.fulfill({
            json: { ...config, pricing: { revision: 1, items: Object.keys(config.models).map((key) => ({ key: key + "|reply", amount: 1 })) }, credits: { available: 100 } },
          });
        if (pathname === "/api/canvases") return route.fulfill({ json: { projects: [] } });
        if (pathname === "/api/chats")
          return route.fulfill({ json: { conversations: [conversation(), conversation({ id: "c2", title: "旧对话" })] } });
        if (pathname.endsWith("/bills")) return route.fulfill({ json: { bills: [] } });
        if (pathname.endsWith("/restore")) return route.fulfill({ json: { conversation: conversation(), messages: thread } });
        if (method === "PATCH") return route.fulfill({ status: 409, json: { detail: "对话已在别处修改，请刷新后重试" } });
        if (method === "DELETE") return route.fulfill({ json: { conversation: { id: pathname.split("/").at(-1), revision: 9 } } });
        return route.fulfill({ json: { conversation: conversation(), messages: thread } });
      });
      const tokens = { sheet: 280, sheetExit: 200, exit: 110 };
      const readTokens = await page.goto(`${origin}/?mode=studio`).then(() =>
        page.evaluate(() => {
          const root = getComputedStyle(document.documentElement);
          return ["--motion-sheet", "--motion-sheet-exit", "--motion-exit"].map((name) => parseFloat(root.getPropertyValue(name)));
        }),
      );
      [tokens.sheet, tokens.sheetExit, tokens.exit] = readTokens;

      // 1. Phone: the history panel and its backdrop share each beat and finish together.
      const toggle = page.getByRole("button", { name: "对话历史", exact: true });
      const backdrop = page.locator(".fm-chat-history-backdrop");
      await expect(toggle).toBeVisible();
      await expect(backdrop).toHaveCount(1);
      await expect(backdrop).toHaveCSS("visibility", "hidden");
      await toggle.click();
      const opening = await freezeOverlay(page, 0.4);
      for (const part of opening) assert.equal(part?.duration, tokens.sheet, "History opens on --motion-sheet");
      assert.ok(Math.abs(opening[0]!.opacity - opening[1]!.opacity) < 0.01, `Panel and backdrop fade as one: ${JSON.stringify(opening)}`);
      await settleOverlay(page);
      await expect(page.getByRole("button", { name: "关闭对话历史" })).toBeFocused();
      // The panel covers the left of the backdrop; tap the dimmed strip beside it.
      const strip = (await backdrop.boundingBox())!;
      await backdrop.click({ position: { x: strip.width - 12, y: strip.height / 2 } });
      const closing = await freezeOverlay(page, 0.4);
      for (const part of closing) assert.equal(part?.duration, tokens.sheetExit, "History closes on --motion-sheet-exit");
      assert.ok(Math.abs(closing[0]!.opacity - closing[1]!.opacity) < 0.01, `Panel and backdrop leave as one: ${JSON.stringify(closing)}`);
      await settleOverlay(page);
      await expect(backdrop).toHaveCSS("visibility", "hidden");
      await expect(toggle).toBeFocused();

      // 2. Closing mid-open turns both around from where they are.
      await toggle.click();
      const reversed = await page.evaluate(async () => {
        const chat = document.querySelector(".fm-chat")!;
        const parts = [".fm-chat > .fm-chat-history", ".fm-chat > .fm-chat-history-backdrop"].map(
          (selector) => document.querySelector<HTMLElement>(selector)!,
        );
        for (const element of parts)
          for (const animation of element.getAnimations()) {
            animation.pause();
            animation.currentTime = Number(animation.effect!.getComputedTiming().duration) * 0.5;
          }
        const midway = parts.map((element) => Number(getComputedStyle(element).opacity));
        parts[1].click();
        for (let tries = 0; tries < 10 && chat.classList.contains("fm-chat-history-open"); tries++)
          await Promise.resolve();
        return { midway, start: parts.map((element) => Number(getComputedStyle(element).opacity)), open: chat.classList.contains("fm-chat-history-open") };
      });
      assert.equal(reversed.open, false);
      assert.ok(reversed.midway[0] > 0.05 && reversed.midway[0] < 0.999, `Overlay froze midway: ${reversed.midway}`);
      for (const [index, start] of reversed.start.entries())
        assert.ok(Math.abs(start - reversed.midway[index]) < 0.01, `Reversal starts where it stopped: ${JSON.stringify(reversed)}`);
      await settleOverlay(page);

      // 3. Reduced motion: the overlay and backdrop change at once.
      await page.emulateMedia({ reducedMotion: "reduce" });
      await toggle.click();
      assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
      await expect(backdrop).toHaveCSS("visibility", "visible");
      await page.getByRole("button", { name: "关闭对话历史" }).click();
      await expect(backdrop).toHaveCSS("visibility", "hidden");
      await page.emulateMedia({ reducedMotion: "no-preference" });

      // 4. Cues leave on the exit beat; one dismissed from the keyboard hands focus to the composer.
      await page.setViewportSize({ width: 1280, height: 800 });
      await expect(backdrop).toHaveCount(0);
      await page.locator('[data-conversation="c1"] .fm-chat-conversation-open').click();
      await expect(page.locator(".fm-chat-message")).toHaveCount(thread.length);
      const composer = page.getByRole("textbox", { name: "发送消息" });
      await composer.fill("保留正在写的消息");
      const add = page.getByRole("button", { name: "放入画布", exact: true }).last();
      await add.click();
      await page.getByRole("textbox", { name: "画布名称" }).press("Escape");
      await expect(add).toBeFocused();
      await expect(page.getByRole("button", { name: "添加文本节点" })).toHaveCount(0);
      await expect(composer).toHaveValue("保留正在写的消息");
      const latest = page.getByRole("button", { name: "查看最新回复" });
      await scrollUp(page);
      await emit(page, running);
      await expect(latest).toBeVisible();
      await latest.focus();
      await watchExit(page, ".fm-chat-latest");
      await page.keyboard.press("Enter");
      await exited(page, tokens.exit, "The latest-reply cue");
      await expect(composer).toBeFocused();
      // It comes back for the next reply; a pointer press leaves focus alone (no phone keyboard).
      await scrollUp(page);
      await emit(page, { ...running, messages: [...running.messages.slice(0, -1), message(26, "assistant", "镜头一", "running")] });
      await expect(latest).toBeVisible();
      await latest.click();
      await expect(composer).not.toBeFocused();
      await expect(latest).toHaveCount(0);

      const reconnecting = page.locator(".fm-chat-notice", { hasText: "正在重新连接" });
      await page.evaluate(() => (window as unknown as { __streams: { fail(): void }[] }).__streams.at(-1)!.fail());
      await expect(reconnecting).toBeVisible();
      // Deleting another conversation while reconnecting shows both notices, once each.
      // The notice resizes the message list; that scroll must not close another row's menu.
      await page.getByRole("button", { name: "旧对话的更多操作" }).click();
      await page.getByRole("menuitem", { name: "删除", exact: true }).click();
      const notices = page.locator(".fm-chat-compose-area .fm-chat-notice");
      await expect(notices).toHaveText(["对话已删除撤销", "正在重新连接，回复会在后台继续"]);
      await page.getByRole("button", { name: "关闭删除提示" }).click();
      await expect(notices).toHaveText(["正在重新连接，回复会在后台继续"]);
      await watchExit(page, ".fm-chat-compose-area .fm-chat-notice");
      await emit(page, settled);
      await exited(page, tokens.exit, "The reconnect notice");

      // The same error again arrives as a new message, so a repeated failure is visible.
      await page.getByRole("button", { name: "重命名对话" }).click();
      const title = page.getByRole("textbox", { name: "对话名称" });
      await title.fill("新的名称");
      await title.press("Enter");
      const error = page.locator(".fm-chat-error");
      await expect(error).toHaveText("对话已在别处修改，请刷新后重试");
      const first = await error.elementHandle();
      await title.press("Enter");
      await expect.poll(() => first!.evaluate((element) => element.isConnected)).toBe(false);
      await expect(error).toHaveText("对话已在别处修改，请刷新后重试");
      await title.press("Escape");
      await expect(page.getByRole("button", { name: "重命名对话" })).toBeFocused();
      await expect(composer).toHaveValue("保留正在写的消息");
      await page.getByRole("button", { name: "关闭错误提示" }).focus();
      await watchExit(page, ".fm-chat-error");
      await page.keyboard.press("Enter");
      await exited(page, tokens.exit, "The error");
      await expect(composer).toBeFocused();

      await page.getByRole("button", { name: "删除对话" }).click();
      await expect(page.locator(".fm-chat-notice", { hasText: "对话已删除" })).toBeVisible();
      await page.getByRole("button", { name: "关闭删除提示" }).focus();
      await watchExit(page, ".fm-chat-compose-area .fm-chat-notice");
      await page.keyboard.press("Enter");
      await exited(page, tokens.exit, "The deleted notice");
      await expect(composer).toBeFocused();

      // 5. The canvas assistant marks what each model can do before it is picked.
      await page.goto(`${origin}/?mode=canvas`);
      const trigger = page.getByRole("button", { name: "对话模型：画布工具模型" });
      await trigger.focus();
      await page.keyboard.press("ArrowDown");
      const options = page.getByRole("listbox", { name: "对话模型" }).getByRole("option");
      await expect(options).toHaveCount(3);
      await expect(page.getByRole("option", { name: "画布工具模型，可编辑画布" })).toBeFocused();
      await expect(page.getByRole("option", { name: "纯对话模型，仅对话" })).toHaveAttribute("aria-selected", "false");
      await expect(page.getByRole("option", { name: "插件模型，可编辑画布" })).toBeVisible();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(page.getByRole("button", { name: "对话模型：纯对话模型" })).toBeFocused();
      await expect(page.locator(".fm-chat-balance")).toContainText("此模型仅支持对话");
      // Nothing to tell apart when every model can edit, or outside the canvas.
      config = { default_model: "tools", models: { tools: mixed.tools, plugin: mixed.plugin } };
      await page.reload();
      await page.getByRole("button", { name: "对话模型：画布工具模型" }).click();
      await expect(options).toHaveCount(2);
      await expect(page.locator(".fm-chat-model-capability")).toHaveCount(0);
      config = { default_model: "tools", models: mixed };
      await page.goto(`${origin}/?mode=studio`);
      await page.getByRole("button", { name: "对话模型：画布工具模型" }).click();
      await expect(options).toHaveCount(3);
      await expect(page.locator(".fm-chat-model-capability")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await page.locator('[data-conversation="c1"] .fm-chat-conversation-open').click();
      const created = { id: "test-project", title: "新画布", revision: 1 };
      let creations = 0;
      const attempts: string[] = [];
      let releaseFirstApply!: () => void;
      const firstApply = new Promise<void>(resolve => { releaseFirstApply = resolve; });
      await page.route("**/api/canvases", route => {
        if (route.request().method() === "GET") return route.fulfill({ json: { projects: [] } });
        creations++;
        return route.fulfill({ json: created });
      });
      await page.route("**/api/canvases/test-project", route => route.fulfill({ json: created }));
      await page.route("**/api/chats/c1/apply", async route => {
        attempts.push(route.request().postDataJSON().uid);
        if (attempts.length === 1) {
          await firstApply;
          return route.fulfill({ status: 503, json: { detail: "暂时无法添加" } });
        }
        return route.fulfill({ json: created });
      });
      await add.click();
      await page.getByRole("button", { name: "添加文本节点" }).click();
      await expect(page.getByRole("button", { name: "正在添加…" })).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("button", { name: "取消放入画布" })).toBeDisabled();
      releaseFirstApply();
      await expect(page.locator(".fm-chat-error")).toHaveText("暂时无法添加");
      await expect(page.getByRole("combobox", { name: "选择画布" })).toHaveValue(created.id);
      await page.getByRole("button", { name: "添加文本节点" }).click();
      await expect(page.getByRole("link", { name: "打开画布" })).toBeVisible();
      await expect(add).toBeFocused();
      assert.equal(creations, 1);
      assert.equal(attempts.length, 2);
      assert.equal(attempts[0], attempts[1]);
      assert.deepEqual(keyWarnings, [], "Cues sharing a parent need distinct keys");
    } finally {
      await browser?.close();
    }
  },
);
