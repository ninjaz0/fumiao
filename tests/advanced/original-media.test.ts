import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import sharp from "sharp";
import express, { type Request as ExpressRequest, type Response as ExpressResponse } from "express";
import { Readable, Writable } from "node:stream";
import { EventEmitter, once } from "node:events";
import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { databaseFixture } from "../helpers/database.js";
import { one, type Sql } from "@fumiao/platform/db.js";
import { StudioCatalog } from "@fumiao/platform/catalog.js";
import { OriginalIdentity } from "@fumiao/original-api/identity.js";
import { OriginalMedia } from "@fumiao/original-api/media.js";
import { OriginalLibrary, archiveEntry } from "@fumiao/original-api/library.js";
import { OriginalStateRecords } from "@fumiao/original-api/state-records.js";
import { zipStream } from "@fumiao/original-api/zip.js";
import { sendFile } from "@fumiao/original-api/files.js";
import { S3Storage } from "@fumiao/platform/storage.js";
import { S3Client } from "@aws-sdk/client-s3";
import { PluginRegistry } from "@fumiao/platform/plugins.js";
import { gpuReferences } from "@fumiao/plugin-gpu/references.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { forward } from "@fumiao/web-compat/proxy.js";
import type { ProviderPlugin } from "@fumiao/plugin-sdk/index.js";
const password = "media-fixture-password";
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function fixture() {
  const f = await databaseFixture(),
    identity = new OriginalIdentity(f.p);
  await identity.bootstrap({ name: "admin", nickname: "管理员", password });
  const token = await identity.login({ name: "admin", password }, "fixture"),
    admin = await identity.actor(token);
  const member = await f.db.transaction((sql) =>
    f.p.createUser(sql, "member", "成员", password, "member"),
  );
  const team = await one(f.db, "SELECT id FROM workspaces WHERE kind='team'");
  await f.db.query("INSERT INTO members(workspace_id,user_id) VALUES($1,$2)", [
    team.id,
    member.id,
  ]);
  const bytes = await sharp({
    create: { width: 17, height: 13, channels: 3, background: "#7a3f9d" },
  })
    .png()
    .toBuffer();
  async function asset(owner = admin, wid = team.id) {
    const result = await f.p.upload(owner, wid, bytes, "image/png");
    return one(f.db, "SELECT * FROM assets WHERE id=$1", [result.id]);
  }
  return {
    ...f,
    identity,
    token,
    admin,
    member,
    team: team.id,
    bytes,
    asset,
    media: new OriginalMedia(f.p),
  };
}
test("original and Advanced deletion enforce ownership, live references and storage accounting", async () => {
  const f = await fixture();
  try {
    const a = await f.asset(),
      initial = Number(
        (
          await one(f.db, "SELECT storage_used FROM workspaces WHERE id=$1", [
            f.team,
          ])
        ).storage_used,
      );
    await assert.rejects(f.media.remove(f.member, a.public_id, "1"), {
      status: 403,
      message: "只能删除自己的素材",
    });
    await assert.rejects(f.p.deleteAsset(f.member, a.id), { status: 403 });
    const document = randomUUID();
    await f.p.saveDocument(f.admin, f.team, {
      id: document,
      kind: "pack",
      title: "素材包",
      revision: 0,
      body: {},
      assets: [a.id],
    });
    await assert.rejects(f.media.remove(f.admin, a.public_id, "1"), {
      status: 409,
      message: "历史素材包仍在引用这份素材，无法删除原文件",
    });
    assert.deepEqual(
      Buffer.from(await f.p.storage.read(a.object_key)),
      f.bytes,
    );
    await f.p.deleteDocument(f.admin, document);
    const canvas = randomUUID();
    await f.p.saveDocument(f.admin, f.team, {
      id: canvas,
      kind: "canvas",
      title: "画布",
      revision: 0,
      body: {},
      assets: [a.id],
    });
    await assert.rejects(f.media.remove(f.admin, a.public_id, "1"), {
      status: 409,
      message: "素材正在画布中使用，请先从相关画布移除",
    });
    await f.db.query("UPDATE documents SET deleted=true WHERE id=$1", [canvas]);
    assert.deepEqual(await f.media.remove(f.admin, a.public_id, "1"), {
      ok: true,
    });
    assert.equal(
      Number(
        (
          await one(f.db, "SELECT storage_used FROM workspaces WHERE id=$1", [
            f.team,
          ])
        ).storage_used,
      ),
      initial - Number(a.size),
    );
    await assert.rejects(f.p.storage.stat(a.object_key));
    assert.equal(
      await one(f.db, "SELECT * FROM assets WHERE id=$1", [a.id]),
      undefined,
    );
  } finally {
    await f.cleanup();
  }
});
test("accepted task inputs remain protected after settlement and generated outputs are not reference deletions", async () => {
  const f = await fixture();
  try {
    const plugin: ProviderPlugin = {
      manifest: {
        id: "media-fixture",
        version: "1.0.0",
        contractVersion: 1,
        label: "Fixture",
        mode: "pull",
        configSchema: { type: "object" },
        models: [
          {
            id: "fixture",
            label: "Fixture",
            kind: "image",
            inputSchema: { type: "object" },
          },
        ],
      },
      health: async () => true,
      submit: async () => {
        throw new Error("Fixture must not execute");
      },
    };
    f.p.registry = new PluginRegistry([plugin]);
    await f.p.registry.installBuiltins(f.db);
    const c = await f.p.createConnection(f.admin, {
      name: "fixture",
      pluginId: plugin.manifest.id,
      version: "1.0.0",
      config: {},
    });
    await f.p.updateConnection(f.admin, c.id, {
      revision: 1,
      enabled: true,
      concurrency: 1,
    });
    const model = await one(
      f.db,
      "SELECT id FROM models WHERE connection_id=$1",
      [c.id],
    );
    await f.p.setModel(f.admin, model.id, { enabled: true, price: 3 });
    await f.db.transaction((sql) =>
      f.p.credit(sql, f.team, 30, randomUUID(), "adjust"),
    );
    const a = await f.asset(),
      request = {
        modelId: model.id,
        key: randomUUID(),
        prompt: "fixture",
        references: [a.id],
      },
      job = await f.p.submit(f.admin, f.team, request);
    await assert.rejects(f.media.remove(f.admin, a.public_id, "1"), {
      status: 409,
      message: "仍有作品或任务引用这张图，请先删除相关版本",
    });
    await f.p.cancel(f.admin, job.id);
    await assert.rejects(f.media.remove(f.admin, a.public_id, "1"), {
      status: 409,
    });
    const output = await f.asset();
    await f.db.query("UPDATE assets SET original_kind='image' WHERE id=$1", [
      output.id,
    ]);
    await assert.rejects(f.media.remove(f.admin, output.public_id, "1"), {
      status: 404,
      message: "素材不存在",
    });
    const wallet = await one(
      f.db,
      "SELECT * FROM wallets WHERE workspace_id=$1",
      [f.team],
    );
    assert.equal(Number(wallet.balance), 30);
    assert.equal(Number(wallet.held), 0);
    const before = (await f.db.query("SELECT * FROM ledger ORDER BY public_id"))
      .rows;
    const library = new OriginalLibrary(f.p);
    const publicJob = await one(
      f.db,
      "SELECT public_id FROM jobs WHERE id=$1",
      [job.id],
    );
    assert.deepEqual(
      await library.remove(
        f.admin,
        { keys: ["job:" + publicJob.public_id, "asset:" + a.public_id] },
        "1",
      ),
      { deleted: 2 },
    );
    assert.deepEqual(
      await f.p.submit(f.admin, f.team, request),
      job,
      "a removed task cannot spend twice on retry",
    );
    assert.deepEqual(
      (await f.db.query("SELECT * FROM ledger ORDER BY public_id")).rows,
      before,
    );
    assert.deepEqual(await f.p.jobs(f.admin, f.team), []);
    await assert.rejects(f.p.cancel(f.admin, job.id), { status: 404 });
    const paidRequest = { ...request, key: randomUUID(), references: [] },
      paid = await f.p.submit(f.admin, f.team, paidRequest);
    await f.db.transaction(async (sql) => {
      await sql.query(
        "INSERT INTO job_assets(job_id,asset_id,role) VALUES($1,$2,'output')",
        [paid.id, output.id],
      );
      await f.p.settle(
        sql,
        await one(sql, "SELECT * FROM jobs WHERE id=$1 FOR UPDATE", [paid.id]),
        "completed",
        { assets: [output.id] },
      );
    });
    const paidJob = await one(f.db, "SELECT public_id FROM jobs WHERE id=$1", [
      paid.id,
    ]);
    await f.p.favorite(f.admin, output.id, true);
    assert.deepEqual(await library.favorites(f.db, f.admin, f.team), [
      "job:" + paidJob.public_id,
    ]);
    const ledger = (await f.db.query("SELECT * FROM ledger ORDER BY public_id"))
      .rows;
    await library.remove(f.admin, { keys: ["asset:" + output.public_id] }, "1");
    assert.deepEqual(await f.p.submit(f.admin, f.team, paidRequest), paid);
    assert.deepEqual(
      (await f.db.query("SELECT * FROM ledger ORDER BY public_id")).rows,
      ledger,
    );
    assert.equal(
      Number(
        (
          await one(f.db, "SELECT balance FROM wallets WHERE workspace_id=$1", [
            f.team,
          ])
        ).balance,
      ),
      27,
    );
    assert.deepEqual(await f.p.favorites(f.admin, f.team), []);
  } finally {
    await f.cleanup();
  }
});

