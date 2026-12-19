import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import sharp from "sharp";
import { migrate, one } from "@fumiao/platform/db.js";
import { OriginalIdentity } from "@fumiao/original-api/identity.js";
import { hash } from "@fumiao/platform/security.js";
import { OriginalAgentPolicies } from "@fumiao/original-api/proposals.js";
import { OriginalApiTokens } from "@fumiao/original-api/tokens.js";
import {
  oliverBuildPath as path,
  oliverBuildConfig,
  OliverBuildOidc,
} from "@fumiao/original-api/oliverbuild-oidc.js";
import { OliverBuild } from "@fumiao/original-api/oliverbuild.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { canvasRunsFixture } from "../helpers/canvas-runs.js";
import { databaseFixture } from "../helpers/database.js";
import { assertionType, fakeGateway } from "../helpers/oliverbuild.js";

test("073 keeps preexisting password sessions and API tokens working on upgrade", async (t) => {
  delete process.env.FUMIAO_OLIVERBUILD_ISSUER;
  const f = await databaseFixture("072_metered_video_remote.sql");
  t.after(() => f.cleanup());
  const identity = new OriginalIdentity(f.p);
  const credentials = { name: "admin", nickname: "管理员", password: "synthetic-password" };
  await identity.bootstrap(credentials);
  const session = await identity.login(credentials, "fixture");
  const user = await identity.actor(session);
  const tokens = new OriginalApiTokens(f.p);
  const { token } = await tokens.create(user, { name: "existing", scopes: ["canvas:read"] });
  await migrate(f.db);
  await migrate(f.db);
  assert.equal((await identity.actor(session)).id, user.id);
  assert.equal((await tokens.authenticateBearer(token)).actor.id, user.id);
  assert.equal((await one(f.db, "SELECT email FROM users WHERE id=$1", [user.id])).email, null);
  assert.ok(await identity.login(credentials, "after-upgrade"));
});

test("OliverBuild verifies exact ES256 assertion claims, caches keys and follows kid rotation", async (t) => {
  const { issuer, state: g, rotate } = await fakeGateway(t);
  const oidc = new OliverBuildOidc(oliverBuildConfig()!);
  const rejected = async (value: unknown) =>
    assert.rejects(oidc.assertion(value), { status: 401, publicCode: "INVALID_ASSERTION" });
  const good = g.issue();
  assert.equal((await oidc.assertion(good)).iss, issuer);
  await oidc.assertion(g.issue());
  assert.equal(g.jwks, 1);
  const now = Math.floor(Date.now() / 1000);
  for (const claims of [
    { iss: issuer + "/" },
    { aud: "wrong" },
    { aud: ["fumiao", "another"] },
    { iat: undefined },
    { iat: "123" },
    { exp: undefined },
    { exp: now + 301, iat: now },
    { exp: now - 1, iat: now - 301 },
    { iat: now + 60, exp: now + 90 },
    { iat: now + 2, exp: now + 1 },
    { nbf: now + 60 },
    { sub: "" },
    { sub: "  " },
    { jti: undefined },
    { jti: null },
    { jti: " " },
  ])
    await rejected(g.issue(claims));
  for (const header of [
    { alg: "none" },
    { alg: "HS256" },
    { alg: "ES384" },
    { typ: undefined },
    { typ: "JWT" },
    { kid: undefined },
    { crit: ["b64"], b64: false },
  ])
    await rejected(g.issue({}, header));
  const [head, body, signature] = good.split(".");
  for (const raw of [
    null,
    2,
    "",
    "a.b.c",
    good + ".",
    head + "." + body + ".",
    good + "=",
    [head, g.issue().split(".")[1], signature].join("."),
  ])
    await rejected(raw);
  const future = await oidc.assertion(g.issue({ iat: now + 10, exp: now + 110 }));
  assert.equal(future.iat, now + 10);
  rotate();
  await Promise.all([oidc.assertion(g.issue()), oidc.assertion(g.issue())]);
  assert.equal(g.jwks, 2);
  await rejected(g.issue({}, { kid: "unpublished" }));
  assert.equal(g.jwks, 3);
  await rejected(g.issue({}, { kid: "another-miss" }));
  assert.equal(g.jwks, 3);
  const custom = new OliverBuildOidc({ ...oidc.config, audience: "another" });
  await assert.rejects(custom.assertion(g.issue()), { status: 401 });
  assert.equal((await custom.assertion(g.issue({ aud: "another" }))).aud, "another");
});

