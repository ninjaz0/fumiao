import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { databaseFixture } from "../helpers/database.js";
import { OriginalIdentity } from "@fumiao/original-api/identity.js";
import { StudioPackages } from "@fumiao/platform/studio-packages.js";
import { PluginPages } from "@fumiao/platform/plugin-pages.js";
import {
  enqueueScheduledTick,
  deliverPluginEvent,
} from "@fumiao/platform/plugin-extensions.js";
import {
  capacityEntries,
  releaseCapacity,
} from "@fumiao/platform/plugin-capacity.js";
import { one } from "@fumiao/platform/db.js";
import { admitPluginWork } from "@fumiao/platform/plugin-quotas.js";

async function setup(t: test.TestContext) {
  const f = await databaseFixture();
  t.after(f.cleanup);
  await f.p.registry.initializeStudio(f.db, false);
  const identity = new OriginalIdentity(f.p),
    credentials = { name: "admin", password: randomUUID() };
  await identity.bootstrap({ ...credentials, nickname: "验收" });
  const actor = await identity.actor(
    await identity.login(credentials, "schedule"),
  );
  const space = await identity.activeWorkspace(f.db, actor);
  const pkg = JSON.parse(
    await readFile(
      "plugins/example-scheduled-check/example-scheduled-check.fmplugin.json",
      "utf8",
    ),
  );
  pkg.contributes.hostCapabilities.push("jobs", "notify");
  pkg.contributes.events[0].program = `{async handle(event,host){
    if(host.jobs && typeof host.jobs.submit==="function")throw Error("unexpected background submit");
    await host.data.put("count",1+(await host.data.get("count")||0));
    await host.notify.send({key:event.id,recipient:${Number(actor.public_id)},title:"巡检",message:"已完成"});
    return {key:event.resource.key}
  }}`;
  const packages = new StudioPackages(f.p);
  await packages.install(actor, pkg);
  await packages.change(actor, pkg.id, 1, "enable");
  const pages = new PluginPages(f.p);
  const action = (id: string, requestId = randomUUID()) =>
    pages.action(actor, String(space.public_id), pkg.id, "checks", id, {
      requestId,
      payload: {},
    });
  return { ...f, packages, actor, space, id: pkg.id, action };
}
test("a restarted worker coalesces overdue periods on the original grid, including a previously queued tick", async (t) => {
  const f = await setup(t);
  await f.action("start");
  const schedule = () =>
    one(f.db, "SELECT * FROM studio_plugin_schedules WHERE plugin_id=$1", [
      f.id,
    ]);
  const original = await schedule();
  await f.action("start");
  assert.deepEqual(await schedule(), original);
  // Four missed periods plus a fraction. The next deadline stays on the old grid.
  const start = await one(
    f.db,
    "UPDATE studio_plugin_schedules SET next_at=date_trunc('second',now())-interval '250 seconds' WHERE id=$1 RETURNING next_at",
    [original.id],
  );
  const workers = process.env.TEST_DATABASE_URL ? 3 : 1;
  const enqueued = await Promise.all(
    Array.from({ length: workers }, () => enqueueScheduledTick(f.p)),
  );
  assert.equal(enqueued.filter(Boolean).length, 1);
  assert.equal(
    +new Date((await schedule()).next_at) - +new Date(start.next_at),
    300000,
  );
  await f.db.query(
    "UPDATE studio_plugin_schedules SET next_at=next_at-interval '360 seconds' WHERE id=$1",
    [original.id],
  );
  assert.equal(await enqueueScheduledTick(f.p), false);
  assert.equal(await deliverPluginEvent(f.p), true);
  assert.equal(await enqueueScheduledTick(f.p), false);
  assert.equal(
    (
      await one(
        f.db,
        "SELECT value FROM studio_plugin_data WHERE plugin_id=$1 AND key='count'",
        [f.id],
      )
    ).value,
    1,
  );
  assert.equal(
    (
      await one(
        f.db,
        "SELECT count(*)::int AS n FROM ledger WHERE action='hold'",
      )
    ).n,
    0,
  );
  await f.db.query(
    "UPDATE studio_plugin_schedules SET next_at=now() WHERE id=$1",
    [original.id],
  );
  await enqueueScheduledTick(f.p);
  await f.action("stop");
  await f.action("start");
  assert.notEqual((await schedule()).id, original.id);
  await deliverPluginEvent(f.p);
  assert.equal((await one(f.db,
    "SELECT count(*)::int AS n FROM studio_plugin_notifications WHERE plugin_id=$1 AND recipient_id=$2",
    [f.id, f.actor.id])).n, 1);
  assert.equal(
    (
      await one(
        f.db,
        "SELECT value FROM studio_plugin_data WHERE plugin_id=$1 AND key='count'",
        [f.id],
      )
    ).value,
    1,
  );
});

test("schedule count and data capacity pause only the plugin, with durable cleanup and one audit per transition", async (t) => {
  const f = await setup(t);
  await f.db.query(
    `INSERT INTO studio_plugin_schedules(plugin_id,workspace_id,key,interval_seconds,next_at)
    SELECT $1,$2,'job-'||n,60,now()+interval '1 hour' FROM generate_series(1,64)n`,
    [f.id, f.space.id],
  );
  await assert.rejects(f.action("start"), /定时任务数量/);
  await assert.rejects(f.action("start"), /清理后自动恢复/);
  await admitPluginWork(f.db, "unrelated");
  const first = (await capacityEntries(f.db, f.id, 0)).items[0].item;
  await releaseCapacity(f.db, f.id, f.actor.id, {
    kind: "schedule",
    id: first.id,
  });
  const receipt = randomUUID();
  await f.action("start", receipt);
  await f.db.query(
    `INSERT INTO studio_plugin_data(plugin_id,scope,key,value,bytes)
      SELECT $1,'global','fixture/'||n,'0',1 FROM generate_series(1,2000)n`,
    [f.id],
  );
  await f.db.query(
    "UPDATE studio_plugin_schedules SET next_at=now() WHERE plugin_id=$1 AND key='review'",
    [f.id],
  );
  await enqueueScheduledTick(f.p);
  await deliverPluginEvent(f.p);
  await assert.rejects(admitPluginWork(f.db, f.id), /数据键/);
  assert.ok(await f.action("start", receipt)); // accepted replay is still readable
  const row = await one(
    f.db,
    "SELECT key,xmin::text AS revision FROM studio_plugin_data WHERE plugin_id=$1 LIMIT 1",
    [f.id],
  );
  await releaseCapacity(f.db, f.id, f.actor.id, {
    kind: "data",
    workspace: null,
    ...row,
  });
  await admitPluginWork(f.db, f.id);
  const audit = (
    await f.db.query(
      "SELECT action_id,detail::json->>'reason' AS reason FROM studio_plugin_audit WHERE plugin_id=$1 AND page_id='quota' ORDER BY id",
      [f.id],
    )
  ).rows;
  assert.deepEqual(
    audit.map((r) => [r.action_id, r.reason]),
    [
      ["paused", "schedules"],
      ["resumed", "schedules"],
      ["paused", "data_keys"],
      ["resumed", "data_keys"],
    ],
  );
});
