import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import { OriginalCanvases } from "@fumiao/original-api/canvases.js";
import { OriginalModelAccess } from "@fumiao/original-api/model-access.js";
import { chatsFixture } from "../helpers/chats.js";

test("画布报价服务短断后可直接重试，保留原镜头和参数到主动提交", async (t) => {
  const f = await chatsFixture();
  let closeBrowser: (() => Promise<void>) | undefined;
  t.after(async () => {
    await closeBrowser?.();
    await f.cleanup();
  });
  await f.db.query(
    "INSERT INTO studio_plugin_profile(mode) VALUES('compatible') ON CONFLICT DO NOTHING",
  );
  const api = new OriginalModelAccess(f.identity);
  const conn = await api.create(f.admin, {
    base_url: "https://1.1.1.1/v1",
    api_key: "synthetic-video",
    default_video_protocol: "openrouter-videos",
  });
  const id = randomUUID();
  await api.saveDraft(f.admin, id, {
    expected_revision: 0,
    connection_id: conn.id,
    connection_revision: 1,
    upstream_id: "clip",
    purpose: "video",
    price: "3",
    overrides: {
      durations: [8],
      sizes: ["1280x720"],
      resolutions: ["720p"],
      aspect_ratios: ["16:9"],
    },
  });
  const pub = await api.publish(f.admin, {
    uid: randomUUID(),
    items: [{ draft_id: id, draft_revision: 1, action: "create" }],
  });
  const model = pub.items[0].catalog_id;
  const canvases = new OriginalCanvases(f.p);
  const canvas = await canvases.create(f.member, { title: "报价重试" });
  await canvases.save(f.member, canvas.id, {
    title: "报价重试",
    expected_revision: 1,
    document: {
      nodes: [
        {
          id: "clip",
          type: "video",
          title: "镜头",
          x: 0,
          y: 0,
          prompt: "保留这段提示词",
          params: { model, seconds: 8 },
          extra_params: { size: "1280x720" },
        },
        {
          id: "old",
          type: "video",
          title: "旧镜头",
          x: 420,
          y: 0,
          prompt: "旧草稿",
          params: { model, seconds: 8 },
          extra_params: {
            size: "1920x1080",
            resolution: "720p",
            aspect_ratio: "16:9",
          },
        },
      ],
      edges: [],
    },
  });
  const bundle = await build({
    stdin: {
      loader: "tsx",
      resolveDir: join(process.cwd(), "apps/web"),
      contents: `
      import { createRoot } from "react-dom/client";
      import CanvasEditor from "./canvas-editor/CanvasEditor";
      createRoot(document.getElementById("root")).render(<CanvasEditor loadingLogo="" />);`,
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    outdir: "browser",
    external: ["/static/*"],
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const baseline = await readFile(
    "baseline/production/static/canvas.css",
    "utf8",
  );
  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
  });
  closeBrowser = async () => {
    await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
    await browser.close();
  };
  const quotes: unknown[] = [];
  const paid: unknown[] = [];
  await page.route("https://canvas.test/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/editor.js")
      return route.fulfill({
        contentType: "application/javascript",
        body: bundle.outputFiles.find((o) => o.path.endsWith(".js"))!.text,
      });
    if (path === "/editor.css")
      return route.fulfill({
        contentType: "text/css",
        body:
          baseline +
          bundle.outputFiles.find((o) => o.path.endsWith(".css"))!.text,
      });
    if (path.startsWith("/canvas/"))
      return route.fulfill({
        contentType: "text/html",
        body: '<meta charset="utf-8"><link rel="stylesheet" href="/editor.css"><div id="root"></div><script src="/editor.js"></script>',
      });
    if (!path.startsWith("/api/"))
      return route.fulfill({ status: 404, body: "" });
    const body = request.postDataJSON() ?? undefined;
    if (path === "/api/quotes/batch") {
      quotes.push(body);
      if (quotes.length === 1)
        return route.fulfill({
          status: 503,
          json: { detail: "报价服务暂不可用" },
        });
    }
    if (
      (path.endsWith("/runs") || path.endsWith("/candidates")) &&
      request.method() === "POST"
    )
      paid.push(body);
    const result = await f.request(request.method(), path, body, 1);
    return route.fulfill({ status: result.status, json: result.body });
  });
  await page.goto("https://canvas.test/canvas/" + canvas.id);
  await page.locator('.react-flow__node[data-id="clip"]').click();
  const panel = page.locator(".node-composer:visible").first();
  await expect(
    panel.getByRole("status").filter({ hasText: "报价服务暂不可用" }),
  ).toBeVisible();
  const generate = panel.getByRole("button", { name: "生成", exact: true });
  await expect(generate).toBeDisabled();
  await expect(panel.getByLabel("分辨率", { exact: true })).toBeDisabled();
  await panel.getByRole("button", { name: "重新报价" }).click();
  await expect(panel.locator(".canvas-credit")).toContainText("最高 24");
  await expect(generate).toBeEnabled();
  assert.equal(quotes.length, 2);
  assert.deepEqual(quotes[0], quotes[1]);
  assert.deepEqual(paid, []);
  assert.equal((await f.db.query("SELECT id FROM jobs")).rows.length, 0);
  await generate.click();
  await expect.poll(() => paid.length).toBe(1);
  await expect
    .poll(async () => (await f.db.query("SELECT id FROM jobs")).rows.length)
    .toBe(1);
  await page.locator('.react-flow__node[data-id="old"]').click();
  const size = panel.getByLabel("尺寸", { exact: true });
  const resolution = panel.getByLabel("分辨率", { exact: true });
  await expect(size).toHaveValue(JSON.stringify("1920x1080"));
  await expect(resolution).toHaveValue(JSON.stringify("720p"));
  await expect(generate).toBeDisabled();
  await size.selectOption("");
  await expect(resolution).toHaveValue(JSON.stringify("720p"));
  await expect(panel.locator(".canvas-credit")).toContainText("最高 24");
  assert.equal(paid.length, 1);
});

