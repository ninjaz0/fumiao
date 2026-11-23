import { expect, type Page } from "@playwright/test";
import sharp from "sharp";
import { request, setTab } from "./studio-settings-browser.js";

export async function verifyPluginAssets(page: Page, installed = false) {
  if (!installed) {
    await setTab(page, "plugins");
    await page
      .getByLabel("选择插件文件")
      .setInputFiles(
        "plugins/example-asset-delivery/example-asset-delivery.fmplugin.json",
      );
    await expect(
      page.getByText(/读取工作区素材信息、签发临时下载链接和保存新素材/),
    ).toBeVisible();
    await page.getByRole("button", { name: "确认导入", exact: true }).click();
    const enabled = await request(
      page,
      "/api/admin/plugins/example-asset-delivery/state",
      "POST",
      () => page.getByRole("switch", { name: "素材交付开关" }).click(),
    );
    expect(enabled.ok()).toBe(true);
    await page.getByRole("button", { name: "关闭插件设置" }).click();
  }
  await page
    .locator("nav")
    .getByRole("button", { name: "素材交付", exact: true })
    .click();
  const png = await sharp({
    create: { width: 16, height: 12, channels: 3, background: "#0088cc" },
  })
    .png()
    .toBuffer();
  await page
    .getByLabel("公开图片地址或 PNG 数据地址")
    .fill("data:image/png;base64," + png.toString("base64"));
  const path = "/api/plugins/example-asset-delivery/pages/delivery/actions/";
  const saved = await request(page, path + "save", "POST", () =>
    page.getByRole("button", { name: "保存参考图" }).click(),
  );
  expect(saved.ok()).toBe(true);
  await expect(page.getByText(/16 × 12 · \d+ 字节/)).toBeVisible();
  const preview = page.getByRole("img", { name: "已保存的参考图" });
  await expect(preview).toBeVisible();
  const issued = await request(page, path + "share", "POST", () =>
    page.getByRole("button", { name: "生成五分钟下载链接" }).click(),
  );
  expect(issued.ok()).toBe(true);
  const shown = page
    .locator(".plugin-text")
    .filter({ hasText: "/api/plugin-assets/" });
  await expect(shown).toBeVisible();
  const url = new URL((await shown.innerText()).trim());
  expect(url.origin).toBe(new URL(page.url()).origin);
  const anon = await page
    .context()
    .browser()!
    .newContext({ baseURL: url.origin });
  try {
    const normal = await anon.request.get(
      new URL((await preview.getAttribute("src"))!, url.origin).href,
    );
    expect([401, 403, 404]).toContain(normal.status());
    const file = await anon.request.get(url.href);
    expect(file.status()).toBe(200);
    expect(file.headers()["content-disposition"]).toContain("attachment");
    expect(file.headers()["cache-control"]).toContain("no-store");
    const bytes = await file.body();
    expect((await sharp(bytes).metadata()).width).toBe(16);
    const head = await anon.request.head(url.href);
    expect(head.status()).toBe(200);
    expect(head.headers()["content-type"]).toBe(file.headers()["content-type"]);
    expect(head.headers()["accept-ranges"]).toBe("bytes");
    expect((await head.body()).length).toBe(0);
    const range = await anon.request.get(url.href, {
      headers: { Range: "bytes=0-7" },
    });
    expect(range.status()).toBe(206);
    expect(range.headers()["content-range"]).toBe("bytes 0-7/" + bytes.length);
    expect((await range.body()).equals(bytes.subarray(0, 8))).toBe(true);
    expect((await anon.request.get(url.origin + url.pathname)).status()).toBe(
      404,
    );
  } finally {
    await anon.close();
  }
}
