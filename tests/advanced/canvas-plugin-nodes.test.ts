import { canvasRunsFixture } from "../helpers/canvas-runs.js";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { canvasNodeEntries } from "@fumiao/platform/canvas-node-plugins.js";
import { canvasMediaImporter } from "@fumiao/platform/media.js";
import { StudioPackages } from "@fumiao/platform/studio-packages.js";
import { StudioUpdates } from "@fumiao/platform/studio-updates.js";
import { runCanvasPlugin } from "@fumiao/original-api/canvas-plugin-runs.js";
import { OriginalEstimates } from "@fumiao/original-api/estimate.js";
import { OriginalGeneration } from "@fumiao/original-api/generation.js";
import { OriginalCanvasProposals } from "@fumiao/original-api/proposals.js";
import { canvasesFixture } from "../helpers/canvases.js";
import { ensureBuiltinEdgeTts } from "@fumiao/platform/tts/edge-plugin.js";
import { canvasText } from "@fumiao/original-api/canvas-values.js";
import { OriginalBatchPrecheck } from "@fumiao/original-api/batch-precheck.js";

const legacyShotPrompt = () =>
  readFile(
    "tests/fixtures/legacy-shot-prompt.fmplugin.json",
    "utf8",
  ).then(JSON.parse);

const sample = async () => ({ ...(await legacyShotPrompt()), id: "test-canvas-node" });

test("retired shot-prompt nodes preserve saved output and reject new runs", async (t) => {
  const f = await canvasesFixture();
  t.after(f.cleanup);
  const file = await legacyShotPrompt();
  const packages = new StudioPackages(f.p);
  await f.db.query(
    "INSERT INTO studio_package_releases (id, version, package) VALUES ($1, $2, $3)",
    [file.id, file.version, file],
  );
  await f.db.query(
    "INSERT INTO studio_packages (id, version, enabled, update_url) VALUES ($1, $2, false, $3)",
    [file.id, file.version, "https://example.invalid/retired-update.json"],
  );
  assert.deepEqual(await canvasNodeEntries(f.db), []);
  assert.equal((await packages.list(f.admin)).some((pkg) => pkg.id === file.id), false);
  await assert.rejects(packages.preview(f.admin, file), { status: 409 });
  await assert.rejects(packages.install(f.admin, file), { status: 409 });
  await assert.rejects(packages.change(f.admin, file.id, 1, "enable"), { status: 409 });
  const updates = new StudioUpdates(f.p);
  await assert.rejects(
    updates.configure(f.admin, file.id, { revision: 1, url: "https://example.com/update.json" }),
    { status: 409 },
  );
  await assert.rejects(updates.check(file.id), { status: 409 });
  await updates.due();
  const [pkgRow] = (
    await f.db.query("SELECT checked_at FROM studio_packages WHERE id = $1", [file.id])
  ).rows;
  assert.equal(pkgRow.checked_at, null, "retired plugin must not be polled by StudioUpdates.due()");

  const pluginNodeSrc = await readFile("apps/web/canvas-editor/PluginNode.tsx", "utf8");
  assert.match(pluginNodeSrc, /此示例插件节点已停用，仍可查看和复制已保存的输出/);

  const { program: _, ...node } = file.contributes.canvasNodes[0];
  const extension = {
    definition: { ...node, plugin: file.id, version: file.version },
    values: { framing: "全景" },
    result: { prompt: "全景：日出" },
  };
  const project = await f.canvases.create(f.admin, {});
  const saved = await f.canvases.save(f.admin, project.id, {
    title: project.title,
    expected_revision: project.revision,
    document: {
      nodes: [
        { id: "text", type: "text", x: 0, y: 0, text: "日出" },
        { id: "shot", type: "plugin", x: 350, y: 0, extension },
      ],
      edges: [{ id: "input", source: "text", target: "shot", targetPort: "script" }],
    },
  });
  await assert.rejects(
    runCanvasPlugin(f.canvases, f.admin, project.id, "shot", {
      expected_revision: saved.revision,
      uid: randomUUID(),
    }),
    { status: 409 },
  );
  assert.deepEqual((await f.canvases.get(f.admin, project.id)).document.nodes[1].extension, extension);
});