test(
  "concurrent document saves acquire media protection before deletion",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const f = await fixture();
    const ready = deferred(),
      release = deferred(),
      deleting = deferred();
    let held = false;
    f.p.db = {
      ...f.db,
      transaction: (fn) =>
        f.db.transaction((sql) =>
          fn({
            query: async (statement, params) => {
              if (
                statement.includes("FROM assets WHERE public_id=$1") &&
                statement.includes("FOR UPDATE")
              )
                deleting.resolve();
              const result = await sql.query(statement, params);
              if (
                !held &&
                statement.includes("FROM assets WHERE id=$1") &&
                statement.includes("FOR KEY SHARE")
              ) {
                held = true;
                ready.resolve();
                await release.promise;
              }
              return result;
            },
          } as Sql),
        ),
    };
    try {
      const a = await f.asset();
      const save = f.p.saveDocument(f.admin, f.team, {
        id: randomUUID(),
        kind: "canvas",
        title: "并发引用",
        revision: 0,
        body: {},
        assets: [a.id],
      });
      await ready.promise;
      const remove = assert.rejects(f.media.remove(f.admin, a.public_id, "1"), {
        status: 409,
        message: "素材正在画布中使用，请先从相关画布移除",
      });
      await deleting.promise;
      release.resolve();
      await Promise.all([save, remove]);
      assert.ok(await one(f.db, "SELECT id FROM assets WHERE id=$1", [a.id]));
    } finally {
      release.resolve();
      await f.cleanup();
    }
  },
);

test("both protocols share canonical favorites and preserve per-user isolation", async () => {
  const f = await fixture();
  try {
    const library = new OriginalLibrary(f.p),
      a = await f.asset();
    await f.p.favorite(f.admin, a.id, true);
    assert.deepEqual(await library.favorites(f.db, f.admin, f.team), [
      "asset:" + a.public_id,
    ]);
    assert.deepEqual(await library.favorites(f.db, f.member, f.team), []);
    await library.changeFavorites(
      f.admin,
      { keys: ["asset:" + a.public_id], favorite: false },
      "1",
    );
    assert.deepEqual(await f.p.favorites(f.admin, f.team), []);
  } finally {
    await f.cleanup();
  }
});

test("ZIP streaming rejects incomplete or enlarged objects and closes every source", async () => {
  for (const size of [2, 4]) {
    const sources = [
      Readable.from([Buffer.from("abc")]),
      Readable.from([Buffer.from("later")]),
    ];
    const entries = [
      { key: "first", size, name: "001-素材.bin" },
      { key: "second", size: 5, name: "002-素材.bin" },
    ];
    await assert.rejects(async () => {
      for await (const chunk of zipStream(entries, sources)) void chunk;
    }, /Download source/);
    assert.ok(sources.every((s) => s.destroyed));
  }
});

test("private archive closes already opened sources when a later object is missing", async () => {
  const f = await fixture(),
    app = await createOriginalApp(f.p);
  try {
    const library = new OriginalLibrary(f.p),
      a = await f.asset(),
      b = await f.asset();
    const ticket = await library.prepareDownload(
      f.admin,
      { keys: ["asset:" + a.public_id, "asset:" + b.public_id] },
      "1",
    );
    await f.p.storage.remove(b.object_key);
    let opened: Readable | undefined;
    const real = f.p.storage.stream.bind(f.p.storage);
    f.p.storage.stream = async (key) => {
      const stream = await real(key);
      opened = stream;
      return stream;
    };
    await app.listen(0, "127.0.0.1");
    const response = await fetch((await app.getUrl()) + ticket.url, {
      headers: { cookie: "fm_session=" + f.token },
    });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), {
      detail: "部分文件暂时无法读取，请重新选择下载",
    });
    assert.equal(opened?.destroyed, true);
  } finally {
    await app.close();
    await f.cleanup();
  }
});

test("an existing private download ticket stops working when membership is revoked", async () => {
  const f = await fixture(),
    app = await createOriginalApp(f.p);
  try {
    const library = new OriginalLibrary(f.p),
      a = await f.asset();
    const ticket = await library.prepareDownload(
      f.member,
      { keys: ["asset:" + a.public_id] },
      "1",
    );
    const token = await f.identity.login(
      { name: "member", password },
      "fixture",
    );
    const row = await one(f.db, "SELECT * FROM download_tickets");
    assert.notEqual(row.key_hash, ticket.url.split("/").at(-1));
    assert.equal(row.key_hash.length, 64);
    assert.ok(new Date(row.expires_at).getTime() <= Date.now() + 900000);
    await f.db.query(
      "DELETE FROM members WHERE workspace_id=$1 AND user_id=$2",
      [f.team, f.member.id],
    );
    let opened = false;
    f.p.storage.stream = async () => {
      opened = true;
      return Readable.from([]);
    };
    await app.listen(0, "127.0.0.1");
    const response = await fetch((await app.getUrl()) + ticket.url, {
      headers: { cookie: "fm_session=" + token },
    });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { detail: "内容不存在或无权访问" });
    assert.equal(opened, false);
  } finally {
    await app.close();
    await f.cleanup();
  }
});

