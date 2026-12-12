import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { cpus, loadavg, totalmem } from "node:os";
import { join } from "node:path";
import {
  chromium,
  expect,
  type Page,
  type Request,
  type Response,
} from "@playwright/test";
import { studio } from "./studio-nest-restore.js";
import { until } from "./studio-nest-restore-media.js";
import type { ModelProvider } from "./studio-model-access-provider.js";

const teamName = "产品摄影组";
const savedPrompt = "保留上一版的布光，重新拍摄产品侧面。";
const editedPrompt = savedPrompt + "使用暖色背景。";
const jobCount = 12;
const viewport = { width: 1440, height: 1000 };
const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

export async function workspaceBenchmarkBuild(directory: string, dist: string) {
  const checkout = await realpath(directory);
  const api = createRequire(join(checkout, "apps/api/src/main.ts"));
  const originalApi = await realpath(api.resolve("@fumiao/original-api/identity.js"));
  const platform = await realpath(api.resolve("@fumiao/platform/runtime.js"));
  assert.equal(originalApi, join(checkout, "packages/original-api/src/identity.ts"));
  assert.equal(platform, join(checkout, "packages/platform/src/runtime.ts"));
  const buildId = (await readFile(join(checkout, "apps/web", dist, "BUILD_ID"), "utf8")).trim();
  assert.ok(buildId, `Missing production build ID in ${checkout}`);
  const commit = execFileSync("git", ["-C", checkout, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  return { checkout, commit, dist, buildId, originalApi, platform };
}

type BenchmarkBuild = Awaited<ReturnType<typeof workspaceBenchmarkBuild>>;

async function seed(origin: string, user: object, provider: ModelProvider) {
  const admin = studio(origin);
  await admin.signIn("/api/login", user);
  const account = { name: "workspace-photographer", password: randomUUID() };
  const member = await admin.write("/api/users", {
    ...account,
    nickname: "摄影师",
  });
  const team = await admin.write("/api/workspaces", {
    name: teamName,
    members: [member.id],
  });
  await admin.write("/api/admin/credits/adjust", {
    uid: randomUUID(),
    workspace: team.id,
    amount: 100,
    note: "拍摄项目预算",
  });
  const access = "/api/admin/model-access";
  const connection = await admin.write(access + "/connections", {
    name: "摄影模型",
    base_url: "https://model-access.invalid/primary/v1",
    api_key: provider.keys.primary,
  });
  await admin.write(access + "/connections/" + connection.id + "/discover", {
    expected_revision: connection.revision,
  });
  const { draft } = await admin.write(
    access + "/drafts/" + randomUUID(),
    {
      expected_revision: 0,
      connection_id: connection.id,
      connection_revision: connection.revision,
      upstream_id: "suite-image",
      purpose: "image",
      price: "0.25",
    },
    "PUT",
  );
  const { items } = await admin.write(access + "/publications", {
    uid: randomUUID(),
    items: [
      { action: "create", draft_id: draft.id, draft_revision: draft.revision },
    ],
  });
  const model = items[0].catalog_id;
  const client = studio(origin);
  await client.signIn("/api/login", account);
  await client.write("/api/workspaces/" + team.id + "/select", {});
  const inputs = { kind: "image", model, params: { n: 1 }, refs: [] };
  const quote = await client.write("/api/estimate", inputs);
  assert.equal(quote.max_charge, "0.25");
  const ids: number[] = [];
  for (let i = 1; i <= jobCount; i++) {
    const { id } = await client.write("/api/image-jobs", {
      ...inputs,
      uid: randomUUID(),
      prompt: "产品摄影：灯光方案 " + i,
      price_revision: quote.price_revision,
      route_revision: quote.route_revision,
      price_revision_id: quote.price_revision_id,
      max_charge: quote.max_charge,
    });
    ids.unshift(id);
  }
  const state = await until(
    "completed photo history",
    async () => {
      const current = await client.read("/api/state");
      return current.jobs.length === jobCount &&
        current.jobs.every((job: { status: string }) => job.status === "done")
        ? current
        : undefined;
    },
    60_000,
  );
  assert.equal(state.workspace_id, team.id);
  assert.equal(state.me.role, "member");
  assert.equal(state.me.id, member.id);
  assert.deepEqual(
    state.jobs.map((job: { id: number }) => job.id),
    ids,
  );
  const personal = state.workspaces.find(
    (space: { kind: string }) => space.kind === "personal",
  );
  assert.ok(personal && personal.id !== team.id);
  return {
    client,
    team,
    personal,
    member,
    ids,
    model,
    initialQuote: quote,
    assets: state.assets.length,
    jobResults: state.jobs.map(
      (job: { result: string }) => job.result,
    ) as string[],
  };
}

type Fixture = Awaited<ReturnType<typeof seed>>;
async function preparePage(page: Page, origin: string, fixture: Fixture) {
  const url = origin + "/studio?workspace=" + fixture.personal.id;
  const stateRequests: Request[] = [];
  const record = (request: Request) => {
    if (new URL(request.url()).pathname === "/api/state")
      stateRequests.push(request);
  };
  page.on("request", record);
  for (const refresh of [false, true]) {
    stateRequests.length = 0;
    const [scoped] = await Promise.all([
      page.waitForResponse((r) => new URL(r.url()).pathname === "/api/state"),
      refresh ? page.reload() : page.goto(url),
    ]);
    assert.equal(scoped.status(), 200);
    assert.equal(
      await scoped.request().headerValue("x-workspace-id"),
      String(fixture.personal.id),
    );
    const state = await scoped.json();
    assert.equal(state.workspace_id, fixture.personal.id);
    assert.equal(state.me.id, fixture.member.id);
    assert.deepEqual(state.jobs, []);
    await page
      .getByRole("button", { name: "切换工作区，当前" + fixture.personal.name })
      .waitFor();
    assert.equal(stateRequests.length, 1);
    assert.equal(stateRequests[0], scoped.request());
    assert.equal(
      await page
        .locator(
          '#recent-grid [data-job], link[rel="preload"][href="/api/state"]',
        )
        .count(),
      0,
    );
  }
  page.off("request", record);
  await page.goto(origin + "/studio");
  await page.locator("#job-" + fixture.ids[0] + ' [data-act="edit"]').click();
  await page.locator("#prompt").fill(savedPrompt);
  const [refreshed] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === "/api/state"),
    page.reload(),
  ]);
  assert.equal(await refreshed.request().headerValue("x-workspace-id"), null);
  assert.equal((await refreshed.json()).workspace_id, fixture.team.id);
  await expect(page.locator("#prompt")).toHaveText(savedPrompt);
  await expect(page.locator(".composer-credit")).toHaveText("最高 0.25");
  const states = await page.evaluate(
    () => performance.getEntriesByName(location.origin + "/api/state").length,
  );
  assert.equal(states, 1);
}

