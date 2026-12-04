import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium, expect, type Page } from "@playwright/test";
import { Queue } from "bullmq";
import { generationQueueName, redisConnection } from "@fumiao/platform/redis.js";
import { canvasBatchItemUid } from "@fumiao/original-api/batch-precheck.js";
import { ensureBuiltinEdgeTts } from "@fumiao/platform/tts/edge-plugin.js";
import type { Platform } from "@fumiao/platform/platform.js";
import { newNode, type Project } from "../../apps/web/canvas-editor/types.js";
import { openSizes } from "./canvas-multi-size-path.js";
import type { ModelProvider } from "./studio-model-access-provider.js";
import { studio, type StudioClient } from "./studio-nest-restore.js";

export async function verifyCanvasBatchRecovery(
  platform: Platform, origin: string, user: { name: string; password: string }, provider: ModelProvider,
) {
  const session = studio(origin);
  await session.signIn("/api/login", { name: user.name, password: user.password });
  const access = "/api/admin/model-access";
  const connection = await session.write(access + "/connections", {
    base_url: "https://model-access.invalid/primary/v1", api_key: provider.keys.primary,
  });
  const { draft } = await session.write(access + "/drafts/" + randomUUID(), {
    expected_revision: 0, connection_id: connection.id, connection_revision: connection.revision,
    upstream_id: "suite-image", purpose: "image", price: "2.5", overrides: { input_references: { min: 0, max: 1 } },
  }, "PUT");
  const published = await session.write(access + "/publications", {
    uid: randomUUID(), items: [{ action: "create", draft_id: draft.id, draft_revision: draft.revision }],
  });
  const state = await session.read("/api/state");
  const media = await session.json(await session.request("/api/assets", "POST", provider.image));
  const source = { ...newNode("image", 0, 0, 1), title: "参考图片", media_id: media.id, use_media: true };
  const project = await session.write("/api/canvases", { title: "单尺寸回执" }) as Project;
  const path = "/api/canvases/" + project.id;
  const save = (revision: number, document: Project["document"]) => session.write(path + "/document", {
    title: project.title, expected_revision: revision, document,
  }, "PUT");
  await save(project.revision, { ...project.document, nodes: [source] });

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ baseURL: origin, viewport: { width: 1440, height: 960 } });
    await context.addCookies([{ name: "fm_session", value: session.cookie.slice("fm_session=".length), url: origin }]);
    const page = await context.newPage();
    await page.goto("/studio");
    await page.getByRole("button", { name: "画布", exact: true }).click();
    await page.getByRole("link", { name: "打开画布 " + project.title, exact: true }).click();
    const requests: string[] = [];
    const receipts: { submitted: { node: string; job_id: number }[]; exact_total_credits: string }[] = [];
    await page.route("**/batch-runs", async route => {
      requests.push(route.request().postData()!);
      // The second independently approved output loses its request before admission.
      if (requests.length === 2) return route.abort("failed");
      const result = await route.fetch();
      assert.equal(result.status(), 200, await result.text());
      receipts.push(await result.json());
      if (requests.length === 1) return route.abort("failed");
      return route.fulfill({ response: result });
    });
    const submitOneSize = async () => {
      const sizes = await openSizes(page, source);
      await sizes.getByRole("checkbox", { name: "电商主图 1:1" }).check();
      await sizes.getByRole("button", { name: /^生成方式与积分/ }).click();
      const model = sizes.getByLabel("多尺寸模型");
      if (await model.count()) await model.selectOption(published.items[0].catalog_id);
      else await sizes.getByRole("button", { name: "智能生成", exact: true }).click();
      await expect(sizes.getByRole("button", { name: "生成方式与积分 ✦ 2.5" })).toBeVisible();
      await sizes.getByRole("button", { name: "生成", exact: true }).click();
      await expect(page.getByRole("button", { name: "重试原提交" })).toBeEnabled();
    };
    await submitOneSize();
    assert.equal(receipts[0].submitted.length, 1);
    assert.equal(receipts[0].exact_total_credits, "2.5");
    const original = JSON.parse(requests[0]);
    assert.deepEqual(original.node_ids, [receipts[0].submitted[0].node]);
    await page.reload();
    await submitOneSize();
    const second = JSON.parse(requests[1]);
    const other = second.node_ids[0];
    assert.notEqual(second.uid, original.uid);
    assert.notEqual(other, original.node_ids[0]);
    const graph: Project = await session.read(path);
    assert.ok([original.node_ids[0], other].every(id => graph.document.nodes.some(n => n.id === id)));
    await save(graph.revision, { ...graph.document, nodes: [source], edges: [] });

    // Foreign records sharing this browser must stay outside the current canvas.
    await page.evaluate(({ original, project, state }) => {
      for (const [owner, workspace, id, node] of [
        [state.me.id + 1, project.workspace, project.id, "other-owner"],
        [state.me.id, project.workspace + 1, project.id, "other-workspace"],
        [state.me.id, project.workspace, "other-project", "other-canvas"],
      ] as const) {
        const body = { ...original, uid: crypto.randomUUID(), node_ids: [node] };
        const key = "fm-batch-request:" + JSON.stringify([owner, workspace, id, [node], ["image"]]);
        localStorage.setItem(key, JSON.stringify(body));
      }
    }, { original, project, state });
    await page.reload();
    const pending = page.getByRole("button", { name: /待确认的提交/ });
    await expect(pending).toContainText("2");
    await pending.click();
    const list = page.getByRole("dialog", { name: "待确认的提交", exact: true });
    await expect(list.getByRole("button", { name: new RegExp(other) })).toBeVisible();
    await list.getByRole("button", { name: new RegExp(original.node_ids[0]) }).click();
    const retry = page.getByRole("button", { name: "重试原提交" });
    await expect(retry).toBeEnabled();
    assert.equal(requests.length, 2, "Opening the canvas and reviewing the pending order must be read-only");
    await retry.click();
    await expect(pending).toContainText("1");
    assert.deepEqual(requests, [requests[0], requests[1], requests[0]]);
    assert.deepEqual(receipts[1], receipts[0]);
    assert.deepEqual((await platform.db.query(
      "SELECT j.public_id, l.amount FROM jobs j JOIN ledger l ON l.job_id=j.id AND l.action='hold'",
    )).rows.map(row => [Number(row.public_id), Number(row.amount)]), [[receipts[0].submitted[0].job_id, 2.5]]);
    assert.equal((await platform.db.query("SELECT id FROM jobs")).rows.length, 1);
    assert.equal((await platform.db.query("SELECT uid FROM canvas_batch_runs")).rows.length, 1);
    await page.unroute("**/batch-runs");
    console.log("PASS /studio single-size lost receipt after removal and reload: two scoped pending orders, identical request, one job and one 2.5-credit hold");
    // A persisted envelope may now fail schema validation before the server can
    // see that it already dispatched a job. Recover the abandoned claim by UID.
    const obsolete = { ...original, executable_keys: Array.from({ length: 483 }, (_, i) => "old-" + i + ":video") };
    const storedKey = "fm-batch-request:" + JSON.stringify([
      state.me.id, project.workspace, project.id, original.node_ids, ["image"],
    ]);
    await page.evaluate(({ key, body }) => localStorage.setItem(key, JSON.stringify(body)), { key: storedKey, body: obsolete });
    await platform.db.query(`UPDATE canvas_batch_runs SET status='in_progress', response='{}'::jsonb,
      updated_at=now()-interval '2 minutes' WHERE uid=$1`, [original.uid]);
    const attempts: unknown[] = [];
    await page.route("**/batch-runs", async route => {
      const body = route.request().postDataJSON();
      attempts.push(body);
      const result = await route.fetch();
      if (result.ok()) {
        assert.deepEqual((await result.json()).submitted, receipts[0].submitted);
        // A failure after the server recovered the job must keep the original body for another replay.
        if (attempts.length === 2) return route.abort("failed");
      }
      return route.fulfill({ response: result });
    });
    await page.reload();
    await pending.click();
    await list.getByRole("button", { name: new RegExp(original.node_ids[0]) }).click();
    await retry.click();
    await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
    const { executable_keys: _ignored, ...signed } = obsolete;
    assert.deepEqual(attempts, [obsolete, signed]);
    assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), storedKey), obsolete);
    await retry.click();
    await expect(pending).toContainText("1");
    assert.deepEqual(attempts, [obsolete, signed, obsolete, signed]);
    assert.equal((await platform.db.query("SELECT id FROM jobs")).rows.length, 1);
    assert.equal((await platform.db.query("SELECT id FROM ledger WHERE action='hold'")).rows.length, 1);
    await page.unroute("**/batch-runs");
    await pending.click();
    await list.getByRole("button", { name: new RegExp(other) }).click();
    await retry.click();
    await expect(pending).toHaveCount(0);
    assert.equal((await platform.db.query("SELECT id FROM jobs")).rows.length, 1);

    await verifySharedLegacy(page, platform, session, origin, published.items[0].catalog_id);
    await verifyLargeGroup(page, platform, session, connection.id, state.me.id);
    await verifySameRevisionLegacy(page, platform, session, published.items[0].catalog_id);
  } finally {
    await browser.close();
  }
}

