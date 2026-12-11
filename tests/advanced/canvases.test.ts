import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { canvasesFixture } from "../helpers/canvases.js";
import { OriginalCanvases } from "@fumiao/original-api/canvases.js";
import { one } from "@fumiao/platform/db.js";
import { OriginalLibrary } from "@fumiao/original-api/library.js";
import { OriginalMedia } from "@fumiao/original-api/media.js";
import { ReferencePacks } from "@fumiao/platform/packs.js";
import { chatCanvasContext } from "@fumiao/original-api/chat-canvas.js";
import {
  canvasDocumentBytes,
  canvasVoiceIds,
} from "@fumiao/original-api/canvas-values.js";
import { parseCanvasDocument, type CanvasNode } from "@fumiao/original-api/canvas-draft.js";
import { OriginalScriptDocuments } from "@fumiao/original-api/script-documents.js";
import { directorBasis, directorShotIds } from "@fumiao/web-compat/director.js";
import { museLifecycle } from "@fumiao/plugin-muse/lifecycle.js";
import { databaseFixture } from "../helpers/database.js";
import { hash } from "@fumiao/platform/security.js";
import {
  OriginalIdentity,
  type OriginalActor,
} from "@fumiao/original-api/identity.js";
const node = (id: string, type = "text", other: any = {}) => ({
  id,
  type,
  x: 0,
  y: 0,
  ...other,
});
test("replaying a deleted creative launch preserves its replacement and outstanding jobs", async (t) => {
  const f = await canvasesFixture();
  t.after(f.cleanup);
  await f.db.query("INSERT INTO studio_plugin_profile(mode) VALUES ('compatible') ON CONFLICT DO NOTHING");
  const image = await f.asset("d".repeat(32));
  for (const [layout, jobNumber, jobState] of [
    ["legacy", 701, "queued"], ["current", 702, "running"],
  ] as const) {
    const uid = randomUUID();
    const launch = () => f.canvases.create(f.admin, {
      uid, tool: "describe",
      document: { nodes: [node("source-1-1", "image", { media_id: image.public_id, use_media: true })] },
    });
    const original = await launch();
    let originalKey = original.id;
    if (layout === "legacy") {
      originalKey = hash(JSON.stringify([f.admin.id, f.workspace.id, uid])).slice(0, 32);
      await f.db.query("UPDATE documents SET public_id=$2, body=body-'launchKey' WHERE public_id=$1",
        [original.id, originalKey]);
    }
    const save = (id: string, revision: number, title: string) => f.canvases.save(f.admin, id, {
      expected_revision: String(revision), title, document: original.document,
    });
    const basis = await save(originalKey, original.revision, "Original edit");
    const replay = await launch();
    assert.equal(replay.id, originalKey);
    assert.equal(replay.revision, basis.revision);
    assert.equal(replay.title, basis.title);

    const job = await f.job(jobNumber, "image", jobState);
    await f.link(originalKey, "source-1-1", jobNumber);
    await f.canvases.remove(f.admin, originalKey);
    const [replacement, retry] = await Promise.all([launch(), launch()]);
    assert.notEqual(replacement.id, originalKey);
    assert.equal(replacement.id, retry.id);
    const saved = await save(replacement.id, replacement.revision, "Replacement edit");
    assert.equal(saved.revision, basis.revision);
    await assert.rejects(save(originalKey, basis.revision, "Old tab draft"), { status: 404 });
    const current = await f.canvases.get(f.admin, replacement.id);
    assert.equal(current.title, saved.title);
    assert.equal(current.revision, saved.revision);
    assert.deepEqual(current.document, saved.document);
    assert.deepEqual(await one(f.db, "SELECT * FROM jobs WHERE id=$1", [job.id]), job);
    assert.deepEqual((await f.db.query("SELECT id FROM canvas_job_links WHERE job_id=$1", [job.id])).rows, []);
  }
});