test("private archive stops reading all sources after a client disconnect", async () => {
  const f = await fixture(),
    app = await createOriginalApp(f.p);
  try {
    const library = new OriginalLibrary(f.p),
      a = await f.asset(),
      b = await f.asset();
    const ticket = await library.prepareDownload(
      f.admin,
      { keys: ["asset:" + a.public_id, "asset:" + b.public_id] },
      "1",
    );
    await f.db.query(
      "UPDATE download_tickets SET manifest=jsonb_set(manifest,'{0,size}','67108864')",
    );
    let consumed = 0;
    const streams: Readable[] = [];
    f.p.storage.stream = async () => {
      const stream = Readable.from(
        (async function* () {
          for (let i = 0; i < 1024; i++) {
            await new Promise((r) => setTimeout(r, 2));
            consumed += 65536;
            yield Buffer.alloc(65536);
          }
        })(),
      );
      streams.push(stream);
      return stream;
    };
    await app.listen(0, "127.0.0.1");
    const response = await fetch((await app.getUrl()) + ticket.url, {
      headers: { cookie: "fm_session=" + f.token },
    });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    for (let i = 0; i < 50 && !streams.every((s) => s.destroyed); i++)
      await new Promise((r) => setTimeout(r, 10));
    assert.equal(streams.length, 2);
    assert.ok(streams.every((s) => s.destroyed));
    assert.ok(consumed < 2 * 1024 * 1024, "cancel must not drain an archive");
  } finally {
    await app.close();
    await f.cleanup();
  }
});
test("a shared imported avatar is removed only after its last profile reference changes", async () => {
  const f = await fixture();
  try {
    const key = randomUUID().replaceAll("-", ""),
      object = "avatar-" + randomUUID(),
      bytes = await sharp(f.bytes).webp().toBuffer();
    await f.p.storage.put(object, bytes, "image/webp");
    await f.db.query(
      "INSERT INTO avatar_objects(public_id,object_key,size,modified,sha256) VALUES($1,$2,$3,$4,$5)",
      [
        key,
        object,
        bytes.length,
        Date.now() / 1000,
        createHash("sha256").update(bytes).digest("hex"),
      ],
    );
    await f.db.query("UPDATE users SET avatar=$1 WHERE id=ANY($2::uuid[])", [
      "upload:" + key,
      [f.admin.id, f.member.id],
    ]);
    await f.identity.editProfile(f.admin, { avatar: "builtin:alpine" });
    assert.ok(
      await one(f.db, "SELECT * FROM avatar_objects WHERE public_id=$1", [key]),
    );
    await f.p.storage.stat(object);
    await f.identity.editProfile(f.member, { avatar: "builtin:moon" });
    assert.equal(
      await one(f.db, "SELECT * FROM avatar_objects WHERE public_id=$1", [key]),
      undefined,
    );
    await assert.rejects(f.p.storage.stat(object));
  } finally {
    await f.cleanup();
  }
});
test("private object-store redirects preserve download headers and are signed only after authorization", async () => {
  const f = await fixture(),
    app = await createOriginalApp(f.p);
  try {
    const own = await one(
        f.db,
        "SELECT id FROM workspaces WHERE owner_id=$1 AND kind='personal'",
        [f.admin.id],
      ),
      a = await f.asset(f.admin, own.id);
    const signed: any[] = [];
    f.p.storage.downloadUrl = async (key, response) => {
      signed.push({ key, response });
      return "https://objects.invalid/signed?ticket=fixture";
    };
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();
    const response = await fetch(
      base + "/media/" + a.public_id + "?download=1",
      { headers: { cookie: "fm_session=" + f.token }, redirect: "manual" },
    );
    assert.equal(response.status, 307);
    assert.equal(
      response.headers.get("location"),
      "https://objects.invalid/signed?ticket=fixture",
    );
    assert.equal(await response.text(), "");
    assert.equal(response.headers.get("content-type"), null);
    assert.deepEqual(signed, [
      {
        key: a.object_key,
        response: {
          mime: "image/png",
          filename: "弗淼-" + a.public_id.slice(0, 8) + ".png",
        },
      },
    ]);
    const member = await f.identity.login(
      { name: f.member.name, password },
      "member",
    );
    assert.equal(
      (
        await fetch(base + "/media/" + a.public_id, {
          headers: { cookie: "fm_session=" + member },
          redirect: "manual",
        })
      ).status,
      404,
    );
    assert.equal(signed.length, 1);
  } finally {
    await app.close();
    await f.cleanup();
  }
});
test("private file streams stop reading when a client disconnects", async () => {
  const app = express();
  let consumed = 0,
    closed = false;
  app.get("/file", (req, res) => {
    void sendFile(req, res, {
      size: 64 * 1024 * 1024,
      mime: "video/mp4",
      modified: 1,
      open: async (start = 0, end = 64 * 1024 * 1024 - 1) =>
        Readable.from(
          (async function* () {
            try {
              for (let p = start; p <= end; p += 65536) {
                await new Promise<void>((r) => setImmediate(r));
                const chunk = Buffer.alloc(Math.min(65536, end - p + 1));
                consumed += chunk.length;
                yield chunk;
              }
            } finally {
              closed = true;
            }
          })(),
        ),
    });
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const response = await fetch(
      "http://127.0.0.1:" + (server.address() as any).port + "/file",
    );
    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    for (let i = 0; i < 50 && !closed; i++)
      await new Promise((r) => setTimeout(r, 10));
    assert.equal(closed, true);
    assert.ok(
      consumed < 2 * 1024 * 1024,
      "disconnect must not drain the object",
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("the clip deadline aborts a paused output and releases its temporary file and processing slot", async (t) => {
  const f = await fixture();
  t.after(() => f.cleanup());
  const workspace = await one(f.db,
    "SELECT id,public_id FROM workspaces WHERE kind='personal' AND owner_id=$1", [f.admin.id]);
  const input = join(f.directory, "clip-deadline.wav");
  execFileSync("ffmpeg", [
    "-v", "error", "-nostdin", "-f", "lavfi", "-i", "sine=duration=0.25",
    "-c:a", "pcm_s16le", input,
  ]);
  const uploaded = await f.p.upload(f.admin, workspace.id, await readFile(input), "audio/wav");
  const asset = await one(f.db, "SELECT public_id FROM assets WHERE id=$1", [uploaded.id]);
  const send = (output: Writable) => f.media.editClip(
    f.admin, asset.public_id, String(workspace.public_id), { output: "audio" },
    new EventEmitter() as unknown as ExpressRequest,
    Object.assign(output, {
      status() { return this; },
      set() { return this; },
    }) as unknown as ExpressResponse,
  );

  const writing = deferred();
  const stalled = new Writable({
    write() { writing.resolve(); },
  });
  let outputPath: string | undefined;
  stalled.once("pipe", (source: { path: string }) => { outputPath = source.path; });
  const deadline = new AbortController();
  const realTimeout = AbortSignal.timeout;
  const timeout = t.mock.method(AbortSignal, "timeout", (ms: number) =>
    ms === 180_000 ? deadline.signal : realTimeout(ms));
  const finished = send(stalled).then(() => null, (error: unknown) => error);
  try {
    await Promise.race([writing.promise, finished.then(error => {
      throw error ?? new Error("Expected a prepared clip download");
    })]);
    assert.ok(outputPath && (await stat(outputPath)).size > 0);
    deadline.abort(new DOMException("Clip deadline", "TimeoutError"));
    const outcome = await Promise.race([finished, delay(1500, "pending download")]);
    assert.ok(outcome instanceof Error, "the render deadline must also stop the download");
    assert.equal(outcome.name, "AbortError");
    assert.equal(stalled.destroyed, true);
    await assert.rejects(stat(outputPath), { code: "ENOENT" });
  } finally {
    timeout.mock.restore();
    stalled.destroy();
    await finished;
  }

  await t.test("a client that closes during access checks never starts loading the clip", async (t) => {
    const checking = deferred();
    const resume = deferred();
    const resource = f.media.resource.bind(f.media);
    t.mock.method(f.media, "resource", async (...args: Parameters<typeof resource>) => {
      checking.resolve();
      await resume.promise;
      return resource(...args);
    }, { times: 1 });
    const reads = t.mock.method(f.p.storage, "stream");
    const output = new Writable({
      write(_chunk, _encoding, done) { done(); },
    });
    const editing = send(output).then(() => null, (error: unknown) => error);
    try {
      await Promise.race([checking.promise, editing.then(error => {
        throw error ?? new Error("Expected a pending permission check");
      })]);
      const closed = once(output, "close");
      output.destroy();
      await closed;
      resume.resolve();
      const outcome = await editing;
      assert.equal(reads.mock.callCount(), 0, "a disconnected request must not fetch source media");
      assert.ok(outcome instanceof Error);
      assert.equal(outcome.name, "AbortError");
    } finally {
      resume.resolve();
      output.destroy();
      await editing;
    }
  });

  await Promise.all([0, 1].map(async () => {
    let bytes = 0;
    await send(new Writable({
      write(chunk, _encoding, done) { bytes += chunk.length; done(); },
    }));
    assert.ok(bytes > 44);
  }));
});

test("private animated posters download a complete looping GIF with the video's aspect ratio", async (t) => {
  const f = await fixture();
  const app = await createOriginalApp(f.p);
  t.after(async () => { await app.close(); await f.cleanup(); });
  await app.listen(0, "127.0.0.1");
  const base = await app.getUrl();
  const personal = await one(f.db, "SELECT public_id FROM workspaces WHERE kind='personal' AND owner_id=$1", [f.admin.id]);
  const team = await one(f.db, "SELECT public_id FROM workspaces WHERE id=$1", [f.team]);
  const headers = { cookie: "fm_session=" + f.token, "X-Workspace-Id": String(personal.public_id) };
  const video = execFileSync("ffmpeg", [
    "-v", "error", "-nostdin", "-f", "lavfi", "-i", "color=red:size=432x768:rate=10:duration=0.6",
    "-f", "lavfi", "-i", "color=blue:size=432x768:rate=10:duration=0.6",
    "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0", "-c:v", "libx264", "-threads", "2",
    "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1",
  ]);
  async function upload(bytes: Buffer) {
    const uploaded = await fetch(base + "/api/assets?kind=video", {
      method: "POST", headers: { ...headers, "Content-Type": "video/mp4" }, body: new Uint8Array(bytes),
    });
    assert.equal(uploaded.status, 200);
    return (await uploaded.json()).id as string;
  }
  const id = await upload(video);
  const request = (body: unknown, auth = headers, key = id) => forward(new Request("http://studio.test/api/assets/" + key + "/clip", {
    method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(body),
  }), base);
  const member = await f.identity.login({ name: "member", password }, "fixture");
  assert.equal((await request({ output: "gif" }, { ...headers, cookie: "fm_session=" + member })).status, 403);
  assert.equal((await request({ output: "gif" }, { ...headers, "X-Workspace-Id": String(team.public_id) })).status, 404);
  const response = await request({ output: "gif" });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/gif");
  assert.match(response.headers.get("cache-control") || "", /private.*no-store/);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.toString("ascii", 0, 6), "GIF89a");
  assert.equal(bytes.at(-1), 0x3b);
  const image = await sharp(bytes, { animated: true }).metadata();
  assert.deepEqual([image.width, image.pageHeight, image.pages, image.loop], [432, 768, 12, 0]);
  assert.equal(image.delay?.reduce((sum, delay) => sum + delay, 0), 1200);
  const first = await sharp(bytes, { page: 0 }).raw().toBuffer();
  const last = await sharp(bytes, { page: 11 }).raw().toBuffer();
  assert.ok(first[0] > first[2] + 120 && last[2] > last[0] + 120);
  await t.test("downloads the private PNG visible at the requested video time", async () => {
    for (const [time, channel] of [[0.59, 0], [0.6, 2], [1.19, 2]]) {
      const frame = await request({ output: "png", time });
      assert.equal(frame.status, 200);
      assert.equal(frame.headers.get("content-type"), "image/png");
      assert.match(frame.headers.get("cache-control") || "", /private.*no-store/);
      const png = Buffer.from(await frame.arrayBuffer());
      const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
      assert.deepEqual([info.width, info.height], [432, 768]);
      assert.ok(data[channel] > data[2 - channel] + 120, `frame at ${time} has the selected color`);
    }
    assert.equal((await request({ output: "png", time: 1.2 })).status, 400);
    assert.equal((await request({ output: "png", time: -1 })).status, 400);
    assert.equal((await request({ output: "png", time: 0 }, { ...headers, cookie: "fm_session=" + member })).status, 403);
    assert.equal((await request({ output: "png", time: 0 }, { ...headers, "X-Workspace-Id": String(team.public_id) })).status, 404);
  });
  const wide = execFileSync("ffmpeg", [
    "-v", "error", "-nostdin", "-f", "lavfi", "-i",
    "color=red:size=1920x1080:rate=10:duration=0.4,drawbox=x=245:y=0:w=1430:h=1080:color=lime:t=fill",
    "-c:v", "libx264", "-threads", "2", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1",
  ]);
  const cropped = await request({ output: "gif", posterRatio: 420 / 320 }, headers, await upload(wide));
  assert.equal(cropped.status, 200);
  const crop = Buffer.from(await cropped.arrayBuffer());
  const info = await sharp(crop, { animated: true }).metadata();
  assert.equal(info.pageHeight, 1080);
  assert.ok(Math.abs(info.width! - 1080 * 420 / 320) <= 1);
  assert.deepEqual([info.pages, info.loop], [4, 0]);
  const row = await sharp(crop).extract({ left: 0, top: 540, width: info.width!, height: 1 }).removeAlpha().raw().toBuffer();
  for (const pixel of [row.subarray(0, 3), row.subarray(-3)]) assert.ok(pixel[1] > pixel[0] + 120);
  assert.equal((await request({ output: "gif", end: 0.1 })).status, 400);
  assert.equal((await request({ output: "gif", posterRatio: 0 })).status, 400);
  const long = await upload(execFileSync("ffmpeg", [
    "-v", "error", "-nostdin", "-f", "lavfi", "-i", "color=blue:size=32x32:rate=5:duration=16",
    "-c:v", "libx264", "-threads", "2", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1",
  ]));
  assert.equal((await request({ output: "gif" }, headers, long)).status, 400);
  const gates = [deferred(), deferred()], release = deferred();
  const stream = f.p.storage.stream.bind(f.p.storage);
  let reads = 0;
  const blocked = t.mock.method(f.p.storage, "stream", async (...args: Parameters<typeof stream>) => {
    const gate = gates[reads++];
    if (gate) { gate.resolve(); await release.promise; }
    return stream(...args);
  });
  const requests: Promise<Response>[] = [];
  try {
    for (const gate of gates) {
      const response = request({ output: "gif", start: 15, end: 15.4 }, headers, long);
      requests.push(response);
      await Promise.race([gate.promise, response.then(() => assert.fail("剪辑应开始读取已授权素材"))]);
    }
    assert.equal((await request({ output: "gif" })).status, 429);
  } finally {
    release.resolve();
    for (const response of await Promise.all(requests)) {
      assert.equal(response.status, 200);
      const result = await sharp(Buffer.from(await response.arrayBuffer()), { animated: true }).metadata();
      assert.deepEqual([result.pages, result.loop], [4, 0]);
    }
    blocked.mock.restore();
  }
  const records = await one(f.db, "SELECT (SELECT count(*)::int FROM assets) AS assets,(SELECT count(*)::int FROM jobs) AS jobs");
  assert.deepEqual(records, { assets: 3, jobs: 0 });
  await t.test("authorized uploaded-video frame provenance", async () => {
    const imageFrame = await sharp({ create: { width: 16, height: 24, channels: 3, background: "#f00" } }).jpeg().toBuffer();
    const saveFrame = (source: string, auth = headers) => forward(
      new Request("http://studio.test/api/assets", {
        method: "POST",
        headers: {
          ...auth,
          "Content-Type": "image/jpeg",
          "X-Frame-Source": source,
          "X-Frame-Time": "0.5",
        },
        body: new Uint8Array(imageFrame),
      }),
      base,
    );
    assert.equal((await saveFrame(id, { ...headers, "X-Workspace-Id": String(team.public_id) })).status, 404);
    const savedFrame = await saveFrame(id);
    assert.equal(savedFrame.status, 200);
    const { id: frameId } = await savedFrame.json();
    const provenance = await one(f.db,
      "SELECT p.source_public_id, p.frame_seconds FROM asset_provenance p JOIN assets a ON a.id=p.asset_id WHERE a.public_id=$1",
      [frameId],
    );
    assert.equal(provenance.source_public_id, id);
    assert.equal(Number(provenance.frame_seconds), 0.5);
    assert.equal((await saveFrame(frameId)).status, 404);
  });
});

test("canvas and fusion exports preserve private PNGs and enforce their own image limits", async () => {
  const f = await fixture();
  const app = await createOriginalApp(f.p);
  try {
    await app.listen(0, "127.0.0.1");
    const origin = await app.getUrl();
    const workspace = await one(f.db, "SELECT public_id FROM workspaces WHERE kind='personal' AND owner_id=$1", [f.admin.id]);
    const memberToken = await f.identity.login({ name: "member", password }, "fixture");
    const send = (path: string, bytes: Buffer, token = f.token) => forward(
      new Request("http://studio.test" + path, {
        method: "POST",
        headers: { cookie: "fm_session=" + token, "X-Workspace-Id": String(workspace.public_id), "Content-Type": "image/png" },
        body: new Uint8Array(bytes),
      }),
      origin,
    );
    const width = 2500, height = 1800;
    const raw = randomBytes(width * height * 4);
    const bytes = await sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer();
    assert.ok(bytes.length > 16 << 20);
    const path = "/api/assets?kind=fusion-png";
    const response = await send(path, bytes);
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    assert.deepEqual([result.w, result.h, result.size, result.mime, result.converted], [width, height, bytes.length, "image/png", false]);
    const image = await fetch(origin + "/media/" + result.id, { headers: { cookie: "fm_session=" + f.token } });
    assert.equal(image.status, 200);
    assert.ok(bytes.equals(Buffer.from(await image.arrayBuffer())));
    const denied = await fetch(origin + "/media/" + result.id, { headers: { cookie: "fm_session=" + memberToken } });
    assert.equal(denied.status, 404);
    assert.equal((await send("/api/assets", bytes)).status, 413);
    const captured = await send("/api/assets?kind=canvas-png", bytes);
    assert.equal(captured.status, 200);
    const largeFrame = await captured.json();
    const frameFile = await fetch(origin + "/media/" + largeFrame.id, { headers: { cookie: "fm_session=" + f.token } });
    assert.ok(bytes.equals(Buffer.from(await frameFile.arrayBuffer())));

    const photo = await sharp({ create: { width: 6000, height: 4000, channels: 3, background: "white" } }).png().toBuffer();
    assert.equal((await send(path, photo)).status, 400);

    const panorama = await sharp({ create: { width: 10_000, height: 3200, channels: 3, background: "white" } }).png().toBuffer();
    const fullSize = await send("/api/assets?kind=canvas-png", panorama);
    const output = await fullSize.json();
    assert.equal(fullSize.status, 200, JSON.stringify(output));
    assert.deepEqual([output.w, output.h, output.size, output.resized], [10_000, 3200, panorama.length, false]);
    const stored = await fetch(origin + "/media/" + output.id, { headers: { cookie: "fm_session=" + f.token } });
    assert.equal(stored.status, 200);
    assert.ok(panorama.equals(Buffer.from(await stored.arrayBuffer())));

    const tooManyPixels = await sharp({ create: { width: 10_000, height: 3201, channels: 3, background: "white" } }).png().toBuffer();
    assert.equal((await send("/api/assets?kind=canvas-png", tooManyPixels)).status, 400);
    assert.equal((await send(path, raw)).status, 400);
    assert.equal((await send(path, Buffer.concat([f.bytes, Buffer.from("trailing bytes")]))).status, 400);
    const oversized = await sharp({ create: { width: 8193, height: 16, channels: 3, background: "white" } }).png().toBuffer();
    assert.equal((await send(path, oversized)).status, 400);
    assert.equal((await send(path, f.bytes, memberToken)).status, 403);
    await f.db.query("UPDATE storage_capacity SET quota=used");
    assert.equal((await send(path, f.bytes)).status, 507);
    assert.equal((await f.db.query("SELECT * FROM assets")).rows.length, 3);
  } finally {
    await app.close();
    await f.cleanup();
  }
});

test("original uploads clean partial objects and rolled-back metadata after storage, quota and account failures", async () => {
  const f = await fixture(),
    app = await createOriginalApp(f.p);
  try {
    await app.listen(0, "127.0.0.1");
    const url = await app.getUrl(),
      put = f.p.storage.put.bind(f.p.storage);
    const send = async (path: string, method: string) => {
      const response = await fetch(url + path, {
        method,
        headers: {
          Cookie: "fm_session=" + f.token,
          "X-Workspace-Id": "1",
          "Content-Type": "application/octet-stream",
        },
        body: new Uint8Array(f.bytes).buffer,
      });
      return { status: response.status, body: await response.json() };
    };
    f.p.storage.put = async (...args) => {
      await put(...args);
      throw new Error("synthetic partial write");
    };
    assert.equal((await send("/api/assets", "POST")).status, 500);
    assert.deepEqual(await readdir(f.directory), []);
    assert.equal((await f.db.query("SELECT * FROM assets")).rows.length, 0);
    f.p.storage.put = async (...args) => {
      await put(...args);
      await f.db.query("UPDATE storage_capacity SET quota=0");
    };
    assert.deepEqual(await send("/api/assets", "POST"), {
      status: 507,
      body: { detail: "空间不足，请先清理素材或作品" },
    });
    assert.deepEqual(await readdir(f.directory), []);
    assert.equal((await f.db.query("SELECT * FROM assets")).rows.length, 0);
    f.p.storage.put = async (...args) => {
      await put(...args);
      await f.db.query("UPDATE users SET active=false WHERE id=$1", [
        f.admin.id,
      ]);
    };
    assert.deepEqual(await send("/api/me/avatar", "PUT"), {
      status: 401,
      body: { detail: "请重新登录" },
    });
    assert.deepEqual(await readdir(f.directory), []);
    assert.equal(
      (await f.db.query("SELECT * FROM avatar_objects")).rows.length,
      0,
    );
  } finally {
    await app.close();
    await f.cleanup();
  }
});

test("direct video posters sign only the derivative after media authorization", async () => {
  const f = await fixture();
  const app = await createOriginalApp(f.p);
  try {
    const workspace = await one(f.db, "SELECT id FROM workspaces WHERE kind='personal' AND owner_id=$1", [f.admin.id]);
    const id = randomUUID();
    const publicId = randomUUID().replaceAll("-", "");
    await f.db.query(
      "INSERT INTO assets(id,public_id,workspace_id,owner_id,object_key,mime,size,state,original_kind,metadata) VALUES($1,$2,$3,$4,$5,'video/mp4',100,'ready','video','{}')",
      [id, publicId, workspace.id, f.admin.id, "video-" + id],
    );
    const signedKeys: string[] = [];
    f.p.storage.downloadUrl = async (key, response) => {
      signedKeys.push(key);
      assert.equal(response?.mime, "image/jpeg");
      assert.equal(response?.disposition, "inline");
      return "https://objects.invalid/" + key;
    };
    await app.listen(0, "127.0.0.1");
    const poster = `${await app.getUrl()}/media/${publicId}?variant=poster`;
    const direct = poster + "&delivery=direct";
    const cookie = { cookie: "fm_session=" + f.token };
    const headers = { ...cookie, "Sec-Fetch-Dest": "image" };
    const request = (url: string, headers: Record<string, string>) =>
      fetch(url, { headers, redirect: "manual" });

    const missing = await request(direct, headers);
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get("cache-control"), "private, no-store");
    assert.equal((await missing.arrayBuffer()).byteLength, 0);
    assert.deepEqual(signedKeys, []);
    assert.equal((await one(f.db, "SELECT state FROM asset_derivatives WHERE asset_id=$1 AND variant='poster'", [id])).state, "pending");

    const key = "deriv-" + id;
    const jpeg = await sharp(f.bytes).jpeg().toBuffer();
    await f.p.storage.put(key, jpeg, "image/jpeg");
    await f.db.query(
      "UPDATE asset_derivatives SET object_key=$2,width=17,height=13,size=$3,state='ready' WHERE asset_id=$1 AND variant='poster'",
      [id, key, jpeg.length],
    );
    const memberToken = await f.identity.login({ name: "member", password }, "fixture");
    const denied = await request(direct, { "Sec-Fetch-Dest": "image" });
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get("location"), null);
    await denied.body?.cancel();
    const crossWorkspace = await request(direct, { ...headers, cookie: "fm_session=" + memberToken });
    assert.equal(crossWorkspace.status, 404);
    assert.equal(crossWorkspace.headers.get("location"), null);
    await crossWorkspace.body?.cancel();
    assert.deepEqual(signedKeys, []);

    const response = await request(direct, headers);
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), "https://objects.invalid/" + key);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal((await response.arrayBuffer()).byteLength, 0);
    for (const proxied of [
      await request(poster, headers),
      await request(direct, { ...cookie, "Sec-Fetch-Dest": "empty" }),
    ]) {
      assert.equal(proxied.status, 200);
      assert.equal(proxied.headers.get("content-type"), "image/jpeg");
      assert.deepEqual(Buffer.from(await proxied.arrayBuffer()), jpeg);
    }
    assert.deepEqual(signedKeys, [key]);
  } finally {
    await app.close();
    await f.cleanup();
  }
});

