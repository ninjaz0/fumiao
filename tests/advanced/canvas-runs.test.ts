import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { canvasRunsFixture, canvasRunPlugins } from "../helpers/canvas-runs.js";
import { one } from "@fumiao/platform/db.js";
import { canvasText } from "@fumiao/original-api/canvas-values.js";
import { uuid5 } from "@fumiao/platform/uuid.js";
import { CanvasSubmissionModels } from "@fumiao/platform/canvas-submission.js";
import { StudioPackages } from "@fumiao/platform/studio-packages.js";
import { OriginalCanvasRuns } from "@fumiao/original-api/canvas-runs.js";
import { OriginalCanvases } from "@fumiao/original-api/canvases.js";
import { OriginalIdentity } from "@fumiao/original-api/identity.js";
import { gpuCanvas } from "@fumiao/plugin-gpu/canvas.js";
import { OriginalJobs } from "@fumiao/original-api/jobs.js";
import { OriginalPacks } from "@fumiao/original-api/packs.js";
import { databaseFixture } from "../helpers/database.js";
import { stateJobsFixture } from "../helpers/state-jobs.js";

test("Canvas history projects only linked jobs and preserves separate links to the same job", async () => {
  const f = await stateJobsFixture();
  try {
    const canvas = await f.canvases.create(f.admin, {});
    const runs = new OriginalCanvasRuns(f.p);
    await f.job(1, "completed");
    await f.link(canvas.id, "first", 1);
    await f.link(canvas.id, "second", 1);

    // An unrelated terminal job with incomplete legacy fields must not be projected.
    const unrelated = await f.job(2, "completed");
    await f.db.query("UPDATE jobs SET original_view='{}' WHERE id=$1", [
      unrelated.id,
    ]);
    await f.job(3, "queued");
    await f.job(4, "queued");
    await f.link(canvas.id, "third", 4);
    await f.db.query(
      "UPDATE canvas_job_links SET fallback_media_id='fallback-media-1' WHERE node='third'",
    );
    const listed = await runs.list(f.admin, canvas.id);
    assert.deepEqual(
      listed.runs.map((run) => run.canvas_node),
      ["third", "second", "first"],
    );
    assert.equal(listed.runs[0].fallback_media_id, "fallback-media-1");
    assert.equal(listed.runs[0].eta.ahead, 1);
  } finally {
    await f.cleanup();
  }
});

test("Canvas candidates freeze two plugin tasks, holds and links atomically; retries preserve their original identity and inputs", async () => {
  const f = await canvasRunsFixture();
  try {
    const project = await f.project(
      [
        {
          id: "text",
          type: "text",
          x: 0,
          y: 0,
          text: "\u001c 参考文字 \u3000",
        },
        {
          id: "v",
          type: "video",
          x: 0,
          y: 0,
          prompt: " 画面 ",
          params: { seed: 2 ** 53 - 1, fast_mode: true },
        },
      ],
      [{ id: "e", source: "text", target: "v" }],
    );
    const body = f.body({ count: 2 }),
      result = await f.runs.candidates(f.admin, project, "v", body);
    assert.equal(result.credits, 4);
    assert.equal(result.ids.length, 2);
    const links = (
      await f.db.query(
        "SELECT l.*,j.public_id,j.plugin_id,j.plugin_version,j.original_uid,j.input FROM canvas_job_links l JOIN jobs j ON j.id=l.job_id ORDER BY l.id",
      )
    ).rows;
    assert.equal(links.length, 2);
    for (const [i, l] of links.entries()) {
      assert.equal(l.uid, uuid5(body.uid, `candidate:${i}`));
      assert.equal(l.plugin_id, "gpu");
      assert.equal(l.plugin_version, "1.10.0");
      assert.equal(l.input.prompt, "参考文字\n\n画面");
      assert.equal(l.input.params.seed, i ? 0 : 2 ** 53 - 1);
      assert.equal(l.input.params.sampling_steps, 4);
      const inputs = JSON.parse(canvasText(l.inputs));
      assert.deepEqual(inputs.sources, [{ node: "text", text: "参考文字" }]);
      assert.equal(inputs.params.fast_mode, true);
      assert.equal(
        l.original_uid,
        `${f.admin.public_id}-${uuid5("6ba7b811-9dad-11d1-80b4-00c04fd430c8", `fumiao:canvas:${project}:v:${l.uid}`)}`,
      );
    }
    assert.equal(
      Number(
        (
          await one(f.db, "SELECT held FROM wallets WHERE workspace_id=$1", [
            f.workspace.id,
          ])
        ).held,
      ),
      4,
    );
    assert.deepEqual(
      await f.runs.candidates(f.admin, project, "v", {
        ...body,
        expected_revision: 1,
        price_revision: 999,
      }),
      result,
    );
    await assert.rejects(
      f.runs.candidates(f.admin, project, "v", { ...body, count: 1 }),
      /刷新后重试/,
    );
    await assert.rejects(
      f.runs.generate(f.admin, project, "v", f.body()),
      /还有生成任务/,
    );
    assert.equal(
      (await one(f.db, "SELECT count(*)::int AS n FROM outbox")).n,
      2,
    );
    // A lower-level child request has exactly the same retry namespace.
    assert.deepEqual(
      await f.runs.generate(
        f.admin,
        project,
        "v",
        f.body({ uid: links[0].uid, expected_revision: 1 }),
      ),
      { id: result.ids[0] },
    );
  } finally {
    await f.cleanup();
  }
});