async function measure(page: Page, origin: string, fixture: Fixture) {
  const errors: string[] = [];
  const onError = (error: Error) => {
    errors.push(error.message);
  };
  const onRequestFailed = (request: Request) => {
    errors.push(
      request.method() +
        " " +
        new URL(request.url()).pathname +
        " " +
        request.failure()?.errorText,
    );
  };
  page.on("pageerror", onError);
  page.on("requestfailed", onRequestFailed);
  const responses: Response[] = [];
  const onResponse = (res: Response) => {
    const path = new URL(res.url()).pathname;
    if (res.status() >= 400) errors.push(path + " " + res.status());
    if (path === "/api/state" || path === "/api/estimate") responses.push(res);
  };
  page.on("response", onResponse);
  const nav = await page.goto(origin + "/studio", { waitUntil: "commit" });
  assert.equal(nav?.status(), 200);
  assert.equal(page.url(), origin + "/studio");
  const editable = await page.waitForFunction(
    ({ savedPrompt, teamName }) => {
      const prompt = document.querySelector<HTMLElement>(
        "#home-composer #prompt",
      );
      return (
        prompt?.isContentEditable &&
        prompt.getClientRects().length > 0 &&
        prompt.innerText === savedPrompt &&
        document
          .querySelector(".side .workspace-switch")
          ?.getAttribute("title") === teamName &&
        performance.now()
      );
    },
    { savedPrompt, teamName },
  );
  await page.locator("#prompt").fill(editedPrompt);
  const ready = await page.waitForFunction(
    ({ editedPrompt, ids, results }) => {
      const prompt = document.querySelector<HTMLElement>("#prompt");
      const submit = document.querySelector<HTMLButtonElement>(
        '.composer [data-act="submit"]',
      );
      const cards = Array.from(
        document.querySelectorAll<HTMLElement>("#recent-grid [data-job]"),
      );
      if (
        document.activeElement !== prompt ||
        prompt?.innerText !== editedPrompt ||
        document.querySelector("#home-composer .composer-credit")
          ?.textContent !== "最高 0.25" ||
        !submit ||
        submit.disabled ||
        cards.length !== ids.length ||
        !cards.every((card, i) => {
          const image = card.querySelector("img");
          return (
            Number(card.dataset.job) === ids[i] &&
            card.getClientRects().length &&
            image?.complete &&
            image.naturalWidth > 0 &&
            image.currentSrc.includes(results[i])
          );
        })
      )
        return false;
      return performance.now();
    },
    {
      editedPrompt,
      ids: fixture.ids.slice(0, 8),
      results: fixture.jobResults.slice(0, 8),
    },
  );
  const readyMs = await ready.jsonValue();
  const network = await page.evaluate(() => {
    const nav = performance.getEntriesByType(
      "navigation",
    )[0] as PerformanceNavigationTiming;
    return {
      ttfb: nav.responseStart,
      domContentLoaded: nav.domContentLoadedEventEnd,
      resources: (
        performance.getEntriesByType("resource") as PerformanceResourceTiming[]
      ).map((r) => ({
        path: new URL(r.name).pathname,
        initiator: r.initiatorType,
        start: r.startTime,
        end: r.responseEnd,
        bytes: r.transferSize,
        decoded: r.decodedBodySize,
        status: r.responseStatus,
      })),
    };
  });
  assert.deepEqual(
    responses.map((r) => new URL(r.url()).pathname),
    ["/api/state", "/api/estimate"],
  );
  const [stateRaw, estimateRaw] = responses;
  assert.equal(await stateRaw.request().headerValue("x-workspace-id"), null);
  assert.equal(
    await estimateRaw.request().headerValue("x-workspace-id"),
    String(fixture.team.id),
  );
  const [state, estimate] = await Promise.all([
    stateRaw.json(),
    estimateRaw.json(),
  ]);
  assert.equal(state.workspace_id, fixture.team.id);
  assert.equal(state.me.role, "member");
  assert.equal(state.me.id, fixture.member.id);
  assert.equal(state.assets.length, fixture.assets);
  assert.deepEqual(
    state.jobs.map((job: { result: string }) => job.result),
    fixture.jobResults,
  );
  assert.equal(estimateRaw.request().postDataJSON().model, fixture.model);
  for (const field of [
    "max_charge",
    "route_revision",
    "price_revision_id",
    "price_revision",
  ]) {
    assert.ok(fixture.initialQuote[field] !== undefined);
    assert.equal(estimate[field], fixture.initialQuote[field], field);
  }
  const { server_time, ...workspaceState } = state;
  assert.equal(typeof server_time, "number");
  for (const path of ["/api/state", "/api/estimate"]) {
    const requests = network.resources.filter((r) => r.path === path);
    assert.equal(requests.length, 1, path);
    assert.equal(requests[0].status, 200, path);
    assert.ok(
      requests[0].end <= Number(readyMs),
      path + " completed after readiness",
    );
  }
  await page.locator("#prompt").fill(savedPrompt);
  page.off("response", onResponse);
  page.off("pageerror", onError);
  page.off("requestfailed", onRequestFailed);
  assert.deepEqual(errors, []);
  return {
    readyMs,
    editableMs: await editable.jsonValue(),
    ...network,
    errors,
    stateHash: digest(workspaceState),
    quoteHash: digest(estimate),
    jobs: state.jobs.length,
    assets: state.assets.length,
    renderedImages: 8,
    maxCharge: estimate.max_charge,
  };
}