test("generated MP4 media serves .mp4 ASCII fallback and UTF-8 filename* for local sendFile, inline save-as, and S3 downloadUrl", async () => {
  const f = await fixture(),
    app = await createOriginalApp(f.p),
    s3 = new S3Storage("private-fixture");
  s3.client.destroy();
  s3.client = new S3Client({
    endpoint: "https://objects.invalid",
    region: "us-east-1",
    forcePathStyle: true,
    credentials: {
      accessKeyId: "fixture-key",
      secretAccessKey: "fixture-secret",
    },
  });
  try {
    const mp4Bytes = Buffer.from("000000186674797069736f6d", "hex"),
      id = randomUUID(),
      key = randomUUID().replaceAll("-", ""),
      objectKey = "video-" + randomUUID();
    await f.p.storage.put(objectKey, mp4Bytes, "video/mp4");
    await f.db.query(
      "INSERT INTO assets(id,public_id,workspace_id,owner_id,object_key,mime,size,state,original_kind,metadata) VALUES($1,$2,$3,$4,$5,'video/mp4',$6,'ready','video','{}')",
      [id, key, f.team, f.admin.id, objectKey, mp4Bytes.length],
    );
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl(),
      cookie = { cookie: "fm_session=" + f.token },
      prefix = key.slice(0, 8),
      expectedAttachment = `attachment; filename="fumiao-${prefix}.mp4"; filename*=UTF-8''%E5%BC%97%E6%B7%BC-${prefix}.mp4`,
      expectedInline = `inline; filename="fumiao-${prefix}.mp4"; filename*=UTF-8''%E5%BC%97%E6%B7%BC-${prefix}.mp4`;

    const attachmentRes = await fetch(`${base}/media/${key}?download=true`, {
      headers: cookie,
    });
    assert.equal(attachmentRes.status, 200);
    assert.equal(attachmentRes.headers.get("content-type"), "video/mp4");
    assert.equal(
      attachmentRes.headers.get("content-disposition"),
      expectedAttachment,
    );
    assert.deepEqual(Buffer.from(await attachmentRes.arrayBuffer()), mp4Bytes);

    const inlineRes = await fetch(`${base}/media/${key}`, { headers: cookie });
    assert.equal(inlineRes.status, 200);
    assert.equal(inlineRes.headers.get("content-type"), "video/mp4");
    assert.equal(inlineRes.headers.get("content-disposition"), expectedInline);
    assert.deepEqual(Buffer.from(await inlineRes.arrayBuffer()), mp4Bytes);

    f.p.storage.downloadUrl = s3.downloadUrl.bind(s3);
    const s3Download = await fetch(`${base}/media/${key}?download=true`, {
      headers: cookie,
      redirect: "manual",
    });
    assert.equal(s3Download.status, 307);
    const signedDownload = new URL(s3Download.headers.get("location")!);
    assert.equal(
      signedDownload.searchParams.get("response-content-type"),
      "video/mp4",
    );
    assert.equal(
      signedDownload.searchParams.get("response-content-disposition"),
      expectedAttachment,
    );

    const s3Direct = await fetch(`${base}/media/${key}`, {
      headers: cookie,
      redirect: "manual",
    });
    assert.equal(s3Direct.status, 307);
    assert.equal(s3Direct.headers.get("cache-control"), "private, no-store");
    const signedDirect = new URL(s3Direct.headers.get("location")!);
    assert.equal(
      signedDirect.searchParams.get("response-content-disposition"),
      expectedInline,
    );
    assert.equal(
      signedDirect.searchParams.get("response-cache-control"),
      "private, max-age=14400, immutable",
    );
    assert.equal(signedDirect.searchParams.get("X-Amz-Expires"), "14400");

    const s3Embedded = await fetch(`${base}/media/${key}`, {
      headers: { ...cookie, "Sec-Fetch-Dest": "video" },
      redirect: "manual",
    });
    assert.equal(s3Embedded.status, 200);
    assert.equal(s3Embedded.headers.get("content-disposition"), expectedInline);
    await s3Embedded.arrayBuffer();

    const playbackPath = `${base}/media/${key}?playback=accelerated`;
    const videoHeaders = { ...cookie, "Sec-Fetch-Dest": "video", range: "bytes=0-3" };
    const unconfigured = await fetch(playbackPath, { headers: videoHeaders, redirect: "manual" });
    assert.equal(unconfigured.status, 206);
    assert.deepEqual(Buffer.from(await unconfigured.arrayBuffer()), mp4Bytes.subarray(0, 4));

    const directPlayback = await fetch(`${base}/media/${key}?delivery=direct`, { headers: videoHeaders, redirect: "manual" });
    assert.equal(directPlayback.status, 307);
    await directPlayback.body?.cancel();

    f.p.storage.acceleratedPlayback = true;
    const accelerated = await fetch(playbackPath, { headers: videoHeaders, redirect: "manual" });
    assert.equal(accelerated.status, 307);
    assert.equal(accelerated.headers.get("cache-control"), "private, no-store");
    assert.equal(new URL(accelerated.headers.get("location")!).searchParams.get("response-content-disposition"), expectedInline);
    await accelerated.body?.cancel();

    const editor = await fetch(`${base}/media/${key}`, {
      headers: { ...cookie, "Sec-Fetch-Dest": "empty", range: "bytes=0-3" },
      redirect: "manual",
    });
    assert.equal(editor.status, 206);
    assert.deepEqual(Buffer.from(await editor.arrayBuffer()), mp4Bytes.subarray(0, 4));
    const denied = await fetch(playbackPath, { headers: { "Sec-Fetch-Dest": "video" }, redirect: "manual" });
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get("location"), null);
  } finally {
    s3.client.destroy();
    await app.close();
    await f.cleanup();
  }
});

