import { expect, type Page } from "@playwright/test";
import sharp from "sharp";
import type { Sql } from "@fumiao/platform/db.js";
import { setTab } from "./studio-settings-browser.js";

export async function verifyPluginQuotas(
  page: Page,
  sql: Sql,
  workspace: number,
) {
  const id = "example-asset-delivery";
  await sql.query(
    "SELECT studio_plugin_charge_quota($1,0,host_calls+1,0) FROM studio_plugin_quota_policy",
    [id],
  );
  // Shorten only this synthetic plugin's window. Other plugins keep their policy.
  await sql.query(
    "UPDATE studio_plugin_quota_windows SET resets_at=clock_timestamp()+interval '8 seconds' WHERE plugin_id=$1",
    [id],
  );
  await setTab(page, "plugins");
  const card = page
    .locator("article")
    .filter({ has: page.locator("strong").filter({ hasText: "素材交付" }) });
  const paused = card.getByText(/新任务因宿主调用次数超额暂停/);
  await expect(paused).toBeVisible();
  await expect(
    card.getByRole("switch", { name: "素材交付开关" }),
  ).toBeChecked();
  const png = await sharp({
    create: { width: 12, height: 10, channels: 3, background: "#284080" },
  })
    .png()
    .toBuffer();
  const action = () =>
    page.request.post("/api/plugins/" + id + "/pages/delivery/actions/save", {
      headers: {
        Origin: new URL(page.url()).origin,
        "X-Workspace-Id": String(workspace),
      },
      data: {
        requestId: crypto.randomUUID(),
        payload: { source: "data:image/png;base64," + png.toString("base64") },
      },
    });
  expect((await action()).status()).toBe(429);
  await expect(paused).toHaveCount(0, { timeout: 20000 });
  const resumed = await page.request.post(
    "/api/plugins/" + id + "/pages/delivery/view",
    {
      headers: {
        Origin: new URL(page.url()).origin,
        "X-Workspace-Id": String(workspace),
      },
      data: {},
    },
  );
  expect(resumed.status()).toBe(200);
  expect((await action()).status()).toBe(200);
  await expect(
    card.getByRole("switch", { name: "素材交付开关" }),
  ).toBeChecked();
  const audit = await sql.query(
    "SELECT action_id FROM studio_plugin_audit WHERE plugin_id=$1 AND page_id='quota' ORDER BY id DESC LIMIT 2",
    [id],
  );
  expect(audit.rows.map((row) => row.action_id)).toEqual(["resumed", "paused"]);
}