test("OliverBuild account, Studio access, rotation, and web OIDC against in-memory PostgreSQL", async (t) => {
  delete process.env.FUMIAO_OLIVERBUILD_ISSUER;
  delete process.env.FUMIAO_OLIVERBUILD_DEFAULT_SPEND_POLICY;
  const f = await canvasRunsFixture();
  t.after(() => f.cleanup());
  const { db, identity } = f;
  const policies = new OriginalAgentPolicies(f.p);
  const disabled = await createOriginalApp(f.p);
  await disabled.listen(0, "127.0.0.1");
  try {
    for (const method of [
      "exchange",
      "refresh",
      "revoke",
      "status",
      "start",
      "callback",
      "unlink",
    ]) {
      const get = method === "status" || method === "callback";
      const res = await fetch((await disabled.getUrl()) + path + "/" + method, {
        method: get ? "GET" : "POST",
      });
      assert.equal(res.status, 404);
    }
  } finally {
    await disabled.close();
  }

  const { issuer, state: g } = await fakeGateway(t);
  await t.test("invalid spend policy stops API startup", async () => {
    try {
      for (const value of ["unlimited", ""]) {
        process.env.FUMIAO_OLIVERBUILD_DEFAULT_SPEND_POLICY = value;
        await assert.rejects(createOriginalApp(f.p), /FUMIAO_OLIVERBUILD_DEFAULT_SPEND_POLICY/);
      }
    } finally {
      delete process.env.FUMIAO_OLIVERBUILD_DEFAULT_SPEND_POLICY;
    }
  });
  const app = await createOriginalApp(f.p);
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const url = await app.getUrl();
  async function request(
    endpoint: string,
    body?: unknown,
    headers: Record<string, string> = {},
    method?: string,
  ) {
    return fetch(url + endpoint, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      redirect: "manual",
    });
  }
  const expect = async (response: Promise<Response>, status = 200, code?: string) => {
    const res = await response;
    assert.equal(res.status, status);
    if (status === 204) return;
    const body = await res.json();
    if (code) assert.deepEqual(body, { code });
    return body;
  };
  const exchange = (assertion: unknown, status = 200, code?: string) =>
    expect(request(path + "/exchange", { assertion }), status, code);
  const refresh = (refresh_token: string, status = 200) =>
    expect(
      request(path + "/refresh", { refresh_token }),
      status,
      status === 401 ? "RECONNECT" : undefined,
    );
  const revoke = (refresh_token: string) =>
    expect(request(path + "/revoke", { refresh_token }), 204);
  const bearer = (access: string) => ({ authorization: "Bearer " + access });
  const wallet = (token: string, status = 200) =>
    expect(request("/api/v1/creative/wallet", undefined, bearer(token)), status);
  const session = async (name: string, password = "canvas-storage-fixture") =>
    "fm_session=" + (await identity.login({ name, password }, "local-" + name));
  const cookie = (response: Response, key: string) =>
    response.headers
      .getSetCookie()
      .find((v) => v.startsWith(key + "="))
      ?.split(";")[0] ?? "";
  const member = await session("member");
  const admin = await session("admin");

  await t.test("provisioning is atomic and idempotent by issuer and subject only", async () => {
    await exchange("invalid", 401, "INVALID_ASSERTION");
    const assertion = g.issue();
    const pair = await exchange(assertion);
    const { account, access_token, refresh_token } = pair;
    assert.equal(pair.expires_in, 3600);
    assert.equal(pair.token_type, "Bearer");
    assert.equal(pair.scope, "oliverbuild-app");
    assert.equal(account.name, "synthetic");
    const state = await expect(request("/api/state", undefined, bearer(access_token)));
    assert.equal(account.id, state.workspace_id);
    assert.equal(state.me.role, "token");
    assert.equal(state.workspaces.length, 1);
    assert.equal(state.workspaces[0].kind, "personal");
    assert.equal(state.users, undefined);
    assert.equal((await wallet(access_token)).balance, "0");
    const caps = await expect(
      request("/api/v1/creative/capabilities", undefined, bearer(access_token)),
    );
    assert.deepEqual(caps.account, account);
    assert.equal(caps.workspace_id, account.id);
    const stored = await one(
      db,
      `SELECT u.email, r.token_hash, g.access_hash
      FROM oliverbuild_grants g JOIN oliverbuild_refresh_tokens r ON r.grant_id=g.id
      JOIN oliverbuild_identities i ON i.id=g.identity_id JOIN users u ON u.id=i.user_id`,
    );
    assert.equal(stored.email, null);
    assert.equal(stored.token_hash, hash(refresh_token));
    assert.equal(stored.access_hash, hash(access_token));
    await exchange(assertion, 401, "INVALID_ASSERTION");
    const renamed = await exchange(
      g.issue({ email: "changed@example.test", preferred_username: "renamed" }),
    );
    assert.equal(renamed.account.id, account.id);
    await exchange(
      g.issue({ sub: randomUUID(), email_verified: true }),
      409,
      "IDENTITY_NOT_LINKED",
    );
    await db.query("UPDATE users SET email='Legacy@Example.Test' WHERE id=$1", [f.member.id]);
    const collision = g.issue({ sub: randomUUID(), email: "legacy@example.test" });
    await exchange(collision, 409, "IDENTITY_NOT_LINKED");
    await exchange(collision, 401, "INVALID_ASSERTION");
    assert.equal(Number((await one(db, "SELECT count(*) FROM users")).count), 3);
    const noEmail = await exchange(g.issue({ sub: randomUUID(), email: null }));
    assert.notEqual(noEmail.account.id, account.id);
    await db.query("UPDATE users SET active=false WHERE public_id=$1", [state.me.id]);
    await exchange(g.issue(), 403, "ACCOUNT_DISABLED");
    await wallet(access_token, 401);
    await refresh(refresh_token, 401);
    await db.query("UPDATE users SET active=true WHERE public_id=$1", [state.me.id]);
  });

  await t.test("new Studio accounts spend only available credits and settle once", async () => {
    const pair = await exchange(g.issue({ sub: randomUUID(), email: null }));
    const auth = bearer(pair.access_token);
    const space = await one(db, "SELECT id FROM workspaces WHERE public_id=$1", [pair.account.id]);
    const funds = async () => {
      const { policy, balance, held, available } = await wallet(pair.access_token);
      assert.equal(policy, "auto_unlimited");
      return { balance, held, available };
    };
    const caps = await expect(request("/api/v1/creative/capabilities", undefined, auth));
    const job = {
      uid: randomUUID(),
      model: "gpt-image-2.6-sunburst",
      prompt: "synthetic",
      price_revision: caps.price_revision,
    };
    const submit = (uid = job.uid) => request("/api/image-jobs", { ...job, uid }, auth);
    assert.deepEqual(await funds(), { balance: "0", held: "0", available: "0" });
    assert.match((await expect(submit(), 409)).detail, /积分不足/);
    assert.equal(
      (await db.query("SELECT id FROM jobs WHERE workspace_id=$1", [space.id])).rows.length,
      0,
    );
    assert.deepEqual(await funds(), { balance: "0", held: "0", available: "0" });

    await db.transaction((sql) => f.p.credit(sql, space.id, 3, randomUUID(), "adjust"));
    const submitted = await expect(submit());
    assert.equal((await expect(submit())).id, submitted.id);
    assert.deepEqual(await funds(), { balance: "3", held: "2", available: "1" });
    assert.match((await expect(submit(randomUUID()), 409)).detail, /积分不足/);

    // Simulate completion of the fixture job without calling a model provider.
    const jobId = await db.transaction(async (sql) => {
      const row = await one(sql, "SELECT * FROM jobs WHERE public_id=$1 FOR UPDATE", [
        submitted.id,
      ]);
      await f.p.settle(sql, row, "completed");
      return row.id;
    });
    assert.deepEqual(await funds(), { balance: "1", held: "0", available: "1" });
    const ledger = await db.query(
      "SELECT action, amount FROM ledger WHERE job_id=$1 ORDER BY action",
      [jobId],
    );
    assert.deepEqual(
      ledger.rows.map((r) => [r.action, Number(r.amount)]),
      [
        ["hold", 2],
        ["spend", 2],
      ],
    );
  });

  await t.test(
    "the configured default applies once and never to regular registration",
    async () => {
      const config = oliverBuildConfig({
        FUMIAO_OLIVERBUILD_ISSUER: issuer,
        FUMIAO_OLIVERBUILD_DEFAULT_SPEND_POLICY: "propose_and_confirm",
      })!;
      const svc = new OliverBuild(identity, new OliverBuildOidc(config));
      const profile = { sub: randomUUID(), email: null };
      const first = await svc.exchange(g.issue(profile), "configured");
      assert.equal((await wallet(first.access_token)).policy, "propose_and_confirm");
      const again = await exchange(g.issue(profile));
      assert.equal(again.account.id, first.account.id);
      assert.equal((await wallet(again.access_token)).policy, "propose_and_confirm");

      const invite = await identity.createInvite(f.admin, { name: "regular" });
      assert.ok(invite);
      const session = await identity.register(
        {
          name: "regular",
          nickname: "普通用户",
          password: "synthetic-password",
          code: invite.code,
        },
        "regular",
      );
      assert.equal(
        (await policies.get(await identity.actor(session))).execution_policy,
        "plan_only",
      );
    },
  );

  await t.test(
    "refresh invalidates old access, replay revokes descendants, independent chains survive",
    async () => {
      const first = await exchange(g.issue());
      const other = await exchange(g.issue());
      const second = await refresh(first.refresh_token);
      assert.notEqual(second.refresh_token, first.refresh_token);
      assert.notEqual(second.access_token, first.access_token);
      assert.deepEqual(second.account, first.account);
      await wallet(first.access_token, 401);
      const third = await refresh(second.refresh_token);
      await wallet(third.access_token);
      await refresh(first.refresh_token, 401);
      await refresh(third.refresh_token, 401);
      await wallet(third.access_token, 401);
      await wallet(other.access_token);
      await revoke(other.refresh_token);
      await revoke(other.refresh_token);
      await revoke("bogus");
      await wallet(other.access_token, 401);
      await refresh(other.refresh_token, 401);
      await refresh(first.access_token, 401);
      await wallet(first.refresh_token, 401);
      const old = await exchange(g.issue());
      await db.query(
        "UPDATE oliverbuild_grants SET access_expires_at=now()-interval '2 minutes' WHERE access_hash=$1",
        [hash(old.access_token)],
      );
      await wallet(old.access_token, 401);
      await db.query(
        "UPDATE oliverbuild_grants SET expires_at=now()-interval '1 minute' WHERE access_hash=$1",
        [hash(old.access_token)],
      );
      await refresh(old.refresh_token, 401);
    },
  );

  await t.test("concurrent assertion use and refresh races have a single winner", async () => {
    const assertion = g.issue({ sub: randomUUID(), email: null });
    const results = await Promise.all([1, 2].map(() => request(path + "/exchange", { assertion })));
    assert.deepEqual(results.map((v) => v.status).sort(), [200, 401]);
    const pair = await results.find((v) => v.ok)!.json();
    const rotated = await Promise.all(
      [1, 2].map(() => request(path + "/refresh", { refresh_token: pair.refresh_token })),
    );
    assert.deepEqual(rotated.map((v) => v.status).sort(), [200, 401]);
    await wallet((await rotated.find((v) => v.ok)!.json()).access_token, 401);
  });

  async function start(local = "") {
    const res = await request(
      path + "/start",
      { intent: local ? "bind" : "login" },
      { cookie: local },
    );
    assert.equal(res.status, 200);
    const verifier = cookie(res, "fm_ob_verifier");
    assert.ok(verifier);
    const authorize = new URL((await res.json()).url);
    assert.equal(authorize.searchParams.has("client_secret"), false);
    assert.equal(authorize.searchParams.get("prompt"), local ? "consent" : null);
    const consent = await fetch(authorize);
    assert.equal(consent.status, 200);
    const callback = new URL((await consent.text()).match(/href="([^"]+)"/)![1]);
    const page = await fetch(url + callback.pathname + callback.search);
    assert.equal(page.status, 200);
    assert.ok(!(await page.text()).includes(callback.searchParams.get("code")!));
    return { params: callback.searchParams, verifier };
  }

  async function finish(flow: Awaited<ReturnType<typeof start>>, local = "", error?: string) {
    const res = await fetch(url + path + "/callback", {
      method: "POST",
      body: flow.params,
      headers: { cookie: [flow.verifier, local].filter(Boolean).join("; ") },
      redirect: "manual",
    });
    assert.equal(res.status, 303);
    const destination = res.headers.get("location");
    assert.equal(
      destination,
      error || local ? "/studio?settings=profile&oliverbuild=" + (error || "LINKED") : "/studio",
    );
    const signed = cookie(res, "fm_session");
    assert.equal(!!signed, !local && !error);
    return signed;
  }
  const existing = {
    sub: randomUUID(),
    preferred_username: "member",
    email: "legacy@example.test",
    email_verified: false,
  };

  await t.test(
    "OIDC rejects stale browser state, changed sessions, assertion type and wrong nonce or audience",
    async () => {
      g.profile = existing;
      await expect(request(path + "/start", { intent: "bind" }), 401);
      const changed = await start(member);
      await finish(changed, admin, "SESSION_CHANGED");
      const expired = await start();
      await db.query("UPDATE oliverbuild_flows SET expires_at=now()-interval '1 second'");
      await finish(expired, "", "INVALID_ASSERTION");
      const loggedOut = await session("member");
      const lost = await start(loggedOut);
      await identity.logout(loggedOut.slice(11));
      await finish(lost, loggedOut, "INVALID_ASSERTION");
      const missing = await start();
      await finish({ ...missing, verifier: "" }, "", "INVALID_ASSERTION");
      missing.params.set("state", randomUUID());
      await finish(missing, "", "INVALID_ASSERTION");
      assert.equal(g.redeemed, 0);
      for (const fields of [
        { nonce: "bad" },
        { nonce: undefined },
        { aud: "fumiao" },
        { iss: "invalid" },
      ]) {
        g.idClaims = fields;
        await finish(await start(), "", "INVALID_ASSERTION");
      }
      g.idClaims = {};
      g.idType = assertionType;
      await finish(await start(), "", "INVALID_ASSERTION");
      g.idType = "JWT";
      const conflict = await start();
      await finish(conflict, "", "IDENTITY_NOT_LINKED");
      await finish(conflict, "", "INVALID_ASSERTION");
      await exchange(g.issue(), 409, "IDENTITY_NOT_LINKED");
    },
  );

  await t.test(
    "explicit web binding retains the original user, spend policy and balance, blocks either conflicting direction",
    async () => {
      assert.equal((await policies.get(f.member)).execution_policy, "plan_only");
      await finish(await start(member), member);
      const status = await expect(request(path + "/status", undefined, { cookie: member }));
      assert.deepEqual(status, { web: true, linked: true, needs_password: false });
      const account = await identity.actor((await finish(await start())).slice(11));
      assert.equal(account.id, f.member.id);
      const state = await expect(request("/api/state", undefined, { cookie: admin }));
      assert.equal(state.users.find((u: any) => u.name === "member").oliverbuild_linked, true);
      assert.equal(state.users.find((u: any) => u.name === "admin").oliverbuild_linked, false);
      await finish(await start(admin), admin, "SUBJECT_LINKED");
      g.profile = { sub: randomUUID(), email: null };
      await finish(await start(member), member, "USER_LINKED");
      g.profile = existing;
      const pair = await exchange(g.issue());
      assert.equal(pair.account.id, Number(f.memberSpace.public_id));
      assert.equal((await wallet(pair.access_token)).balance, "1000");
      assert.equal((await wallet(pair.access_token)).policy, "plan_only");
    },
  );

  await t.test(
    "only Studio REST routes, pinned workspace, paid policy and native token behavior",
    async () => {
      const pair = await exchange(g.issue());
      const auth = bearer(pair.access_token);
      for (const [method, route] of [
        ["GET", "/api/tokens"],
        ["GET", "/api/workspaces"],
        ["GET", "/api/canvases"],
        ["GET", "/api/admin/credits"],
        ["GET", "/api/skills"],
        ["POST", "/api/mcp"],
        ["POST", "/api/audio-jobs"],
        ["DELETE", "/api/jobs/1"],
        ["DELETE", "/api/assets/foo"],
        ["POST", path + "/unlink"],
      ])
        await expect(request(route, undefined, { ...auth, cookie: admin }, method), 403);
      await expect(request("/api/state?workspace=" + f.team.public_id, undefined, auth), 403);
      await expect(
        request("/api/state", undefined, { ...auth, "x-workspace-id": String(f.team.public_id) }),
        403,
      );
      await expect(request("/api/jobs", undefined, auth));
      await expect(request("/api/assets", undefined, auth));
      const png = await sharp({
        create: { width: 128, height: 128, channels: 3, background: "white" },
      })
        .png()
        .toBuffer();
      const upload = await expect(
        fetch(url + "/api/assets", {
          method: "POST",
          body: new Uint8Array(png),
          headers: { ...auth, "content-type": "image/png" },
        }),
      );
      const media = await request("/media/" + upload.id + "?delivery=direct", undefined, {
        ...auth,
        range: "bytes=0-7",
      });
      assert.equal(media.status, 206);
      assert.equal((await media.arrayBuffer()).byteLength, 8);
      const job = {
        uid: randomUUID(),
        model: "gpt-image-2.6-sunburst",
        prompt: "synthetic",
        price_revision: 1,
      };
      const quote = await expect(
        request(
          "/api/quotes/batch",
          { items: [{ model: job.model, kind: "image", reference_count: 0 }] },
          auth,
        ),
      );
      assert.equal(quote.items[0].allowed, true);
      await expect(request("/api/image-jobs", job, auth), 403);
      await expect(request("/api/jobs", { uid: randomUUID(), prompt: "synthetic" }, auth), 403);
      await policies.set(
        f.member,
        { execution_policy: "auto_unlimited" },
        String(f.memberSpace.public_id),
      );
      job.price_revision = (
        await expect(request("/api/v1/creative/capabilities", undefined, auth))
      ).price_revision;
      const submitted = await expect(request("/api/image-jobs", job, auth));
      const saved = await expect(request("/api/jobs/by-uid/" + job.uid, undefined, auth));
      assert.equal(saved.id, submitted.id);
      await expect(request("/api/jobs/" + saved.id, undefined, auth));
      await expect(request("/api/jobs/" + saved.id + "/cancel", {}, auth));
      const native = await new OriginalApiTokens(f.p).create(f.member, {
        name: "old",
        scopes: ["canvas:read"],
      });
      await expect(request("/api/canvases", undefined, bearer(native.token)));
      const legacyCaps = await expect(
        request("/api/v1/creative/capabilities", undefined, bearer(native.token)),
      );
      assert.equal(legacyCaps.account, undefined);
    },
  );

  await t.test(
    "a grant remains on its original workspace and cannot outlive team membership",
    async () => {
      await identity.selectWorkspace(f.member, Number(f.team.public_id));
      const team = await exchange(g.issue());
      assert.equal(team.account.id, Number(f.team.public_id));
      await identity.selectWorkspace(f.member, Number(f.memberSpace.public_id));
      const rotated = await refresh(team.refresh_token);
      assert.deepEqual(rotated.account, team.account);
      await db.query("DELETE FROM members WHERE workspace_id=$1 AND user_id=$2", [
        f.team.id,
        f.member.id,
      ]);
      await wallet(rotated.access_token, 401);
      await refresh(rotated.refresh_token, 401);
      assert.equal((await exchange(g.issue())).account.id, Number(f.memberSpace.public_id));
    },
  );

  await t.test(
    "unlink removes all OIDC sessions and grants but keeps password sessions, requires explicit relink",
    async () => {
      const signed = await finish(await start());
      const a = await exchange(g.issue());
      const b = await exchange(g.issue());
      await expect(request(path + "/unlink", {}, { cookie: member }));
      await wallet(a.access_token, 401);
      await wallet(b.access_token, 401);
      await refresh(a.refresh_token, 401);
      await refresh(b.refresh_token, 401);
      await expect(request("/api/workspaces", undefined, { cookie: signed }), 401);
      await expect(request("/api/workspaces", undefined, { cookie: member }));
      await exchange(g.issue({ email: null }), 409, "IDENTITY_NOT_LINKED");
      await policies.set(f.member, { execution_policy: "propose_and_confirm" });
      await finish(await start(member), member);
      const relinked = await exchange(g.issue());
      assert.equal(relinked.account.id, Number(f.memberSpace.public_id));
      assert.equal((await wallet(relinked.access_token)).policy, "propose_and_confirm");
    },
  );

  await t.test(
    "web auto-provisioning needs no verified email and preserves login on unlink",
    async () => {
      g.profile = { sub: randomUUID(), email: null, preferred_username: "web-example" };
      const signed = await finish(await start());
      const user = await identity.actor(signed.slice(11));
      assert.equal(user.nickname, "web-example");
      assert.equal(user.role, "member");
      assert.equal((await policies.get(user)).execution_policy, "auto_unlimited");
      await expect(request(path + "/unlink", {}, { cookie: signed }), 400);
      const password = "synthetic-new-password";
      const result = await expect(request(path + "/unlink", { password }, { cookie: signed }));
      assert.equal(result.signed_out, true);
      assert.equal(
        (await identity.actor((await session(user.name, password)).slice(11))).id,
        user.id,
      );
    },
  );

  await t.test(
    "IP and signed subject limits work independently for exchange and refresh",
    async () => {
      const svc = new OliverBuild(identity, new OliverBuildOidc(oliverBuildConfig()!));
      for (let i = 0; i < 90; i++) {
        await assert.rejects(svc.exchange("", "local"), { status: 401 });
        await assert.rejects(svc.refresh("", "local"), { status: 401 });
      }
      await assert.rejects(svc.exchange("", "local"), { status: 429 });
      await assert.rejects(svc.refresh("", "local"), { status: 429 });
      const assertion = g.issue({ sub: randomUUID() });
      let pair = await svc.exchange(assertion, "another");
      for (let i = 1; i < 20; i++)
        await assert.rejects(svc.exchange(assertion, "ip" + i), { status: 401 });
      await assert.rejects(svc.exchange(assertion, "other"), { status: 429 });
      const ancestor = pair.refresh_token;
      for (let i = 0; i < 20; i++) pair = await svc.refresh(pair.refresh_token, "ip" + i);
      await assert.rejects(svc.refresh(pair.refresh_token, "other"), { status: 429 });
      await assert.rejects(svc.refresh(ancestor, "other"), { status: 401 });
      await wallet(pair.access_token, 401);
    },
  );
});