test("uploaded reference videos with dotted original names preserve dot stems and end with .mp4", async () => {
  const f = await fixture(),
    app = await createOriginalApp(f.p);
  try {
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl(),
      cookie = { cookie: "fm_session=" + f.token },
      mp4Bytes = Buffer.from("000000186674797069736f6d", "hex");

    const cases = [
      {
        original: "my.clip.2026.11.mov",
        utf8: "my.clip.2026.11.mp4",
        ascii: "my.clip.2026.11.mp4",
      },
      {
        original: "scene.01.mp4",
        utf8: "scene.01.mp4",
        ascii: "scene.01.mp4",
      },
      {
        original: "test.v2",
        utf8: "test.v2.mp4",
        ascii: "test.v2.mp4",
      },
      {
        original: "2026.11.19.镜头1.mov",
        utf8: "2026.11.19.镜头1.mp4",
        ascii: "2026.11.19.1.mp4",
      },
      {
        original: "产品演示.1080p",
        utf8: "产品演示.1080p.mp4",
        ascii: "1080p.mp4",
      },
      {
        original: 'dir/sub\\quote"bad.v3.WEBM',
        utf8: "dir_sub_quotebad.v3.mp4",
        ascii: "dir_sub_quotebad.v3.mp4",
      },
    ];

    for (const item of cases) {
      const id = randomUUID(),
        key = randomUUID().replaceAll("-", ""),
        objectKey = "ref-video-" + randomUUID();
      await f.p.storage.put(objectKey, mp4Bytes, "video/mp4");
      await f.db.query(
        "INSERT INTO assets(id,public_id,workspace_id,owner_id,object_key,mime,size,state,original_kind,metadata) VALUES($1,$2,$3,$4,$5,'video/mp4',$6,'ready','ref_video','{}')",
        [id, key, f.team, f.admin.id, objectKey, mp4Bytes.length],
      );
      await f.db.query(
        "INSERT INTO asset_reference_media(asset_id,seconds,fps,has_audio,name) VALUES($1,5,24,true,$2)",
        [id, item.original],
      );

      const expectedEncoded = encodeURIComponent(item.utf8);
      const res = await fetch(`${base}/media/${key}?download=true`, {
        headers: cookie,
      });
      assert.equal(res.status, 200);
      assert.equal(
        res.headers.get("content-disposition"),
        `attachment; filename="${item.ascii}"; filename*=UTF-8''${expectedEncoded}`,
      );
      await res.arrayBuffer();

      const inline = await fetch(`${base}/media/${key}`, { headers: cookie });
      assert.equal(inline.status, 200);
      assert.equal(
        inline.headers.get("content-disposition"),
        `inline; filename="${item.ascii}"; filename*=UTF-8''${expectedEncoded}`,
      );
      await inline.arrayBuffer();
    }
  } finally {
    await app.close();
    await f.cleanup();
  }
});

