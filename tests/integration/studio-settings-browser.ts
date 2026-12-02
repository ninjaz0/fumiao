import assert from "node:assert/strict";
import { expect, type Page } from "@playwright/test";

export function tab(page: Page, name: string) {
  return page.locator(`.settings-navigation [data-value="${name}"]`);
}
export async function setTab(page: Page, name: string) {
  const drawerClose = page.getByRole("button", { name: "关闭插件设置" });
  if (await drawerClose.isVisible()) await drawerClose.click();
  const toggle = page.locator(".ledger-navigation-toggle");
  if (await toggle.isVisible() && await toggle.getAttribute("aria-expanded") === "false")
    await toggle.click();
  return tab(page, name).click();
}
export async function settings(page: Page) {
  await page.locator(".account").click();
  await page.locator('#popover [data-nav="settings"]').click();
  await expect(page.locator(".settings-title h1")).toHaveText("设置");
  await expect(page.locator("#popover")).toBeHidden();
}

export async function checkTokenRevocation(page: Page) {
  await setTab(page, "apiTokens");
  const name = page.getByRole("textbox", { name: "名称", exact: true });
  const issue = page.getByRole("button", { name: "生成 Scoped API Token" });
  const copy = page.getByRole("button", { name: "复制 Token", exact: true });
  const first = "撤销验收 A";
  const second = "撤销验收 B";
  const row = (label: string) => page.locator('.ledger-card div[tabindex="-1"]').filter({ hasText: label });
  for (const label of [first, second]) {
    await name.fill(label);
    await issue.click();
    await expect(row(label)).toBeVisible();
    await expect(copy).toBeVisible();
  }
  const revoke = (label: string) => row(label).getByRole("button", { name: /^吊销 / });
  const confirm = (label: string) => row(label).getByRole("button", { name: "确认吊销", exact: true });
  await revoke(first).click();
  await expect(row(first).getByRole("button", { name: "取消" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(revoke(first)).toBeFocused();

  const endpoint = /\/api\/tokens\/[^/?]+(?:\?.*)?$/;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(endpoint, async (route) => {
    if (route.request().method() === "DELETE") await held;
    await route.continue();
  });
  try {
    await revoke(first).click();
    await confirm(first).click();
    await expect(row(first).getByRole("button", { name: "正在吊销…" })).toBeVisible();
    await name.fill("继续输入的新名称");
    release();
    await expect(row(first)).toContainText("已吊销");
    await expect(name).toBeFocused();
    await expect(copy).toBeVisible();
  } finally {
    release();
    await page.unroute(endpoint);
  }
  await revoke(second).click();
  await confirm(second).click();
  await expect(row(second)).toContainText("已吊销");
  await expect(row(second)).toBeFocused();
  await expect(copy).toBeHidden();
  await expect(page.locator(".ledger-card pre")).toContainText("<YOUR_FMK_TOKEN>");
}

export async function open(
  page: Page,
  path: string,
  react: boolean,
  workspace?: number,
) {
  const url = new URL(
    path,
    page.url().startsWith("http") ? page.url() : "http://local.invalid",
  );
  if (workspace) url.searchParams.set("workspace", String(workspace));
  const response = await page.goto(url.pathname + url.search);
  assert.equal(response?.status(), 200);
  const html = await response!.text();
  assert.equal(html.includes("/_next/static/"), react);
  assert.equal(/<script[^>]+src="\/static\/studio\.js/.test(html), !react);
  await expect(page.locator(".shell")).toBeVisible();
  await assertStudio(page, react);
}

export async function assertStudio(
  page: Page,
  react: boolean,
  explicitMode: "react" | null = null,
) {
  assert.equal(new URL(page.url()).searchParams.get("studio_ui"), explicitMode);
  const scripts = await page.evaluate(() =>
    [
      ...Array.from(document.scripts, ({ src }) => src).filter(Boolean),
      ...performance.getEntriesByType("resource").map(({ name }) => name),
    ].map((url) => new URL(url).pathname),
  );
  assert.equal(
    scripts.some((path) => path.startsWith("/_next/static/")),
    react,
  );
  assert.equal(scripts.includes("/static/studio.js"), !react);
  if (react)
    for (const script of ["flowpicker.js", "chat.js", "theme.js"])
      assert.ok(!scripts.includes("/static/" + script), script);
}
export async function request(
  page: Page,
  path: string,
  method: string,
  act: () => Promise<unknown>,
) {
  const [result] = await Promise.all([
    page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname + url.search === path && response.request().method() === method;
    }),
    act(),
  ]);
  assert.equal(result.headers()["x-fumiao-web"], "next");
  return result;
}
