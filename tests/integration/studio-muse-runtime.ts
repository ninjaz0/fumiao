import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium, expect } from "@playwright/test";
import { one } from "@fumiao/platform/db.js";
import type { Platform } from "@fumiao/platform/platform.js";
import type { StudioState } from "../../apps/web/studio/state.js";
import { studio } from "./studio-nest-restore.js";
import type { mediaProviderFixture } from "./studio-nest-restore-media.js";
import { request } from "./studio-settings-browser.js";

export const museRuntimeCases = [
  { prompt: "合成灯塔视频", seconds: 5 },
  { prompt: "合成码头视频", seconds: 10 },
];

const probe = promisify(execFile);
const model = "muse-video";
const requested = 5;

async function videoDuration(file: string) {
  const { stdout } = await probe(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=duration",
      "-of",
      "csv=p=0",
      file,
    ],
    { timeout: 10_000 },
  );
  return Number(stdout.trim());
}

export async function verifyMuseRuntime(
  platform: Platform,
  origin: string,
  user: { name: string; password: string },
  directory: string,
  provider: Awaited<ReturnType<typeof mediaProviderFixture>>,
) {
  const admin = studio(origin);
  await admin.signIn("/api/login", user);
  const file = JSON.parse(
    await readFile("plugins/muse/muse.fmplugin.json", "utf8"),
  );
  // The worker checks installed update sources even during a disposable run.
  delete file.updateUrl;
  await admin.json(
    await admin.request("/api/admin/plugins/import", "POST", { file }),
    201,
  );
  await admin.json(
    await admin.request("/api/admin/connections", "POST", {
      name: "隔离 Muse 视频",
      pluginId: file.id,
      version: file.adapterVersion,
      config: {
        baseUrl: "https://model-access.invalid/muse-runtime",
        apiKey: "muse-runtime",
      },
    }),
    201,
  );
  await admin.json(
    await admin.request("/api/admin/plugins/muse/state", "POST", {
      action: "enable",
      revision: 1,
    }),
    201,
  );
  const { pricing }: StudioState = await admin.read("/api/state");
  assert.ok(pricing.items.some(({ key }) => key === `${model}|${requested}`));
  await admin.write(
    "/api/settings/prices",
    {
      expected_revision: pricing.revision,
      values: Object.fromEntries(
        pricing.items.map(({ key, amount }) => [
          key,
          key === `${model}|${requested}` ? 1 : amount,
        ]),
      ),
    },
    "PUT",
  );
  const { id: workspace, kind } = await admin.write("/api/workspaces", {
    name: "Muse 时长验收团队",
  });
  assert.equal(kind, "team");
  await admin.write("/api/admin/credits/adjust", {
    workspace,
    amount: 100,
    note: "Muse 时长验收",
    uid: randomUUID(),
  });
  const { code } = await admin.write("/api/invite-codes", {
    name: "Muse 时长验收成员",
    expires: null,
    grant_credits: false,
    initial_credits: 0,
    team_id: workspace,
  });
  const member = studio(origin);
  await member.signIn("/api/register", {
    name: "muse-runtime-member",
    nickname: "Muse 验收成员",
    password: randomUUID(),
    code,
  });
  const initial: StudioState = await member.read("/api/state");
  assert.equal(initial.me.role, "member");
  assert.equal(initial.workspace_id, workspace);
  assert.equal(initial.model_access?.[model], true);

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      baseURL: origin,
      viewport: { width: 1280, height: 800 },
      reducedMotion: "reduce",
    });
    await context.addCookies([
      {
        name: "fm_session",
        value: member.cookie.slice("fm_session=".length),
        url: origin,
      },
    ]);
    const page = await context.newPage();
    const home = `/studio?workspace=${workspace}`;
    await page.goto(home);
    for (const { prompt, seconds } of museRuntimeCases) {
      const fixture = provider.videos.find((video) => video.prompt === prompt);
      assert.ok(fixture, "Missing synthetic Muse video for " + prompt);
      const original = join(directory, `muse-source-${seconds}.mp4`);
      await writeFile(original, fixture.bytes);
      assert.equal(
        await videoDuration(original),
        seconds,
        "Synthetic provider video duration",
      );

      const composer = page.locator("#home-composer .composer");
      await composer.locator('[data-menu="creation"]').click();
      await page.getByRole("option", { name: "视频生成", exact: true }).click();
      await composer.locator('[data-menu="image-model"]').click();
      await page.getByRole("option", { name: "Muse", exact: true }).click();
      const durationControl = composer.getByRole("button", {
        name: "选择视频生成时长",
      });
      await durationControl.click();
      await page
        .getByRole("option", { name: `${requested}s`, exact: true })
        .click();
      await expect(durationControl).toHaveText(`${requested}s`);
      await expect(
        composer.getByText("Muse 成片的实际时长可能与所选时长不同"),
      ).toBeVisible();
      await composer.locator("#prompt").fill(prompt);
      const generate = composer.getByRole("button", {
        name: "生成",
        exact: true,
      });
      await expect(generate).toBeEnabled();
      const response = await request(page, "/api/jobs", "POST", () =>
        generate.click(),
      );
      assert.equal(response.status(), 200, await response.text());
      assert.equal(response.request().postDataJSON().seconds, requested);
      const { id } = await response.json();
      assert.ok(Number.isSafeInteger(id));

      const card = page.locator(`#recent-grid article[data-job="${id}"]`);
      await expect(card).toHaveAttribute("data-status", "done", {
        timeout: 60_000,
      });
      assert.deepEqual(
        provider.museVideoRequests.filter((call) => call.prompt === prompt),
        [{ prompt, duration: requested }],
      );
      await page.reload();
      const state: StudioState = await member.read("/api/state");
      const job = state.jobs.find((entry) => entry.id === id);
      assert.ok(job?.result, "Missing completed result in Studio state");
      assert.equal(job.owner, initial.me.id);
      assert.equal(job.seconds, requested);
      assert.equal(job.status, "done");

      const mismatch = seconds !== requested;
      const durationBadge = card.locator(".asset-duration");
      await expect(durationBadge).toBeVisible();
      await expect(durationBadge).toHaveText(
        `00:${String(seconds).padStart(2, "0")}${mismatch ? `（期望 ${requested}s）` : ""}`,
      );
      await card.getByRole("button", { name: `预览视频 #${id}` }).click();
      const detail = page.locator(".detail-view");
      const notice = detail.getByText("实际时长与所选时长不同", {
        exact: true,
      });
      if (mismatch) await expect(notice).toBeVisible();
      else await expect(notice).toHaveCount(0);
      await detail.getByText("详细信息", { exact: true }).click();
      const details = detail.locator(".detail-copy details");
      for (const [label, value] of [
        ["期望时长", requested],
        ["实际时长", seconds],
      ] as const) {
        const field = details
          .getByText(label, { exact: true })
          .locator("xpath=following-sibling::dd[1]");
        await expect(field).toBeVisible();
        await expect(field).toHaveText(`${value}s`);
      }
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        detail.getByRole("link", { name: "下载", exact: true }).click(),
      ]);
      const output = join(directory, `muse-output-${id}.mp4`);
      await download.saveAs(output);
      const actual = await videoDuration(output);
      assert.equal(actual, seconds, "Downloaded Studio result duration");
      assert.equal(
        job.actual?.duration,
        actual,
        "Studio history duration after reload",
      );

      const stored = await one(
        platform.db,
        `
        SELECT j.plugin_id, j.plugin_version, a.public_id, a.metadata
        FROM jobs j JOIN job_assets ja ON ja.job_id=j.id AND ja.role='output'
        JOIN assets a ON a.id=ja.asset_id
        WHERE j.public_id=$1 AND j.state='completed' AND a.state='ready'
      `,
        [id],
      );
      assert.equal(stored?.plugin_id, file.id);
      assert.equal(stored.plugin_version, file.adapterVersion);
      assert.equal(stored.public_id, job.result);
      assert.equal(
        stored.metadata.duration,
        actual,
        "Persisted asset duration",
      );
      console.log(
        `Muse requested ${requested}s, downloaded ${actual}s. History and detail matched the file.`,
      );
      await detail.getByRole("button", { name: "返回", exact: true }).click();
    }
    assert.deepEqual(
      provider.calls(false),
      [],
      "Unexpected mock media provider requests",
    );
  } finally {
    await browser.close();
  }
}
