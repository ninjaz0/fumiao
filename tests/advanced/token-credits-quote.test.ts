import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { OriginalBudgets } from "@fumiao/original-api/budgets-api.js";
import { OriginalModelAccess } from "@fumiao/original-api/model-access.js";
import { OriginalAgentPolicies } from "@fumiao/original-api/proposals.js";
import { OriginalApiTokens } from "@fumiao/original-api/tokens.js";
import { ModelAccessConnections } from "@fumiao/platform/model-access/connections.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { canvasRunsFixture } from "../helpers/canvas-runs.js";

async function fixture(t: test.TestContext) {
  const f = await canvasRunsFixture();
  const app = await createOriginalApp(f.p);
  await app.listen(0, "127.0.0.1");
  t.after(async () => {
    await app.close();
    await f.cleanup();
  });
  const url = await app.getUrl();
  const headers = {
    Origin: "http://localhost:3000",
    "Content-Type": "application/json",
  };
  const login = await fetch(url + "/api/login", {
    method: "POST",
    headers,
    body: JSON.stringify({ name: "admin", password: "canvas-storage-fixture" }),
  });
  assert.equal(login.status, 200);
  const session = {
    Cookie: login.headers.get("set-cookie")!.split(";")[0],
    "X-Workspace-Id": String(f.team.public_id),
  };
  async function request(auth: Record<string, string>, path: string, body?: unknown, status = 200) {
    const res = await fetch(url + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...headers, ...auth },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    assert.equal(res.status, status, path + " " + JSON.stringify(data));
    return data;
  }
  async function issue(scopes: string[]) {
    const grant = await request(session, "/api/tokens", {
      name: "Desktop",
      scopes,
    });
    assert.deepEqual(grant.scopes, scopes);
    assert.equal(grant.workspace, Number(f.team.public_id));
    return { Authorization: "Bearer " + grant.token };
  }
  return { ...f, request, session, issue };
}

test("workspace tokens can read balances and standalone prices independently without ledger or canvas access", async (t) => {
  const f = await fixture(t);
  const { session, request, issue } = f;
  const team = Number(f.team.public_id);
  const other = String(f.workspace.public_id);
  const input = { kind: "image", model: "gpt-image-2.6-sunburst" };
  await request(session, "/api/admin/credits/adjust", {
    workspace: team,
    uid: randomUUID(),
    amount: 17,
    note: "private ledger note",
  });
  await f.db.query("UPDATE wallets SET held=1.25 WHERE workspace_id=$1", [f.team.id]);
  const browser = await request(session, "/api/credits");
  assert.equal(browser.history[0].note, "private ledger note");
  assert.equal(browser.wallet.exact.available, "1015.75");
  const list = await request(session, "/api/tokens");
  for (const scope of ["credits:read", "quote:read"]) assert.ok(list.available_scopes.includes(scope));
  const balance = await issue(["credits:read"]);
  const quote = await issue(["quote:read"]);
  const both = await issue(["credits:read", "quote:read"]);
  const canvas = await issue(["canvas:read"]);
  const old = await issue(["job:submit", "job:read", "asset:read", "asset:write"]);
  await request({ ...session, ...quote }, "/api/credits", undefined, 403);
  assert.deepEqual(await request({ ...session, ...balance }, "/api/credits"), {
    wallet: browser.wallet,
  });
  const sessionQuote = await request(session, "/api/quotes/job", input);
  await request(session, "/api/logout", {});

  assert.deepEqual(await request(balance, "/api/credits?before=100"), {
    wallet: browser.wallet,
  });
  await request(balance, "/api/quotes/job", input, 403);
  await request(quote, "/api/credits", undefined, 403);
  const price = await request(quote, "/api/quotes/job", input);
  assert.deepEqual(price, {
    ...input,
    credits: 2,
    max_charge: "2",
    price_revision: (await f.catalog.prices()).revision,
  });
  assert.deepEqual(await request(both, "/api/quotes/job", input), {
    ...price,
    available_credits: 1015.75,
    exact_available_credits: "1015.75",
    sufficient: true,
  });
  assert.deepEqual(await request(both, "/api/quotes/job", input), sessionQuote);
  for (const [path, payload] of [
    ["/api/credits", undefined],
    ["/api/quotes/job", input],
  ] as const) {
    await request({ ...both, "X-Workspace-Id": other }, path, payload, 403);
    await request(both, path + "?workspace=" + other, payload, 403);
    await request(canvas, path, payload, 403);
    await request(old, path, payload, 403);
    await request(session, path, payload, 401);
  }
  for (const path of [
    "/api/credits/statement",
    "/api/admin/credits",
    "/api/canvases",
    "/api/state",
    "/api/tokens",
  ])
    await request(both, path, undefined, 403);
  for (const path of [
    "/api/admin/credits/adjust",
    "/api/recharge/orders",
    "/api/redeem",
    "/api/subscriptions/subscribe",
    "/api/image-jobs",
    "/api/jobs",
    "/api/estimate",
  ])
    await request(both, path, {}, 403);
  await request(both, "/api/quotes/batch", { items: [input] }, 403);
  await request(canvas, "/api/quotes/batch", { items: [input] });
  await request(
    both,
    "/api/quotes/job",
    {
      ...input,
      canvas_tail: { project: "a".repeat(32), parent: "node" },
    },
    422,
  );
  await request(both, "/api/quotes/job", { ...input, workspace: other }, 422);
  await request(both, "/api/quotes/job", { ...input, refs: ["a".repeat(32)] }, 422);
  assert.deepEqual(await request(balance, "/api/credits"), {
    wallet: browser.wallet,
  });
  await f.db.query("UPDATE wallets SET held=1016 WHERE workspace_id=$1", [f.team.id]);
  assert.equal((await request(both, "/api/quotes/job", input)).sufficient, false);
  assert.deepEqual(await request(quote, "/api/quotes/job", input), price);

  const member = await new OriginalApiTokens(f.p).create(
    f.member,
    { name: "member", scopes: ["quote:read", "credits:read"] },
    String(team),
  );
  const memberHeaders = { Authorization: "Bearer " + member.token };
  await request(memberHeaders, "/api/credits");
  await f.db.query("DELETE FROM members WHERE workspace_id=$1 AND user_id=$2", [f.team.id, f.member.id]);
  await request(memberHeaders, "/api/credits", undefined, 403);
  await request(memberHeaders, "/api/quotes/job", input, 403);
});

