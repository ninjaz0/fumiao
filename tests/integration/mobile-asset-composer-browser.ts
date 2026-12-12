import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { chromium, expect, type Locator, type Page } from "@playwright/test";

const evidence = process.env.MOBILE_ASSET_COMPOSER_EVIDENCE;
const longDraft = "镜头缓慢向前移动，保留参考视频的色彩与构图。\n".repeat(24).trimEnd();
const fixture = execFileSync("ffmpeg", [
  "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=blue:s=320x240:r=24:d=4",
  "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1",
]);
const harness = spawn(process.execPath, ["--import", "tsx", "tests/integration/smoke-studio-nest.ts", "--serve"], {
  env: process.env, stdio: ["ignore", "pipe", "pipe"],
});
const exited = once(harness, "exit");
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

async function checkTaps(page: Page, preview: Locator, description: string) {
  const failures: string[] = [];
  for (const corner of ["center", "top left", "top right", "bottom left", "bottom right"]) {
    await page.evaluate(() => scrollTo(0, 0));
    await page.mouse.move(2, 2);
    const point = await preview.evaluate((button, corner) => {
      const { left, right, top, bottom } = button.getBoundingClientRect();
      const x = Math.round(corner.endsWith("left") ? left + 16 : corner.endsWith("right") ? right - 16 : (left + right) / 2);
      // The card's separate quick actions occupy the top 36px.
      const y = Math.round(corner.startsWith("top") ? top + 40 : corner.startsWith("bottom") ? bottom - 16 : (top + bottom) / 2);
      const hit = document.elementFromPoint(x, y);
      return { x, y, preview: button.contains(hit), hit: hit?.closest(".composer-dock") ? "composer" : hit?.tagName ?? "outside viewport" };
    }, corner);
    await page.touchscreen.tap(point.x, point.y);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const dialog = page.locator("#modal[open] .h3-media-preview video");
    if (point.preview) {
      await expect(dialog, `${description}: ${corner} tap should open the video`).toBeVisible();
    } else {
      failures.push(`${description}: ${corner} hit ${point.hit}, not the preview`);
    }
    if (await dialog.isVisible()) {
      await page.getByRole("button", { name: "关闭", exact: true }).tap();
      await expect(dialog).toBeHidden();
    } else if (await page.locator("#modal[open]").isVisible()) {
      await page.keyboard.press("Escape");
      await expect(page.locator("#modal[open]")).toBeHidden();
    }
    if (await page.locator("#popover.open").isVisible()) {
      await page.keyboard.press("Escape");
      await expect(page.locator("#popover")).toBeHidden();
    }
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  }
  if (!failures.length) console.log(`${description}: center and four corners hit the preview and open video`);
  return failures;
}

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
  if (evidence) await mkdir(evidence, { recursive: true });
  browser = await chromium.launch();
  const context = await browser.newContext({
    baseURL: origin, viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const screenshot = async (name: string) => {
    if (!evidence) return;
    await page.mouse.move(2, 2);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({ path: `${evidence}/${name}.png`, animations: "disabled" });
  };
  await page.goto("/studio");
  await page.locator('[name="user"]').fill(user);
  await page.locator('[name="pw"]').fill(password);
  await page.locator('.auth-form [type="submit"]').tap();
  await expect(page.getByRole("button", { name: "选择模型，当前MiniMax H3" })).toBeVisible();
  await expect(page.getByRole("button", { name: "选择参考模式" })).toHaveText("全能参考");
  const reference = page.locator(".composer-references .asset-video-cover img");
  // The collapsed dock opens into the full composer before adding a reference.
  await page.locator("#home-composer #prompt").tap();
  await expect(page.locator("#home-composer .composer-dock")).toHaveAttribute("data-expanded", "true");
  const referenceMode = page.getByRole("button", { name: "选择参考模式" });
  await referenceMode.tap();
  await page.getByRole("option", { name: "全能参考" }).tap();
  await expect(referenceMode).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "添加参考内容" }).tap();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "上传素材" }).tap();
  const creation = page.getByRole("button", { name: "创作类型" });
  const model = page.getByRole("button", { name: "选择模型，当前MiniMax H3" });
  let release!: () => void;
  const pendingUpload = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/h3/references?kind=video", async route => {
    await pendingUpload;
    await route.continue();
  }, { times: 1 });
  try {
    await (await chooser).setFiles({ name: "mobile-asset-preview.mp4", mimeType: "video/mp4", buffer: fixture });
    await expect(creation).toBeDisabled();
    await expect(model).toBeDisabled();
  } finally {
    release();
  }
  await expect(creation).toBeEnabled();
  await expect(model).toBeEnabled();
  await expect.poll(() => reference.evaluateAll((images: HTMLImageElement[]) => images[0]?.naturalWidth ?? 0), { timeout: 20_000 }).toBeGreaterThan(0);
  await expect(reference).toBeVisible();
  const posterSource = await reference.getAttribute("src");
  assert.ok(posterSource, "Uploaded video is attached to the draft");
  assert.match(posterSource, /\?variant=poster&delivery=direct$/, "Uploaded video uses a poster in the draft");
  await page.locator('.composer [data-act="reference"]').tap();
  await expect(page.locator("#popover .reference-row")).toBeVisible();
  await expect(page.getByRole("button", { name: /^前移/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  const preview = page.locator("#library-grid .asset-preview");
  const showAssets = async () => {
    await page.locator('.mobile-tabbar [data-tab="library"]').tap();
    await expect(page.getByRole("tab", { name: "视频", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(preview).toHaveCount(1);
    await expect(preview.locator("img")).toHaveAttribute("src", posterSource);
    await expect.poll(() => preview.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await expect(preview.locator("video")).toHaveCount(0);
    await page.evaluate(() => scrollTo(0, 0));
  };
  const home = page.locator('.mobile-tabbar [data-tab="home"]');
  const homePrompt = page.locator("#home-composer .prompt");
  const sizes = [{ width: 375, height: 667 }, { width: 320, height: 568 }, { width: 390, height: 844 }];
  const failures: string[] = [];
  for (const viewport of sizes) {
    const name = `${viewport.width}x${viewport.height}`;
    await page.setViewportSize(viewport);
    for (const [label, draft] of [["default", ""], ["long-draft", longDraft]]) {
      if (!(await homePrompt.isVisible())) await home.tap();
      await homePrompt.fill(draft);
      // Esc folds the dock back so the tab bar returns.
      await page.keyboard.press("Escape");
      await expect(page.locator("#home-composer .composer-dock")).toHaveAttribute("data-expanded", "false");
      await showAssets();
      await screenshot(`${name}-${label}`);
      failures.push(...await checkTaps(page, preview, `${name} ${label}`));
    }
  }
  assert.equal(failures.length, 0, `Unreachable asset preview points:\n${failures.join("\n")}`);

  for (const viewport of sizes) {
    const name = `${viewport.width}x${viewport.height}`;
    await page.setViewportSize(viewport);
    const dock = page.locator("#asset-composer .composer-dock");
    const prompt = page.locator("#asset-composer .prompt");
    const expand = async () => {
      await prompt.tap();
      await expect(dock).toHaveAttribute("data-expanded", "true");
    };
    const collapse = async () => {
      await page.keyboard.press("Escape");
      await expect(dock).toHaveAttribute("data-expanded", "false");
    };
    const checkDraft = async () => {
      await expect(prompt).toBeVisible();
      await expect.poll(() => prompt.innerText()).toBe(longDraft);
      await expect(reference).toHaveAttribute("src", posterSource);
    };
    await expand();
    await checkDraft();
    await collapse();
    // Collapsed: a single prompt line above the tab bar, cards stay tappable.
    assert.ok((await prompt.boundingBox())!.height <= 40, `${name}: collapsed prompt stays one line`);
    assert.deepEqual(await checkTaps(page, preview, `${name} collapsed`), []);
    await expand();
    await checkDraft();
    if (viewport.width === 375) {
      await expect(prompt).toBeFocused();
      await screenshot("375x667-expanded-draft");
    }
    await collapse();
    await page.evaluate(() => scrollTo(0, 0));
    await page.getByRole("button", { name: "多选", exact: true }).tap();
    await expect(dock).toBeHidden();
    const selected = page.getByRole("checkbox", { name: "选择参考素材", exact: true });
    await expect(selected).not.toBeChecked();
    await preview.tap();
    await expect(selected).toBeChecked();
    await expect(page.locator("#modal[open]")).toHaveCount(0);
    await preview.tap();
    await expect(selected).not.toBeChecked();
    await expect(page.locator("#modal[open]")).toHaveCount(0);
    await page.getByRole("button", { name: "取消选择", exact: true }).tap();
    await expect(dock).toBeVisible();
    console.log(`${name}: collapse/reopen preserves prompt and video reference; 多选 still selects the asset`);
  }

  const secondTab = await context.newPage();
  await secondTab.goto("/studio");
  await secondTab.locator('.mobile-tabbar [data-tab="library"]').tap();
  await secondTab.getByRole("tab", { name: "视频", exact: true }).tap();
  const empty = page.locator("#library-grid .empty-state");
  const star = '#library-grid [data-act="favorite"]';
  const video = page.getByRole("tab", { name: "视频", exact: true });
  const audio = page.getByRole("tab", { name: "语音", exact: true });
  const library = page.getByRole("tab", { name: "生成历史" });
  const favorites = page.getByRole("tab", { name: "收藏夹" });
  for (const saved of [true, false]) {
    await secondTab.locator(star).tap();
    await expect(secondTab.locator(star)).toHaveAttribute("aria-pressed", String(saved));
    await page.bringToFront();
    await expect(page.locator(star)).toHaveAttribute("aria-pressed", String(saved), { timeout: 18_000 });
    for (const scope of [favorites, library]) {
      await scope.tap();
      for (const kind of [audio, video]) {
        await kind.tap();
        const hasUpload = kind === video && (scope === library || saved);
        const label = `${scope === library ? "history" : "favorites"}, ${kind === video ? "video" : "audio"}, saved=${saved}`;
        await expect(preview, label).toHaveCount(hasUpload ? 1 : 0);
        await expect(empty, label).toHaveCount(hasUpload ? 0 : 1);
      }
    }
  }
  await secondTab.close();
  await context.close();
} finally {
  await browser?.close();
  harness.kill("SIGTERM");
  await exited;
}
