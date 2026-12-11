import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium, expect } from "@playwright/test";
import type { Asset, StudioState } from "../../apps/web/studio/state.js";

const harness = spawn(process.execPath, ["--import", "tsx", "tests/integration/smoke-studio-nest.ts", "--serve"], {
  env: process.env, stdio: ["ignore", "pipe", "pipe"],
});
const stopped = once(harness, "exit");
const bootstrap = /Isolated Studio (http:\/\/[^\s]+)\/studio\nSynthetic login ([^\s]+) \/ ([^\s]+)/;
let output = "";
const startupOutput = () => output.replace(/^Synthetic login .+$/gm, "Synthetic login [redacted]");
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const [, origin, user, password] = await new Promise<RegExpMatchArray>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Synthetic Studio startup timed out\n${startupOutput()}`)), 180_000);
    function collect(chunk: Buffer) {
      output += chunk.toString();
      const found = output.match(bootstrap);
      if (!found) return;
      clearTimeout(timer);
      resolve(found);
    }
    harness.stdout.on("data", collect);
    harness.stderr.on("data", collect);
    harness.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Synthetic Studio exited before startup (${code})\n${startupOutput()}`));
    });
  });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ baseURL: origin, viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.goto("/studio");
  await page.locator('[name="user"]').fill(user);
  await page.locator('[name="pw"]').fill(password);
  await page.locator('.auth-form [type="submit"]').click();
  await expect(page.locator(".shell")).toBeVisible();
  const response = await context.request.get("/api/state");
  assert.ok(response.ok());
  const initial = await response.json() as StudioState;
  const key = (i: number) => `fixture-selection-${i}`;
  let hideFirst = false;
  let deleteFirst = false;
  let favorites: string[] = [];
  const fixture = (): Asset[] =>
    Array.from({ length: 201 }, (_, i): Asset => ({
      id: key(i), owner: initial.me.id, kind: i === 0 && hideFirst ? "ref_audio" : "ref", w: 32, h: 32,
      name: `Selection fixture ${i}`, created: 301 - i,
    })).filter(asset => !deleteFirst || asset.id !== key(0));
  await page.route("**/api/state*", route => route.fulfill({
    json: { ...initial, jobs: [], favorites, assets: fixture() },
  }));
  await page.reload();
  await page.locator('nav [data-nav="library"]').click();
  await page.getByRole("tab", { name: "图片", exact: true }).click();
  await page.locator('[data-act="start-select"]').click();
  const first = page.locator(`[data-act="select-asset"][data-key="asset:${key(0)}"]`);
  await page.locator(`[data-act="image-detail"][data-key="${key(0)}"]`).click();
  const toggle = page.getByRole("checkbox", { name: "全选当前分类" });
  const count = page.locator(".bulk-toolbar .selection-count");
  const note = page.locator(".bulk-toolbar .selection-scope-note");
  await expect(toggle).toHaveAttribute("aria-checked", "mixed");
  await expect(count).toHaveText("已选择 1 项内容");

  // Simulate a state refresh hiding a still-valid selection from this category.
  hideFirst = true;
  await expect(first).toHaveCount(0, { timeout: 20_000 });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(count).toHaveText("已选择 1 项内容");
  await expect(note).toHaveText("其中 1 项不在当前视图");
  await toggle.click();
  await expect(count).toHaveText("已选择 200 项内容");
  await expect(note).toHaveText("其中 1 项不在当前视图");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(count).toHaveText("已选择 1 项内容");
  await expect(note).toHaveText("其中 1 项不在当前视图");
  await page.locator('[data-act="batch-delete"]').click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("其中 1 项不在当前视图");
  await expect(dialog.getByRole("button", { name: "取消" })).toBeFocused();
  await page.keyboard.press("Escape");
  await page.locator('[data-act="cancel-select"]').click();
  await expect(toggle).toHaveCount(0);

  hideFirst = false;
  favorites = fixture().map(asset => `asset:${asset.id}`);
  await page.goto("/studio?page=library");
  await page.getByRole("tab", { name: "收藏夹" }).click();
  await page.locator('[data-act="start-select"]').click();
  await toggle.click();
  await expect(count).toHaveText("已选择 200 项内容");
  favorites = favorites.filter(id => id !== `asset:${key(0)}`);
  await expect(first).toHaveCount(0, { timeout: 20_000 });
  await expect(note).toHaveText("其中 1 项不在当前视图");
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(count).toHaveText("已选择 1 项内容");
  await expect(note).toHaveText("其中 1 项不在当前视图");
  deleteFirst = true;
  await expect(count).toHaveText("已选择 0 项内容", { timeout: 20_000 });
  await expect(note).toBeHidden();
  await expect(page.locator('[data-act="batch-delete"]')).toBeDisabled();

  deleteFirst = false;
  favorites = fixture().map(asset => `asset:${asset.id}`);
  await page.goto("/studio?page=library");
  await page.getByRole("tab", { name: "收藏夹" }).click();
  await page.locator('[data-act="start-select"]').click();
  const card = (i: number) => page.locator(`[data-act="image-detail"][data-key="${key(i)}"]`);
  const selectSecond = card(1);
  const unstar = page.locator('[data-act="batch-favorite"]');
  async function failUnstarAfter(editSelection: () => Promise<void>) {
    let release!: () => void;
    const delayed = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/favorites", async route => {
      await delayed;
      await route.fulfill({ status: 503, json: { detail: "收藏暂存失败" } });
    }, { times: 1 });
    try {
      await Promise.all([page.waitForRequest("**/api/favorites"), unstar.click()]);
      await expect(selectSecond).toHaveCount(0);
      await expect(count).toHaveText("已选择 0 项内容");
      await expect(note).toBeHidden();
      await editSelection();
    } finally {
      release();
    }
    await expect(selectSecond).toBeVisible();
  }
  await selectSecond.click();
  await failUnstarAfter(async () => {
    await card(2).click();
    await expect(card(2)).toHaveAttribute("aria-pressed", "true");
    await expect(count).toHaveText("已选择 1 项内容");
  });
  await expect(selectSecond).toHaveAttribute("aria-pressed", "true");
  await expect(card(2)).toHaveAttribute("aria-pressed", "true");
  await expect(count).toHaveText("已选择 2 项内容");
  await card(2).click();
  await failUnstarAfter(async () => {
    await toggle.click();
    await expect(count).toHaveText("已选择 199 项内容");
    await expect(toggle).toBeChecked();
    await card(200).click();
    await expect(card(200)).toHaveAttribute("aria-pressed", "false");
  });
  await expect(selectSecond).toHaveAttribute("aria-pressed", "true");
  await expect(card(2)).toHaveAttribute("aria-pressed", "true");
  await expect(count).toHaveText("已选择 200 项内容");
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(count).toHaveText("已选择 0 项内容");
  console.log("A failed unstar restores the selected asset, preserves later clicks, and reserves its place under the 200-item cap");
  await selectSecond.click();
  await page.route("**/api/favorites", async route => {
    assert.deepEqual(route.request().postDataJSON(), { keys: [`asset:${key(1)}`], favorite: false });
    favorites = favorites.filter(id => id !== `asset:${key(1)}`);
    await route.fulfill({ json: { favorites } });
  }, { times: 1 });
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith("/api/favorites") && response.ok()),
    unstar.click(),
  ]);
  await expect(selectSecond).toHaveCount(0);
  await expect(count).toHaveText("已选择 0 项内容");
  favorites.push(`asset:${key(1)}`);
  await expect(selectSecond).toHaveAttribute("aria-pressed", "false", { timeout: 20_000 });
  await expect(note).toBeHidden();
  console.log("Studio bulk selection preserves hidden choices and reverses its capped visible selection");
} finally {
  await browser?.close();
  harness.kill("SIGTERM");
  await stopped;
}
