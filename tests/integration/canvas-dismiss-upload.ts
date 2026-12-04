import assert from "node:assert/strict";
import { expect, type Page, type Request, type Route } from "@playwright/test";

/** Deliver an accepted upload during the exit, before any subsequent input can finish it. */
export async function dismissDuringUpload(page: Page, title: string, submit: string) {
  const modal = page.locator(`dialog[aria-label="${title}"]`);
  const nodes = page.locator(".react-flow__node");
  const initial = await nodes.count();
  const writes: string[] = [];
  function observe(request: Request) {
    const path = new URL(request.url()).pathname;
    if ((request.method() === "PUT" && path.endsWith("/document")) ||
        (request.method() === "POST" && path.endsWith("/candidates"))) writes.push(path);
  }
  const style = await page.addStyleTag({ content: ":root { --motion-exit: 5s !important }" });
  const uploads = "**/api/assets*";
  let accepted = false, delivered = false, release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  async function holdReceipt(route: Route) {
    if (route.request().method() !== "POST") return route.fallback();
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    accepted = true;
    await hold;
    await route.fulfill({ response });
    delivered = true;
  }
  await page.route(uploads, holdReceipt);
  page.on("request", observe);
  try {
    await modal.getByRole("button", { name: submit, exact: true }).click();
    await expect.poll(() => accepted, { timeout: 15000 }).toBe(true);
    await modal.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(modal).not.toHaveAttribute("open", "");
    release();
    await expect.poll(() => delivered).toBe(true);
    await page.evaluate(() => new Promise<void>(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    await expect(modal).toHaveCount(1);
    await expect(nodes).toHaveCount(initial);
    await page.keyboard.press("Shift");
    await expect(modal).toHaveCount(0);
    assert.deepEqual(writes, []);
  } finally {
    release();
    page.off("request", observe);
    await page.unroute(uploads, holdReceipt);
    await style.evaluate(node => node.parentNode?.removeChild(node));
  }
}
