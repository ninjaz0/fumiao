import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { databaseFixture } from "../helpers/database.js";
import { one } from "@fumiao/platform/db.js";
import { admitPluginWork } from "@fumiao/platform/plugin-quotas.js";
import { PluginPages } from "@fumiao/platform/plugin-pages.js";
import { StudioPackages } from "@fumiao/platform/studio-packages.js";
import { OriginalIdentity } from "@fumiao/original-api/identity.js";

test("quota window transitions are per plugin, atomic across workers, and preserve both audit events", async (t) => {
  const f = await databaseFixture();
  t.after(f.cleanup);
  await f.db.query(
    "UPDATE studio_plugin_quota_policy SET cpu_ms=3,host_calls=3,http_bytes=3,window_seconds=60",
  );
  const start = new Date("2025-04-01T12:00:00Z"),
    boundary = new Date(start.getTime() + 60000);
  for (const [i, reason] of ["cpu", "calls", "http"].entries()) {
    const plugin = "quota-" + reason,
      delta = [0, 0, 0];
    delta[i] = 1;
    const charge = (n: number, stamp: Date) =>
      f.db.query("SELECT studio_plugin_charge_quota($1,$2,$3,$4,$5)", [
        plugin,
        ...delta.map((x) => x * n),
        stamp,
      ]);
    await charge(3, start);
    const snapshot = () =>
      one(
        f.db,
        "SELECT * FROM studio_plugin_quota_windows WHERE plugin_id=$1",
        [plugin],
      );
    assert.equal((await snapshot()).paused_for, null);
    await Promise.all([charge(1, start), charge(1, start)]);
    assert.equal((await snapshot()).paused_for, reason);
    await Promise.all([
      f.db.query("SELECT studio_plugin_resume_quotas(NULL,$1)", [boundary]),
      charge(1, boundary),
    ]);
    assert.equal((await snapshot()).paused_for, null);
    const rows = (
      await f.db.query(
        "SELECT action_id,detail FROM studio_plugin_audit WHERE plugin_id=$1 ORDER BY id",
        [plugin],
      )
    ).rows;
    assert.deepEqual(
      rows.map((r) => r.action_id),
      ["paused", "resumed"],
    );
    for (const row of rows)
      assert.equal(JSON.parse(row.detail).paused_for, reason);
  }
  await admitPluginWork(f.db, "unrelated");
});

test("a real sandbox failure consumes quota; the next window admits new calls while manual disable still wins", async (t) => {
  const f = await databaseFixture();
  t.after(f.cleanup);
  await f.p.registry.initializeStudio(f.db, false);
  const identity = new OriginalIdentity(f.p),
    credentials = { name: "admin", password: randomUUID() };
  await identity.bootstrap({ ...credentials, nickname: "管理员" });
  const admin = await identity.actor(
    await identity.login(credentials, "quota"),
  );
  const space = await identity.activeWorkspace(f.db, admin);
  const pkg = JSON.parse(
    await readFile(
      "plugins/example-asset-delivery/example-asset-delivery.fmplugin.json",
      "utf8",
    ),
  );
  const packages = new StudioPackages(f.p);
  await packages.install(admin, pkg);
  await packages.change(admin, pkg.id, 1, "enable");
  await f.db.query("UPDATE studio_plugin_quota_policy SET host_calls=0");
  const pages = new PluginPages(f.p, async () => ({
    status: 200,
    contentType: "text/plain",
    body: Buffer.from("hello"),
  }));
  const save = () =>
    pages.action(admin, String(space.public_id), pkg.id, "delivery", "save", {
      payload: { source: "https://raw.githubusercontent.com/test/image" },
    });
  await assert.rejects(save(), /插件操作程序执行失败/);
  const quota = () =>
    one(f.db, "SELECT * FROM studio_plugin_quota_windows WHERE plugin_id=$1", [
      pkg.id,
    ]);
  const row = await quota();
  assert.equal(row.paused_for, "calls");
  assert.equal(Number(row.host_calls), 1);
  assert.equal(Number(row.http_bytes), 5);
  assert.ok(Number(row.cpu_ms) > 0);
  await assert.rejects(save(), /窗口重置后自动恢复/);
  await admitPluginWork(f.db, "another-plugin");
  assert.equal(
    (await packages.list(admin)).find((p) => p.id === pkg.id)?.quotaPause
      .reason,
    "宿主调用次数",
  );
  await packages.change(admin, pkg.id, 2, "disable");
  await f.db.query("UPDATE studio_plugin_quota_policy SET host_calls=10000");
  await f.db.query(
    "UPDATE studio_plugin_quota_windows SET started_at=clock_timestamp()-interval '2 hours',resets_at=clock_timestamp()-interval '1 hour' WHERE plugin_id=$1",
    [pkg.id],
  );
  await f.db.query("SELECT studio_plugin_resume_quotas()");
  assert.equal((await quota()).paused_for, null);
  const after = (await packages.list(admin)).find((p) => p.id === pkg.id)!;
  assert.equal(after.enabled, false);
  assert.equal(after.quotaEvent.action, "resumed");
  await assert.rejects(save(), /未安装此设置页/);
  await packages.change(admin, pkg.id, 3, "enable");
  await pages.view(admin, String(space.public_id), pkg.id, "delivery");
  await admitPluginWork(f.db, pkg.id);
  assert.equal((await quota()).paused_for, null);
});

test(
  "in-flight guest usage pauses only new admissions before the guest returns",
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const f = await databaseFixture();
    t.after(f.cleanup);
    await f.db.query("UPDATE studio_plugin_quota_policy SET host_calls=0");
    const { runProgram } = await import("@fumiao/platform/plugin-program.js");
    let enteredHost!: () => void, releaseHost!: () => void;
    const entered = new Promise<void>((resolve) => {
      enteredHost = resolve;
    });
    const finish = new Promise<void>((resolve) => {
      releaseHost = resolve;
    });
    const plugin = "running-provider";
    const running = f.p.db.transaction(async () =>
      runProgram(
        "({async run(host){await host.data.get('ready');return 'done'}})",
        "run",
        [],
        ["data.get"],
        async () => {
          enteredHost();
          await finish;
          return true;
        },
        plugin,
      ),
    );
    try {
      await entered;
      for (let i = 0; i < 100; i++) {
        if (
          (
            await one(
              f.db,
              "SELECT paused_for FROM studio_plugin_quota_windows WHERE plugin_id=$1",
              [plugin],
            )
          )?.paused_for
        )
          break;
        await new Promise((r) => setTimeout(r, 10));
      }
      await assert.rejects(admitPluginWork(f.db, plugin), /窗口重置/);
      await admitPluginWork(f.db, "other-provider");
    } finally {
      releaseHost();
      assert.equal(await running, "done");
    }
  },
);
