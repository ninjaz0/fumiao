import type { Page } from "@playwright/test";

export async function openStudioChat(page: Page) {
  await page
    .getByRole("navigation", { name: "主导航" })
    .getByRole("button", { name: "AI 工具", exact: true })
    .click();
  await page.getByRole("button", { name: "AI 对话", exact: true }).click();
}
