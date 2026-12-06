import { existsSync } from "node:fs";
import { chromium, type BrowserContext } from "@playwright/test";
import { DomainError, requireValue } from "@fumiao/platform/security.js";

let running = false;

export async function withStudioMediaBrowser<T>(
  signal: AbortSignal,
  run: (context: BrowserContext) => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  requireValue(!running, 429, "媒体渲染繁忙，请稍后重试");
  const systemBrowser = "/usr/bin/chromium";
  const executablePath =
    process.env.FUMIAO_CHROMIUM_PATH ||
    (existsSync(systemBrowser) ? systemBrowser : undefined);
  running = true;
  try {
    const browser = await chromium
      .launch({
        executablePath,
        timeout: 10_000,
        args: [
          "--use-angle=swiftshader",
          "--enable-unsafe-swiftshader",
          "--autoplay-policy=no-user-gesture-required",
        ],
      })
      .catch(() => {
        signal.throwIfAborted();
        throw new DomainError(503, "服务端媒体渲染器无法启动");
      });
    let closing: Promise<void> | undefined;
    function close() {
      closing ??= browser.close().catch(() => {});
      return closing;
    }
    const abort = () => {
      void close();
    };
    signal.addEventListener("abort", abort, { once: true });
    try {
      signal.throwIfAborted();
      const context = await browser.newContext({ serviceWorkers: "block" });
      await context.route("**/*", (route) => route.abort("blockedbyclient"));
      await context.routeWebSocket("**/*", (socket) => socket.close());
      const result = await run(context);
      signal.throwIfAborted();
      return result;
    } catch (error) {
      signal.throwIfAborted();
      throw error;
    } finally {
      signal.removeEventListener("abort", abort);
      await close();
    }
  } finally {
    running = false;
  }
}
