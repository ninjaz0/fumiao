import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { databaseFixture } from "../helpers/database.js";
import { StudioPackages } from "@fumiao/platform/studio-packages.js";
import { OriginalJobs } from "@fumiao/original-api/jobs.js";
import { OriginalIdentity } from "@fumiao/original-api/identity.js";
import { memberJobSubmission } from "@fumiao/original-api/plugin-jobs.js";
import { PluginPages } from "@fumiao/platform/plugin-pages.js";
import { PluginHost } from "@fumiao/platform/plugin-host.js";
import { PluginMedia } from "@fumiao/platform/plugin-media.js";
import { packageContributions } from "@fumiao/plugin-sdk/contributions.js";
import { one, type Sql } from "@fumiao/platform/db.js";

const load = async (id: string) =>
  JSON.parse(
    await readFile("plugins/" + id + "/" + id + ".fmplugin.json", "utf8"),
  );
async function setup(t: { after(cb: () => Promise<void>): void }) {
  const f = await databaseFixture();
  t.after(f.cleanup);
  await f.p.registry.initializeStudio(f.db, false);
  const identity = new OriginalIdentity(f.p),
    password = randomUUID();
  await identity.bootstrap({ name: "admin", nickname: "测试管理员", password });
  const admin = await identity.actor(
    await identity.login({ name: "admin", password }, "fixture"),
  );
  await identity.createMember(admin, {
    name: "member",
    nickname: "测试成员",
    password,
  });
  const token = await identity.login({ name: "member", password }, "fixture"),
    member = await identity.actor(token);
  const team = await one(f.db, "SELECT * FROM workspaces WHERE kind='team'");
  await f.db.query("INSERT INTO members(workspace_id,user_id) VALUES($1,$2)", [
    team.id,
    member.id,
  ]);
  const pkg = await load("example-narration-jobs"),
    packages = new StudioPackages(f.p);
  for (const file of [await load("gpu"), pkg]) {
    await packages.install(admin, file);
    await packages.change(admin, file.id, 1, "enable");
  }
  await f.db.query("UPDATE studio_prices SET amount=3");
  await f.db.query("UPDATE wallets SET balance=30");
  const input = {
    key: "narration/1",
    kind: "audio",
    draft: { model: "breeze-tts-2", prompt: "旁白" },
  };
  const generation = memberJobSubmission(f.p),
    media = new PluginMedia(f.p.storage, f.p.vault);
  const host = (
    sql: Sql,
    options: {
      plugin?: string;
      actor?: string;
      space?: string;
      mode?: "read" | "write";
      background?: boolean;
      failAfterHold?: boolean;
      undeclared?: boolean;
    } = {},
  ) =>
    new PluginHost(
      sql,
      {
        pluginId: options.plugin ?? pkg.id,
        workspace: options.space ?? team.id,
        mode: options.mode ?? "write",
        scopes: ["workspace"],
        contributions: {
          ...packageContributions(pkg),
          hostCapabilities: options.undeclared ? [] : ["jobs"],
        },
      },
      undefined,
      {
        actor: options.actor ?? member.id,
        session: media,
        submit: options.background
          ? undefined
          : options.failAfterHold
            ? async (...args) => {
                await generation(...args);
                throw Error("模拟受理失败");
              }
            : generation,
      },
    );
  const signal = new AbortController().signal;
  const call = (
    fn: string,
    input: unknown,
    options: Parameters<typeof host>[1] = {},
  ) =>
    f.p.db.transaction((sql) => host(sql, options).call(fn, [input], signal));
  const counts = () =>
    one(
      f.db,
      `SELECT (SELECT count(*)::int FROM jobs) AS jobs,
    (SELECT count(*)::int FROM ledger WHERE action='hold') AS holds,
    (SELECT count(*)::int FROM outbox) AS queued,
    (SELECT count(*)::int FROM studio_plugin_job_submissions) AS receipts,
    (SELECT held::int FROM wallets WHERE workspace_id=$1) AS held`,
      [team.id],
    );
  return {
    ...f,
    admin,
    member,
    token,
    team,
    pkg,
    packages,
    identity,
    input,
    host,
    signal,
    call,
    counts,
  };
}