test("批量确认在签价变更后重新报价，刷新后重试沿用已受理请求的原始票据", async (t) => {
  const f = await chatsFixture();
  t.after(f.cleanup);
  const models = new OriginalModelAccess(f.identity);
  const conn = await models.create(f.admin, {
    base_url: "https://1.1.1.1/v1", api_key: "fixture", default_video_protocol: "openrouter-videos",
  });
  async function publishPrice(price: string, model?: string) {
    const id = randomUUID();
    await models.saveDraft(f.admin, id, {
      expected_revision: 0, connection_id: conn.id, connection_revision: 1,
      upstream_id: "clip-" + price, purpose: "video", price, overrides: { durations: [8], sizes: ["1280x720"] },
    });
    const published = await models.publish(f.admin, { uid: randomUUID(), items: [{
      draft_id: id, draft_revision: 1, ...(model
        ? { action: "activate", catalog_id: model, expected_revision: 1, replace_price: true }
        : { action: "create" }),
    }] });
    return published.items[0].catalog_id;
  }
  const model = await publishPrice("3");
  const canvases = new OriginalCanvases(f.p);
  const project = await canvases.create(f.member, { title: "批量重新报价" });
  const saved = await canvases.save(f.member, project.id, {
    expected_revision: project.revision, title: project.title,
    document: { nodes: [{ id: "clip", type: "video", x: 0, y: 0, prompt: "街景",
      params: { model, seconds: 8 }, extra_params: { size: "1280x720" } }], edges: [] },
  });
  const bundle = await build({
    stdin: { loader: "tsx", resolveDir: join(process.cwd(), "apps/web"), contents: `
      import {createRoot} from "react-dom/client";
      import {PrecheckCostModal} from "./canvas-editor/PrecheckCostModal";
      const root = createRoot(document.getElementById("root"));
      root.render(<PrecheckCostModal userId={${Number(f.member.public_id)}} workspace={${Number(f.memberSpace.public_id)}}
        projectId={${JSON.stringify(project.id)}} revision={Number(location.search.slice(1))}
        nodeIds={["clip"]} initialStages={["video"]}
        onSubmitted={(r,revision)=>window.receipt={r,revision}} onClose={()=>root.unmount()} />);
    ` },
    bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const requests: Record<string, unknown>[] = [];
  const tickets: { precheck_token: string; items: { price_revision_id: string }[] }[] = [];
  const actual: number[] = [];
  let rejectionCode: string | undefined;
  await page.route("https://batch.test/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    const body = request.postDataJSON();
    const reply = await f.request("POST", path, body, 1);
    if (path.endsWith("/batch-precheck")) tickets.push(reply.body);
    else {
      requests.push(body);
      actual.push(reply.status);
      if (requests.length === 1) rejectionCode = reply.body.code;
      // Lose the successful response, then simulate a concurrent claim on recovery.
      if (requests.length === 2) return route.abort("failed");
      if (requests.length === 3) return route.fulfill({ status: 409, json: {
        detail: "该批量提交仍在处理中，请稍候使用同一 UID 重试获取完整回执",
      } });
    }
    return route.fulfill({ status: reply.status, json: reply.body });
  });
  async function open(revision: number) {
    await page.goto("https://batch.test/?" + revision);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
  }
  await open(saved.revision);
  const first = page.getByRole("button", { name: /确认冻结 24 积分/ });
  await expect(first).toBeEnabled();
  await publishPrice("4", model);
  await first.click();
  const second = page.getByRole("button", { name: /确认冻结 32 积分/ });
  await expect(second).toBeEnabled();
  assert.deepEqual(actual, [409]);
  assert.equal(rejectionCode, "batch_precheck_required");
  assert.equal(tickets.length, 2);
  assert.notEqual(tickets[0].items[0].price_revision_id, tickets[1].items[0].price_revision_id);
  assert.notEqual(tickets[0].precheck_token, tickets[1].precheck_token);
  assert.equal(requests[0].precheck_token, tickets[0].precheck_token);
  assert.equal((await f.db.query("SELECT id FROM jobs")).rows.length, 0);
  await second.click();
  const retry = page.getByRole("button", { name: "重试原提交" });
  await expect(retry).toBeEnabled();
  const current = await canvases.get(f.member, project.id);
  const revised = await canvases.save(f.member, project.id, {
    title: "回执丢失后的修改", expected_revision: current.revision, document: current.document,
  });
  assert.ok(revised.revision > saved.revision);
  await open(revised.revision);
  await expect(page.getByRole("status")).toContainText("32 积分");
  await retry.click();
  await expect(page.getByRole("alert")).toContainText("获取完整回执");
  await retry.click();
  await expect(page.locator(".fm-precheck")).toHaveCount(0);
  assert.deepEqual(actual, [409, 200, 200, 200]);
  assert.equal(requests[1].precheck_token, tickets[1].precheck_token);
  assert.notEqual(requests[0].uid, requests[1].uid);
  assert.deepEqual(requests.slice(2), [requests[1], requests[1]]);
  assert.equal(tickets.length, 2);
  assert.equal((await page.evaluate(() => (window as Window & {receipt?: {revision: number}}).receipt))?.revision, saved.revision);
  assert.equal((await f.db.query("SELECT id FROM jobs")).rows.length, 1);
});
