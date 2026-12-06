import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { OriginalApiTokens } from "@fumiao/original-api/tokens.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { stateJobsFixture } from "../helpers/state-jobs.js";

test("job details use the selected workspace and the job:read token scope", async (t) => {
  const f = await stateJobsFixture();
  t.after(() => f.cleanup());
  const app = await createOriginalApp(f.p);
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const url = await app.getUrl();
  const workspace = String(f.workspace.public_id);
  const job = await f.job(51, "completed");
  await f.job(52, "completed", true);
  const asset = await f.asset(randomUUID().replaceAll("-", ""), "video");
  const nodeId = randomUUID();
  const {
    rows: [node],
  } = await f.db.query(
    "INSERT INTO nodes(id,connection_id,owner_id,name,token_hash,models) VALUES($1,$2,$3,'Fixture node',$1::uuid::text,'[]') RETURNING public_id",
    [nodeId, job.connection_id, f.admin.id],
  );
  await f.db.query("UPDATE jobs SET result=$2,remote_id=$3 WHERE id=$1", [
    job.id,
    JSON.stringify({ assets: [asset.id] }),
    nodeId,
  ]);
  const otherWorkspace = await f.identity.createWorkspace(f.admin, {
    name: "Job detail second workspace",
    members: [],
  });
  assert.ok(otherWorkspace);
  const session = await f.identity.login(
    { name: "admin", password: "canvas-storage-fixture" },
    "job-detail-fixture",
  );
  const sessionHeaders = {
    Cookie: "fm_session=" + session,
    "X-Workspace-Id": workspace,
  };
  const tokens = new OriginalApiTokens(f.p);
  const read = await tokens.create(
    f.admin,
    { name: "Job read", scopes: ["job:read"] },
    workspace,
  );
  const noRead = await tokens.create(
    f.admin,
    { name: "Canvas read", scopes: ["canvas:read"] },
    workspace,
  );
  const tokenHeaders = { Authorization: "Bearer " + read.token };
  const send = (id: string, headers?: Record<string, string>) =>
    fetch(`${url}/api/jobs/${id}`, { headers });

  const sessionResult = await send("51", sessionHeaders);
  assert.equal(sessionResult.status, 200, await sessionResult.clone().text());
  const expected = {
    id: 51,
    workspace: Number(workspace),
    status: "done",
    result: asset.public_id,
    result_mime: "video/mp4",
    node: Number(node.public_id),
  };
  const sessionJob = (await sessionResult.json()) as Record<string, unknown>;
  for (const [key, value] of Object.entries(expected))
    assert.equal(sessionJob[key], value);

  const tokenResult = await send("51", tokenHeaders);
  assert.equal(tokenResult.status, 200, await tokenResult.clone().text());
  assert.deepEqual(await tokenResult.json(), { ...sessionJob, node: null });
  const tokenJobs = await fetch(`${url}/api/jobs`, { headers: tokenHeaders });
  assert.equal(tokenJobs.status, 200, await tokenJobs.clone().text());
  const { jobs: listed } = (await tokenJobs.json()) as {
    jobs: Array<{ id: number; node: number | null }>;
  };
  assert.ok(listed.some((job) => job.id === 51 && job.node === null));
  assert.ok(!listed.some((job) => job.id === 52));
  const assets = await tokens.create(
    f.admin,
    { name: "Asset inventory", scopes: ["asset:read"] },
    workspace,
  );
  assert.equal(
    (await fetch(`${url}/api/assets`, { headers: tokenHeaders })).status,
    403,
  );
  const tokenAssets = await fetch(`${url}/api/assets`, {
    headers: { Authorization: "Bearer " + assets.token },
  });
  assert.equal(tokenAssets.status, 200, await tokenAssets.clone().text());
  assert.ok(
    Array.isArray(((await tokenAssets.json()) as { assets: unknown[] }).assets),
  );
  assert.equal((await send("51")).status, 401);
  assert.equal((await send("invalid", sessionHeaders)).status, 422);
  assert.equal((await send("52", tokenHeaders)).status, 404);
  assert.equal((await send("53", tokenHeaders)).status, 404);
  assert.equal(
    (
      await send("51", {
        ...sessionHeaders,
        "X-Workspace-Id": String(otherWorkspace.id),
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await send("51", {
        ...tokenHeaders,
        "X-Workspace-Id": String(otherWorkspace.id),
      })
    ).status,
    403,
  );
  assert.equal(
    (await send("51", { Authorization: "Bearer " + noRead.token })).status,
    403,
  );

  await f.db.query("UPDATE jobs SET deleted_at=now() WHERE id=$1", [job.id]);
  assert.equal((await send("51", tokenHeaders)).status, 404);
});