test("member menu submissions share the Studio hold, outbox and scope; retries retain their accepted price and identity", async (t) => {
  const f = await setup(t);
  const app = await createOriginalApp(f.p);
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const base = await app.getUrl();
  // A real member-owned task supplies the menu target. A second identical
  // request at the menu and at the lower host boundary must both replay.
  const accepted = (await Promise.all(
    Array.from({ length: 5 }, () => f.call("jobs.submit", f.input)),
  )) as { id: number }[];
  const source = accepted[0].id;
  assert.deepEqual(accepted, Array(5).fill({ id: source }));
  const send = (
    requestId: string,
    target: number,
    action: string,
    values: object = {},
  ) =>
    fetch(base + "/api/plugins/" + f.pkg.id + "/actions/" + action, {
      method: "POST",
      headers: {
        origin: process.env.PUBLIC_URL || "http://localhost:3000",
        cookie: "fm_session=" + f.token,
        "X-Workspace-Id": String(f.team.public_id),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        version: f.pkg.version,
        requestId,
        target,
        values,
      }),
    });
  const request = randomUUID();
  const replies = await Promise.all([
    send(request, source, "narrate", { text: "第二段旁白" }),
    send(request, source, "narrate", { text: "第二段旁白" }),
  ]);
  const first = await replies[0].json();
  assert.equal(replies[0].status, 200, JSON.stringify(first));
  assert.equal(replies[1].status, 200);
  assert.deepEqual(await replies[1].json(), first);
  const created = Number(first.notice.split("#")[1]);
  assert.notEqual(created, source);
  assert.deepEqual(await (await send(randomUUID(), created, "status")).json(), {
    notice: "旁白任务 #" + created + " · 排队中",
  });
  assert.deepEqual(await f.counts(), {
    jobs: 2,
    holds: 2,
    queued: 2,
    receipts: 2,
    held: 6,
  });
  assert.deepEqual(await f.call("jobs.get", source, { mode: "read" }), {
    id: source,
    kind: "audio",
    model: "breeze-tts-2",
    state: "queued",
  });
  await assert.rejects(f.call("jobs.get", source, { actor: f.admin.id }), {
    status: 404,
  });
  const otherSpace = await f.identity.activeWorkspace(f.db, f.member);
  await assert.rejects(f.call("jobs.get", source, { space: otherSpace.id }), {
    status: 404,
  });
  const other = { ...f.pkg, id: "other-narration-plugin" };
  await f.packages.install(f.admin, other);
  await f.packages.change(f.admin, other.id, 1, "enable");
  await assert.rejects(f.call("jobs.get", source, { plugin: other.id }), {
    status: 404,
  });
  await assert.rejects(
    f.call("jobs.submit", {
      ...f.input,
      draft: { ...f.input.draft, prompt: "其他内容" },
    }),
    { status: 409 },
  );
  await f.db.query("SELECT studio_plugin_charge_quota($1,0,10001,0)", [
    f.pkg.id,
  ]);
  assert.deepEqual(await f.call("jobs.submit", f.input), { id: source });
  await assert.rejects(f.call("jobs.submit", { ...f.input, key: "window" }), {
    status: 429,
  });
  // A different plugin using the same provider can still take new work.
  const independent = (await f.call("jobs.submit", f.input, {
    plugin: other.id,
  })) as { id: number };
  assert.notEqual(independent.id, source);
  await f.db.query(
    "UPDATE studio_plugin_quota_windows SET started_at=now()-interval '2 hours',resets_at=now()-interval '1 hour' WHERE plugin_id=$1",
    [f.pkg.id],
  );
  const resumed = (await f.call("jobs.submit", {
    ...f.input,
    key: "window",
  })) as { id: number };
  assert.notEqual(resumed.id, source);
  await f.db.query("SELECT studio_plugin_resume_quotas($1)", [f.pkg.id]);
  assert.deepEqual(
    (
      await f.db.query(
        "SELECT action_id FROM studio_plugin_audit WHERE plugin_id=$1 AND page_id='quota' ORDER BY id",
        [f.pkg.id],
      )
    ).rows,
    [{ action_id: "paused" }, { action_id: "resumed" }],
  );
  await f.db.query("UPDATE studio_prices SET amount=99");
  await f.packages.change(f.admin, "gpu", 2, "disable");
  assert.deepEqual(await f.call("jobs.submit", f.input), { id: source });
  await assert.rejects(f.call("jobs.submit", { ...f.input, key: "fresh" }));
  const saved = await one(
    f.db,
    "SELECT price::int,plugin_id,package_version,config_snapshot FROM jobs WHERE public_id=$1",
    [source],
  );
  assert.equal(saved.price, 3);
  assert.equal(saved.plugin_id, "gpu");
  assert.ok(saved.config_snapshot && saved.package_version);
  const jobs = new OriginalJobs(f.p);
  await jobs.cancel(f.member, source, String(f.team.public_id));
  await jobs.remove(f.member, source, String(f.team.public_id));
  assert.deepEqual(await f.call("jobs.submit", f.input), { id: source });
  await assert.rejects(f.call("jobs.get", source), { status: 404 });
  await f.db.query("DELETE FROM members WHERE workspace_id=$1 AND user_id=$2", [
    f.team.id,
    f.member.id,
  ]);
  await assert.rejects(f.call("jobs.get", created), { status: 403 });
});

