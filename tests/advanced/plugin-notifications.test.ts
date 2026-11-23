import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { canvasesFixture } from "../helpers/canvases.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { packageContributions } from "@fumiao/plugin-sdk/contributions.js";
import { one } from "@fumiao/platform/db.js";
import { StudioPackages } from "@fumiao/platform/studio-packages.js";
import { deliverPluginEvent } from "@fumiao/platform/plugin-extensions.js";
import { PluginHost } from "@fumiao/platform/plugin-host.js";
import { PluginMedia } from "@fumiao/platform/plugin-media.js";

async function setup() {
  const f = await canvasesFixture();
  try {
    const pkg = JSON.parse(
      await readFile(
        "plugins/example-workspace-notices/example-workspace-notices.fmplugin.json",
        "utf8",
      ),
    );
    const packages = new StudioPackages(f.p);
    await packages.install(f.admin, pkg);
    await packages.change(f.admin, pkg.id, 1, "enable");
    return { ...f, pkg, packages };
  } catch (error) {
    await f.cleanup();
    throw error;
  }
}
test("event notices are private to their recipient and workspace; reads and acknowledgements survive plugin removal", async (t) => {
  const f = await setup();
  t.after(f.cleanup);
  await f.asset(randomUUID().replaceAll("-", ""), "ref", f.team, f.member);
  assert.equal(await deliverPluginEvent(f.p), true);
  assert.equal(await deliverPluginEvent(f.p), false);
  assert.equal(
    (
      await one(
        f.db,
        "SELECT outcome FROM studio_plugin_audit WHERE plugin_id=$1 AND page_id='events' ORDER BY id DESC LIMIT 1",
        [f.pkg.id],
      )
    ).outcome,
    "succeeded",
  );
  const app = await createOriginalApp(f.p);
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const url = await app.getUrl();
  const token = async (name: string) =>
    f.identity.login(
      { name, password: "canvas-storage-fixture" },
      "notifications",
    );
  const member = await token("member"),
    admin = await token("admin");
  const request = (cookie: string, space: string, path = "", method = "GET") =>
    fetch(url + "/api/notifications" + path, {
      method,
      headers: {
        Cookie: "fm_session=" + cookie,
        "X-Workspace-Id": space,
        Origin: process.env.PUBLIC_URL || "http://localhost:3000",
      },
    });
  const team = String(f.team.public_id);
  const response = await request(member, team);
  assert.equal(response.status, 200);
  const { items, next } = await response.json();
  assert.equal(items.length, 1);
  assert.equal(next, null);
  const notice = items[0];
  assert.equal(notice.title, "素材已就绪");
  assert.equal(notice.read, false);
  assert.equal(notice.source, "生成与素材提醒");
  const path = "/" + notice.id + "/read";
  assert.equal((await request("", team)).status, 401);
  assert.deepEqual((await (await request(admin, team)).json()).items, []);
  assert.equal((await request(admin, team, path, "POST")).status, 404);
  assert.equal(
    (await request(member, String(f.memberSpace.public_id), path, "POST"))
      .status,
    404,
  );
  await f.packages.change(f.admin, f.pkg.id, 2, "remove");
  for (let i = 0; i < 2; i++)
    assert.equal((await request(member, team, path, "POST")).status, 200);
  assert.equal(
    (await (await request(member, team)).json()).items[0].read,
    true,
  );
  await f.db.query(
    `INSERT INTO studio_plugin_notifications(plugin_id,plugin_label,workspace_id,recipient_id,delivery_key,title,message)
    SELECT $1,'已送达的来源',$2,$3,'older/'||n,'测试通知','待查阅' FROM generate_series(1,31) n`,
    [f.pkg.id, f.team.id, f.member.id],
  );
  const first = await (await request(member, team)).json();
  assert.equal(first.items.length, 30);
  const older = await (
    await request(member, team, "?before=" + first.next)
  ).json();
  assert.equal(older.next, null);
  assert.equal(older.items.length, 2);
  assert.equal(older.items[1].id, notice.id);
  assert.equal(
    new Set([...first.items, ...older.items].map((n) => n.id)).size,
    32,
  );
  await f.db.query("DELETE FROM members WHERE workspace_id=$1 AND user_id=$2", [
    f.team.id,
    f.member.id,
  ]);
  assert.equal((await request(member, team)).status, 403);
});

test("notification grants, duplicate sends, both rate limits and rollback hold under concurrent calls", async (t) => {
  const f = await setup();
  t.after(f.cleanup);
  const grants = packageContributions(f.pkg);
  const media = new PluginMedia(f.p.storage, f.p.vault);
  const call = (
    key: string,
    options: {
      recipient?: number;
      title?: string;
      workspace?: string;
      read?: boolean;
      noGrant?: boolean;
      abort?: boolean;
    } = {},
  ) =>
    f.p.db.transaction(async (sql) => {
      const host = new PluginHost(
        sql,
        {
          pluginId: f.pkg.id,
          workspace: options.workspace ?? f.team.id,
          contributions: options.noGrant
            ? { ...grants, hostCapabilities: [] }
            : grants,
          mode: options.read ? "read" : "write",
          scopes: ["workspace"],
        },
        undefined,
        { session: media, actor: f.admin.id },
      );
      const out = await host.call(
        "notify.send",
        [
          {
            key,
            title: options.title ?? "生成完成",
            message: "成片已就绪",
            recipient: options.recipient,
          },
        ],
        new AbortController().signal,
      );
      if (options.abort) throw Error("rollback");
      return out;
    });
  const recipient = Number(f.member.public_id);
  await assert.rejects(call("bad", { read: true }), /未声明/);
  await assert.rejects(call("bad", { noGrant: true }), /未声明/);
  await assert.rejects(
    call("bad", { recipient, workspace: f.workspace.id }),
    /不可向/,
  );
  await assert.rejects(
    call("rollback", { recipient, abort: true }),
    /rollback/,
  );
  const same = await Promise.all(
    Array.from({ length: 5 }, () => call("same", { recipient })),
  );
  for (const row of same) assert.deepEqual(row, same[0]);
  await assert.rejects(
    call("same", { recipient, title: "不同内容" }),
    /已用于其他/,
  );
  const sends = await Promise.allSettled(
    Array.from({ length: 8 }, (_, i) => call("distinct-" + i, { recipient })),
  );
  assert.equal(sends.filter((r) => r.status === "fulfilled").length, 4);
  for (const r of sends)
    if (r.status === "rejected") assert.match(String(r.reason), /过于频繁/);
  assert.deepEqual(await call("same", { recipient }), same[0]);
  await call("another-recipient");
  await f.db.query(
    "UPDATE studio_plugin_notifications SET created_at=clock_timestamp()-interval '2 minutes'",
  );
  await call("next-window", { recipient });
  // Seed the rest of the plugin's current minute to exercise its aggregate limit.
  await f.db.query(
    `INSERT INTO studio_plugin_notifications(plugin_id,plugin_label,workspace_id,recipient_id,delivery_key,title,message)
    SELECT $1,'测试',$2,$3,'fixture/'||n,'状态','完成' FROM generate_series(1,59) n`,
    [f.pkg.id, f.team.id, f.member.id],
  );
  await assert.rejects(call("global"), /过于频繁/);
  assert.equal(
    Number(
      (
        await one(
          f.db,
          "SELECT count(*) AS n FROM studio_plugin_notifications WHERE delivery_key='global'",
        )
      ).n,
    ),
    0,
  );
});
