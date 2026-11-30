import { expect, type Page } from "@playwright/test";
import { request, settings, setTab } from "./studio-settings-browser.js";

export async function verifyImporters(page: Page, workspace: number) {
  await setTab(page, "plugins");
  await page
    .getByLabel("选择插件文件")
    .setInputFiles("plugins/example-importers/example-importers.fmplugin.json");
  await expect(page.getByText(/导入器 · 从图片链接导入/)).toBeVisible();
  await page.getByRole("button", { name: "确认导入", exact: true }).click();
  const toggle = page.getByRole("switch", { name: "外部素材与分镜导入开关" });
  const enabled = await request(
    page,
    "/api/admin/plugins/example-importers/state",
    "POST",
    () => toggle.click(),
  );
  expect(enabled.ok()).toBe(true);
  await page.getByRole("button", { name: "关闭插件设置" }).click();
  await verifyImportPaths(page, workspace);
}
export async function verifyImportPaths(page: Page, workspace: number) {
  await page.locator('nav [data-nav="library"]').click();
  await page.getByRole("button", { name: "导入素材" }).click();
  const asset = page.getByRole("dialog", { name: "导入素材" });
  await asset
    .getByLabel("图片地址")
    .fill("https://unapproved.example/cover.png");
  await asset.getByRole("button", { name: "导入", exact: true }).click();
  await expect(asset.getByRole("alert")).toBeVisible();
  await asset.getByRole("button", { name: "取消" }).click();
  await page.locator('nav [data-nav="canvas"]').click();
  await expect(
    page.getByRole("heading", { name: "画布", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "导入画布" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "新建画布" })).toBeEnabled();
  const retired = await page.request.post(
    "/api/plugins/example-importers/importers/story",
    {
      headers: {
        Origin: new URL(page.url()).origin,
        "X-Workspace-Id": String(workspace),
      },
      data: {
        version: "1.0.0",
        requestId: crypto.randomUUID(),
        source: JSON.stringify({ title: "测试画布", shots: ["日出", "远航"] }),
      },
    },
  );
  expect(retired.status()).toBe(410);
  await page.goto("/studio?workspace=" + workspace);
  await settings(page);
}