test("canvas ports resolve a sandbox node from the saved revision and replay the same run once", async (t) => {
  const f = await canvasesFixture();
  t.after(f.cleanup);
  const pkgs = new StudioPackages(f.p);
  const file = await sample();
  await pkgs.install(f.admin, file);
  assert.equal((await canvasNodeEntries(f.db)).length, 0);
  await pkgs.change(f.admin, file.id, 1, "enable");
  const [definition] = await canvasNodeEntries(f.db);
  assert.equal("program" in definition, false);
  const project = await f.canvases.create(f.admin, {});
  const input = {
    id: "text",
    type: "text",
    x: 0,
    y: 0,
    text: "山谷\u0000清晨",
  };
  const plugin = {
    id: "compose",
    type: "plugin",
    x: 350,
    y: 0,
    extension: { definition, values: { framing: "特写" } },
  };
  const native = { id: "video", type: "video", x: 680, y: 0 };
  const nodes = [input, plugin, native];
  const edges = [
    { id: "in", source: "text", target: "compose", targetPort: "script" },
    { id: "out", source: "compose", sourcePort: "prompt", target: "video" },
  ];
  const save = (document: unknown, revision = 1) =>
    f.canvases.save(f.admin, project.id, {
      expected_revision: revision,
      title: project.title,
      document,
    });
  for (const invalid of [
    { nodes, edges: [{ ...edges[0], targetPort: "wrong" }] },
    { nodes, edges: [edges[0], { ...edges[0], id: "again" }] },
    { nodes, edges: [{ ...edges[1], sourcePort: "absent" }] },
    {
      nodes: [
        {
          ...plugin,
          extension: { ...plugin.extension, values: { framing: "invalid" } },
        },
      ],
    },
    {
      nodes: [
        {
          ...plugin,
          extension: {
            ...plugin.extension,
            definition: { ...definition, inputs: [] },
          },
        },
      ],
    },
  ])
    await assert.rejects(save(invalid));
  const saved = await save({ nodes, edges });
  const body = { uid: randomUUID(), expected_revision: saved.revision };
  const execute = (actor = f.admin, request = body) =>
    runCanvasPlugin(f.canvases, actor, project.id, "compose", request);
  await assert.rejects(execute(f.member), { status: 404 });
  await assert.rejects(execute(f.admin, { ...body, expected_revision: 1 }), {
    status: 409,
  });
  const [first, replayed] = await Promise.all([execute(), execute()]);
  assert.deepEqual(first, replayed);
  assert.equal(
    first.document.nodes[1].extension.result.prompt,
    "特写：山谷\u0000清晨",
  );
  assert.equal(
    (await f.db.query("SELECT node,package_version FROM canvas_plugin_runs"))
      .rows.length,
    1,
  );
  const copy = await f.canvases.duplicate(f.admin, project.id);
  assert.deepEqual(
    copy.document.nodes[1].extension,
    first.document.nodes[1].extension,
  );
  await pkgs.change(f.admin, file.id, 2, "remove");
  assert.deepEqual(await canvasNodeEntries(f.db), []);
  await assert.rejects(
    execute(f.admin, { uid: randomUUID(), expected_revision: first.revision }),
    { status: 409 },
  );
  assert.deepEqual(
    (await save(first.document, first.revision)).document.nodes[1].extension,
    first.document.nodes[1].extension,
  );
});