async function verifySameRevisionLegacy(page: Page, platform: Platform, owner: StudioClient, model: string) {
  const project: Project = await owner.write("/api/canvases", { title: "余额用尽后查看原回执" });
  const path = "/api/canvases/" + project.id;
  const shot = { ...newNode("image", 0, 0, 1), id: "photo", prompt: "灯塔", params: { model }, use_media: false };
  const saved = await owner.write(path + "/document", {
    expected_revision: project.revision, title: project.title, document: { nodes: [shot], edges: [] },
  }, "PUT");
  const selection = { expected_revision: saved.revision, node_ids: [shot.id], stages: ["image"] };
  await platform.db.query(`UPDATE wallets SET balance=held+2.5 WHERE workspace_id=(
    SELECT id FROM workspaces WHERE public_id=$1)`, [project.workspace]);
  const quote = await owner.write(path + "/batch-precheck", selection);
  assert.equal(quote.summary.exact_available_credits, "2.5");
  const uid = randomUUID();
  const accepted = await owner.write(path + "/batch-runs", {
    ...selection, uid, precheck_token: quote.precheck_token, price_revision: quote.price_revision,
    expected_total_credits: "2.5",
  });
  assert.equal(accepted.submitted.length, 1);
  const job = accepted.submitted[0].job_id;
  await expect.poll(async () => (await platform.db.query("SELECT state FROM jobs WHERE public_id=$1", [job])).rows[0].state,
    { timeout: 30_000 }).toBe("completed");
  assert.equal((await owner.read(path)).revision, saved.revision);
  const current = await owner.write(path + "/batch-precheck", selection);
  assert.equal(current.summary.runnable, 1);
  assert.equal(current.summary.exact_available_credits, "0");
  assert.equal(current.summary.sufficient, false);
  // Simulate a crash after the link committed, before the receipt was sealed.
  await platform.db.query("UPDATE canvas_batch_runs SET status='in_progress', response='{}', updated_at=now() WHERE uid=$1", [uid]);
  const legacyKey = `fm-batch-uid:${project.workspace}:${project.id}:${shot.id}:image`;
  await page.evaluate(({ key, uid }) => { localStorage.clear(); localStorage.setItem(key, uid); }, { key: legacyKey, uid });
  const requests: unknown[] = [];
  let prechecks = 0;
  page.on("request", req => {
    if (req.url().endsWith(path + "/batch-runs")) requests.push(req.postDataJSON());
    if (req.url().endsWith(path + "/batch-precheck")) prechecks++;
  });
  await page.goto("/studio");
  await page.getByRole("button", { name: "画布", exact: true }).click();
  await page.getByRole("link", { name: "打开画布 " + project.title, exact: true }).click();
  const pending = page.getByRole("button", { name: /待确认的提交/ });
  await pending.click();
  await page.getByRole("dialog", { name: "待确认的提交" }).getByRole("button", { name: /图片生成/ }).click();
  const recover = page.getByRole("button", { name: "恢复原回执" });
  await expect(recover).toBeEnabled();
  assert.deepEqual(requests, []);
  const lookup = () => page.waitForResponse(r => r.url().endsWith(path + "/batch-runs"));
  const active = lookup();
  await recover.click();
  assert.equal((await active).status(), 409);
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("处理中");
  await platform.db.query("UPDATE canvas_batch_runs SET updated_at=now()-interval '2 minutes' WHERE uid=$1", [uid]);
  const stale = lookup();
  await recover.click();
  const result = await stale;
  assert.equal(result.status(), 200, await result.text());
  assert.deepEqual(await result.json(), accepted);
  await expect(pending).toHaveCount(0);
  const read = { ...selection, uid, receipt_only: true };
  assert.deepEqual(requests, [read, read]);
  assert.equal(prechecks, 0);
  const holds = await platform.db.query(`SELECT j.public_id,l.amount FROM jobs j JOIN ledger l ON j.id=l.job_id
    JOIN canvas_job_links link ON j.id=link.job_id JOIN documents d ON d.id=link.project_id
    WHERE d.public_id=$1 AND l.action='hold'`, [project.id]);
  assert.deepEqual(holds.rows.map(r => [Number(r.public_id), Number(r.amount)]), [[job, 2.5]]);
  console.log("PASS /studio UID-only receipt at zero balance: active lease stays pending, stale lease returns the original job and one hold");

  // A+B originally cost 5. Another order occupies B while the user reviews a
  // replacement quote for A. Finish B with the real worker before confirming.
  const interrupted = randomUUID();
  const other = { ...shot, id: "second", x: 360 };
  const both = await owner.write(path + "/document", {
    expected_revision: saved.revision, title: project.title, document: { nodes: [shot, other], edges: [] },
  }, "PUT");
  const pair = { ...selection, expected_revision: both.revision, node_ids: [shot.id, other.id] };
  await platform.db.query("UPDATE wallets SET balance=held+7.5 WHERE workspace_id=(SELECT id FROM workspaces WHERE public_id=$1)", [project.workspace]);
  const original = await owner.write(path + "/batch-precheck", pair);
  assert.equal(original.summary.exact_total_credits, "5");
  await platform.db.query(`INSERT INTO canvas_batch_runs(owner_id,project_id,uid,request_hash,status,expected_revision,allowed_keys,response,updated_at)
    SELECT owner_id,project_id,$1,request_hash,'in_progress',revision,executable_keys,'{}',now()-interval '2 minutes'
      FROM canvas_precheck_tickets WHERE token=$2`, [interrupted, original.precheck_token]);
  const pairKey = `fm-batch-uid:${project.workspace}:${project.id}:${pair.node_ids.join(",")}:image`;
  await page.evaluate(({ key, uid }) => localStorage.setItem(key, uid), { key: pairKey, uid: interrupted });
  const admit = (node: string, itemUid: string) => {
    const checked = original.items.find((item: { node_id: string }) => item.node_id === node);
    return owner.write(path + "/nodes/" + node + "/runs", { uid: itemUid, expected_revision: pair.expected_revision,
      price_revision: original.price_revision, price_revision_id: checked.price_revision_id,
      route_revision: checked.route_revision, max_charge: checked.exact_credits });
  };
  const settled = (id: number) => expect.poll(async () =>
    (await platform.db.query("SELECT state FROM jobs WHERE public_id=$1", [id])).rows[0].state, { timeout: 30_000 }).toBe("completed");
  const readIncomplete = async () => {
    await page.reload();
    await pending.click();
    await page.getByRole("dialog", { name: "待确认的提交" }).getByRole("button", { name: /图片生成/ }).click();
    const incomplete = lookup();
    await recover.click();
    assert.equal((await (await incomplete).json()).code, "batch_receipt_incomplete");
  };
  const confirm = page.getByRole("button", { name: /确认冻结 2.5 积分/ });
  const queue = new Queue(generationQueueName, { connection: redisConnection(process.env.REDIS_URL!) });
  try {
    await queue.pause();
    const unrelated = await admit(other.id, randomUUID());
    await readIncomplete();
    await expect(confirm).toBeEnabled();
    assert.deepEqual(requests.slice(2), [{ ...pair, uid: interrupted, receipt_only: true }]);
    await queue.resume();
    await settled(unrelated.id);
    // Even if the shared hint disappears, a rejected replacement still knows
    // its owner's original UID and must keep it recoverable after a reload.
    await page.evaluate(key => localStorage.removeItem(key), pairKey);
    const changed = lookup();
    await confirm.click();
    const rejected = await changed;
    assert.equal((await rejected.json()).code, "batch_precheck_required");
    assert.notEqual(rejected.request().postDataJSON().uid, interrupted);
    assert.equal(rejected.request().postDataJSON().retry_of, interrupted);
    await expect(page.getByRole("button", { name: /确认冻结 5 积分/ })).toBeEnabled();
  } finally {
    await queue.resume();
    await queue.close();
  }

  // Now A has actually been admitted under the old UID, and has completed.
  // A fresh ordinary quote would include A again. The replacement may only buy B.
  const first = await admit(shot.id, canvasBatchItemUid(interrupted, project.id, shot.id, "image"));
  await settled(first.id);
  await readIncomplete();
  await expect(confirm).toBeEnabled();
  // Lose the response after admission while this dialog still has the old UID.
  let admitted: unknown;
  await page.route("**/batch-runs", async route => {
    const result = await route.fetch();
    assert.equal(result.status(), 200, await result.text());
    admitted = await result.json();
    return route.fulfill({ status: 503, json: { detail: "回执暂未送达" } });
  }, { times: 1 });
  await confirm.click();
  await expect(page.getByRole("button", { name: "重试原提交" })).toBeEnabled();
  const retry = lookup();
  await page.getByRole("button", { name: "重试原提交" }).click();
  const resumed = await retry;
  assert.equal(resumed.status(), 200, await resumed.text());
  assert.notEqual(resumed.request().postDataJSON().uid, interrupted);
  assert.equal(resumed.request().postDataJSON().retry_of, interrupted);
  assert.ok(resumed.request().postDataJSON().precheck_token);
  const newReceipt = await resumed.json();
  assert.deepEqual(newReceipt.submitted.map((s: { node: string }) => s.node), [other.id]);
  assert.deepEqual(newReceipt, admitted);
  assert.deepEqual(requests.at(-2), requests.at(-1));
  const prior = await owner.write(path + "/batch-runs", { ...pair, uid: interrupted, receipt_only: true });
  assert.deepEqual(prior.submitted, [{ node: shot.id, stage: "image", job_id: first.id }]);
  assert.equal((await platform.db.query(`SELECT l.id FROM ledger l JOIN canvas_job_links link ON link.job_id=l.job_id
    JOIN documents d ON d.id=link.project_id WHERE d.public_id=$1 AND l.action='hold'`, [project.id])).rows.length, 4);
  await expect(pending).toHaveCount(0);
  console.log("PASS /studio rejects a changed A+B quote and confirms only the remaining image under a new UID");
}

