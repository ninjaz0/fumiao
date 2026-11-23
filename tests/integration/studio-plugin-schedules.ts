import { expect, type Page } from "@playwright/test";
import type { Sql } from "@fumiao/platform/db.js";
import { request, settings, setTab } from "./studio-settings-browser.js";

export async function verifyPluginSchedules(
  page: Page,
  sql: Sql,
  workspace: number,
) {
  const plugin = "example-scheduled-check",
    path = "/api/plugins/" + plugin + "/pages/checks/actions/";
  await setTab(page, "plugins");
  await page
    .getByLabel("选择插件文件")
    .setInputFiles("plugins/" + plugin + "/" + plugin + ".fmplugin.json");
  await expect(page.getByText(/在工作区注册定时任务/)).toBeVisible();
  await page.getByRole("button", { name: "确认导入", exact: true }).click();
  await request(page, "/api/admin/plugins/" + plugin + "/state", "POST", () =>
    page.getByRole("switch", { name: "定时巡检开关" }).click(),
  );
  await page.getByRole("button", { name: "关闭插件设置" }).click();
  const open = () =>
    page
      .locator("nav")
      .getByRole("button", { name: "定时巡检", exact: true })
      .click();
  await open();
  const start = () =>
    request(page, path + "start", "POST", () =>
      page.getByRole("button", { name: "开始巡检", exact: true }).click(),
    );
  expect((await start()).status()).toBe(200);
  await sql.query(
    "UPDATE studio_plugin_schedules SET next_at=now()-interval '245 seconds' WHERE plugin_id=$1",
    [plugin],
  );
  await expect
    .poll(
      async () =>
        (
          await sql.query(
            "SELECT value FROM studio_plugin_data WHERE plugin_id=$1 AND key='last'",
            [plugin],
          )
        ).rows.length,
      { timeout: 15000 },
    )
    .toBe(1);
  const stop = await request(page, path + "stop", "POST", () =>
    page.getByRole("button", { name: "取消巡检", exact: true }).click(),
  );
  expect(stop.status()).toBe(200);
  await sql.query(
    `INSERT INTO studio_plugin_schedules(plugin_id,workspace_id,key,interval_seconds,next_at)
    SELECT $1,w.id,'qa-'||n,3600,now()+interval '1 hour' FROM workspaces w,generate_series(1,64)n WHERE w.public_id=$2`,
    [plugin, workspace],
  );
  expect((await start()).status()).toBe(422);
  await settings(page);
  await setTab(page, "plugins");
  const card = page
    .locator("article")
    .filter({ has: page.getByText("定时巡检", { exact: true }) });
  await expect(card.getByText(/新任务因定时任务数量超额暂停/)).toBeVisible();
  await card.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "管理插件数据与定时任务" }).click();
  page.once("dialog", (d) => void d.accept());
  const cleaned = await request(
    page,
    "/api/admin/plugins/" + plugin + "/capacity/clean",
    "POST",
    () =>
      page
        .getByRole("button", { name: "取消定时任务", exact: true })
        .first()
        .click(),
  );
  expect(cleaned.ok()).toBe(true);
  await expect(card.getByText(/新任务因定时任务数量超额暂停/)).toHaveCount(0);
  await page.getByRole("button", { name: "关闭插件设置" }).click();
  await open();
  expect((await start()).status()).toBe(200);
  // Fill the existing 16 MiB allowance with real JSON strings. The next tick
  // writes its result under a new key and leaves the failed work retryable.
  await sql.query(
    "DELETE FROM studio_plugin_data WHERE plugin_id=$1 AND key='last'",
    [plugin],
  );
  await sql.query(
    `INSERT INTO studio_plugin_data(plugin_id,scope,key,value,bytes)
    SELECT $1,'global','qa-bytes/'||n,to_jsonb(repeat('x',262142)),262144 FROM generate_series(1,64)n`,
    [plugin],
  );
  await sql.query(
    "UPDATE studio_plugin_schedules SET next_at=now() WHERE plugin_id=$1 AND key='review'",
    [plugin],
  );
  await expect
    .poll(
      async () =>
        (
          await sql.query(
            "SELECT 1 AS paused FROM studio_plugin_capacity_pauses WHERE plugin_id=$1 AND reason='data_bytes'",
            [plugin],
          )
        ).rows.length,
      { timeout: 15000 },
    )
    .toBe(1);
  await settings(page);
  await setTab(page, "plugins");
  await expect(card.getByText(/新任务因数据容量超额暂停/)).toBeVisible();
  await card.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "管理插件数据与定时任务" }).click();
  for (let i = 0; i < 2; i++)
    await page.getByRole("button", { name: "下一页", exact: true }).click();
  page.once("dialog", (d) => void d.accept());
  const released = await request(
    page,
    "/api/admin/plugins/" + plugin + "/capacity/clean",
    "POST",
    () =>
      page
        .getByRole("button", { name: "删除数据键", exact: true })
        .first()
        .click(),
  );
  expect(released.ok()).toBe(true);
  await expect(card.getByText(/新任务因数据容量超额暂停/)).toHaveCount(0);
  await page.getByRole("button", { name: "关闭插件设置" }).click();
  await open();
  expect((await start()).status()).toBe(200);
  await settings(page);
  await setTab(page, "plugins");
}
