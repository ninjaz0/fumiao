import assert from "node:assert/strict";
import { expect, type Page, type Request } from "@playwright/test";

/** Release a decoded upload receipt while the closed dialog is still mounted. */
export async function dismissDuringUpload(page: Page, title: string, submit: string, abortUpload = true) {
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
  const receipt = await page.evaluateHandle(() => {
    const fetch = window.fetch;
    let accepted = false, processed = false, release!: () => void;
    let signal: AbortSignal | null | undefined;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const interceptor = {
      async fetch(input: RequestInfo | URL, init?: RequestInit) {
        const response = await fetch(input, init);
        if (accepted || init?.method !== "POST" || new URL(response.url).pathname !== "/api/assets" || !response.ok)
          return response;
        signal = init.signal;
        const read = response.json.bind(response);
        return Object.assign(response, {
          async json() {
            const data: unknown = await read();
            accepted = true;
            await hold;
            // The upload caller resumes in this microtask queue, before the timer.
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
  });
  page.on("request", observe);
  try {
    await modal.getByRole("button", { name: submit, exact: true }).click();
    await expect.poll(() => receipt.evaluate(gate => gate.accepted()), { timeout: 15000 }).toBe(true);
    await modal.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(modal).not.toHaveAttribute("open", "");
    await expect(modal).toHaveCount(1);
    if (abortUpload) assert.equal(await receipt.evaluate(gate => gate.aborted()), true);
    await receipt.evaluate(gate => gate.release());
    await expect.poll(() => receipt.evaluate(gate => gate.processed())).toBe(true);
    await expect(modal).toHaveCount(1);
    await expect(nodeCount).toHaveText(initial);
    assert.deepEqual(writes, []);
    await page.keyboard.press("Shift");
    await expect(modal).toHaveCount(0);
  } finally {
    page.off("request", observe);
    await receipt.evaluate(gate => gate.restore());
    await receipt.dispose();
    await style.evaluate(node => node.parentNode?.removeChild(node));
  }
}