test("official /api/h3/references upload path, parameterized/mixed-case legacy MIME, take..02.mov, and 304 revalidation preserve .mp4", async () => {
  const f = await fixture(),
    mp4Bytes = Buffer.from("000000186674797069736f6d", "hex");
  const refPlugin: ProviderPlugin = {
    ...gpuReferences,
    importReference: async (_input, output) => {
      await writeFile(output, mp4Bytes);
      return {
        seconds: 3,
        fps: 24,
        has_audio: true,
        w: 320,
        h: 180,
        mime: "video/mp4",
        size: mp4Bytes.length,
      };
    },
  };
  await f.p.registry.installBuiltins(f.db);
  f.p.registry = new PluginRegistry([refPlugin]);
  await f.db.transaction((sql) =>
    new StudioCatalog(f.db).activate(sql, gpuReferences.manifest),
  );
  const app = await createOriginalApp(f.p);
  try {
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl(),
      cookie = { cookie: "fm_session=" + f.token };

    // 1. Official /api/h3/references?kind=video upload path with multi-dot and consecutive-dot names
    for (const item of [
      {
        raw: "2026.11.19.镜头1.mov",
        utf8: "2026.11.19.镜头1.mp4",
        ascii: "2026.11.19.1.mp4",
      },
      {
        raw: "my.clip.2026.11.mov",
        utf8: "my.clip.2026.11.mp4",
        ascii: "my.clip.2026.11.mp4",
      },
      {
        raw: "take..02.mov",
        utf8: "take..02.mp4",
        ascii: "take..02.mp4",
      },
      {
        raw: "产品演示.1080p.mov",
        utf8: "产品演示.1080p.mp4",
        ascii: "1080p.mp4",
      },
    ]) {
      const uploadRes = await fetch(`${base}/api/h3/references?kind=video`, {
        method: "POST",
        headers: {
          Cookie: cookie.cookie,
          "X-Workspace-Id": "1",
          "X-File-Name": encodeURIComponent(item.raw),
          "Content-Type": "video/quicktime",
        },
        body: mp4Bytes,
      });
      assert.equal(uploadRes.status, 200);
      const uploaded = (await uploadRes.json()) as { id: string; name: string };
      assert.equal(uploaded.name, item.raw);

      const dl = await fetch(`${base}/media/${uploaded.id}?download=true`, {
        headers: cookie,
      });
      assert.equal(dl.status, 200);
      assert.equal(
        dl.headers.get("content-disposition"),
        `attachment; filename="${item.ascii}"; filename*=UTF-8''${encodeURIComponent(item.utf8)}`,
      );
      await dl.arrayBuffer();
    }

    // 2. Legacy parameterized or mixed-case MIME values (e.g. "video/mp4; codecs=avc1", "Video/MP4")
    for (const rawMime of [
      "video/mp4; codecs=avc1",
      ' Video/MP4 ; codecs="avc1.42E01E, mp4a.40.2" ',
      "VIDEO/MP4",
    ]) {
      const id = randomUUID(),
        key = randomUUID().replaceAll("-", ""),
        objectKey = "legacy-mime-" + randomUUID();
      await f.p.storage.put(objectKey, mp4Bytes, "video/mp4");
      await f.db.query(
        "INSERT INTO assets(id,public_id,workspace_id,owner_id,object_key,mime,size,state,original_kind,metadata) VALUES($1,$2,$3,$4,$5,$6,$7,'ready','ref_video','{}')",
        [id, key, f.team, f.admin.id, objectKey, rawMime, mp4Bytes.length],
      );
      await f.db.query(
        "INSERT INTO asset_reference_media(asset_id,seconds,fps,has_audio,name) VALUES($1,4,24,true,'clip.v2.mp4')",
        [id],
      );

      assert.equal(
        archiveEntry({ public_id: key, size: mp4Bytes.length, mime: rawMime }, "001-素材").name,
        "001-素材.mp4",
      );

      const res = await fetch(`${base}/media/${key}?download=true`, {
        headers: cookie,
      });
      assert.equal(res.status, 200);
      assert.equal(
        res.headers.get("content-disposition"),
        "attachment; filename=\"clip.v2.mp4\"; filename*=UTF-8''clip.v2.mp4",
      );
      await res.arrayBuffer();
    }

    // 2b. Long Chinese legacy reference names (<= 120 chars, > 200 UTF-8 bytes) keep suffix for video/mp4 and unmapped MIME
    for (const longCase of [
      {
        mime: "video/mp4",
        name: "镜".repeat(70) + ".mp4",
        ascii: "fumiao.mp4",
        utf8: "镜".repeat(66) + ".mp4",
      },
      {
        mime: "application/octet-stream",
        name: "镜".repeat(70) + ".mp4",
        ascii: "fumiao.mp4",
        utf8: "镜".repeat(66) + ".mp4",
      },
      {
        mime: "video/mp4",
        name: "镜".repeat(116) + ".mov",
        ascii: "fumiao.mp4",
        utf8: "镜".repeat(66) + ".mp4",
      },
      {
        mime: "application/octet-stream",
        name: "镜".repeat(116) + ".mov",
        ascii: "fumiao.mov",
        utf8: "镜".repeat(66) + ".mov",
      },
    ]) {
      const id = randomUUID(),
        key = randomUUID().replaceAll("-", ""),
        objectKey = "legacy-long-cjk-" + randomUUID();
      await f.p.storage.put(objectKey, mp4Bytes, longCase.mime);
      await f.db.query(
        "INSERT INTO assets(id,public_id,workspace_id,owner_id,object_key,mime,size,state,original_kind,metadata) VALUES($1,$2,$3,$4,$5,$6,$7,'ready','ref_video','{}')",
        [id, key, f.team, f.admin.id, objectKey, longCase.mime, mp4Bytes.length],
      );
      await f.db.query(
        "INSERT INTO asset_reference_media(asset_id,seconds,fps,has_audio,name) VALUES($1,4,24,true,$2)",
        [id, longCase.name],
      );

      const expectedTail = `; filename="${longCase.ascii}"; filename*=UTF-8''${encodeURIComponent(longCase.utf8)}`;
      const dlRes = await fetch(`${base}/media/${key}?download=true`, {
        headers: cookie,
      });
      assert.equal(dlRes.status, 200);
      assert.equal(
        dlRes.headers.get("content-disposition"),
        "attachment" + expectedTail,
      );
      await dlRes.arrayBuffer();

      const inlineRes = await fetch(`${base}/media/${key}`, {
        headers: cookie,
      });
      assert.equal(inlineRes.status, 200);
      assert.equal(
        inlineRes.headers.get("content-disposition"),
        "inline" + expectedTail,
      );
      await inlineRes.arrayBuffer();
    }

    // 3. Pre-upgrade cached ETag does NOT short-circuit to dispositionless 304, and 304 carries Content-Disposition
    const cacheId = randomUUID(),
      cacheKey = randomUUID().replaceAll("-", ""),
      cacheObject = "cache-video-" + randomUUID(),
      modified = 1700000000;
    await f.p.storage.put(cacheObject, mp4Bytes, "video/mp4");
    await f.db.query(
      "INSERT INTO assets(id,public_id,workspace_id,owner_id,object_key,mime,size,state,original_kind,object_modified,metadata) VALUES($1,$2,$3,$4,$5,'video/mp4',$6,'ready','video',$7,'{}')",
      [cacheId, cacheKey, f.team, f.admin.id, cacheObject, mp4Bytes.length, modified],
    );
    const legacyEtag =
      '"' +
      createHash("md5")
        .update(`${modified.toFixed(1)}-${mp4Bytes.length}`)
        .digest("hex") +
      '"';
    const expectedInline = `inline; filename="fumiao-${cacheKey.slice(0, 8)}.mp4"; filename*=UTF-8''%E5%BC%97%E6%B7%BC-${cacheKey.slice(0, 8)}.mp4`;

    // Revalidating with pre-upgrade ETag must miss 304 and return fresh 200 with Content-Disposition + new ETag
    const upgradedFromLegacy = await fetch(`${base}/media/${cacheKey}`, {
      headers: {
        ...cookie,
        "If-None-Match": legacyEtag,
        "If-Modified-Since": new Date(modified * 1000).toUTCString(),
      },
    });
    assert.equal(upgradedFromLegacy.status, 200);
    assert.equal(
      upgradedFromLegacy.headers.get("content-disposition"),
      expectedInline,
    );
    const newEtag = upgradedFromLegacy.headers.get("etag")!;
    assert.ok(newEtag && newEtag !== legacyEtag);
    await upgradedFromLegacy.arrayBuffer();

    // Subsequent revalidation with new ETag returns 304 AND preserves Content-Disposition
    const revalidated304 = await fetch(`${base}/media/${cacheKey}`, {
      headers: { ...cookie, "If-None-Match": newEtag },
    });
    assert.equal(revalidated304.status, 304);
    assert.equal(
      revalidated304.headers.get("content-disposition"),
      expectedInline,
    );

    // If-Modified-Since-only 304 also carries Content-Disposition
    const imsOnly304 = await fetch(`${base}/media/${cacheKey}`, {
      headers: {
        ...cookie,
        "If-Modified-Since": new Date(modified * 1000).toUTCString(),
      },
    });
    assert.equal(imsOnly304.status, 304);
    assert.equal(imsOnly304.headers.get("content-disposition"), expectedInline);

    // 4. Archived legacy jobs expose real result_mime (e.g. video/webm vs video/mp4)
    const webmAssetId = randomUUID(),
      webmKey = "a".repeat(32);
    await f.p.storage.put("webm-" + webmAssetId, Buffer.from("1a45dfa3", "hex"), "video/webm");
    await f.db.query(
      "INSERT INTO assets(id,public_id,workspace_id,owner_id,object_key,mime,size,state,original_kind,metadata) VALUES($1,$2,$3,$4,$5,'video/webm',4,'ready','video','{}')",
      [webmAssetId, webmKey, f.team, f.admin.id, "webm-" + webmAssetId],
    );
    const legacyConn = randomUUID(),
      legacyModel = randomUUID(),
      legacyJob = randomUUID();
    await f.db.query(
      `INSERT INTO plugin_versions(id,version,manifest) VALUES('legacy-archive','1.0.0','{"id":"legacy-archive","version":"1.0.0","contractVersion":1,"label":"Archive","mode":"pull","models":[],"configSchema":{"type":"object"}}') ON CONFLICT DO NOTHING`,
    );
    await f.db.query(
      "INSERT INTO connections(id,name,plugin_id,plugin_version,config) VALUES($1,'Archive','legacy-archive','1.0.0',$2)",
      [legacyConn, f.p.vault.seal({})],
    );
    await f.db.query(
      "INSERT INTO models(id,connection_id,provider_model,label,kind,schema) VALUES($1,$2,'muse-video','Muse','video','{}')",
      [legacyModel, legacyConn],
    );
    await f.db.query(
      `INSERT INTO jobs(id,public_id,workspace_id,owner_id,model_id,connection_id,plugin_id,plugin_version,config_snapshot,provider_model,kind,input,idempotency_key,request_hash,price,state,result,attempts,original_view)
       VALUES($1,901,$2,$3,$4,$5,'legacy-archive','1.0.0',$6,'muse-video','video','{"prompt":"legacy webm"}','legacy-901','legacy-901',1,'completed',$7,1,$8)`,
      [
        legacyJob,
        f.team,
        f.admin.id,
        legacyModel,
        legacyConn,
        f.p.vault.seal({}),
        JSON.stringify({ assets: [webmAssetId] }),
        JSON.stringify({
          ratio: "16:9",
          quality: 480,
          seconds: 5,
          sampling_steps: 20,
          seed: 1,
          width: 864,
          height: 480,
          image_quality: null,
          audio_settings: {},
          h3_inputs: {},
          actual: {},
          refs: [],
        }),
      ],
    );
    const otherWorkspace = (
      await one(
        f.db,
        "SELECT id FROM workspaces WHERE owner_id=$1 AND kind='personal'",
        [f.member.id],
      )
    ).id as string;
    const crossAssetId = randomUUID(),
      crossKey = "b".repeat(32);
    await f.p.storage.put(
      "cross-" + crossAssetId,
      Buffer.from("1a45dfa3", "hex"),
      "video/webm",
    );
    await f.db.query(
      "INSERT INTO assets(id,public_id,workspace_id,owner_id,object_key,mime,size,state,original_kind,metadata) VALUES($1,$2,$3,$4,$5,'video/webm',4,'ready','video','{}')",
      [crossAssetId, crossKey, otherWorkspace, f.member.id, "cross-" + crossAssetId],
    );
    const sameViewFallbackJob = randomUUID(),
      crossViewFallbackJob = randomUUID(),
      sameBothPopulatedJob = randomUUID(),
      crossBothPopulatedJob = randomUUID(),
      baseOriginalView = {
        ratio: "16:9",
        quality: 480,
        seconds: 5,
        sampling_steps: 20,
        seed: 1,
        width: 864,
        height: 480,
        image_quality: null,
        audio_settings: {},
        h3_inputs: {},
        actual: {},
        refs: [],
      };
    await f.db.query(
      `INSERT INTO jobs(id,public_id,workspace_id,owner_id,model_id,connection_id,plugin_id,plugin_version,config_snapshot,provider_model,kind,input,idempotency_key,request_hash,price,state,result,attempts,original_view)
       VALUES($1,902,$5,$6,$7,$8,'legacy-archive','1.0.0',$9,'muse-video','video','{"prompt":"same ws fallback"}','legacy-902','legacy-902',1,'completed',NULL,1,$10),
             ($2,903,$5,$6,$7,$8,'legacy-archive','1.0.0',$9,'muse-video','video','{"prompt":"cross ws fallback"}','legacy-903','legacy-903',1,'completed',NULL,1,$11),
             ($3,904,$5,$6,$7,$8,'legacy-archive','1.0.0',$9,'muse-video','video','{"prompt":"same ws uuid+view"}','legacy-904','legacy-904',1,'completed',$12,1,$10),
             ($4,905,$5,$6,$7,$8,'legacy-archive','1.0.0',$9,'muse-video','video','{"prompt":"cross ws uuid+view"}','legacy-905','legacy-905',1,'completed',$13,1,$11)`,
      [
        sameViewFallbackJob,
        crossViewFallbackJob,
        sameBothPopulatedJob,
        crossBothPopulatedJob,
        f.team,
        f.admin.id,
        legacyModel,
        legacyConn,
        f.p.vault.seal({}),
        JSON.stringify({ ...baseOriginalView, result: webmKey }),
        JSON.stringify({ ...baseOriginalView, result: crossKey }),
        JSON.stringify({ assets: [webmAssetId] }),
        JSON.stringify({ assets: [crossAssetId] }),
      ],
    );

    const archived = await new OriginalStateRecords().archivedJobs(
      f.db,
      f.team,
      1800000000,
    );
    const archivedWebm = archived.find((j) => j.id === 901);
    assert.ok(archivedWebm);
    assert.equal(archivedWebm.result, webmKey);
    assert.equal(archivedWebm.result_mime, "video/webm");

    const sameWsArchived = archived.find((j) => j.id === 902);
    assert.ok(sameWsArchived);
    assert.equal(sameWsArchived.result, webmKey);
    assert.equal(sameWsArchived.result_mime, "video/webm");

    const crossWsArchived = archived.find((j) => j.id === 903);
    assert.ok(crossWsArchived);
    assert.equal(crossWsArchived.result, crossKey);
    assert.equal(Object.hasOwn(crossWsArchived, "result_mime"), false);

    const sameBothArchived = archived.find((j) => j.id === 904);
    assert.ok(sameBothArchived);
    assert.equal(sameBothArchived.result, webmKey);
    assert.equal(sameBothArchived.result_mime, "video/webm");

    const crossBothArchived = archived.find((j) => j.id === 905);
    assert.ok(crossBothArchived);
    assert.equal(crossBothArchived.result, crossKey);
    assert.equal(Object.hasOwn(crossBothArchived, "result_mime"), false);
  } finally {
    await app.close();
    await f.cleanup();
  }
});