test("a creative launch during a committed deletion returns the current canvas", {
  skip: !process.env.TEST_DATABASE_URL,
}, async (t) => {
  const f = await canvasesFixture();
  t.after(f.cleanup);
  await f.db.query("INSERT INTO studio_plugin_profile(mode) VALUES ('compatible') ON CONFLICT DO NOTHING");
  const image = await f.asset("e".repeat(32));
  const request = {
    uid: randomUUID(), tool: "describe",
    document: { nodes: [node("source-1-1", "image", { media_id: image.public_id, use_media: true })] },
  };
  const launch = () => f.canvases.create(f.admin, request);
  const original = await launch();
  const transaction = f.db.transaction.bind(f.db);
  let hold!: (pid: number) => void, release!: () => void;
  const deletingPid = new Promise<number>(resolve => { hold = resolve; });
  const commit = new Promise<void>(resolve => { release = resolve; });
  f.db.transaction = fn => transaction(async sql => {
    f.db.transaction = transaction;
    const result = await fn(sql);
    hold(Number((await one(sql, "SELECT pg_backend_pid() AS pid")).pid));
    await commit;
    return result;
  });
  const deleting = f.canvases.remove(f.admin, original.id);
  let retry: ReturnType<typeof launch> | undefined;
  try {
    const pid = await Promise.race([deletingPid, deleting.then(() => { throw new Error("Deletion committed before the test released it"); })]);
    retry = launch();
    let blocked;
    for (let i = 0; i < 100 && !blocked; i++) {
      blocked = await one(f.db, "SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))", [pid]);
      if (!blocked) await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(blocked, "The launch waited for the deleting transaction");
    release();
    await deleting;
    const current = await retry;
    assert.notEqual(current.id, original.id);
    assert.deepEqual((await f.canvases.get(f.admin, current.id)).document, current.document);
    assert.equal((await launch()).id, current.id);
  } finally {
    release();
    await Promise.allSettled([deleting, retry]);
    f.db.transaction = transaction;
  }
});

test("Shot pack export bounds SQL reads and preserves the ordered private archive", async () => {
  const f = await canvasesFixture();
  try {
    const canvas = await f.canvases.create(
      f.member,
      { title: "Shots" },
      String(f.team.public_id),
    );
    const pinned = await f.asset("1".repeat(32), "video", f.team, f.member);
    const first = await f.asset("2".repeat(32), "video", f.team, f.member);
    const latest = await f.asset("3".repeat(32), "video", f.team, f.member);
    await f.db.query("UPDATE assets SET mime='video/webm' WHERE id=$1", [
      latest.id,
    ]);
    await f.job(1001, "video", "completed", first.id, f.team, f.member);
    await f.job(1002, "video", "completed", latest.id, f.team, f.member);
    await f.job(1003, "video", "running", undefined, f.team, f.member);
    await f.link(canvas.id, "chosen", 1001, "{}", f.member);
    await f.link(canvas.id, "chosen", 1002, "{}", f.member);
    await f.link(canvas.id, "latest", 1001, "{}", f.member);
    await f.link(canvas.id, "latest", 1002, "{}", f.member);
    await f.link(canvas.id, "pinned", 1003, "{}", f.member);
    const pin = { media_id: pinned.public_id, use_media: true };
    const nodes = [
      node("pinned", "video", pin),
      node("chosen", "video", { active_job: 1001 }),
      node("latest", "video"),
      node("fallback", "video", { media_id: pinned.public_id }),
      ...Array.from({ length: 20 }, (_, i) => node(`reuse-${i}`, "video", pin)),
    ];
    const shots = [
      "latest",
      "fallback",
      "chosen",
      "pinned",
      ...nodes.slice(4).map(({ id }) => id),
    ];
    const saved = await f.canvases.save(f.member, canvas.id, {
      expected_revision: canvas.revision,
      title: canvas.title,
      document: { nodes, shots },
    });
    const transaction = f.db.transaction;
    let statements = 0;
    f.db.transaction = (run) =>
      transaction((sql) =>
        run({
          query: (statement, params) => {
            statements++;
            return sql.query(statement, params);
          },
        }),
      );
    const body = { expected_revision: saved.revision };
    const ticket = await f.canvases.downloadShots(f.member, canvas.id, body);
    const row = await one(
      f.db,
      "SELECT owner_id,manifest FROM download_tickets WHERE key_hash=$1",
      [hash(ticket.url.split("/").at(-1)!)],
    );
    assert.equal(row.owner_id, f.member.id);
    assert.equal(ticket.filename, "弗淼-镜头-24项.zip");
    assert.deepEqual(
      row.manifest,
      [
        latest.public_id,
        pinned.public_id,
        first.public_id,
        ...Array(21).fill(pinned.public_id),
      ].map((key, i) => ({
        key,
        name: `镜头-${String(i + 1).padStart(3, "0")}.${i === 0 ? "webm" : "mp4"}`,
        size: 0,
      })),
    );
    const successfulStatements = statements;
    await assert.rejects(
      f.canvases.downloadShots(f.member, canvas.id, { expected_revision: 1 }),
      { status: 409 },
    );
    await f.db.query("UPDATE assets SET mime='image/avif' WHERE id=$1", [
      latest.id,
    ]);
    await f.db.query("UPDATE assets SET original_kind='ref' WHERE id=$1", [
      pinned.id,
    ]);
    await assert.rejects(
      f.canvases.downloadShots(f.member, canvas.id, body),
      { status: 400, message: "不支持下载此文件类型" },
    );
    await f.db.query("UPDATE assets SET mime='video/webm' WHERE id=$1", [
      latest.id,
    ]);
    await assert.rejects(
      f.canvases.downloadShots(f.member, canvas.id, body),
      { status: 409, message: "镜头 02 还没有可导出的视频" },
    );
    await f.db.query("UPDATE assets SET workspace_id=$1 WHERE id=$2", [
      f.memberSpace.id,
      latest.id,
    ]);
    await assert.rejects(
      f.canvases.downloadShots(f.member, canvas.id, body),
      { status: 404, message: "内容不存在或无权访问" },
    );
    assert(
      successfulStatements <= 10,
      `Expected at most 10 SQL statements, got ${successfulStatements}`,
    );
  } finally {
    await f.cleanup();
  }
});
test("archive tickets preserve requested order, repeat shots, and keep video extensions", async () => {
  const f = await canvasesFixture();
  try {
    const library = new OriginalLibrary(f.p);
    const mp4 = await f.asset("a".repeat(32), "video");
    const webm = await f.asset("b".repeat(32), "video");
    await f.db.query(
      "UPDATE assets SET mime=$2, size=$3 WHERE id=$1",
      [mp4.id, "ViDeO/MP4; codecs=avc1", 19],
    );
    await f.db.query(
      "UPDATE assets SET mime=$2, size=$3 WHERE id=$1",
      [webm.id, "video/webm", 41],
    );
    await f.job(1001, "video", "completed", mp4.id);
    await f.job(1002, "video", "completed", webm.id);
    const assets = [
      { key: mp4.public_id, job: 1001, size: 19, extension: "mp4" },
      { key: webm.public_id, job: 1002, size: 41, extension: "webm" },
    ];
    const manifest = async (url: string) =>
      (await one(
        f.db,
        "SELECT manifest FROM download_tickets WHERE key_hash=$1 AND owner_id=$2",
        [hash(url.split("/").at(-1)!), f.admin.id],
      )).manifest;
    const canvas = await f.canvases.create(f.admin, { title: "Archive property" });
    let revision = canvas.revision;
    for (const [first, second] of [assets, [...assets].reverse()]) {
      for (const order of [
        [first, first, second],
        [first, second, first],
        [second, first, first],
      ]) {
        const nodes = order.map((asset, index) =>
          node(`shot-${index}`, "video", { media_id: asset.key, use_media: true }),
        );
        const saved = await f.canvases.save(f.admin, canvas.id, {
          expected_revision: revision,
          title: canvas.title,
          document: { nodes, shots: nodes.map(({ id }) => id) },
        });
        revision = saved.revision;
        const shotPack = await f.canvases.downloadShots(f.admin, canvas.id, {
          expected_revision: revision,
        });
        assert.deepEqual(
          await manifest(shotPack.url),
          order.map(({ key, size, extension }, index) => ({
            key,
            size,
            name: `镜头-00${index + 1}.${extension}`,
          })),
        );

        const keys = order.map((asset, index) =>
          index === order.indexOf(asset) ? `asset:${asset.key}` : `job:${asset.job}`,
        );
        const download = await library.prepareDownload(f.admin, { keys });
        assert.deepEqual(
          await manifest(download.url),
          [...new Set(order)].map(({ key, job, size, extension }, index) => ({
            key,
            size,
            name: `00${index + 1}-视频-${job}.${extension}`,
          })),
        );
      }
    }
  } finally {
    await f.cleanup();
  }
});
test("Shot pack export preserves legacy active-job handling", async (t) => {
  const f = await canvasesFixture();
  try {
    const canvas = await f.canvases.create(f.admin, { title: "Legacy shots" });
    const asset = await f.asset("1".repeat(32), "video");
    const legacyJob = 2 ** 63;
    const body = { expected_revision: canvas.revision };
    const installDocument = (firstMedia: string | null, use_media: boolean) =>
      f.db.query(
        `UPDATE canvas_documents c SET document=$2
        FROM documents d WHERE c.project_id=d.id AND d.public_id=$1`,
        [
          canvas.id,
          canvasDocumentBytes(
            parseCanvasDocument({
              nodes: [
                node("first", "video", { media_id: firstMedia }),
                node("legacy", "video", {
                  active_job: legacyJob,
                  media_id: asset.public_id,
                  use_media,
                }),
              ],
              shots: ["first", "legacy"],
            }),
          ),
        ],
      );
    await t.test("ignores the unused job ID on a pinned shot", async () => {
      await installDocument(asset.public_id, true);
      const result = await f.canvases.downloadShots(f.admin, canvas.id, body);
      assert.equal(result.filename, "弗淼-镜头-2项.zip");
    });
    await t.test("does not let a later job lookup mask an earlier missing video", async () => {
      await installDocument(null, false);
      await assert.rejects(f.canvases.downloadShots(f.admin, canvas.id, body), {
        status: 409,
        message: "镜头 01 还没有可导出的视频",
      });
      await installDocument(asset.public_id, false);
      await assert.rejects(f.canvases.downloadShots(f.admin, canvas.id, body), {
        code: "22003",
      });
    });
  } finally {
    await f.cleanup();
  }
});
test(
  "Shot pack export keeps first errors and rechecks membership after an asset lock wait",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const f = await canvasesFixture();
    const transaction = f.db.transaction;
    let locked!: () => void, release!: () => void;
    const held = new Promise<void>((resolve) => (locked = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    let writer: Promise<void> | undefined;
    let exporting: ReturnType<typeof f.canvases.downloadShots> | undefined;
    try {
      const canvas = await f.canvases.create(
        f.member,
        { title: "Shots" },
        String(f.team.public_id),
      );
      const first = await f.asset("1".repeat(32), "video", f.team, f.member);
      const second = await f.asset("2".repeat(32), "video", f.team, f.member);
      const saved = await f.canvases.save(f.member, canvas.id, {
        expected_revision: canvas.revision,
        title: canvas.title,
        document: {
          nodes: [first, second].map(({ public_id }, i) =>
            node(`shot-${i}`, "video", { media_id: public_id, use_media: true }),
          ),
          shots: ["shot-0", "shot-1"],
        },
      });
      await f.db.query("UPDATE assets SET mime='video/quicktime' WHERE id=$1", [
        first.id,
      ]);
      writer = transaction(async (sql) => {
        await sql.query("SELECT id FROM assets WHERE id=$1 FOR UPDATE", [second.id]);
        locked();
        await gate;
      });
      await Promise.race([held, writer]);
      const body = { expected_revision: saved.revision };
      let readerPid: number;
      f.db.transaction = (fn) =>
        transaction(async (sql) => {
          await sql.query("SET LOCAL statement_timeout='3s'");
          readerPid = (await one(sql, "SELECT pg_backend_pid() AS pid")).pid;
          return fn(sql);
        });
      const waitForAssetLock = async (request: NonNullable<typeof exporting>) => {
        let finished = false;
        const finish = () => {
          finished = true;
        };
        void request.then(finish, finish);
        for (let i = 0; i < 100 && !finished; i++) {
          const state = await one(
            f.db,
            "SELECT wait_event_type,query FROM pg_stat_activity WHERE pid=$1",
            [readerPid!],
          );
          if (
            state?.wait_event_type === "Lock" &&
            state.query.includes("FOR SHARE")
          )
            return true;
          await new Promise((r) => setTimeout(r, 10));
        }
        return false;
      };
      const revokeAndUnlock = async () => {
        await f.db.query(
          "DELETE FROM members WHERE workspace_id=$1 AND user_id=$2",
          [f.team.id, f.member.id],
        );
        release();
        await writer;
      };
      exporting = f.canvases.downloadShots(f.member, canvas.id, body);
      // If the later row blocks us, membership may change before the first error is checked.
      if (await waitForAssetLock(exporting)) await revokeAndUnlock();
      await assert.rejects(exporting, {
        status: 400,
        message: "不支持下载此文件类型",
      });
      await f.db.query("UPDATE assets SET mime='video/mp4' WHERE id=$1", [
        first.id,
      ]);
      exporting = f.canvases.downloadShots(f.member, canvas.id, body);
      assert.ok(
        await waitForAssetLock(exporting),
        "export really waited for the asset row lock",
      );
      await revokeAndUnlock();
      await assert.rejects(exporting, {
        status: 404,
        message: "内容不存在或无权访问",
      });
      const tickets = await one(f.db, "SELECT count(*)::int AS n FROM download_tickets");
      assert.equal(tickets.n, 0);
    } finally {
      release();
      await Promise.allSettled([writer, exporting]);
      await f.cleanup();
    }
  },
);
test("Copied voice IDs retain the original two-value set order, including hash collisions", () => {
  assert.deepEqual(canvasVoiceIds(5, 3), [3, 5]);
  assert.deepEqual(canvasVoiceIds(7, 15), [7, 15]);
  assert.deepEqual(canvasVoiceIds(15, 7), [15, 7]);
  assert.deepEqual(canvasVoiceIds(9, 1), [9, 1]);
  assert.deepEqual(canvasVoiceIds(null, 3), [3]);
  assert.deepEqual(canvasVoiceIds(3, 3), [3]);
});
test("Native canvas keeps original UTF-8 text and public keys, isolated from prototype writes", async () => {
  const f = await canvasesFixture();
  try {
    const p = await f.canvases.create(f.admin, {
      title: "\u001c 原画布😀\u0000 \u3000",
    });
    assert.equal(p.title, "原画布😀\u0000");
    const content = "不要改写 /media/" + "a".repeat(32) + " 😀\u0000\n";
    const saved = await f.canvases.save(f.admin, p.id, {
      expected_revision: 1,
      title: p.title,
      document: {
        nodes: [node("n", "text", { text: content, title: "节点\u0000" })],
      },
    });
    assert.equal(saved.revision, 2);
    const got = await f.canvases.get(f.admin, p.id);
    assert.equal(got.document.nodes[0].text, content);
    const row = await one(f.db, "SELECT * FROM documents WHERE public_id=$1", [
      p.id,
    ]);
    assert.deepEqual(row.body, { originalCanvas: 1 });
    assert.deepEqual(
      await f.p.documents(f.admin, f.workspace.id, "canvas"),
      [],
    );
    await assert.rejects(
      f.p.saveDocument(f.admin, f.workspace.id, {
        id: row.id,
        kind: "canvas",
        title: "overwrite",
        revision: 2,
        body: {},
      }),
      { status: 409 },
    );
    await assert.rejects(f.p.deleteDocument(f.admin, row.id), { status: 409 });
    const context = await f.db.transaction((sql) =>
      chatCanvasContext(f.p, sql, f.admin, f.workspace.id, {
        project: p.id,
        node: "n",
        expected_revision: 2,
        writeback: true,
      }),
    );
    assert.equal(context.text, content);
    assert.equal(context.title, "节点\u0000");
    assert.equal((await f.canvases.get(f.admin, p.id)).revision, 2);
    await assert.rejects(
      f.canvases.save(f.admin, p.id, {
        expected_revision: 2,
        title: "ok",
        document: { nodes: [node("n", "text", { text: "\ud800" })] },
      }),
    );
    assert.deepEqual(await f.canvases.get(f.admin, p.id), got);
    let stamp = 1800000100;
    const timed = await new OriginalCanvases(f.p, () => stamp++).create(
      f.admin,
      {},
    );
    assert.equal(timed.created, 1800000100);
    assert.equal(timed.updated, 1800000101);
  } finally {
    await f.cleanup();
  }
});
test("Canvas saves replace the node index with exactly the saved node IDs", async () => {
  const f = await canvasesFixture();
  try {
    const project = await f.canvases.create(f.admin, {});
    const indexed = async () =>
      (
        await f.db.query(
          "SELECT node FROM canvas_nodes WHERE project_id=(SELECT id FROM documents WHERE public_id=$1) ORDER BY node",
          [project.id],
        )
      ).rows.map((row) => row.node);
    assert.deepEqual(await indexed(), []);
    const first = await f.canvases.save(f.admin, project.id, {
      expected_revision: project.revision,
      title: "Index",
      document: { nodes: [node("removed"), node("retained")] },
    });
    assert.deepEqual(await indexed(), ["removed", "retained"]);
    const second = await f.canvases.save(f.admin, project.id, {
      expected_revision: first.revision,
      title: "Index",
      document: {
        nodes: [node("retained", "text", { text: "updated" }), node("added")],
      },
    });
    assert.deepEqual(await indexed(), ["added", "retained"]);
    const before = await f.canvases.get(f.admin, project.id);
    await assert.rejects(
      f.canvases.save(f.admin, project.id, {
        expected_revision: second.revision,
        title: "Rejected",
        document: { nodes: [node("duplicate"), node("duplicate")] },
      }),
      { status: 400 },
    );
    assert.deepEqual(await indexed(), ["added", "retained"]);
    assert.deepEqual(await f.canvases.get(f.admin, project.id), before);
    await f.canvases.save(f.admin, project.id, {
      expected_revision: second.revision,
      title: "Empty",
      document: { nodes: [] },
    });
    assert.deepEqual(await indexed(), []);
  } finally {
    await f.cleanup();
  }
});
test("director synchronization requires the reviewed script revision when guarded", async () => {
  const f = await canvasesFixture();
  try {
    const project = await f.canvases.create(f.admin, {});
    const scripts = new OriginalScriptDocuments(f.p);
    const original = await scripts.create(f.admin, { path: "本集.md", body_md: "△旧稿。" });
    const revised = await scripts.update(f.admin, original.id, { expected_revision: original.revision, body_md: "△新稿。" });
    const save = (scriptRevision: number) => f.canvases.save(f.admin, project.id, {
      expected_revision: project.revision,
      expected_script_revision: scriptRevision,
      title: "本集",
      document: { nodes: [], director: { script_id: original.id, script_revision: scriptRevision, shot_ids: [] } },
    });
    await assert.rejects(save(original.revision), { status: 409, message: /主剧本.*更新/ });
    assert.equal((await f.canvases.get(f.admin, project.id)).revision, project.revision);
    const saved = await save(revised.revision);
    assert.equal(saved.document.director?.script_revision, revised.revision);
  } finally {
    await f.cleanup();
  }
});

test("ordinary canvas sync requires the reviewed revision of a script in the same workspace", async (t) => {
  const f = await canvasesFixture();
  t.after(f.cleanup);
  const canvas = await f.canvases.create(f.admin, {});
  const scripts = new OriginalScriptDocuments(f.p);
  const script = await scripts.create(f.admin, { path: "本集.md", body_md: "旧稿" });
  const foreign = await scripts.create(f.member, { path: "他人的剧本.md", body_md: "私有稿" });
  const revised = await scripts.update(f.admin, script.id, {
    expected_revision: script.revision,
    body_md: "新稿",
  });
  const synchronize = (id: string, revision: number) => f.canvases.save(f.admin, canvas.id, {
    expected_revision: canvas.revision,
    expected_script_id: id,
    expected_script_revision: revision,
    title: canvas.title,
    document: { nodes: [node("synced", "text", { text: "同步结果" })] },
  });
  await assert.rejects(synchronize(script.id, script.revision), { status: 409 });
  await assert.rejects(synchronize(foreign.id, foreign.revision), { status: 404 });
  assert.deepEqual(await f.canvases.get(f.admin, canvas.id), canvas);
  const accepted = await synchronize(script.id, revised.revision);
  assert.equal(accepted.revision, canvas.revision + 1);
  assert.equal(accepted.document.nodes[0].text, "同步结果");
  assert.equal(accepted.document.director, undefined);
});

test("shot markers and the reviewed canvas commit together under both revisions", async (t) => {
  const f = await canvasesFixture();
  t.after(f.cleanup);
  const workspace = String(f.team.public_id);
  const scripts = new OriginalScriptDocuments(f.p);
  const script = await scripts.create(f.admin, { path: "开场.md", body_md: "△开门。" }, workspace);
  const privateScript = await scripts.create(f.member, { path: "私稿.md", body_md: "私人内容" });
  const folder = await scripts.create(f.admin, { path: "剧本", entry_type: "directory" }, workspace);
  const canvas = await f.canvases.create(f.member, { title: "同期分镜" }, workspace);
  const body = {
    expected_revision: canvas.revision,
    expected_script_id: script.id,
    expected_script_revision: script.revision,
    script_body_md: "△开门。 <!-- fm-shot:sh_001 -->",
    title: canvas.title,
    document: { nodes: [node("shot", "video", { extra_params: { script_shot_id: "sh_001" } })] },
  };
  const save = (patch: Record<string, unknown>) => f.canvases.save(f.member, canvas.id, { ...body, ...patch });
  await assert.rejects(save({ expected_revision: canvas.revision + 1 }), { status: 409 });
  await assert.rejects(save({ expected_script_revision: script.revision + 1 }), { status: 409 });
  await assert.rejects(save({ expected_script_id: privateScript.id }), { status: 404 });
  await assert.rejects(save({ expected_script_id: folder.id }), { status: 404 });
  await assert.rejects(f.canvases.save({ ...f.member, tokenWorkspaceId: f.memberSpace.id }, canvas.id, body), { status: 403 });
  const { expected_script_id: _id, ...unguarded } = body;
  await assert.rejects(f.canvases.save(f.member, canvas.id, unguarded), { status: 400 });
  await assert.rejects(save({ script_body_md: "剧".repeat(200_000) }), { status: 400 });
  await assert.rejects(save({ document: { nodes: [node("video", "video", { media_id: "a".repeat(32) })] } }), {
    status: 400, message: "节点素材不存在或类型不匹配",
  });
  assert.deepEqual(await scripts.get(f.admin, script.id, workspace), script);
  assert.deepEqual(await scripts.get(f.member, privateScript.id), privateScript);
  assert.deepEqual(await f.canvases.get(f.member, canvas.id), canvas);

  const saved = await save({});
  const marked = await scripts.get(f.admin, script.id, workspace);
  assert.deepEqual("script" in saved && saved.script, await scripts.get(f.member, script.id, workspace));
  assert.equal(marked.body_md, body.script_body_md);
  assert.equal(marked.revision, script.revision + 1);
  assert.equal(saved.revision, canvas.revision + 1);
  assert.equal((await f.canvases.get(f.member, canvas.id)).document.nodes[0].extra_params.script_shot_id, "sh_001");
  await save({ expected_revision: saved.revision, expected_script_revision: marked.revision });
  assert.deepEqual(await scripts.get(f.admin, script.id, workspace), marked);
});

test("director state round-trips and cannot reference off-list shots", async () => {
  const f = await canvasesFixture();
  try {
    const project = await f.canvases.create(f.admin, {});
    const scripts = new OriginalScriptDocuments(f.p);
    const script = await scripts.create(f.admin, { path: "第一集.md" });
    const privateScript = await scripts.create(f.member, { path: "私有.md" });
    const sourceHash = "a".repeat(64);
    const director = {
      script_id: script.id,
      script_revision: script.revision,
      shot_ids: ["s1", "s2"],
      order_basis: await directorBasis(["s2", "s1"]),
      shots: [
        {
          node_id: "s1",
          source: { prompt: sourceHash },
          story_basis: sourceHash,
          material_basis: sourceHash,
          adoption_basis: sourceHash,
        },
        { node_id: "s2", story_basis: sourceHash },
      ],
    };
    const adopted = await f.asset("a".repeat(32), "video");
    const latest = await f.asset("b".repeat(32), "video");
    await f.job(801, "video", "completed", adopted.id);
    await f.job(802, "video", "completed", latest.id);
    await f.link(project.id, "s1", 801);
    await f.link(project.id, "s1", 802);
    await f.link(project.id, "s2", 802);
    const graph = {
      nodes: [
        node("s1", "video", { active_job: 801 }),
        node("s2", "video"),
        node("trial", "video"),
        node("note"),
      ],
      shots: ["s2", "trial", "s1"],
    };
    const save = (document: unknown, revision = project.revision) =>
      f.canvases.save(f.admin, project.id, {
        expected_revision: revision,
        title: "第一集",
        document,
      });
    for (const shot_ids of [["unknown"], ["s1", "s1"], ["note"]]) {
      await assert.rejects(
        save({ ...graph, director: { ...director, shot_ids, shots: [] } }),
        { status: 400 },
      );
    }
    await assert.rejects(
      save({ ...graph, director: { ...director, shots: [{ node_id: "trial" }] } }),
      { status: 400 },
    );
    await assert.rejects(
      save({ ...graph, director: { ...director, script_id: privateScript.id } }),
      { status: 404 },
    );
    await assert.rejects(
      save({ ...graph, director: { ...director, script_revision: script.revision + 1 } }),
      { status: 409 },
    );
    const legacy = await save(graph);
    assert.equal(Object.hasOwn(legacy.document, "director"), false);
    const saved = await save({ ...graph, director }, legacy.revision);
    assert.deepEqual(
      (await f.canvases.get(f.admin, project.id)).document.director,
      director,
    );

    assert.deepEqual(directorShotIds(["s2", "trial", "s1"], director), ["s2", "s1"]);
    const basis = await directorBasis({ z: [1, { b: 2, a: 3 }], a: "剧本" });
    assert.match(basis, /^[a-f0-9]{64}$/);
    assert.equal(
      basis,
      await directorBasis({ a: "剧本", z: [1, { a: 3, b: 2 }] }),
    );
    assert.notEqual(
      basis,
      await directorBasis({ a: "剧本", z: [{ a: 3, b: 2 }, 1] }),
    );

    const copied = await f.canvases.duplicate(f.admin, project.id);
    const copiedDocument = parseCanvasDocument(copied.document);
    assert.deepEqual(copiedDocument.director, {
      script_id: director.script_id,
      script_revision: director.script_revision,
      shot_ids: ["s1", "s2"],
      shots: [{ node_id: "s1", source: { prompt: sourceHash } }, { node_id: "s2" }],
    });
    assert.equal(
      copiedDocument.nodes.find((n) => n.id === "s1")?.media_id,
      adopted.public_id,
    );
    assert.equal(copiedDocument.nodes.find((n) => n.id === "s2")?.media_id, null);

    await scripts.remove(f.admin, script.id);
    const copiedAfterDeletion = parseCanvasDocument(
      (await f.canvases.duplicate(f.admin, project.id)).document,
    );
    assert.equal(copiedAfterDeletion.director, undefined);
    assert.deepEqual(copiedAfterDeletion.shots, graph.shots);
    assert.deepEqual(
      copiedAfterDeletion.nodes.map((n) => n.id),
      graph.nodes.map((n) => n.id),
    );
    assert.equal(
      copiedAfterDeletion.nodes.find((n) => n.id === "s1")?.media_id,
      adopted.public_id,
    );
    assert.equal(
      copiedAfterDeletion.nodes.find((n) => n.id === "s2")?.media_id,
      null,
    );
    const retained = await save(graph, saved.revision);
    assert.deepEqual(retained.document.director, director);
    await assert.rejects(
      save({
        ...graph,
        shots: ["trial", "s1"],
        director: { ...director, shot_ids: [...director.shot_ids, "unknown"] },
      }, retained.revision),
      { status: 400 },
    );
    const pruned = await save({ ...graph, shots: ["trial", "s1"] }, retained.revision);
    assert.deepEqual(pruned.document.director, {
      script_id: director.script_id,
      script_revision: director.script_revision,
      shot_ids: ["s1"],
      shots: [director.shots[0]],
    });
    const removed = await save(
      {
        nodes: [node("trial", "video")],
        shots: ["trial"],
        director: pruned.document.director,
      },
      pruned.revision,
    );
    assert.deepEqual(removed.document.director?.shot_ids, []);
    assert.deepEqual(removed.document.director?.shots, []);
  } finally {
    await f.cleanup();
  }
});
test("Canvas saves protect references and roll back document, revision and relations together", async () => {
  const f = await canvasesFixture();
  try {
    const a = await f.asset("a".repeat(32)),
      b = await f.asset("b".repeat(32));
    const p = await f.canvases.create(f.admin, {}),
      media = new OriginalMedia(f.p),
      packs = new ReferencePacks(f.db);
    const pack = await f.db.transaction((sql) =>
      packs.save(sql, f.admin, f.workspace.id, {
        name: "参考包",
        purpose: "subject",
        description: "",
        media: [b.public_id],
        expected_revision: null,
      }),
    );
    const doc = {
      nodes: [
        node("n", "image", {
          media_id: a.public_id,
          asset_packs: [{ id: pack.public_id, revision: 999 }],
        }),
      ],
    };
    await f.canvases.save(f.admin, p.id, {
      expected_revision: 1,
      title: "保留",
      document: doc,
    });
    await assert.rejects(
      f.db.transaction((sql) => media.protect(sql, a.id)),
      /素材正在画布中使用/,
    );
    await assert.rejects(
      f.db.transaction((sql) =>
        packs.remove(sql, f.admin, pack.public_id, f.workspace.id),
      ),
      /素材包正在画布中使用/,
    );
    const before = await f.canvases.get(f.admin, p.id);
    await assert.rejects(
      f.canvases.save(f.admin, p.id, {
        expected_revision: 2,
        title: "不得提交",
        document: {
          nodes: [
            node("n", "image", {
              media_id: a.public_id,
              params: { h3_refs: [a.public_id] },
            }),
          ],
        },
      }),
      { code: "23505" },
    );
    assert.deepEqual(await f.canvases.get(f.admin, p.id), before);
    assert.equal(
      (await f.db.query("SELECT * FROM document_pack_refs")).rows.length,
      1,
    );
    await f.db.query(
      "CREATE FUNCTION reject_canvas_save() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected save failure'; END $$; CREATE TRIGGER canvas_fail BEFORE UPDATE ON canvas_documents FOR EACH ROW EXECUTE FUNCTION reject_canvas_save();",
    );
    await assert.rejects(
      f.canvases.save(f.admin, p.id, {
        expected_revision: 2,
        title: "no",
        document: {},
      }),
      /injected save failure/,
    );
    assert.deepEqual(await f.canvases.get(f.admin, p.id), before);
    assert.equal(
      (await f.db.query("SELECT * FROM canvas_media_refs")).rows.length,
      1,
    );
    await f.db.query(
      "DROP TRIGGER canvas_fail ON canvas_documents; DROP FUNCTION reject_canvas_save();",
    );
    await f.canvases.save(f.admin, p.id, {
      expected_revision: 2,
      title: "cleared",
      document: {},
    });
    await f.db.transaction((sql) => media.protect(sql, a.id));
    await f.db.transaction((sql) =>
      packs.remove(sql, f.admin, pack.public_id, f.workspace.id),
    );
  } finally {
    await f.cleanup();
  }
});
test("Canvas keeps a full-size repaint template private and drops it when the reference changes", async (t) => {
  const f = await canvasesFixture();
  t.after(() => f.cleanup());
  const canvas = await f.canvases.create(f.admin, {});
  const reference = await f.asset("a".repeat(32));
  const fullSize = await f.asset("b".repeat(32));
  const replacement = await f.asset("c".repeat(32));
  const privateAsset = await f.asset("d".repeat(32), "ref", f.memberSpace, f.member);
  const attachment = { reference_id: reference.public_id, full_size_id: fullSize.public_id };
  const template = node("guide", "image", { media_id: reference.public_id, edit_template: true, repaint_template: attachment });
  const save = (revision: number, guide: typeof template) => f.canvases.save(f.admin, canvas.id, {
    title: canvas.title, expected_revision: revision, document: { nodes: [guide] },
  });
  const saved = await save(canvas.revision, template);
  assert.deepEqual(saved.document.nodes[0].repaint_template, attachment);
  const media = new OriginalMedia(f.p);
  await assert.rejects(f.db.transaction((sql) => media.protect(sql, fullSize.id)), /素材正在画布中使用/);
  await assert.rejects(save(saved.revision, {
    ...template, repaint_template: { ...attachment, full_size_id: privateAsset.public_id },
  }), { status: 404 });
  assert.deepEqual((await f.canvases.get(f.admin, canvas.id)).document.nodes[0].repaint_template, attachment);
  const replaced = await save(saved.revision, { ...template, media_id: replacement.public_id });
  assert.equal(replaced.document.nodes[0].repaint_template, undefined);
  await f.db.transaction((sql) => media.protect(sql, fullSize.id));
});

test("Linked output protection follows current canvas nodes, including outputs completed after the last save", async () => {
  const f = await canvasesFixture();
  try {
    const p = await f.canvases.create(f.admin, {}),
      a = await f.asset("a".repeat(32), "video"),
      media = new OriginalMedia(f.p);
    await f.canvases.save(f.admin, p.id, {
      expected_revision: 1,
      title: "movie",
      document: { nodes: [node("v", "video")] },
    });
    const job = await f.job(1, "video", "queued");
    await f.link(p.id, "v", 1);
    await f.db.query(
      "UPDATE jobs SET state='completed',result=$2 WHERE id=$1",
      [job.id, JSON.stringify({ assets: [a.id] })],
    );
    await f.db.query(
      "INSERT INTO job_assets(job_id,asset_id,role) VALUES($1,$2,'output')",
      [job.id, a.id],
    );
    assert.equal(
      (await f.db.query("SELECT * FROM document_assets")).rows.length,
      0,
    );
    await assert.rejects(
      f.db.transaction((sql) => media.protect(sql, a.id)),
      /素材正在画布中使用/,
    );
    assert.deepEqual((await f.canvases.list(f.admin)).projects[0].covers, [
      { id: a.public_id, type: "video" },
    ]);
    const copy = await f.canvases.duplicate(f.admin, p.id);
    assert.equal(copy.document.nodes[0].media_id, a.public_id);
    assert.equal(copy.document.nodes[0].use_media, true);
    await f.canvases.remove(f.admin, copy.id);
    await f.canvases.save(f.admin, p.id, {
      expected_revision: 2,
      title: "removed",
      document: {},
    });
    await f.db.transaction((sql) => media.protect(sql, a.id));
  } finally {
    await f.cleanup();
  }
});
test("Duplicating a canvas freezes generated and selected audio in its workspace", async (t) => {
  const f = await canvasesFixture();
  t.after(f.cleanup);
  const source = await f.canvases.create(f.admin, {}, String(f.team.public_id));
  const older = await f.asset("a".repeat(32), "audio", f.team, f.admin);
  const newer = await f.asset("b".repeat(32), "audio", f.team, f.admin);
  const selected = await f.asset("c".repeat(32), "audio", f.team, f.admin);
  await f.job(21, "audio", "completed", older.id, f.team);
  await f.job(22, "audio", "completed", newer.id, f.team);
  await f.job(23, "audio", "running", undefined, f.team);
  for (const name of ["latest", "pinned", "selected"]) {
    await f.link(source.id, name, 21);
    await f.link(source.id, name, 22);
  }
  await f.link(source.id, "waiting", 23);
  const saved = await f.canvases.save(f.admin, source.id, {
    expected_revision: source.revision,
    title: source.title,
    document: {
      nodes: [
        node("latest", "audio"),
        node("pinned", "audio", { active_job: 21 }),
        node("selected", "audio", { media_id: selected.public_id, use_media: true }),
        node("waiting", "audio"),
      ],
    },
  });
  const copy = await f.canvases.duplicate(f.member, source.id);
  assert.equal(copy.workspace, Number(f.team.public_id));
  const copiedNodes: CanvasNode[] = copy.document.nodes;
  assert.deepEqual(
    copiedNodes.map(({ id, media_id, active_job }) => [id, media_id, active_job]),
    [
      ["latest", newer.public_id, null],
      ["pinned", older.public_id, null],
      ["selected", selected.public_id, null],
      ["waiting", null, null],
    ],
  );
  assert.ok(copiedNodes.filter((node) => node.media_id).every((node) => node.use_media));
  const { rows } = await f.db.query(
    `SELECT r.node,a.public_id FROM canvas_media_refs r
     JOIN assets a ON a.id=r.asset_id JOIN documents d ON d.id=r.project_id
     WHERE d.public_id=$1 ORDER BY r.node`,
    [copy.id],
  );
  assert.deepEqual(rows, [
    { node: "latest", public_id: newer.public_id },
    { node: "pinned", public_id: older.public_id },
    { node: "selected", public_id: selected.public_id },
  ]);
  assert.equal((await one(f.db, `SELECT count(*)::int AS count FROM canvas_job_links l
    JOIN documents d ON d.id=l.project_id WHERE d.public_id=$1`, [copy.id])).count, 0);
  const original = await f.canvases.get(f.member, source.id);
  assert.equal(original.revision, saved.revision);
  assert.deepEqual(original.document, saved.document);

  // A stale link to an output outside the workspace must not grant access to it.
  await f.db.query("UPDATE assets SET workspace_id=$1 WHERE id=$2", [f.memberSpace.id, newer.id]);
  await assert.rejects(f.canvases.duplicate(f.member, source.id), { status: 404 });
  assert.equal((await f.canvases.list(f.member, String(f.team.public_id))).projects.length, 2);
});
test("Team editing retains personal privacy and concurrent revisions have one winner", async () => {
  const f = await canvasesFixture();
  try {
    const privateCanvas = await f.canvases.create(f.member, {});
    await assert.rejects(f.canvases.changes(f.admin, privateCanvas.id, "1"), {status:404});
    await assert.rejects(f.canvases.get(f.admin, privateCanvas.id), {
      status: 404,
    });
    const p = await f.canvases.create(f.admin, {}, String(f.team.public_id));
    assert.deepEqual(await f.canvases.changes(f.member, p.id, "1"), {revision:1});
    const results = await Promise.allSettled(
      [f.admin, f.member].map((u, i) =>
        f.canvases.save(u, p.id, {
          expected_revision: 1,
          title: "edit" + i,
          document: { nodes: [node("n", "text", { text: String(i) })] },
        }),
      ),
    );
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const failure = results.find(
      (r) => r.status === "rejected",
    ) as PromiseRejectedResult;
    assert.equal(failure.reason.status, 409);
    assert.equal((await f.canvases.get(f.member, p.id)).revision, 2);
    await assert.rejects(f.canvases.remove(f.member, p.id), { status: 403 });
    const copy = await f.canvases.duplicate(f.member, p.id);
    assert.equal(copy.workspace, Number(f.team.public_id));
    assert.equal(copy.owner, Number(f.member.public_id));
    await f.canvases.remove(f.member, copy.id);
    await f.canvases.remove(f.admin, p.id);
    assert.equal(
      (await f.canvases.list(f.admin, String(f.team.public_id))).projects
        .length,
      0,
    );
    await assert.rejects(f.canvases.get(f.admin, p.id), { status: 404 });
  } finally {
    await f.cleanup();
  }
});

test("Concurrent canvas creation cannot exceed the original per-workspace limit", async () => {
  const f = await canvasesFixture();
  try {
    for (let i = 0; i < 199; i++) await f.canvases.create(f.admin, {});
    const results = await Promise.allSettled([
      f.canvases.create(f.admin, {}),
      f.canvases.create(f.admin, {}),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const error = (
      results.find((r) => r.status === "rejected") as PromiseRejectedResult
    ).reason;
    assert.equal(error.status, 409);
    assert.equal(error.message, "画布数量已达 200，请先整理旧画布");
    assert.equal((await f.canvases.list(f.admin)).projects.length, 200);
    const separate = await f.canvases.create(f.member, {});
    assert.equal(separate.workspace, Number(f.memberSpace.public_id));
  } finally {
    await f.cleanup();
  }
});

test(
  "A duplicate blocked by a concurrent save reads the committed raw document after acquiring the parent lock",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const f = await canvasesFixture();
    const transaction = f.db.transaction.bind(f.db);
    let release!: () => void,
      locked!: () => void,
      started!: (pid: number) => void;
    const gate = new Promise<void>((r) => (release = r)),
      held = new Promise<void>((r) => (locked = r)),
      reader = new Promise<number>((r) => (started = r));
    let writer: Promise<void> | undefined,
      duplicate: ReturnType<typeof f.canvases.duplicate> | undefined;
    try {
      const p = await f.canvases.create(f.admin, { title: "旧内容" });
      writer = transaction(async (sql) => {
        const row = await one(
          sql,
          "SELECT id FROM documents WHERE public_id=$1 FOR UPDATE",
          [p.id],
        );
        locked();
        await gate;
        await sql.query(
          "UPDATE canvas_documents SET title=$2,document=$3 WHERE project_id=$1",
          [
            row.id,
            Buffer.from("新内容"),
            canvasDocumentBytes(
              parseCanvasDocument({
                nodes: [node("n", "text", { text: "已提交\u0000" })],
              }),
            ),
          ],
        );
        await sql.query(
          "UPDATE documents SET revision=revision+1 WHERE id=$1",
          [row.id],
        );
      });
      await held;
      f.db.transaction = (fn) =>
        transaction((sql) =>
          fn({
            query: async (statement, params = []) => {
              if (
                statement ===
                "SELECT id FROM documents WHERE public_id=$1 AND kind='canvas' AND NOT deleted FOR UPDATE"
              )
                started(
                  Number(
                    (await one(sql, "SELECT pg_backend_pid() AS pid")).pid,
                  ),
                );
              return sql.query(statement, params);
            },
          }),
        );
      duplicate = f.canvases.duplicate(f.admin, p.id);
      const pid = await reader;
      let waiting = false;
      for (let i = 0; i < 100; i++) {
        const state = await one(
          f.db,
          "SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1",
          [pid],
        );
        if (state?.wait_event_type === "Lock") {
          waiting = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 10));
      }
      assert.ok(
        waiting,
        "the duplicate really waited on the writer's row lock",
      );
      release();
      await writer;
      const result = await duplicate;
      assert.equal(result.title, "新内容 副本");
      assert.equal(result.document.nodes[0].text, "已提交\u0000");
    } finally {
      release();
      await Promise.allSettled([writer, duplicate]);
      f.db.transaction = transaction;
      await f.cleanup();
    }
  },
);

test("Manual canvas edits save without full canvas plugins while keeping optimistic locks, explicit model rules and isolation", async () => {
  // Case 1: Builtins installed without activating any canvas plugin versions.
  const bare = await databaseFixture();
  try {
    await bare.p.registry.installBuiltins(bare.db);
    const identity = new OriginalIdentity(bare.p);
    await identity.bootstrap({
      name: "admin",
      nickname: "管理员",
      password: "bare-canvas-password",
    });
    const admin = (await one(
      bare.db,
      "SELECT * FROM users WHERE name='admin'",
    )) as OriginalActor;
    const canvases = new OriginalCanvases(bare.p, () => 1800000000);
    const created = await canvases.create(admin, { title: "空白画布" });
    const saved = await canvases.save(admin, created.id, {
      expected_revision: 1,
      title: "仅改名加便签",
      document: {
        nodes: [
          node("s1", "sticky", {
            title: "便签",
            text: "纯手工记录",
            color: "yellow",
          }),
          node("t1", "text", { title: "文本", text: "分镜草稿" }),
          node("i1", "image"),
          node("v1", "video"),
        ],
      },
    });
    assert.equal(saved.revision, 2);
    assert.equal(saved.title, "仅改名加便签");
    assert.equal(saved.document.nodes.length, 4);
    assert.equal((await canvases.get(admin, created.id)).title, "仅改名加便签");
    await assert.rejects(
      canvases.save(admin, created.id, {
        expected_revision: 1,
        title: "过期版本",
        document: {},
      }),
      { status: 409 },
    );
    await assert.rejects(
      canvases.save(admin, created.id, {
        expected_revision: 2,
        title: "未启用模型",
        document: {
          nodes: [node("v1", "video", { params: { model: "muse-video" } })],
        },
      }),
      { status: 503, message: "原画布插件尚未完整启用" },
    );
    await assert.rejects(
      canvases.save(admin, created.id, {
        expected_revision: 2,
        title: "未知模型",
        document: {
          nodes: [node("v1", "video", { params: { model: "missing-model" } })],
        },
      }),
      { status: 400, message: "节点模型与生成类型不匹配" },
    );
  } finally {
    await bare.cleanup();
  }

  // Case 2: One plugin lacks canvas policy while others remain active; resource/media isolation still enforced.
  const f = await canvasesFixture();
  try {
    await f.db.transaction((sql) =>
      f.catalog.activate(sql, museLifecycle.manifest),
    );
    const privateAsset = await f.asset(
      "c".repeat(32),
      "ref",
      f.memberSpace,
      f.member,
    );
    const p = await f.canvases.create(f.admin, { title: "初始画布" });
    const saved = await f.canvases.save(f.admin, p.id, {
      expected_revision: 1,
      title: "重命名画布",
      document: {
        nodes: [node("s1", "sticky", { text: "只放便签" })],
      },
    });
    assert.equal(saved.revision, 2);
    await assert.rejects(
      f.canvases.save(f.admin, p.id, {
        expected_revision: 2,
        title: "跨空间素材",
        document: {
          nodes: [node("i1", "image", { media_id: privateAsset.public_id })],
        },
      }),
      { status: 404 },
    );
    await assert.rejects(
      f.canvases.save(f.admin, p.id, {
        expected_revision: 2,
        title: "默认视频参数仍受校验",
        document: {
          nodes: [node("v1", "video", { params: { model: "", seconds: 6 } })],
        },
      }),
      { status: 400, message: "MiniMax H3 时长选项无效" },
    );
  } finally {
    await f.cleanup();
  }
});
