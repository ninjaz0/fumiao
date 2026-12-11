import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium, expect } from "@playwright/test";
import type { Job, StudioState } from "../../apps/web/studio/state.js";

// A job's detail pages with 上一个/下一个: each page swaps the prompt and its
// details in place (they once stacked up, one more per page). 再次生成 on a
// priced model asks in the app's own dialog, naming the job: Cancel or Escape
// submits nothing and hands focus back; the action submits once, at the quoted
// price. A quote that arrives after the person has paged on and opened
// something else asks nothing and submits nothing.

const harness = spawn(process.execPath, ["--import", "tsx", "tests/integration/smoke-studio-nest.ts", "--serve"], {
  stdio: ["ignore", "pipe", "pipe"],
});
const exited = once(harness, "exit");
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const [, origin, user, password] = await new Promise<RegExpMatchArray>((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`Studio harness startup timed out\n${output}`)), 180_000);
    const collect = (chunk: Buffer) => {
      output += chunk.toString();
      const match = output.match(/Isolated Studio (http:\/\/[^\s]+)\/studio\nSynthetic login ([^\s]+) \/ ([^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match); }
    };
    harness.stdout.on("data", collect);
    harness.stderr.on("data", collect);
    harness.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Studio harness exited: ${code}\n${output}`)); });
  });
  browser = await chromium.launch();
  const login = await browser.newPage({ baseURL: origin });
  await login.goto("/studio");
  await login.locator('[name="user"]').fill(user);
  await login.locator('[name="pw"]').fill(password);
  await login.locator('.auth-form [type="submit"]').click();
  await expect(login.locator(".shell")).toBeVisible();
  const storageState = await login.context().storageState();
  await login.close();

  const context = await browser.newContext({
    baseURL: origin,
    storageState,
    reducedMotion: "reduce",
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  try {
    const model = "MiniMax H3";
    const ids = [987654321, 987654320, 987654319];
    const quote = { price_revision: 7, route_revision: "route-r1", price_revision_id: "price-p1", max_charge: "12" };
    const submitted: Record<string, unknown>[] = [];
    // Job B shows one reference picture, so its detail has a preview to open.
    const reference = "0123456789abcdef0123456789abcdef";
    const pixel = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      "base64",
    );
    let quoteHeld: Promise<void> | undefined;
    await page.route("**/api/state", async (route) => {
      const response = await route.fetch();
      const state: StudioState = await response.json();
      const created = Math.floor(Date.now() / 1000);
      const jobs: Job[] = ids.map((id, index) => ({
        id,
        owner: state.me.id,
        author: state.me.name,
        kind: "video",
        model,
        prompt: `提示词 ${"ABC"[index]}`,
        status: "done",
        refs: index === 1 ? [reference] : [],
        seconds: 5,
        created: created - index,
        ratio: "16:9",
        quality: 480,
      }));
      await route.fulfill({
        response,
        json: {
          ...state,
          model_access: { ...state.model_access, [model]: true },
          pricing: { ...state.pricing, published: [{ model, price: { kind: "video", unit: "1" } }] },
          jobs: [...jobs, ...state.jobs],
          assets: [
            { id: reference, owner: state.me.id, kind: "ref", mime: "image/png", name: "参考.png", w: 64, h: 64, created: created - 3600 },
            ...state.assets,
          ],
        },
      });
    });
    await page.route("**/api/estimate", async (route) => {
      await quoteHeld;
      await route.fulfill({ json: quote });
    });
    await page.route(
      (url) => url.pathname === `/media/${reference}`,
      (route) => route.fulfill({ contentType: "image/png", body: pixel }),
    );
    await page.route("**/api/jobs", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      submitted.push(route.request().postDataJSON());
      await route.fulfill({ json: { id: ids[0] + 1 } });
    });

    await page.goto("/studio");
    await page.locator('nav [data-nav="library"]').click();
    await page.getByRole("tab", { name: "视频", exact: true }).click();
    await page.getByRole("button", { name: `预览视频 #${ids[0]}` }).click();
    const prompts = page.locator(".detail-copy .prompt-text");
    const details = page.locator(".detail-copy details");
    for (const [act, prompt] of [
      [null, "提示词 A"],
      ["next", "提示词 B"],
      ["next", "提示词 C"],
      ["previous", "提示词 B"],
    ] as const) {
      if (act) await page.locator(`[data-act="${act}"]`).click();
      await expect(prompts).toHaveCount(1);
      await expect(prompts).toHaveText(prompt);
      await expect(details).toHaveCount(1);
    }
    console.log("Paging a job detail swaps its prompt and details in place");

    // Regenerate A, then page to B and open its reference before A's quote
    // comes back: the late quote must leave B's preview where it is.
    const dialog = page.locator("#modal");
    let releaseQuote!: () => void;
    quoteHeld = new Promise((resolve) => (releaseQuote = resolve));
    await page.locator('[data-act="previous"]').click();
    await expect(prompts).toHaveText("提示词 A");
    const quoteAsked = page.waitForRequest("**/api/estimate");
    await page.locator(`[data-act="again"][data-id="${ids[0]}"]`).click();
    await quoteAsked;
    await expect(page.locator('[data-act="again"]')).toHaveAccessibleName("正在获取报价…");
    await page.locator('[data-act="next"]').click();
    await expect(prompts).toHaveText("提示词 B");
    const referenceButton = page.getByRole("button", { name: "预览参考素材1", exact: true });
    await referenceButton.click();
    const preview = page.getByRole("dialog", { name: "图片预览" });
    await expect(preview).toBeVisible();
    const quoteAnswered = page.waitForResponse("**/api/estimate");
    quoteHeld = undefined;
    releaseQuote();
    await quoteAnswered;
    // A late quote acts as soon as it lands; give it time to show anything.
    await page.waitForTimeout(500);
    await expect(preview).toBeVisible();
    await expect(dialog.locator("#modal-heading")).toHaveCount(0);
    assert.equal(submitted.length, 0, "A late quote must not submit anything");
    await page.keyboard.press("Escape");
    await expect(dialog).not.toHaveAttribute("open", "");
    await expect(referenceButton).toBeFocused();
    console.log("A quote for a job the person has left asks nothing and leaves the open preview alone");

    const again = page.locator(`[data-act="again"][data-id="${ids[1]}"]`);
    const action = dialog.locator("#confirm");
    for (const leave of ["取消", "Escape"]) {
      await again.click();
      await expect(dialog.locator("#modal-heading")).toHaveText(`重新生成视频 #${ids[1]}？`);
      await expect(dialog.getByText("最高使用 12 积分。")).toBeVisible();
      await expect(action).toHaveAccessibleName("重新生成");
      if (leave === "Escape") await page.keyboard.press("Escape");
      else await dialog.getByRole("button", { name: "取消", exact: true }).click();
      await expect(dialog).not.toHaveAttribute("open", "");
      await expect(again).toBeFocused();
    }
    assert.equal(submitted.length, 0, "Cancel and Escape must not submit");
    await again.click();
    await action.click();
    await expect(page.getByText(/已加入生成队列/)).toBeVisible();
    assert.equal(submitted.length, 1, "The action must submit exactly once");
    assert.equal(submitted[0].parent, ids[1], "The retry must name the job it repeats");
    assert.equal(submitted[0].max_charge, quote.max_charge, "The retry must carry the quoted price");
    console.log("再次生成 asks in the app's dialog, naming the job; Cancel and Escape submit nothing; the action submits once at the quoted price");
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await context.close();
  }
} finally {
  await browser?.close();
  harness.kill("SIGTERM");
  await exited;
}