async function verifyQuoteRetryAndEditDebounce(page: Page, origin: string) {
  const quantities: number[] = [];
  await page.clock.install();
  await page.route("**/api/estimate", async (route) => {
    quantities.push(route.request().postDataJSON().params.n);
    if (quantities.length === 1) {
      await route.fulfill({ status: 503, json: { detail: "报价暂不可用" } });
    } else {
      await route.continue();
    }
  });
  await page.goto(origin + "/studio");
  const submit = page.locator('.composer [data-act="submit"]');
  await expect(submit).toBeDisabled();
  await expect(page.locator(".composer-status")).toHaveText("报价暂不可用");
  await page.clock.fastForward(19_000);
  await expect(page.locator(".composer-credit")).toHaveText("最高 0.25");
  await expect(submit).toBeEnabled();
  assert.deepEqual(quantities, [1, 1]);

  await page.clock.pauseAt(
    new Date(await page.evaluate(() => Date.now() + 2000)),
  );
  const quantity = page
    .locator(".composer .model-parameter")
    .getByLabel(/张数|图片数量|生成数量|^n$/i);
  const select = await quantity.evaluate((el) => el.tagName === "SELECT");
  for (const n of ["2", "1", "2"]) {
    if (select) await quantity.selectOption(n);
    else await quantity.fill(n);
  }
  await expect(submit).toBeDisabled();
  await page.clock.runFor(219);
  assert.deepEqual(quantities, [1, 1]);
  await page.clock.runFor(1);
  await expect(page.locator(".composer-credit")).toHaveText("最高 0.5");
  await expect(submit).toBeEnabled();
  assert.deepEqual(quantities, [1, 1, 2]);
}