test("a desktop token can submit quoted native image and video jobs only under the workspace spending policy", async (t) => {
  const f = await fixture(t);
  const connections = new ModelAccessConnections(f.db, f.p);
  const connection = await connections.create({
    base_url: "https://1.1.1.1/v1",
    api_key: "synthetic-fixture",
    default_video_protocol: "new-api-videos",
  });
  const drafts = [];
  for (const kind of ["image", "video"]) {
    const id = randomUUID();
    await connections.saveDraft(id, {
      expected_revision: 0,
      connection_id: connection.id,
      connection_revision: 1,
      upstream_id: "fixture-" + kind,
      purpose: kind,
      price: kind === "image" ? "0.125001" : "3",
      ...(kind === "video" && { overrides: { durations: [4, 8] } }),
    });
    drafts.push({ draft_id: id, draft_revision: 1, action: "create" });
  }
  const { items } = await new OriginalModelAccess(f.identity).publish(f.admin, {
    uid: randomUUID(),
    items: drafts,
  });
  const workspace = String(f.team.public_id);
  const { request } = f;
  const auth = {
    ...(await f.issue([
      "job:submit",
      "job:read",
      "asset:read",
      "asset:write",
      "credits:read",
      "quote:read",
    ])),
    "X-Workspace-Id": workspace,
  };
  await request(f.session, "/api/logout", {});
  const image = { model: items[0].catalog_id, params: {} };
  const video = { model: items[1].catalog_id, seconds: 8 };
  const quote = await request(auth, "/api/quotes/job", {
    kind: "image",
    ...image,
  });
  assert.equal(quote.max_charge, "0.125001");
  const clip = await request(auth, "/api/quotes/job", {
    kind: "video",
    ...video,
  });
  assert.equal(clip.max_charge, "24");
  const defaultDuration = await request(auth, "/api/quotes/job", {
    kind: "video",
    model: video.model,
  });
  assert.equal(defaultDuration.max_charge, "12");
  const order = (input: object, price: typeof quote) => ({
    ...input,
    uid: randomUUID(),
    prompt: "合成测试",
    price_revision: price.price_revision,
    route_revision: price.route_revision,
    price_revision_id: price.price_revision_id,
    max_charge: price.max_charge,
  });
  await request(auth, "/api/image-jobs", order(image, quote), 403);
  await new OriginalBudgets(f.p).upsertPolicy(
    f.admin,
    {
      scope_type: "workspace",
      period: "monthly",
      warn_limit: 50,
      cap_limit: 100,
      mode: "cap",
    },
    workspace,
  );
  await new OriginalAgentPolicies(f.p).set(
    f.admin,
    { execution_policy: "auto_within_budget" },
    workspace,
  );
  await request(auth, "/api/jobs", { ...order(video, clip), max_charge: "23.99" }, 409);
  await request(auth, "/api/image-jobs", { ...order(image, quote), route_revision: randomUUID() }, 409);
  await request(
    auth,
    "/api/image-jobs",
    { ...order(image, quote), price_revision_id: randomUUID() },
    409,
  );
  await request(
    auth,
    "/api/image-jobs",
    { ...order(image, quote), price_revision: quote.price_revision + 1 },
    409,
  );
  assert.equal((await request(auth, "/api/credits")).wallet.reserved, 0);
  assert.equal((await f.db.query("SELECT id FROM jobs")).rows.length, 0);
  for (const [path, input, price, route] of [
    ["/api/image-jobs", image, quote, items[0]],
    ["/api/jobs", video, clip, items[1]],
  ] as const) {
    assert.equal(price.route_revision, route.route_revision_id);
    assert.equal(price.price_revision_id, route.price_revision_id);
    assert.equal(price.sufficient, true);
    const { id } = await request(auth, path, order(input, price));
    const job = await request(auth, "/api/jobs/" + id);
    assert.equal(job.workspace, Number(workspace));
    assert.equal(job.kind, price.kind);
  }
  const { wallet } = await request(auth, "/api/credits");
  assert.equal(wallet.exact.reserved, "24.125001");
  assert.equal(wallet.exact.available, "975.874999");
});