test("a paid page action receives the Studio request ID; refreshing the view exposes only status reads", async (t) => {
  const f = await setup(t);
  const page = {
    id: "narration",
    title: "旁白",
    icon: "film",
    audience: "admin",
    actions: [{ id: "create", kind: "program" }],
    program: `({
      async action(id, values, input, host) {
        const job = await host.jobs.submit({ key: input.requestId, kind: "audio", draft: { model: "breeze-tts-2", prompt: "测试旁白" } });
        return {notice: String(job.id)};
      },
      view(input, host) {
        if (typeof host.jobs.get !== "function" || host.jobs.submit) throw Error("unexpected grant");
        return { schema: 2, title: "旁白", blocks: [] };
      }
    })`,
  };
  const pkg = {
    ...f.pkg,
    id: "page-narration",
    contributes: { version: 1, hostCapabilities: ["jobs"], pages: [page] },
  };
  await f.packages.install(f.admin, pkg);
  await f.packages.change(f.admin, pkg.id, 1, "enable");
  const pages = new PluginPages(f.p, undefined, memberJobSubmission(f.p));
  const space = String(f.team.public_id),
    args = { requestId: randomUUID(), payload: {} };
  const result = await pages.action(
    f.admin,
    space,
    pkg.id,
    page.id,
    "create",
    args,
  );
  assert.ok(Number(result.notice) > 0);
  assert.deepEqual(
    await pages.action(f.admin, space, pkg.id, page.id, "create", args),
    result,
  );
  await pages.view(f.admin, space, pkg.id, page.id);
  assert.deepEqual(await f.counts(), {
    jobs: 1,
    holds: 1,
    queued: 1,
    receipts: 1,
    held: 3,
  });
});

test("caught host errors, late transaction failures and insufficient credit create no job or charge", async (t) => {
  const f = await setup(t);
  for (const options of [
    { undeclared: true },
    { background: true },
    { mode: "read" as const },
  ]) {
    await assert.rejects(f.call("jobs.submit", f.input, options), {
      status: 403,
    });
  }
  await assert.rejects(
    f.call("jobs.submit", {
      ...f.input,
      draft: { ...f.input.draft, uid: randomUUID() },
    }),
    { status: 400 },
  );
  await f.p.db.transaction(async (sql) => {
    const host = f.host(sql, { failAfterHold: true });
    await Promise.all(
      [1, 2].map((i) =>
        assert.rejects(
          host.call(
            "jobs.submit",
            [{ ...f.input, key: "failure/" + i }],
            f.signal,
          ),
          /模拟受理失败/,
        ),
      ),
    );
  });
  await assert.rejects(
    f.p.db.transaction(async (sql) => {
      await f.host(sql).call("jobs.submit", [f.input], f.signal);
      throw Error("模拟菜单回滚");
    }),
    /模拟菜单回滚/,
  );
  await f.db.query("UPDATE wallets SET balance=0 WHERE workspace_id=$1", [
    f.team.id,
  ]);
  await assert.rejects(f.call("jobs.submit", f.input), /积分不足/);
  assert.deepEqual(await f.counts(), {
    jobs: 0,
    holds: 0,
    queued: 0,
    receipts: 0,
    held: 0,
  });
});