export async function benchmarkWorkspace(
  sites: { baseline?: string; candidate: string },
  user: object,
  provider: ModelProvider,
  builds?: { baseline: BenchmarkBuild; candidate: BenchmarkBuild },
) {
  const fixture = await seed(sites.baseline ?? sites.candidate, user, provider);
  const browser = await chromium.launch();
  const samples: Array<Awaited<ReturnType<typeof measure>> & { round: number; side: string }> = [];
  try {
    const sides = [];
    for (const side of ["baseline", "candidate"] as const) {
      const url = sites[side];
      if (!url) continue;
      const context = await browser.newContext({ viewport });
      await context.addCookies([
        {
          name: "fm_session",
          value: fixture.client.cookie.slice("fm_session=".length),
          url,
        },
      ]);
      const page = await context.newPage();
      await preparePage(page, url, fixture);
      await page.goto("about:blank");
      sides.push({ page, url, side });
    }
    for (let round = 0; round <= 9; round++) {
      const order = round > 0 && round % 2 === 0 ? [...sides].reverse() : sides;
      for (const side of order) {
        const sample = await measure(side.page, side.url, fixture);
        samples.push({
          round,
          side: side.side,
          ...sample,
        });
        await side.page.goto("about:blank");
      }
    }
    const runs = samples.filter((sample) => sample.round > 0);
    assert.equal(
      new Set(runs.map((r) => r.stateHash)).size,
      1,
      "Workspace state changed across runs",
    );
    assert.equal(
      new Set(runs.map((r) => r.quoteHash)).size,
      1,
      "Quote changed across runs",
    );
    const candidate = sides.find((side) => side.side === "candidate");
    assert.ok(candidate);
    await verifyQuoteRetryAndEditDebounce(candidate.page, candidate.url);
    for (const tag of new Set(runs.map((run) => run.side))) {
      const values = runs
        .filter((run) => run.side === tag)
        .map((run) => Number(run.readyMs))
        .sort((a, b) => a - b);
      console.log(tag, {
        samples: values.length,
        medianMs: values[Math.floor(values.length / 2)],
        rangeMs: [values[0], values.at(-1)],
      });
    }
  } finally {
    try {
      if (process.env.STUDIO_BENCHMARK_OUTPUT) {
        const report = {
          chromium: browser.version(),
          node: process.version,
          cpu: cpus()[0].model,
          cores: cpus().length,
          memory: totalmem(),
          load: loadavg(),
          viewport,
          role: "member",
          selectedTeam: teamName,
          cache: "Warm browser profile per build. Both use the same member, draft and database on loopback without throttling.",
          sites,
          builds,
          api: builds ? "Each checkout serves its own API" : "Shared API",
          fixture: "One migrated database and one worker. All 12 image jobs complete before browser warmup.",
          warmups: samples.filter((sample) => sample.round === 0),
          runs: samples.filter((sample) => sample.round > 0),
        };
        await writeFile(process.env.STUDIO_BENCHMARK_OUTPUT, JSON.stringify(report, null, 2) + "\n");
      }
    } finally {
      await browser.close();
    }
  }
}