test("Canvas candidates require the confirmed media sequence at admission and replay accepted edits after the source changes", async (t) => {
  const f = await canvasRunsFixture();
  t.after(f.cleanup);
  const original = await f.asset("a".repeat(32));
  const replacement = await f.asset("b".repeat(32));
  const fixed = await f.asset("c".repeat(32));
  const pack = await new OriginalPacks(f.p).save(f.admin, {
    name: "字样参考",
    purpose: "subject",
    media: [fixed.public_id],
  });
  const project = await f.project([
    { id: "source", type: "image", x: 0, y: 0 },
    {
      id: "edit", type: "image", x: 300, y: 0,
      prompt: "修改原图的文字", asset_packs: [{ id: pack.id, revision: pack.revision }],
    },
  ], [{ id: "e", source: "source", target: "edit" }]);
  async function publish(publicId: number, assetId: string) {
    await f.job(publicId, "image", "completed", assetId);
    await f.link(project, "source", publicId);
  }
  function admission() {
    return one(f.db, `SELECT balance,held,
      (SELECT count(*) FROM jobs) AS jobs,
      (SELECT count(*) FROM ledger) AS ledger,
      (SELECT count(*) FROM outbox) AS outbox,
      (SELECT count(*) FROM canvas_run_batches) AS receipts
      FROM wallets WHERE workspace_id=$1`, [f.workspace.id]);
  }
  await publish(1001, original.id);
  const body = f.body({ count: 2 });
  const confirmed = [original.public_id, fixed.public_id];
  await publish(1002, replacement.id);
  assert.equal((await f.canvases.get(f.admin, project)).revision, body.expected_revision);
  const before = await admission();
  const submit = (expected_refs: string[]) =>
    f.runs.candidates(f.admin, project, "edit", { ...body, expected_refs });
  for (const stale of [confirmed, [fixed.public_id, replacement.public_id], [replacement.public_id], []]) {
    await assert.rejects(submit(stale), { status: 409 });
    assert.deepEqual(await admission(), before);
  }
  const current = [replacement.public_id, fixed.public_id];
  const accepted = await submit(current);
  assert.equal(accepted.ids.length, 2);
  const jobs = await f.db.query("SELECT original_view FROM jobs WHERE public_id=ANY($1::bigint[])", [accepted.ids]);
  assert.deepEqual(jobs.rows.map(job => job.original_view.refs), [current, current]);
  await publish(1003, original.id);
  const after = await admission();
  assert.deepEqual(await submit(current), accepted);
  assert.deepEqual(await admission(), after);
});

test("An insufficient second candidate or late link failure rolls back jobs, wallet, ledger, events and outbox", async () => {
  const f = await canvasRunsFixture();
  try {
    const project = await f.project(),
      body = f.body({ count: 2 });
    await f.db.query("UPDATE wallets SET balance=3 WHERE workspace_id=$1", [
      f.workspace.id,
    ]);
    await assert.rejects(
      f.runs.candidates(f.admin, project, "v", body),
      /积分不足/,
    );
    async function empty() {
      for (const table of [
        "jobs",
        "canvas_job_links",
        "canvas_run_batches",
        "ledger",
        "job_events",
        "outbox",
      ])
        assert.equal(
          (await one(f.db, `SELECT count(*)::int AS n FROM ${table}`)).n,
          0,
          table,
        );
      assert.equal(
        Number(
          (
            await one(f.db, "SELECT held FROM wallets WHERE workspace_id=$1", [
              f.workspace.id,
            ])
          ).held,
        ),
        0,
      );
    }
    await empty();
    await f.db.query("UPDATE wallets SET balance=100 WHERE workspace_id=$1", [
      f.workspace.id,
    ]);
    await f.db
      .query(`CREATE FUNCTION fail_canvas_link() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture link rollback'; END $$;
    CREATE TRIGGER fail_canvas_link BEFORE INSERT ON canvas_job_links FOR EACH ROW EXECUTE FUNCTION fail_canvas_link();`);
    await assert.rejects(
      f.runs.candidates(f.admin, project, "v", body),
      /fixture link rollback/,
    );
    await empty();
    await f.db.query("DROP TRIGGER fail_canvas_link ON canvas_job_links");
    assert.equal(
      (await f.runs.candidates(f.admin, project, "v", body)).credits,
      4,
    );
  } finally {
    await f.cleanup();
  }
});

