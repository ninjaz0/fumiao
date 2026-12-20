import assert from "node:assert/strict";
import { expect, type Page, type Request } from "@playwright/test";

/** Pause the caller after decoding one real, successful response. */
export function holdJsonResponse(page: Page, method: "GET" | "POST", path: string) {
  return page.evaluateHandle(({ method, path }) => {
    const fetch = window.fetch;
    let matched = false, accepted = false, processed = false, release!: () => void;
    let signal: AbortSignal | null | undefined;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const interceptor = {
      async fetch(input: RequestInfo | URL, init?: RequestInit) {
        const response = await fetch(input, init);
        const requestMethod = init?.method ?? (input instanceof window.Request ? input.method : "GET");
        if (matched || requestMethod !== method || new URL(response.url).pathname !== path || !response.ok)
          return response;
        matched = true;
        signal = init?.signal ?? (input instanceof window.Request ? input.signal : null);
        const read = response.json.bind(response);
        return Object.assign(response, {
          async json() {
            const data: unknown = await read();
            accepted = true;
            await hold;
            // The fetch caller resumes in this microtask queue, before the timer.
            setTimeout(() => { processed = true; }, 0);
            return data;
          },
        });
      },
    };
    window.fetch = interceptor.fetch;
    return {
      accepted() { return accepted; },
      aborted() { return signal?.aborted; },
      processed() { return processed; },
      release,
      restore() { window.fetch = fetch; release(); },
    };
  }, { method, path });
}

/** Release a decoded upload receipt while the closed dialog is still mounted. */
export async function dismissDuringUpload(
  page: Page, title: string, submit: string, abortUpload = true, via: "button" | "Escape" = "button",
) {
  const modal = page.locator(`dialog[aria-label="${title}"]`);
  const nodeCount = page.locator(".wb-summary .node-count");
  const initial = await nodeCount.innerText();
  const writes: string[] = [];
  function observe(request: Request) {
    const path = new URL(request.url()).pathname;
    if ((request.method() === "PUT" && path.endsWith("/document")) ||
        (request.method() === "POST" && path.endsWith("/candidates"))) writes.push(path);
  }
  const style = await page.addStyleTag({ content: ":root { --motion-exit: 30s !important }" });
  const receipt = await holdJsonResponse(page, "POST", "/api/assets");
  page.on("request", observe);
  try {
    await modal.getByRole("button", { name: submit, exact: true }).click();
    await expect.poll(() => receipt.evaluate(gate => gate.accepted()), { timeout: 15000 }).toBe(true);
    if (via === "Escape") await page.keyboard.press("Escape");
    else await modal.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(modal).not.toHaveAttribute("open", "");
    await expect(modal).toHaveCount(1);
    const aborted = await receipt.evaluate(gate => gate.aborted());
    await receipt.evaluate(gate => gate.release());
    await expect.poll(() => receipt.evaluate(gate => gate.processed())).toBe(true);
    await expect(nodeCount).toHaveText(initial);
    assert.deepEqual(writes, []);
    if (abortUpload) assert.equal(aborted, true);
    await expect(modal).toHaveCount(1);
    await page.keyboard.press("Shift");
    await expect(modal).toHaveCount(0);
  } finally {
    page.off("request", observe);
    await receipt.evaluate(gate => gate.restore());
    await receipt.dispose();
    await style.evaluate(node => node.parentNode?.removeChild(node));
  }
}
