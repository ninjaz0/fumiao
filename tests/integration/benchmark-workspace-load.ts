// Run with the production smoke fixture and --benchmark-workspace. Set
// STUDIO_COMPARE_DIST to a second Next build to interleave the two frontends.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { cpus, loadavg, totalmem } from "node:os";
import { chromium, type Page, type Request } from "@playwright/test";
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
    assets: state.assets.length,
    jobResults: state.jobs.map(
      (job: { result: string }) => job.result,
    ) as string[],
  };
}

type Fixture = Awaited<ReturnType<typeof seed>>;
async function preparePage(page: Page, origin: string, fixture: Fixture) {
  // A workspace link can override the default team without changing the member's selection.
  const state = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/state",
  );
  await page.goto(origin + "/studio?workspace=" + fixture.personal.id);
  const scoped = await state;
  assert.equal(
    await scoped.request().headerValue("x-workspace-id"),
    String(fixture.personal.id),
  );
  assert.equal((await scoped.json()).workspace_id, fixture.personal.id);
  await page
    .getByRole("button", { name: "切换工作区，当前" + fixture.personal.name })
    .waitFor();
  assert.equal(
    await page.locator('link[rel="preload"][href="/api/state"]').count(),
    0,
  );
  await page.goto(origin + "/studio");
  // Reopen a real job to save the published model and a draft through the UI.
  await page.locator("#job-" + fixture.ids[0] + ' [data-act="edit"]').click();
  await page.locator("#prompt").fill(savedPrompt);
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
  const stateResponse = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/state",
  );
  const estimateResponse = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/estimate",
  );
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
        start: r.startTime,
        end: r.responseEnd,
        bytes: r.transferSize,
        decoded: r.decodedBodySize,
        status: r.responseStatus,
      })),
    };
  });
  const [stateRaw, estimateRaw] = await Promise.all([
    stateResponse,
    estimateResponse,
  ]);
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
  assert.equal(estimate.max_charge, "0.25");
  const { server_time, ...workspaceState } = state;
  assert.equal(typeof server_time, "number");
  for (const path of ["/api/state", "/api/estimate"])
    assert.equal(
      network.resources.filter((r) => r.path === path && r.status === 200)
        .length,
      1,
      path,
    );
  for (const r of network.resources)
    if (r.status >= 400) errors.push(r.path + " " + r.status);
  await page.locator("#prompt").fill(savedPrompt);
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
  };
}

export async function benchmarkWorkspace(
  origin: string,
  comparison: string | undefined,
  user: object,
  provider: ModelProvider,
) {
  const fixture = await seed(origin, user, provider);
  const browser = await chromium.launch();
  try {
    const sides = [];
    for (const url of comparison ? [origin, comparison] : [origin]) {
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
      sides.push({ page, url });
    }
    const runs = [];
    for (let round = 0; round <= 9; round++) {
      for (const [i, side] of sides.entries()) {
        const sample = await measure(side.page, side.url, fixture);
        if (round)
          runs.push({
            round,
            side: i === 0 ? "baseline" : "candidate",
            ...sample,
          });
        await side.page.goto("about:blank");
      }
    }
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
      cache:
        "Warm profile per build; primed full navigation; same member, persisted draft, database and API. Loopback without throttling.",
      runs,
    };
    if (process.env.STUDIO_BENCHMARK_OUTPUT)
      await writeFile(
        process.env.STUDIO_BENCHMARK_OUTPUT,
        JSON.stringify(report, null, 2) + "\n",
      );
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
    await browser.close();
  }
}