test("a sandbox output feeds native video submission and its frozen job inputs", async (t) => {
  const f = await canvasRunsFixture();
  t.after(f.cleanup);
  const file = await sample();
  const pkgs = new StudioPackages(f.p);
  await pkgs.install(f.admin, file);
  await pkgs.change(f.admin, file.id, 1, "enable");
  const [definition] = await canvasNodeEntries(f.db);
  const project = await f.project(
    [
      { id: "source", type: "text", x: 0, y: 0, text: "夜间街道" },
      {
        id: "compose",
        type: "plugin",
        x: 300,
        y: 0,
        extension: { definition, values: { framing: "中景" } },
      },
      { id: "v", type: "video", x: 650, y: 0, prompt: "慢速平移" },
    ],
    [
      { id: "a", source: "source", target: "compose", targetPort: "script" },
      { id: "b", source: "compose", sourcePort: "prompt", target: "v" },
    ],
  );
  const view = await runCanvasPlugin(f.canvases, f.admin, project, "compose", {
    expected_revision: 2,
    uid: randomUUID(),
  });
  const job = await f.runs.generate(
    f.admin,
    project,
    "v",
    f.body({ expected_revision: view.revision }),
  );
  const [row] = (
    await f.db.query("SELECT input FROM jobs WHERE public_id=$1", [job.id])
  ).rows;
  assert.equal(row.input.prompt, "中景：夜间街道\n\n慢速平移");
});

test("audio runs capture text from connected plugin ports and ordinary text nodes", async (t) => {
  const f = await canvasRunsFixture();
  t.after(f.cleanup);
  await ensureBuiltinEdgeTts(f.p);
  const file = await sample();
  const packages = new StudioPackages(f.p);
  await packages.install(f.admin, file);
  await packages.change(f.admin, file.id, 1, "enable");
  const [definition] = await canvasNodeEntries(f.db);
  const audio = { type: "audio", x: 650, y: 0, params: { model: "edge-tts" } };
  const project = await f.project(
    [
      { id: "lines", type: "text", x: 0, y: 0, text: "夜间街道" },
      {
        id: "compose",
        type: "plugin",
        x: 300,
        y: 0,
        extension: { definition, values: { framing: "中景" } },
      },
      { id: "video", type: "video", x: 300, y: 240, text: "不应朗读的旧字段" },
      { ...audio, id: "plugin-only" },
      { ...audio, id: "with-prompt", prompt: "  灯亮了。  " },
    ],
    [
      { id: "input", source: "lines", target: "compose", targetPort: "script" },
      { id: "plugin", source: "compose", sourcePort: "prompt", target: "plugin-only" },
      { id: "plain", source: "lines", target: "with-prompt" },
      { id: "derived", source: "video", sourcePort: "derivedAudio", target: "with-prompt" },
      { id: "mixed", source: "compose", sourcePort: "prompt", target: "with-prompt" },
    ],
  );
  const view = await runCanvasPlugin(f.canvases, f.admin, project, "compose", f.body());
  for (const [node, prompt] of [
    ["plugin-only", "中景：夜间街道"],
    ["with-prompt", "夜间街道\n\n中景：夜间街道\n\n灯亮了。"],
  ]) {
    const job = await f.runs.generate(f.admin, project, node, f.body({ expected_revision: view.revision }));
    const { rows: [row] } = await f.db.query(
      "SELECT j.input,l.inputs FROM jobs j JOIN canvas_job_links l ON l.job_id=j.id WHERE j.public_id=$1",
      [job.id],
    );
    assert.equal(row.input.prompt, prompt);
    assert.equal(JSON.parse(canvasText(row.inputs)).prompt, prompt);
  }
});

