import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { databaseFixture } from "../helpers/database.js";
import { one } from "@fumiao/platform/db.js";
import { StudioPackages } from "@fumiao/platform/studio-packages.js";
import { OriginalCanvases } from "@fumiao/original-api/canvases.js";
import { OriginalIdentity } from "@fumiao/original-api/identity.js";
import { createOriginalApp } from "../../apps/api/src/original.js";

test("node menus bind the actor, workspace, saved revision and idempotent receipt to one node", async (t) => {
  const f = await databaseFixture();
  t.after(f.cleanup);
  await f.p.registry.initializeStudio(f.db, false);
  const identity = new OriginalIdentity(f.p);
  const adminCredentials = { name: "admin", password: randomUUID() };
  await identity.bootstrap({ ...adminCredentials, nickname: "管理员" });
  const token = await identity.login(adminCredentials, "menu"),
    actor = await identity.actor(token);
  const guest = { name: "member", password: randomUUID() };
  await identity.createMember(actor, guest);
  const guestToken = await identity.login(guest, "menu"),
    member = await identity.actor(guestToken);
  const own = await identity.activeWorkspace(f.db, actor),
    other = await identity.activeWorkspace(f.db, member);
  const canvases = new OriginalCanvases(f.p),
    project = await canvases.create(actor, { title: "测试画布" });
  const document = {
    nodes: [
      { id: "one", type: "text", x: 0, y: 0, text: "海面日出" },
      { id: "two", type: "text", x: 400, y: 0, text: "渔船" },
    ],
    edges: [],
  };
  const saved = await canvases.save(actor, project.id, {
    expected_revision: project.revision,
    title: project.title,
    document,
  });
  const pkg = JSON.parse(
    await readFile(
      "plugins/example-review-notes/example-review-notes.fmplugin.json",
      "utf8",
    ),
  );
  const packages = new StudioPackages(f.p);
  const action = pkg.contributes.actions.find(
    (a: { target: string }) => a.target === "canvasNode",
  );
  pkg.contributes.actions.push({
    ...action,
    id: "count",
    program:
      '({async run(n,v,h){const i=(await h.data.get("executions"))||0;await h.data.put("executions",i+1);return {notice:n.text}}})',
  });
  await packages.install(actor, pkg);
  await packages.change(actor, pkg.id, 1, "enable");
  const app = await createOriginalApp(f.p);
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const base = await app.getUrl(),
    target = {
      project: project.id,
      node: "one",
      expected_revision: saved.revision,
    };
  const body = { version: pkg.version, requestId: randomUUID(), target };
  function call(
    data: object = body,
    action = "count",
    cookie = token,
    space = own.public_id,
  ) {
    return fetch(base + "/api/plugins/" + pkg.id + "/actions/" + action, {
      method: "POST",
      headers: {
        cookie: "fm_session=" + cookie,
        "x-workspace-id": String(space),
        "content-type": "application/json",
      },
      body: JSON.stringify(data),
    });
  }
  const [a, b] = await Promise.all([call(), call()]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.deepEqual(await a.json(), { notice: "海面日出" });
  const check = await call({ ...body, requestId: randomUUID() }, "check-copy");
  assert.equal((await check.json()).notice, "节点文案 4 字，旁白 0 字");
  assert.equal(
    (await call({ ...body, target: { ...target, node: "two" } })).status,
    409,
  );
  assert.equal(
    (
      await call({
        ...body,
        requestId: randomUUID(),
        target: { ...target, node: "removed" },
      })
    ).status,
    404,
  );
  assert.equal(
    (await call({ ...body, target: { ...target, text: "伪造输入" } })).status,
    400,
  );
  assert.equal(
    (await call(body, "count", guestToken, other.public_id)).ok,
    false,
  );
  assert.equal(
    (await call(body, "count", guestToken, own.public_id)).status,
    403,
  );
  assert.equal((await call(body, "read-note")).status, 400);
  await canvases.save(actor, project.id, {
    title: project.title,
    document,
    expected_revision: saved.revision,
  });
  assert.equal((await call({ ...body, requestId: randomUUID() })).status, 409);
  assert.equal((await call()).status, 200);
  const stored = await one(
    f.db,
    "SELECT value FROM studio_plugin_data WHERE plugin_id=$1 AND key='executions'",
    [pkg.id],
  );
  assert.equal(stored.value, 1);
  const audit = await one(
    f.db,
    "SELECT target,workspace_id,actor_id FROM studio_plugin_audit WHERE action_id='count' AND outcome='succeeded'",
  );
  assert.deepEqual(JSON.parse(audit.target), [project.id, "one"]);
  assert.equal(audit.workspace_id, own.id);
  assert.equal(audit.actor_id, actor.id);
  await packages.change(actor, pkg.id, 2, "disable");
  assert.equal((await call()).status, 404);
});