async function verifyLargeGroup(page: Page, platform: Platform, session: StudioClient, connection: string, userId: number) {
  await ensureBuiltinEdgeTts(platform);
  const access = "/api/admin/model-access";
  const { draft } = await session.write(access + "/drafts/" + randomUUID(), {
    expected_revision: 0, connection_id: connection, connection_revision: 1, upstream_id: "suite-video",
    purpose: "video", price: "0.01", overrides: { protocol: "new-api-videos", durations: [8] },
  }, "PUT");
  const pub = await session.write(access + "/publications", {
    uid: randomUUID(), items: [{ action: "create", draft_id: draft.id, draft_revision: draft.revision }],
  });
  const project = await session.write("/api/canvases", { title: "大组预检" }) as Project;
  const path = "/api/canvases/" + project.id;
  const group = { ...newNode("group", 0, 0, 1), id: "group", stack_collapsed: false };
  await session.write(path + "/document", {
    expected_revision: project.revision, title: project.title, document: {
      edges: [], nodes: [group, ...Array.from({ length: 161 }, (_, i) => ({
        id: "shot-" + i, type: "video", x: 1500 + i * 300, y: 400, parent_id: group.id,
        prompt: "街景", params: { model: pub.items[0].catalog_id, seconds: 8 },
        narration_text: "午后", dialogue_lines: [{ id: "voice", speaker: "林", text: "出发" }],
      }))],
    },
  }, "PUT");
  await page.goto("/canvas/" + project.id);
  const nextQuote = async () => {
    const res = await page.waitForResponse(r => new URL(r.url()).pathname === path + "/batch-precheck");
    assert.equal(res.status(), 200, await res.text());
    return res.json();
  };
  const [quote] = await Promise.all([nextQuote(), page.getByRole("button", { name: "局部重跑", exact: true }).click()]);
  assert.equal(quote.executable_keys.length, 483, JSON.stringify(quote.items.slice(0, 3)));
  const confirm = page.getByRole("button", { name: /确认冻结.*483 项/ });
  await expect(confirm).toBeEnabled();
  // Expire the ticket so admission exercises the real request schema without dispatching 483 jobs.
  await platform.db.query("DELETE FROM canvas_precheck_tickets WHERE token=$1", [quote.precheck_token]);
  const [rejected, requoted] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith("/batch-runs")), nextQuote(), confirm.click(),
  ]);
  assert.equal(rejected.status(), 409, "A valid group selection must reach the ticket check");
  assert.equal((await rejected.json()).code, "batch_precheck_required");
  const original = rejected.request().postDataJSON();
  assert.ok(!Object.hasOwn(original, "executable_keys"));
  assert.ok(requoted.precheck_token);
  assert.equal(requoted.executable_keys.length, 483);
  await expect(confirm).toBeEnabled();

  // Upgrade a stored body from the version that echoed the entire server-owned key list.
  const old = { ...original, executable_keys: quote.executable_keys, uid: randomUUID() };
  const key = "fm-batch-request:" + JSON.stringify([userId, project.workspace, project.id, [group.id], [...old.stages].sort()]);
  await page.evaluate(({ key, old }) => localStorage.setItem(key, JSON.stringify(old)), { key, old });
  await page.reload();
  await page.getByRole("button", { name: "局部重跑", exact: true }).click();
  const retry = page.getByRole("button", { name: "重试原提交" });
  await expect(retry).toBeEnabled();
  const [invalidResponse, replacementQuote] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith("/batch-runs")), nextQuote(), retry.click(),
  ]);
  assert.equal(invalidResponse.status(), 422);
  assert.deepEqual(invalidResponse.request().postDataJSON(), old);
  assert.ok(replacementQuote.precheck_token);
  assert.equal(replacementQuote.executable_keys.length, 483);
  await expect(confirm).toBeEnabled();
  assert.equal((await platform.db.query("SELECT uid FROM canvas_batch_runs WHERE uid=$1", [old.uid])).rows.length, 0);
  const claimed = { ...old, uid: randomUUID(), precheck_token: replacementQuote.precheck_token };
  await platform.db.query(`INSERT INTO canvas_batch_runs(owner_id,project_id,uid,request_hash,status,expected_revision,allowed_keys,response,updated_at)
    SELECT owner_id,project_id,$1,request_hash,'in_progress',revision,executable_keys,
           jsonb_build_object('target_quotes',target_quotes,'precheck_token',token,'price_revision',price_revision),now()-interval '2 minutes'
      FROM canvas_precheck_tickets WHERE token=$2`, [claimed.uid, claimed.precheck_token]);
  await platform.db.query("DELETE FROM canvas_precheck_tickets WHERE token=$1", [replacementQuote.precheck_token]);
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith("fm-batch-request:")) throw new DOMException("Storage full", "QuotaExceededError");
      write.call(this, key, value);
    };
  });
  let posts = 0;
  page.on("request", req => { if (req.url().endsWith("/batch-runs")) posts++; });
  await confirm.click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("保存提交记录");
  assert.equal(posts, 0);
  console.log("PASS 161 video nodes and 483 runnable items reach ticket validation; an unclaimed old 422 returns to an explicit quote");

  // The first native video is already paid when the administrator publishes the next catalog revision.
  const shot = replacementQuote.items.find((item: { node_id: string; stage: string }) => item.node_id === "shot-0" && item.stage === "video");
  const job = await session.write(path + "/nodes/shot-0/runs", {
    uid: canvasBatchItemUid(claimed.uid, project.id, "shot-0", "video"), expected_revision: claimed.expected_revision,
    price_revision: claimed.price_revision, route_revision: shot.route_revision, price_revision_id: shot.price_revision_id, max_charge: shot.exact_credits,
  });
  const { pricing } = await session.read("/api/state");
  const publication = await session.write("/api/settings/prices", {
    expected_revision: pricing.revision,
    values: Object.fromEntries(pricing.items.map((p: { key: string; amount: number | null }) => [p.key, p.amount])),
  }, "PUT");
  assert.equal(publication.revision, claimed.price_revision + 1);
  await page.goto("/studio");
  await page.evaluate(({ key, claimed }) => localStorage.setItem(key, JSON.stringify(claimed)), { key, claimed });
  await page.getByRole("button", { name: "画布", exact: true }).click();
  await page.getByRole("link", { name: "打开画布 " + project.title, exact: true }).click();
  await page.getByRole("button", { name: "局部重跑", exact: true }).click();
  const prechecks: string[] = [];
  page.on("request", r => { if (r.url().endsWith(path + "/batch-precheck")) prechecks.push(r.postDataJSON().retry_of); });
  const [partial] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith(path + "/batch-runs") && !r.request().postDataJSON().executable_keys), retry.click(),
  ]);
  assert.equal(partial.status(), 409);
  const failure = await partial.json();
  assert.equal(failure.code, "batch_receipt_incomplete");
  assert.equal(failure.detail, "积分价格已更新，请确认新价格后重新提交");
  const hint = `fm-batch-receipt:${userId}:fm-batch-uid:${project.workspace}:${project.id}:${group.id}:${[...old.stages].sort().join(",")}`;
  await expect.poll(() => page.evaluate(({ key, hint }) => [localStorage.getItem(key) === null, localStorage.getItem(hint)], { key, hint }))
    .toEqual([true, claimed.uid]);
  await expect(page.getByRole("button", { name: /确认冻结.*482 项/ })).toBeEnabled();
  assert.equal(prechecks.at(-1), claimed.uid);
  const holds = await platform.db.query(`SELECT j.public_id FROM canvas_job_links link JOIN documents d ON d.id=link.project_id
    JOIN jobs j ON j.id=link.job_id JOIN ledger l ON l.job_id=j.id AND l.action='hold' WHERE d.public_id=$1`, [project.id]);
  assert.deepEqual(holds.rows.map(r => Number(r.public_id)), [job.id]);
  console.log("PASS /studio migrates an oversized partial receipt and explicitly quotes the 482 outstanding targets with one existing hold");
}