test("H3 batch precheck uses plugin text and the same distinct mixed references as admission", async (t) => {
  const f = await canvasRunsFixture();
  t.after(f.cleanup);
  const file = await sample();
  const packages = new StudioPackages(f.p);
  await packages.install(f.admin, file);
  await packages.change(f.admin, file.id, 1, "enable");
  const [definition] = await canvasNodeEntries(f.db);
  const asset = async (kind: "image" | "video" | "audio") => {
    const saved = await f.asset(randomUUID().replaceAll("-", ""), {
      image: "ref", video: "ref_video", audio: "ref_audio",
    }[kind]);
    await f.db.query("UPDATE assets SET mime=$2,metadata=$3 WHERE id=$1", [
      saved.id, { image: "image/png", video: "video/mp4", audio: "audio/wav" }[kind],
      { width: 160, height: 90 },
    ]);
    if (kind !== "image")
      await f.db.query("INSERT INTO asset_reference_media(asset_id,seconds,fps,has_audio) VALUES($1,2,24,true)", [saved.id]);
    return saved.public_id as string;
  };
  const sources = async (type: "image" | "video" | "audio", count: number) =>
    Promise.all(Array.from({ length: count }, async (_, i) => ({
      id: type + i, type, x: 0, y: i * 260, media_id: await asset(type), use_media: true,
    })));
  const images = await sources("image", 10);
  const videos = await sources("video", 4);
  const audio = await sources("audio", 4);
  const nine = images.slice(0, 9);
  const scenarios = [
    { id: "mixed", linked: [...nine, videos[0]], refs: [images[0].media_id, videos[0].media_id], ok: true },
    { id: "at-limit", linked: [...nine, ...videos.slice(0, 3)], refs: [], ok: true },
    { id: "total", linked: [...nine, ...videos.slice(0, 3), audio[0]], refs: [], ok: false },
    { id: "image-limit", linked: nine, refs: [images[9].media_id], ok: false },
    { id: "video-limit", linked: videos, refs: [], ok: false },
    { id: "audio-limit", linked: audio, refs: [], ok: false },
    { id: "frames", linked: nine, refs: [videos[0].media_id], ok: true },
  ];
  const project = await f.project([
    ...images, ...videos, ...audio,
    { id: "source", type: "text", x: 0, y: 0, text: "雨夜站台" },
    {
      id: "compose", type: "plugin", x: 350, y: 0,
      extension: { definition, values: { framing: "中景" } },
    },
    ...scenarios.map(({ id, refs }, i) => ({
      id, type: "video", x: 1300, y: i * 260,
      generation_mode: id === "frames" ? "first_last_frame" : "omni_ref",
      params: {
        model: "MiniMax H3", seconds: 5, h3_refs: refs,
        ...(id === "frames" && {
          h3: { mode: "reference", first_frame: images[0].media_id, last_frame: images[9].media_id },
        }),
      },
    })),
  ], [
    { id: "in", source: "source", target: "compose", targetPort: "script" },
    ...scenarios.flatMap(({ id, linked }) => [
      { id: id + "-text", source: "compose", sourcePort: "prompt", target: id },
      ...linked.map(({ id: source }) => ({ id: id + "-" + source, source, target: id })),
    ]),
  ]);
  const view = await runCanvasPlugin(f.canvases, f.admin, project, "compose", f.body());
  const selection = { expected_revision: view.revision, node_ids: scenarios.map(({ id }) => id), stages: ["video"] };
  const check = await new OriginalBatchPrecheck(f.p).precheckCanvas(f.admin, project, selection);
  for (const { id, ok } of scenarios) {
    const item = check.items.find(({ node_id }) => node_id === id)!;
    assert.equal(item.status, ok ? "ready" : "blocked", JSON.stringify(item));
  }
  assert.equal(check.summary.runnable, 3);
  const result = await f.runs.batchRun(f.admin, project, {
    ...selection,
    uid: randomUUID(),
    price_revision: check.price_revision,
    expected_total_credits: check.summary.exact_total_credits,
    precheck_token: check.precheck_token,
  });
  assert.deepEqual(result.submitted.map(({ node }) => node).sort(), ["at-limit", "frames", "mixed"]);
  const expected = {
    mixed: [...nine.map(({ media_id }) => media_id), videos[0].media_id],
    "at-limit": [...nine, ...videos.slice(0, 3)].map(({ media_id }) => media_id),
    frames: [images[0].media_id, images[9].media_id],
  };
  for (const { node, job_id } of result.submitted) {
    const { rows: [job] } = await f.db.query("SELECT input,original_view FROM jobs WHERE public_id=$1", [job_id]);
    assert.equal(job.input.prompt, "中景：雨夜站台");
    assert.deepEqual(job.original_view.h3_inputs.files.map(({ id }: { id: string }) => id), expected[node as keyof typeof expected]);
  }
  for (const { id, ok } of scenarios)
    if (!ok) await assert.rejects(f.runs.generate(f.admin, project, id, f.body({ expected_revision: view.revision })));
});