test("single-item deletion of uploaded video and audio enforces ownership, job reference messages and reference-media cleanup", async () => {
  const f = await fixture();
  try {
    const plugin: ProviderPlugin = {
      manifest: {
        id: "av-media-fixture",
        version: "1.0.0",
        contractVersion: 1,
        label: "Fixture",
        mode: "pull",
        configSchema: { type: "object" },
        models: [
          {
            id: "fixture",
            label: "Fixture",
            kind: "video",
            inputSchema: { type: "object" },
          },
        ],
      },
      health: async () => true,
      submit: async () => {
        throw new Error("Fixture must not execute");
      },
    };
    f.p.registry = new PluginRegistry([plugin]);
    await f.p.registry.installBuiltins(f.db);
    const conn = await f.p.createConnection(f.admin, {
      name: "av-fixture",
      pluginId: plugin.manifest.id,
      version: "1.0.0",
      config: {},
    });
    await f.p.updateConnection(f.admin, conn.id, {
      revision: 1,
      enabled: true,
      concurrency: 1,
    });
    const model = await one(
      f.db,
      "SELECT id FROM models WHERE connection_id=$1",
      [conn.id],
    );
    await f.p.setModel(f.admin, model.id, { enabled: true, price: 1 });
    await f.db.transaction((sql) =>
      f.p.credit(sql, f.team, 20, randomUUID(), "adjust"),
    );

    for (const [kind, mime, expectedMessage] of [
      [
        "ref_video",
        "video/mp4",
        "仍有作品或任务引用这段视频，请先删除相关版本",
      ],
      [
        "ref_audio",
        "audio/wav",
        "仍有作品或任务引用这段音频，请先删除相关版本",
      ],
    ] as const) {
      const refAsset = await f.asset();
      await f.db.query(
        "UPDATE assets SET original_kind=$2, mime=$3 WHERE id=$1",
        [refAsset.id, kind, mime],
      );
      await f.db.query(
        "INSERT INTO asset_reference_media(asset_id,seconds,fps,has_audio,name) VALUES($1,4,24,true,'sample')",
        [refAsset.id],
      );
      await f.p.favorite(f.admin, refAsset.id, true);

      await assert.rejects(
        f.media.remove(f.member, refAsset.public_id, "1"),
        { status: 403, message: "只能删除自己的素材" },
      );

      const job = await f.p.submit(f.admin, f.team, {
        modelId: model.id,
        key: randomUUID(),
        prompt: "av-ref",
        references: [refAsset.id],
      });
      await assert.rejects(
        f.media.remove(f.admin, refAsset.public_id, "1"),
        { status: 409, message: expectedMessage },
      );

      await f.p.cancel(f.admin, job.id);
      await f.db.query("DELETE FROM job_assets WHERE job_id=$1", [job.id]);
      assert.deepEqual(
        await f.media.remove(f.admin, refAsset.public_id, "1"),
        { ok: true },
      );
      assert.equal(
        await one(
          f.db,
          "SELECT asset_id FROM asset_reference_media WHERE asset_id=$1",
          [refAsset.id],
        ),
        undefined,
      );
      assert.equal(
        await one(f.db, "SELECT * FROM assets WHERE id=$1", [refAsset.id]),
        undefined,
      );
    }
  } finally {
    await f.cleanup();
  }
});