async function verifySharedLegacy(page: Page, platform: Platform, owner: StudioClient, origin: string, model: string) {
  const team = await owner.write("/api/workspaces", { name: "共享画布", members: [] });
  const invite = await owner.write("/api/invite-codes", {
    name: "回执验收", expires: null, grant_credits: false, initial_credits: 0, team_id: team.id,
  });
  const member = studio(origin);
  await member.signIn("/api/register", {
    name: "batch-member", nickname: "成员", password: randomUUID(), code: invite.code,
  });
  await owner.write("/api/admin/credits/adjust", {
    workspace: team.id, amount: 100, note: "回执验收", uid: randomUUID(),
  });
  const project: Project = await owner.json(await owner.request("/api/canvases", "POST", { title: "共享回执" }, {
    "X-Workspace-Id": String(team.id),
  }));
  const path = "/api/canvases/" + project.id;
  const group = { ...newNode("group", 0, 0, 1), id: "shared-group", stack_collapsed: false };
  const shot = { ...newNode("image", 450, 300, 1), id: "photo", parent_id: group.id, params: { model }, prompt: "灯塔" };
  const saved = await owner.write(path + "/document", {
    expected_revision: project.revision, title: project.title, document: { nodes: [group, shot], edges: [] },
  }, "PUT");
  const selection = { expected_revision: saved.revision, node_ids: [group.id], stages: ["image", "video", "narration", "dialogue"] };
  const ticket = await owner.write(path + "/batch-precheck", selection);
  const uid = randomUUID();
  const approved = { ...selection, uid, price_revision: ticket.price_revision, precheck_token: ticket.precheck_token,
    expected_total_credits: ticket.summary.exact_total_credits };
  // Receipt lookup must never turn a valid ticket into a first job.
  const missing = await owner.request(path + "/batch-runs", "POST", { ...approved, receipt_only: true });
  assert.equal(missing.status, 409);
  assert.equal((await platform.db.query("SELECT uid FROM canvas_batch_runs WHERE uid=$1", [uid])).rows.length, 0);
  const accepted = await owner.write(path + "/batch-runs", approved);
  assert.equal(accepted.submitted.length, 1);
  const job = accepted.submitted[0].job_id;
  await expect.poll(async () => (await platform.db.query("SELECT state FROM jobs WHERE public_id=$1", [job])).rows[0].state,
    { timeout: 30_000 }).toBe("completed");

  assert.deepEqual(await member.read(path + "/batch-runs/" + uid), { status: "missing" });
  const legacyKey = ["fm-batch-uid", team.id, project.id, group.id, [...selection.stages].sort().join(",")].join(":");
  await page.evaluate(({ key, uid }) => localStorage.setItem(key, uid), { key: legacyKey, uid });
  const openAs = async (session: StudioClient) => {
    await page.context().addCookies([{ name: "fm_session", value: session.cookie.slice("fm_session=".length), url: origin }]);
    await page.goto("/canvas/" + project.id + "?workspace=" + team.id);
    await expect(page.getByRole("button", { name: "局部重跑" })).toBeVisible();
  };
  const pending = page.getByRole("button", { name: /待确认的提交/ });
  await openAs(member);
  await expect(pending).toHaveCount(0);
  await page.getByRole("button", { name: "局部重跑" }).click();
  const response = page.waitForResponse(r => r.url().endsWith("/batch-runs"));
  await page.getByRole("button", { name: /确认冻结 2.5 积分/ }).click();
  const result = await response;
  assert.equal(result.status(), 200, await result.text());
  const memberReceipt = await result.json();
  assert.notEqual(memberReceipt.submitted[0].job_id, job);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), legacyKey), uid, "B cannot consume A's upgrade hint");
  assert.notEqual(result.request().postDataJSON().uid, uid, "B's authorized order gets an independent UID");

  const theirs = result.request().postDataJSON();
  const memberId = (await member.read("/api/state")).me.id;
  const memberKey = "fm-batch-request:" + JSON.stringify([memberId, team.id, project.id, [group.id], [...selection.stages].sort()]);
  // Restore the on-disk state of a member tab whose successful response was lost.
  await page.evaluate(({ key, body }) => localStorage.setItem(key, JSON.stringify(body)), { key: memberKey, body: theirs });
  await page.reload();
  await pending.click();
  await page.getByRole("dialog", { name: "待确认的提交" }).getByRole("button", { name: /2.5 积分/ }).click();
  await expect(page.getByRole("button", { name: "重试原提交" })).toBeEnabled();
  // Switch the shared cookie while that tab still displays the member's order.
  await page.context().addCookies([{ name: "fm_session", value: owner.cookie.slice("fm_session=".length), url: origin }]);
  const switched = page.waitForResponse(r => r.url().endsWith("/batch-runs"));
  await page.getByRole("button", { name: "重试原提交" }).click();
  await switched;
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("账号");
  assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), memberKey), theirs);

  await openAs(owner);
  await pending.click();
  await page.getByRole("dialog", { name: "待确认的提交" }).getByRole("button", { name: /2.5 积分/ }).click();
  await page.getByRole("button", { name: "查看原回执" }).click();
  await expect(pending).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "局部重跑" })).toBeVisible();
  await expect(pending).toHaveCount(0);
  await openAs(member);
  await pending.click();
  await page.getByRole("dialog", { name: "待确认的提交" }).getByRole("button", { name: /2.5 积分/ }).click();
  const replayed = page.waitForResponse(r => r.url().endsWith("/batch-runs"));
  await page.getByRole("button", { name: "重试原提交" }).click();
  assert.deepEqual(await (await replayed).json(), memberReceipt);
  await expect(pending).toHaveCount(0);
  await openAs(owner);
  const claims = await platform.db.query(`
    SELECT b.owner_id,b.uid,b.response FROM canvas_batch_runs b JOIN documents d ON d.id=b.project_id WHERE d.public_id=$1
  `, [project.id]);
  assert.equal(claims.rows.length, 2);
  assert.equal(new Set(claims.rows.map(row => row.owner_id)).size, 2);
  assert.deepEqual(claims.rows.find(row => row.uid === uid)?.response, accepted);
  // The UID-only client also existed before claim recovery. It did not save
  // a ticket. After another edit it can recover only already-linked jobs.
  await page.evaluate(({ key, uid }) => { localStorage.clear(); localStorage.setItem(key, uid); }, { key: legacyKey, uid });
  const current = await owner.read(path);
  await platform.db.query(`UPDATE canvas_batch_runs SET status='in_progress', response='{}'::jsonb,
    expected_revision=$2, updated_at=now()-interval '2 minutes' WHERE uid=$1`, [uid, current.revision]);
  const foreign = await member.request(path + "/batch-precheck", "POST", { ...selection, retry_of: uid });
  assert.equal(foreign.status, 409, "A shared canvas does not authorize replacing its other owner's claim");
  await owner.write(path + "/document", {
    title: project.title, expected_revision: current.revision, document: { nodes: [], edges: [] },
  }, "PUT");
  await page.reload();
  await pending.click();
  await page.getByRole("dialog", { name: "待确认的提交" }).getByRole("button", { name: /shared-group/ }).click();
  const recover = page.getByRole("button", { name: "恢复原回执" });
  await expect(recover).toBeEnabled();
  const recovered = page.waitForResponse(r => r.url().endsWith("/batch-runs"));
  await recover.click();
  const final = await recovered;
  assert.deepEqual((await final.json()).submitted, accepted.submitted);
  await expect(pending).toHaveCount(0);
  assert.equal((await platform.db.query("SELECT id FROM jobs")).rows.length, 3);
  console.log("PASS shared browser: member submits independently and the owner can still recover the original legacy receipt");
}
