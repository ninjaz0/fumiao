import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium, expect, type Locator } from "@playwright/test";
import type { Job, StudioState } from "../../apps/web/studio/state.js";

// How Studio's main column moves (motion.css, Views). On a wide screen a job
// detail slides in from the right and 返回 slides the library back from the
// left; a tab switch after that fades only the grid, never the library header
// around it again. On a phone a detail fades where it stands.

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

  const id = 987654321;
  const animation = (locator: Locator) =>
    locator.evaluate((element) => getComputedStyle(element).animationName);
  for (const phone of [false, true]) {
    const context = await browser.newContext({
      baseURL: origin,
      storageState,
      reducedMotion: "no-preference",
      ...(phone
        ? { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true }
        : { viewport: { width: 1280, height: 900 } }),
    });
    const page = await context.newPage();
    try {
      await page.route("**/api/state", async (route) => {
        const response = await route.fetch();
        const state: StudioState = await response.json();
        const job: Job = {
          id,
          owner: state.me.id,
          author: state.me.name,
          kind: "video",
          model: "MiniMax H3",
          prompt: "一段视频",
          status: "done",
          refs: [],
          seconds: 5,
          created: Math.floor(Date.now() / 1000),
          ratio: "16:9",
          quality: 480,
        };
        await route.fulfill({ response, json: { ...state, jobs: [job, ...state.jobs] } });
      });
      await page.goto("/studio");
      const view = page.locator("#view");
      // The fixed stylesheet used to win the cascade with 100ms linear feedback.
      const composer = page.locator("#home-composer .composer");
      await expect(composer).toBeVisible();
      await expect(composer).toHaveCSS("transition-duration", "0.12s, 0.12s, 0.12s");
      await expect(composer).toHaveCSS("transition-property", "border-color, background-color, box-shadow");
      await expect(composer).toHaveCSS("transition-timing-function",
        Array(3).fill("cubic-bezier(0.2, 0.75, 0.25, 1)").join(", "));
      await page.locator(phone ? '.mobile-tabbar [data-tab="library"]' : 'nav [data-nav="library"]').click();
      await page.getByRole("tab", { name: "视频", exact: true }).click();
      await page.getByRole("button", { name: `预览视频 #${id}` }).click();
      await expect(view).toHaveAttribute("data-motion", "forward");
      const detail = page.locator("#view > .detail-view");
      if (phone) {
        assert.equal(await animation(detail), "fm-fade", "On a phone a detail fades in place");
        console.log("On a phone a job detail fades in where it stands");
        continue;
      }
      assert.equal(await animation(detail), "fm-reveal", "A wide detail slides in");

      await detail.getByRole("button", { name: "返回" }).first().click();
      await expect(view).toHaveAttribute("data-motion", "back");
      const library = page.locator("#view > .assets-view");
      assert.equal(await animation(library), "fm-reveal", "返回 slides the library back");
      await page.getByRole("tab", { name: "图片", exact: true }).click();
      await expect(view).toHaveAttribute("data-motion", "swap");
      assert.equal(await animation(library), "none", "A tab switch must not restart the library around the grid");
      assert.equal(await animation(page.locator("#library-grid")), "fm-fade", "A tab switch fades the grid");
      console.log("On a wide screen 返回 slides the library back, and the next tab switch fades only the grid");
    } finally {
      await page.unrouteAll({ behavior: "wait" });
      await context.close();
    }
  }
} finally {
  await browser?.close();
  harness.kill("SIGTERM");
  await exited;
}