test("canvas media ports validate workspace access and roll back failed outputs and plugin data together", async (t) => {
  const f = await canvasesFixture();
  t.after(f.cleanup);
  const packages = new StudioPackages(f.p);
  const file = await sample(),
    decl = file.contributes.canvasNodes[0];
  const local = await f.asset("a".repeat(32));
  const foreign = await f.asset("b".repeat(32), "ref", f.memberSpace, f.member);
  decl.inputs = [{ id: "input", title: "输入", kind: "image" }];
  decl.outputs = [{ id: "result", title: "输出", kind: "image" }];
  decl.fields = [];
  decl.program = `({ async run(_input, host) {
    await host.data.put("used", true);
    return {result: "${foreign.public_id}"};
  } })`;
  await assert.rejects(packages.preview(f.admin, file), /media/);
  file.contributes.hostCapabilities = ["data", "media"];
  await packages.install(f.admin, file);
  await packages.change(f.admin, file.id, 1, "enable");
  const [definition] = await canvasNodeEntries(f.db);
  const p = await f.canvases.create(f.admin, {});
  const nodes = [
    { id: "image", type: "image", x: 0, y: 0, media_id: local.public_id },
    {
      id: "plugin",
      type: "plugin",
      x: 300,
      y: 0,
      extension: { definition, values: {} },
    },
  ];
  const edges = [
    { id: "edge", source: "image", target: "plugin", targetPort: "input" },
  ];
  const doc = await f.canvases.save(f.admin, p.id, {
    title: p.title,
    expected_revision: 1,
    document: { nodes, edges },
  });
  await assert.rejects(
    runCanvasPlugin(f.canvases, f.admin, p.id, "plugin", {
      uid: randomUUID(),
      expected_revision: doc.revision,
    }),
    { status: 404 },
  );
  assert.equal((await f.canvases.get(f.admin, p.id)).revision, doc.revision);
  assert.deepEqual(
    (await f.db.query("SELECT node FROM canvas_plugin_runs")).rows,
    [],
  );
  assert.deepEqual(
    (
      await f.db.query(
        "SELECT key FROM studio_plugin_data WHERE plugin_id=$1",
        [file.id],
      )
    ).rows,
    [],
  );
});

