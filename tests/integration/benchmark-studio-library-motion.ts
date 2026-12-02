import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, webkit, type Page } from "@playwright/test";
import type { Job, StudioState } from "../../apps/web/studio/state.js";

// Run with a local Studio fixture JSON and an optional --webkit. The fixture
// contains a signed-in test user's credentials. No jobs or files are created.
const [fixture, engineOption] = process.argv.slice(2);
assert.ok(fixture, "Pass the local Studio fixture JSON produced by FUMIAO_APPLE_FIXTURE.");
assert.ok(!engineOption || engineOption === "--webkit");
const { origin, username, password } = JSON.parse(await readFile(fixture, "utf8"));
assert.equal(new URL(origin).hostname, "127.0.0.1");
const engine = engineOption ? webkit : chromium;
const cardCount = 360;

function libraryJobs(state: StudioState, kind: "image" | "video"): Job[] {
  const video = state.jobs.find((job) => job.kind === "video" && job.status === "done" && job.result);
  const image = state.assets.find((asset) => !asset.kind || asset.kind === "ref");
  const result = kind === "video" ? video?.result : image?.id;
  assert.ok(result, "The fixture needs an uploaded image and one completed test video.");
  return Array.from({ length: cardCount }, (_, index) => {
    const elapsed = 17 + index % 7;
    return {
      id: 50_000 + index, author: "验收", owner: state.me.id, kind,
      model: kind === "video" ? video!.model : state.images.default_model,
      prompt: "镜头 " + (index + 1), status: "done", result, results: [result],
      result_mime: kind === "video" ? "video/mp4" : "image/png",
      refs: [], seconds: 8, created: 1_700_000_000 - index * 10, ratio: "16:9", quality: 720,
      timing: kind === "video" && index % 4 !== 0
        ? { source: "measured", elapsed, total: elapsed, queue: 0, attempt: 1 }
        : undefined,
    };
  });
}

async function measure(page: Page, phone: boolean) {
  const samples = await page.evaluate(async (isPhone) => {
    const controls = {
      nextFrame() { return new Promise<number>((resolve) => requestAnimationFrame(resolve)); },
      toggle() {
        const closed = document.querySelector(".shell")!.classList.contains("collapsed");
        const selector = isPhone
          ? (closed ? ".mobile-menu-button" : ".rail-backdrop")
          : (closed ? ".expand-button" : ".collapse-button");
        const button = document.querySelector<HTMLButtonElement>(selector);
        if (!button) throw new Error("Missing navigation control " + selector);
        button.click();
      },
    };
    const frames: number[] = [];
    const firstFrames: number[] = [];
    const states = new Set<string>();
    for (let run = 0; run < 6; run++) {
      const start = await controls.nextFrame();
      let last = start;
      let reversed = false;
      controls.toggle();
      while (last - start < 330) {
        const now = await controls.nextFrame();
        if (last === start) firstFrames.push(now - last);
        frames.push(now - last);
        last = now;
        if (run % 3 === 2 && !reversed && now - start >= 64) {
          reversed = true;
          controls.toggle();
        }
      }
      states.add(document.querySelector(".shell")!.className);
    }
    const startY = scrollY;
    const distance = Math.min(innerHeight * 4, document.documentElement.scrollHeight - innerHeight - startY);
    if (distance < innerHeight) throw new Error("The long library did not fill the scroll area.");
    const scrollFrames: number[] = [];
    const start = await controls.nextFrame();
    let last = start;
    while (last - start < 1000) {
      const now = await controls.nextFrame();
      scrollFrames.push(now - last);
      last = now;
      window.scrollTo({ top: startY + distance * Math.min(1, (now - start) / 1000), behavior: "instant" });
    }
    const scrolledPx = Math.round(scrollY - startY);
    window.scrollTo({ top: startY, behavior: "instant" });
    return {
      frames, firstFrames, scrollFrames, scrolledPx, states: states.size,
      renderedCards: document.querySelectorAll("#library-grid [data-job]").length,
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  }, phone);
  const { frames, scrollFrames, firstFrames, ...layout } = samples;
  function percentile(values: number[], p: number) {
    const sorted = [...values].sort((a, b) => a - b);
    return Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(1));
  }
  return {
    ...layout, samples: frames.length, p50Ms: percentile(frames, .5), p95Ms: percentile(frames, .95),
    longestMs: percentile(frames, 1), firstFramesMs: firstFrames.map((v) => Number(v.toFixed(1))),
    over25Ms: frames.filter((duration) => duration > 25).length,
    scrollP95Ms: percentile(scrollFrames, .95), scrollLongestMs: percentile(scrollFrames, 1),
  };
}

const cases = [
  { width: 1440, height: 900, theme: "light", motion: "no-preference", slowdown: 1 },
  { width: 820, height: 768, theme: "dark", motion: "no-preference", slowdown: 1 },
  { width: 390, height: 844, theme: "dark", motion: "no-preference", slowdown: 1 },
  { width: 390, height: 844, theme: "light", motion: "reduce", slowdown: 1 },
  { width: 1440, height: 900, theme: "light", motion: "no-preference", slowdown: 4 },
] as const;
const browser = await engine.launch();
try {
  const login = await browser.newPage({ baseURL: origin });
  await login.goto("/studio");
  await login.locator("[name=user]").fill(username);
  await login.locator("[name=pw]").fill(password);
  await login.locator(".auth-form [type=submit]").click();
  await login.locator(".shell").waitFor();
  const seed = await (await login.request.get("/api/state")).json() as StudioState;
  const storageState = await login.context().storageState();
  await login.close();

  for (const kind of ["image", "video"] as const) {
    const jobs = libraryJobs(seed, kind);
    for (const view of cases) {
      if (engine === webkit && view.slowdown !== 1) continue;
      const phone = view.width < 761;
      const context = await browser.newContext({
        baseURL: origin, storageState, viewport: { width: view.width, height: view.height },
        colorScheme: view.theme, reducedMotion: view.motion,
        isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 3 : 1,
      });
      try {
        const page = await context.newPage();
        await page.route("**/api/state*", async (route) => {
          const response = await route.fetch();
          const state = await response.json() as StudioState;
          assert.ok(state.me);
          await route.fulfill({ response, json: { ...state, jobs } });
        });
        await page.goto("/studio");
        await page.locator(phone ? '[data-tab="library"]' : 'nav [data-nav="library"]').click();
        await page.locator('.assets-view [data-tab="' + (kind === "image" ? "images" : "videos") + '"]').click();
        await page.locator("#library-grid [data-job]").first().waitFor();
        if (view.slowdown > 1) {
          const cdp = await context.newCDPSession(page);
          await cdp.send("Emulation.setCPUThrottlingRate", { rate: view.slowdown });
        }
        await page.waitForTimeout(350);
        const result = await measure(page, phone);
        assert.equal(result.states, 2);
        assert.equal(result.overflow, false);
        assert.ok(result.scrolledPx > view.height);
        console.log(JSON.stringify({ engine: engine.name(), kind, suppliedCards: cardCount, ...view, ...result }));
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
