import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  OriginalApiTokens,
  type WorkspaceTokenScope,
} from "@fumiao/original-api/tokens.js";
import { OriginalAgentPolicies } from "@fumiao/original-api/proposals.js";
import { OriginalBudgets } from "@fumiao/original-api/budgets-api.js";
import { buildOpenApiSpec } from "@fumiao/original-api/openapi.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { canvasRunsFixture } from "../helpers/canvas-runs.js";

test("creative REST projects only accessible models, exact wallet and stable incremental job pages", async (t) => {
  const f = await canvasRunsFixture();
  t.after(() => f.cleanup());
  const app = await createOriginalApp(f.p);
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const url = await app.getUrl();
  const ws = String(f.workspace.public_id);
  const auth = async (scopes: WorkspaceTokenScope[]) => {
    const { token } = await new OriginalApiTokens(f.p).create(
      f.admin,
      { name: "test", scopes, rate_limit_rpm: 60 },
      ws,
    );
    return {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    };
  };
  const headers = await auth(["canvas:read", "job:read", "job:submit"]);
  const get = async (path: string, status = 200, h = headers) => {
    const res = await fetch(url + "/api/" + path, { headers: h });
    const body = await res.json();
    assert.equal(res.status, status, JSON.stringify(body).slice(0, 300));
    return body;
  };
  const reader = await auth(["job:read"]);
  await get("v1/creative/capabilities", 403, reader);
  await get("v1/creative/wallet", 403, reader);
  await get("jobs/by-uid/" + randomUUID(), 403, await auth(["canvas:read"]));
  await get("jobs/by-uid/" + randomUUID(), 404);
  const model = "gpt-image-2.6-sunburst";
  const caps = await get("v1/creative/capabilities");
  assert.ok(caps.models.some((m: { id: string }) => m.id === model));
  assert.ok(!JSON.stringify(caps).includes("apiKey"));
  await f.db.query(
    "INSERT INTO model_permissions(model_id,workspace_id,enabled) SELECT id,$1,false FROM models WHERE catalog_id=$2",
    [f.workspace.id, model],
  );
  assert.ok(
    !(await get("v1/creative/capabilities")).models.some(
      (m: { id: string }) => m.id === model,
    ),
  );
  await f.db.query("DELETE FROM model_permissions WHERE workspace_id=$1", [
    f.workspace.id,
  ]);
  await f.db.query(
    "UPDATE wallets SET balance=100.000000000001 WHERE workspace_id=$1",
    [f.workspace.id],
  );
  assert.deepEqual(await get("v1/creative/wallet"), {
    balance: "100.000000000001",
    held: "0",
    available: "100.000000000001",
    currency_unit: "credits",
    policy: "plan_only",
    budget: null,
  });
  await new OriginalBudgets(f.p).upsertPolicy(
    f.admin,
    {
      scope_type: "workspace",
      period: "daily",
      mode: "cap",
      cap_limit: 12,
      warn_limit: 5,
      enabled: true,
    },
    ws,
  );
  await new OriginalAgentPolicies(f.p).set(
    f.admin,
    { execution_policy: "auto_within_budget" },
    ws,
  );
  const submit = async (uid: string) => {
    const res = await fetch(url + "/api/image-jobs", {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        uid,
        prompt: "lake",
        price_revision: caps.price_revision,
      }),
    });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    return body.id;
  };
  const uid = randomUUID();
  const first = await submit(uid);
  const second = await submit(randomUUID());
  assert.deepEqual(await get("jobs?limit=1"), { jobs: [], next_cursor: null });
  const wallet = await get("v1/creative/wallet");
  assert.deepEqual(wallet.budget, { limit: "12", used: "4" });
  assert.equal(wallet.available, "96.000000000001");
  await f.db.query(
    "UPDATE jobs SET updated_at='2025-01-01T00:00:00.123456Z' WHERE workspace_id=$1",
    [f.workspace.id],
  );
  const job = await get("jobs/by-uid/" + uid);
  assert.deepEqual(job, await get("jobs/" + first));
  assert.equal(job.phase, "queued");
  const page = await get("jobs?limit=1");
  assert.equal(page.jobs[0].id, first);
  assert.equal(page.next_cursor, "2025-01-01T00:00:00.123456Z_" + first);
  const next = await get("jobs?since=" + page.next_cursor + "&limit=1");
  assert.equal(next.jobs[0].id, second);
  assert.equal(next.next_cursor, "2025-01-01T00:00:00.123456Z_" + second);
  assert.deepEqual(await get("jobs?since=" + next.next_cursor), {
    jobs: [],
    next_cursor: next.next_cursor,
  });
  await f.db.query("UPDATE jobs SET state='uncertain' WHERE public_id=$1", [
    first,
  ]);
  const recent = await get("jobs/" + first);
  assert.equal(recent.phase, "uncertain");
  assert.equal((await get("jobs/by-uid/" + uid)).phase, "uncertain");
  const full = await get("jobs");
  assert.equal(full.jobs.length, 2);
  assert.equal(full.next_cursor, next.next_cursor);
  const mixed = await get("jobs?since=" + page.next_cursor);
  assert.equal(mixed.jobs.length, 1);
  assert.equal(mixed.jobs[0].id, second);
  assert.equal(mixed.next_cursor, next.next_cursor);
  assert.deepEqual(await get("jobs?since=" + mixed.next_cursor), {
    jobs: [],
    next_cursor: next.next_cursor,
  });
  await f.db.query(
    "UPDATE jobs SET updated_at=clock_timestamp() - interval '6 seconds' WHERE public_id=$1",
    [first],
  );
  const changed = await get("jobs?since=" + next.next_cursor);
  assert.equal(changed.jobs.length, 1);
  assert.equal(changed.jobs[0].id, first);
  assert.equal(changed.jobs[0].phase, "uncertain");
  assert.equal(changed.jobs[0].status, "running");
  assert.deepEqual(await get("jobs?since=" + changed.next_cursor), {
    jobs: [],
    next_cursor: changed.next_cursor,
  });
  await get("jobs?since=garbage", 400);
  await get("jobs?limit=101", 400);
  const spec = buildOpenApiSpec();
  for (const path of [
    "/api/jobs",
    "/api/jobs/{id}",
    "/api/jobs/by-uid/{uid}",
    "/api/v1/creative/capabilities",
    "/api/v1/creative/wallet",
  ]) {
    assert.ok(
      spec.paths[path].get.responses["200"].content["application/json"].schema
        .$ref,
    );
  }
});