test("H3 omni derives and reuses a private 24fps reference for 30fps canvas video while precheck and submit share duration, audio, frame-rate and aspect rules", async (t) => {
  const f = await canvasRunsFixture();
  const scratch = await mkdtemp(join(tmpdir(), "fumiao-h3-30fps-"));
  t.after(async () => {
    await rm(scratch, { recursive: true, force: true });
    await f.cleanup();
  });

  const rawMp4 = join(scratch, "raw-30fps.mp4");
  const importedMp4 = join(scratch, "canvas-30fps.mp4");
  execFileSync("ffmpeg", [
    "-v", "error", "-y",
    "-f", "lavfi", "-i", "testsrc=s=1920x1080:r=30:d=3",
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:d=3",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-shortest",
    rawMp4,
  ]);
  const info = await canvasMediaImporter.import(
    rawMp4,
    importedMp4,
    "video",
    AbortSignal.timeout(60_000),
  );
  assert.equal(info.fps, 30);
  assert.equal(info.w, 1920);
  assert.equal(info.h, 1080);

  const mp4Bytes = await readFile(importedMp4);
  const id30 = randomUUID(),
    pub30 = id30.replaceAll("-", "");
  await f.p.storage.put(id30, mp4Bytes, "video/mp4");
  await f.db.query(
    `INSERT INTO assets(id,public_id,workspace_id,owner_id,object_key,mime,size,state,metadata,original_kind,object_modified)
     VALUES($1,$2,$3,$4,$8,'video/mp4',$5,'ready',$6,'ref_video',$7)`,
    [id30, pub30, f.workspace.id, f.admin.id, mp4Bytes.length, JSON.stringify({ width: info.w, height: info.h }), Date.now() / 1000, id30],
  );
  await f.db.query(
    `INSERT INTO asset_reference_media(asset_id,plugin_id,plugin_version,seconds,fps,has_audio,name)
     VALUES($1,NULL,NULL,$2,$3,$4,'clip-30fps.mp4')`,
    [id30, info.seconds, info.fps, info.has_audio],
  );

  const syntheticAsset = async (
    kind: "image" | "video" | "audio",
    opts: { width?: number; height?: number; seconds?: number; fps?: number; hasAudio?: boolean } = {},
  ) => {
    const saved = await f.asset(randomUUID().replaceAll("-", ""), {
      image: "ref",
      video: "ref_video",
      audio: "ref_audio",
    }[kind]);
    await f.db.query("UPDATE assets SET mime=$2,metadata=$3 WHERE id=$1", [
      saved.id,
      { image: "image/png", video: "video/mp4", audio: "audio/wav" }[kind],
      { width: opts.width ?? 640, height: opts.height ?? 360 },
    ]);
    if (kind !== "image") {
      await f.db.query(
        "INSERT INTO asset_reference_media(asset_id,seconds,fps,has_audio) VALUES($1,$2,$3,$4)",
        [saved.id, opts.seconds ?? 3, opts.fps ?? 24, opts.hasAudio ?? true],
      );
    }
    return saved.public_id as string;
  };

  const short1s = await syntheticAsset("video", { seconds: 1.2, fps: 30 });
  const long18s = await syntheticAsset("video", { seconds: 18, fps: 30 });
  const clip8a = await syntheticAsset("video", { seconds: 8, fps: 24 });
  const clip8b = await syntheticAsset("video", { seconds: 8, fps: 24 });
  const clip8fps30 = await syntheticAsset("video", { seconds: 8, fps: 30 });
  const silent3s = await syntheticAsset("video", { seconds: 3, fps: 30, hasAudio: false });
  const broken30fps = await syntheticAsset("video", { seconds: 3, fps: 30 });
  const wideFrame = await syntheticAsset("image", { width: 1600, height: 900 });
  const tallFrame = await syntheticAsset("image", { width: 900, height: 1600 });

  const nodes = [
    { id: "src-30fps", type: "video", x: 0, y: 0, title: "30帧原片", media_id: pub30, use_media: true },
    {
      id: "ok-30fps", type: "video", x: 380, y: 0, title: "H3合成", prompt: "保持运镜 <Video 1>",
      generation_mode: "omni_ref",
      params: { model: "MiniMax H3", seconds: 5, h3: { mode: "reference", video_audio: [pub30] } },
    },
    {
      id: "too-short", type: "video", x: 380, y: 260, prompt: "短片段",
      generation_mode: "omni_ref",
      params: { model: "MiniMax H3", seconds: 5, h3_refs: [short1s], h3: { mode: "reference", video_audio: [] } },
    },
    {
      id: "too-long", type: "video", x: 380, y: 520, prompt: "超长片段",
      generation_mode: "omni_ref",
      params: { model: "MiniMax H3", seconds: 15, h3_refs: [long18s], h3: { mode: "reference", video_audio: [] } },
    },
    {
      id: "sum-over-15", type: "video", x: 380, y: 780, prompt: "总长超限",
      generation_mode: "omni_ref",
      params: { model: "MiniMax H3", seconds: 10, h3_refs: [clip8a, clip8b], h3: { mode: "reference", video_audio: [] } },
    },
    {
      id: "gt-target", type: "video", x: 380, y: 1040, prompt: "超过生成秒数",
      generation_mode: "omni_ref",
      params: { model: "MiniMax H3", seconds: 5, h3_refs: [clip8fps30], h3: { mode: "reference", video_audio: [] } },
    },
    {
      id: "silent-audio", type: "video", x: 380, y: 1300, prompt: "无声引用声音",
      generation_mode: "omni_ref",
      params: { model: "MiniMax H3", seconds: 5, h3_refs: [silent3s], h3: { mode: "reference", video_audio: [silent3s] } },
    },
    {
      id: "bad-aspect", type: "video", x: 380, y: 1560, prompt: "首尾帧比例不同",
      generation_mode: "first_last_frame",
      params: { model: "MiniMax H3", seconds: 5, h3: { mode: "frames", first_frame: wideFrame, last_frame: tallFrame, video_audio: [] } },
    },
    {
      id: "corrupt-30fps", type: "video", x: 380, y: 1820, prompt: "损坏非24帧",
      generation_mode: "omni_ref",
      params: { model: "MiniMax H3", seconds: 5, h3_refs: [broken30fps], h3: { mode: "reference", video_audio: [] } },
    },
  ];
  const edges = [{ id: "e-30", source: "src-30fps", target: "ok-30fps" }];
  const project = await f.project(nodes, edges);

  const precheck = await new OriginalBatchPrecheck(f.p).precheckCanvas(f.admin, project, {
    expected_revision: 2,
    node_ids: ["ok-30fps", "too-short", "too-long", "sum-over-15", "gt-target", "silent-audio", "bad-aspect"],
    stages: ["video"],
  });
  const byNode = new Map(precheck.items.map((item) => [item.node_id, item]));
  assert.equal(byNode.get("ok-30fps")?.status, "ready");
  assert.deepEqual(byNode.get("ok-30fps")?.issues, []);

  const expectedErrors: [string, RegExp][] = [
    ["too-short", /单段时长需为 2–15 秒/],
    ["too-long", /单段时长需为 2–15 秒/],
    ["sum-over-15", /同类参考视频或音频的总时长不能超过 15 秒/],
    ["gt-target", /生成时长不能短于参考视频/],
    ["silent-audio", /所选视频没有可引用的声音/],
    ["bad-aspect", /请使用比例相同的首尾帧图片/],
  ];
  for (const [nodeId, pattern] of expectedErrors) {
    const item = byNode.get(nodeId)!;
    assert.equal(item.status, "blocked", nodeId);
    assert.match(item.issues.join("；"), pattern, nodeId);
    await assert.rejects(
      f.runs.generate(f.admin, project, nodeId, f.body()),
      { status: 400, message: pattern },
      nodeId,
    );
  }

  // Corrupt 30fps reference reports 24fps conversion error rather than misleading duration message.
  await assert.rejects(
    f.runs.generate(f.admin, project, "corrupt-30fps", f.body()),
    (err: any) => {
      assert.equal(err.status, 400);
      assert.match(err.message, /24\s*fps/i);
      assert.doesNotMatch(err.message, /生成时长不能短于参考视频/);
      return true;
    },
  );

  // Proposals & Estimates also handle the 30fps reference cleanly.
  const proposal = await new OriginalCanvasProposals(f.p).create(f.admin, project, {
    base_revision: 2,
    title: "调整提示词",
    operations: [{ op: "update_node", id: "ok-30fps", patch: { prompt: "新提示词 <Video 1>" } }],
  });
  assert.ok(Number(proposal.estimated_credits) > 0);

  const estimates = new OriginalEstimates(f.p);
  const est = await estimates.read(f.admin, {
    kind: "video",
    model: "MiniMax H3",
    seconds: 5,
    quality: 480,
    ratio: "16:9",
    refs: [pub30],
    h3: { mode: "reference", video_audio: [pub30] },
  });
  assert.ok(est.duration);

  // Submitting canvas candidates (count=1) with expected_refs = [pub30] succeeds, preserves source 30fps node,
  // and binds a private 24fps <=1280px derived reference asset.
  const firstBatch = await f.runs.candidates(f.admin, project, "ok-30fps", f.body({ count: 1, expected_refs: [pub30] }));
  const firstRun = { id: firstBatch.ids[0] };
  const canvasAfter = await f.canvases.get(f.admin, project);
  assert.equal(canvasAfter.document.nodes.find((n: any) => n.id === "src-30fps")?.media_id, pub30);

  const [sourceMeta] = (
    await f.db.query(
      "SELECT a.metadata, r.fps FROM assets a JOIN asset_reference_media r ON r.asset_id=a.id WHERE a.public_id=$1",
      [pub30],
    )
  ).rows;
  assert.equal(Number(sourceMeta.fps), 30);
  assert.equal(sourceMeta.metadata.width, 1920);

  const [jobRow] = (
    await f.db.query("SELECT id, input, original_view FROM jobs WHERE public_id=$1", [firstRun.id])
  ).rows;
  const derivedPubId = jobRow.original_view.h3_inputs.files[0].id as string;
  assert.notEqual(derivedPubId, pub30);
  assert.deepEqual(jobRow.original_view.h3_inputs.video_audio, [derivedPubId]);
  assert.equal(jobRow.original_view.h3_inputs.files[0].fps, 24);
  assert.equal(jobRow.original_view.h3_inputs.files[0].w, 1280);
  assert.equal(jobRow.original_view.h3_inputs.files[0].h, 720);
  assert.equal(jobRow.original_view.h3_inputs.files[0].has_audio, true);

  const [derivedRow] = (
    await f.db.query(
      "SELECT a.metadata, a.workspace_id, r.fps, r.has_audio FROM assets a JOIN asset_reference_media r ON r.asset_id=a.id WHERE a.public_id=$1",
      [derivedPubId],
    )
  ).rows;
  assert.equal(derivedRow.workspace_id, f.workspace.id);
  assert.equal(Number(derivedRow.fps), 24);
  assert.equal(derivedRow.has_audio, true);
  assert.equal(derivedRow.metadata.derivation, "h3_ref_video");
  assert.equal(derivedRow.metadata.derived_from, pub30);

  // Canvas link inputs retain the canvas source reference ID so sourceChanged stays false.
  const [linkRow] = (
    await f.db.query("SELECT inputs FROM canvas_job_links l JOIN jobs j ON j.id=l.job_id WHERE j.public_id=$1", [firstRun.id])
  ).rows;
  assert.deepEqual(JSON.parse(canvasText(linkRow.inputs)).refs, [pub30]);

  // Direct /studio submission reuses the cached 24fps derivative without duplicating assets.
  const generation = new OriginalGeneration(f.p);
  const secondJob = await generation.submit(
    f.admin,
    await generation.parse("video", {
      uid: randomUUID(),
      model: "MiniMax H3",
      prompt: "复用衍生参考 <Video 1>",
      seconds: 5,
      refs: [pub30],
      h3: { mode: "reference", video_audio: [pub30] },
    }),
  );
  const [job2Row] = (
    await f.db.query("SELECT original_view FROM jobs WHERE public_id=$1", [secondJob.id])
  ).rows;
  assert.equal(job2Row.original_view.h3_inputs.files[0].id, derivedPubId);
  const derivedCount = await f.db.query(
    "SELECT count(*)::int AS n FROM assets WHERE metadata->>'derivation'='h3_ref_video' AND metadata->>'derived_from'=$1",
    [pub30],
  );
  assert.equal(derivedCount.rows[0].n, 1);

  // Cross-workspace isolation: member in another workspace cannot access pub30 or derivedPubId.
  await assert.rejects(
    generation.submit(
      f.member,
      await generation.parse("video", {
        uid: randomUUID(),
        model: "MiniMax H3",
        prompt: "越权测试",
        seconds: 5,
        refs: [derivedPubId],
        h3: { mode: "reference", video_audio: [] },
      }),
    ),
    { status: 404 },
  );
});