test("Canvas concurrency admits one request per busy node, shares same-UID replies and refuses cross-project UID reuse", async () => {
  const f = await canvasRunsFixture();
  try {
    const project = await f.project(),
      other = await f.project(),
      body = f.body();
    const repeat = await Promise.all([
      f.runs.generate(f.admin, project, "v", body),
      f.runs.generate(f.admin, project, "v", body),
    ]);
    assert.deepEqual(repeat[0], repeat[1]);
    await assert.rejects(f.runs.generate(f.admin, other, "v", body), {
      status: 409,
    });
    const requests = await Promise.allSettled([
      f.runs.generate(f.admin, other, "v", f.body()),
      f.runs.generate(f.admin, other, "v", f.body()),
    ]);
    assert.equal(requests.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal((await one(f.db, "SELECT count(*)::int AS n FROM jobs")).n, 2);
    const third = await f.project(),
      fourth = await f.project(),
      collision = f.body();
    const collisionResult = await Promise.allSettled([
      f.runs.generate(f.admin, third, "v", collision),
      f.runs.generate(f.admin, fourth, "v", collision),
    ]);
    assert.equal(
      collisionResult.filter((r) => r.status === "fulfilled").length,
      1,
    );
    assert.equal(
      (
        collisionResult.find(
          (r) => r.status === "rejected",
        ) as PromiseRejectedResult
      ).reason.status,
      409,
    );
  } finally {
    await f.cleanup();
  }
});

test("Narration uses the declared audio plugin, enforces project access, preserves retries and detects soft-deleted history", async () => {
  const f = await canvasRunsFixture();
  try {
    const project = await f.project([
        {
          id: "v",
          type: "video",
          x: 0,
          y: 0,
          narration_text: " 旁白 ",
          narration_instruction: " 自然 ",
        },
      ]),
      body = f.body();
    await assert.rejects(f.runs.narrate(f.member, project, "v", body), {
      status: 404,
    });
    const result = await f.runs.narrate(f.admin, project, "v", body);
    const row = await one(f.db, "SELECT * FROM jobs WHERE public_id=$1", [
      result.id,
    ]);
    assert.equal(row.kind, "audio");
    assert.equal(row.provider_model, "breeze-tts-2");
    assert.equal(row.input.prompt, "旁白");
    assert.equal(
      row.original_uid,
      `${f.admin.public_id}-audio-${uuid5(body.uid, `voice:${project}:v`)}`,
    );
    assert.deepEqual(
      await f.runs.narrate(f.admin, project, "v", {
        ...body,
        expected_revision: 1,
      }),
      result,
    );
    await assert.rejects(
      f.runs.narrate(f.admin, project, "v", f.body()),
      /旁白仍在生成/,
    );
    const link = await one(
      f.db,
      "SELECT * FROM canvas_job_links WHERE job_id=$1",
      [row.id],
    );
    assert.equal(link.uid, uuid5(body.uid, "narration"));
    assert.equal(JSON.parse(canvasText(link.inputs)).text, " 旁白 ");
    await new OriginalJobs(f.p).cancel(f.admin, result.id);
    await new OriginalJobs(f.p).remove(f.admin, result.id);
    await assert.rejects(
      f.runs.narrate(f.admin, project, "v", body),
      /刷新后重试/,
    );
  } finally {
    await f.cleanup();
  }
});

test("Canvas submission policies are versioned, validated and never activated by installation alone", async () => {
  const f = await canvasRunsFixture();
  try {
    const old = await one(
      f.db,
      "SELECT manifest FROM plugin_versions WHERE id='gpu' AND version='1.9.0'",
    );
    assert.equal(old.manifest.canvasSubmission, undefined);
    await f.db.transaction((sql) =>
      f.catalog.activate(sql, gpuCanvas.manifest),
    );
    const p = await f.project();
    await assert.rejects(
      f.runs.generate(f.admin, p, "v", f.body()),
      /生成插件尚未完整启用/,
    );
    await f.p.registry.installBuiltins(f.db);
    await assert.rejects(
      CanvasSubmissionModels.read(f.db),
      /生成插件尚未完整启用/,
    );
    const invalid = structuredClone(canvasRunPlugins[0].manifest);
    invalid.version = "99.0.0";
    invalid.canvasSubmission!.models[0].model = "not-owned";
    await assert.rejects(
      f.p.registry.install(f.db, invalid, "http://127.0.0.1:9"),
      /画布生成规则无效/,
    );
    assert.equal(
      (
        await one(
          f.db,
          "SELECT count(*)::int AS n FROM plugin_versions WHERE id='gpu' AND version='99.0.0'",
        )
      ).n,
      0,
    );
  } finally {
    await f.cleanup();
  }
});

test("Listing canvas runs succeeds on blank canvases and partial canvasSubmission setups without relaxing submission checks", async () => {
  const f = await canvasRunsFixture();
  try {
    const flowModel = canvasRunPlugins[2].manifest.models.find(
      (m) => m.kind === "video" && !m.hidden,
    )!;
    const project = await f.project([
      { id: "v", type: "video", x: 0, y: 0, prompt: "GPU 画面" },
      { id: "v2", type: "video", x: 0, y: 300, prompt: "待提交画面" },
      {
        id: "f",
        type: "video",
        x: 400,
        y: 0,
        prompt: "Flow 画面",
        params: { model: flowModel.id },
      },
    ]);
    const gpuRun = await f.runs.generate(f.admin, project, "v", f.body());
    const flowRun = await f.runs.generate(f.admin, project, "f", f.body());
    const blank = await f.canvases.create(f.admin, { title: "空白画布" });

    // Downgrade gpu to a version without canvasSubmission while flow keeps its submission policy.
    await f.db.transaction((sql) =>
      f.catalog.activate(sql, gpuCanvas.manifest),
    );
    await assert.rejects(
      CanvasSubmissionModels.read(f.db),
      /原画布生成插件尚未完整启用/,
    );
    await assert.rejects(
      f.runs.generate(f.admin, project, "v2", f.body()),
      /原画布生成插件尚未完整启用/,
    );
    assert.deepEqual(await f.runs.list(f.admin, blank.id), { runs: [] });
    await assert.rejects(f.runs.list(f.member, blank.id), { status: 404 });

    const listed = await f.runs.list(f.admin, project);
    assert.equal(listed.runs.length, 2);
    const byId = new Map(listed.runs.map((r: any) => [r.id, r]));
    assert.equal(byId.get(gpuRun.id)?.model_label, null);
    assert.equal(
      byId.get(flowRun.id)?.model_label,
      flowModel.studio!.descriptor.label,
    );
  } finally {
    await f.cleanup();
  }

  // v3 remote/portable plugins do not declare canvasSubmission and must not trigger 503.
  const v3 = await databaseFixture();
  try {
    await v3.p.registry.initializeStudio(v3.db, false);
    const identity = new OriginalIdentity(v3.p);
    await identity.bootstrap({
      name: "admin",
      nickname: "管理员",
      password: "v3-runs-password",
    });
    const actor = await identity.actor(
      await identity.login(
        { name: "admin", password: "v3-runs-password" },
        "fixture",
      ),
    );
    const packages = new StudioPackages(v3.p);
    const ext = JSON.parse(
      await readFile(
        "plugins/example-extension/example-extension.fmplugin.json",
        "utf8",
      ),
    );
    await packages.install(actor, ext);
    const bindings = await CanvasSubmissionModels.read(v3.db);
    assert.equal(bindings.rules.size, 0);
    const canvases = new OriginalCanvases(v3.p);
    const runs = new OriginalCanvasRuns(v3.p);
    const blank = await canvases.create(actor, { title: "仅安装扩展" });
    assert.deepEqual(await runs.list(actor, blank.id), { runs: [] });
  } finally {
    await v3.cleanup();
  }
});

test("native audio nodes use the project's enabled model, incoming text, original receipt and retry scope",async()=>{
  const f=await canvasRunsFixture();
  try{
    const id=await f.project([{id:"script",type:"text",x:0,y:0,text:"节拍"},
      {id:"sound",type:"audio",x:240,y:0,prompt:"旁白",params:{model:"breeze-tts-2"}}],[{id:"e",source:"script",target:"sound"}]);
    const body=f.body({max_charge:"2"});
    await assert.rejects(f.runs.generate(f.member,id,"sound",body),{status:404});
    await assert.rejects(
      f.runs.generate(f.admin,id,"sound",f.body({max_charge:"1"})),
      {status:409},
    );
    assert.deepEqual((await f.runs.list(f.admin,id)).runs,[]);
    assert.equal(Number((await one(f.db,"SELECT held FROM wallets WHERE workspace_id=$1",[f.workspace.id])).held),0);
    const accepted=await f.runs.generate(f.admin,id,"sound",body);
    const job=await one(f.db,"SELECT kind,input FROM jobs WHERE public_id=$1",[accepted.id]);
    assert.equal(job.kind,"audio");assert.equal(job.input.prompt,"节拍\n\n旁白");
    assert.deepEqual(await f.runs.generate(f.admin,id,"sound",body),{id:accepted.id});
    const links=(await f.runs.list(f.admin,id)).runs;
    assert.equal(links.length,1);assert.equal(links[0].canvas_node,"sound");
  }finally{await f.cleanup()}
});
