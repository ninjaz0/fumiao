import { expect, type Page } from "@playwright/test";
import sharp from "sharp";
import { request, setTab } from "./studio-settings-browser.js";

export async function verifyNotifications(
  page: Page,
  workspace: number,
  installed = false,
) {
  if (!installed) {
    await setTab(page, "plugins");
    await page
      .getByLabel("选择插件文件")
      .setInputFiles(
        "plugins/example-workspace-notices/example-workspace-notices.fmplugin.json",
      );
    await expect(page.getByText(/向当前工作区用户发送站内通知/)).toBeVisible();
    await page.getByRole("button", { name: "确认导入", exact: true }).click();
    const enabled = await request(
      page,
      "/api/admin/plugins/example-workspace-notices/state",
      "POST",
      () => page.getByRole("switch", { name: "生成与素材提醒开关" }).click(),
    );
    expect(enabled.ok()).toBe(true);
    await page.getByRole("button", { name: "关闭插件设置" }).click();
  }
  const png = await sharp({
    create: { width: 13, height: 9, channels: 3, background: "#537568" },
  })
    .png()
    .toBuffer();
  const result = await page.request.post("/api/assets", {
    headers: {
      Origin: new URL(page.url()).origin,
      "X-Workspace-Id": String(workspace),
      "Content-Type": "image/png",
    },
    data: png,
  });
  expect(result.status()).toBe(200);
  const asset = await result.json();
  await page
    .getByRole("button", { name: "通知（有未读）", exact: true })
    .click({ timeout: 20000 });
  const item = page.getByRole("listitem").filter({ hasText: asset.id });
  await expect(item.getByRole("heading", { name: "素材已就绪" })).toBeVisible();
  await expect(item.getByText("生成与素材提醒")).toBeVisible();
  await item.getByRole("button", { name: "标为已读" }).click();
  await expect(item.getByText("已读", { exact: true })).toBeVisible();
  await page.reload();
  await page.locator('nav [data-nav="notifications"]').click();
  await expect(
    page
      .getByRole("listitem")
      .filter({ hasText: asset.id })
      .getByText("已读", { exact: true }),
  ).toBeVisible();
}
