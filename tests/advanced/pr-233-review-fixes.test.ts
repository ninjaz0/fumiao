import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";
import { migrate } from "@fumiao/platform/db.js";
import { OriginalPairedAgent } from "@fumiao/platform/node-agent.js";
import { OriginalNodes } from "@fumiao/platform/node-management.js";
import { ReferencePacks } from "@fumiao/platform/packs.js";
import { sandboxChat } from "@fumiao/platform/sandbox-chat.js";
import { StudioPackages } from "@fumiao/platform/studio-packages.js";
import { manifestSchema } from "@fumiao/plugin-sdk/index.js";
import { validWorkbench, truncateCanvasLabel, emptyStage } from "@fumiao/web-compat/canvas-workbench.js";
import { OriginalApiTokens } from "@fumiao/original-api/tokens.js";
import { OriginalBatchPrecheck, canvasBatchRequestHash } from "@fumiao/original-api/batch-precheck.js";
import { runCanvasChatTool } from "@fumiao/original-api/canvas-assistant.js";
import { ChatExecution } from "@fumiao/original-api/chat-execution.js";
import { OriginalCanvasRuns } from "@fumiao/original-api/canvas-runs.js";
import { readCanvasTail } from "@fumiao/original-api/canvas-tail.js";
import { canvasBytes, canvasText } from "@fumiao/original-api/canvas-values.js";
import { OriginalCanvases } from "@fumiao/original-api/canvases.js";
import { ChatToolCalls } from "@fumiao/original-api/chat-tools.js";
import { OriginalChats } from "@fumiao/original-api/chats.js";
import { resolveCanvasSources } from "@fumiao/original-api/director-inputs.js";
import { OriginalEstimates } from "@fumiao/original-api/estimate.js";
import { OriginalGeneration } from "@fumiao/original-api/generation.js";
import { OriginalIdentity } from "@fumiao/original-api/identity.js";
import { OriginalMedia } from "@fumiao/original-api/media.js";
import { SESSION_ONLY_OPENAPI_ROUTES } from "@fumiao/original-api/openapi.js";
import { applyCanvasProposalOps } from "@fumiao/original-api/proposals.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { canvasRunsFixture } from "../helpers/canvas-runs.js";
import { databaseFixture } from "../helpers/database.js";

function makeMp4Bytes(opts: { fps?: number; seconds?: number; width?: number; height?: number; audio?: boolean } = {}) {
  const { fps = 24, seconds = 2.5, width = 320, height = 180, audio = true } = opts;
  const dir = mkdtempSync(join(tmpdir(), "fm-pr233-mp4-"));
  try {
    const out = join(dir, "clip.mp4");
    const args = [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `testsrc=size=${width}x${height}:rate=${fps}:duration=${seconds}`,
      ...(audio ? ["-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`] : []),
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      ...(audio ? ["-c:a", "aac", "-shortest"] : ["-an"]),
      "-movflags",
      "+faststart",
      out,
    ];
    execFileSync("ffmpeg", args, { stdio: "ignore" });
    return readFileSync(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeWavBytes(seconds = 2.5) {
  const dir = mkdtempSync(join(tmpdir(), "fm-pr233-wav-"));
  try {
    const out = join(dir, "clip.wav");
    execFileSync(
      "ffmpeg",
      ["-y", "-f", "lavfi", "-i", `sine=frequency=520:duration=${seconds}`, "-ac", "1", "-ar", "24000", out],
      { stdio: "ignore" },
    );
    return readFileSync(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function startHttp(app: any): Promise<{ url: string; close: () => Promise<void> }> {
  await app.init();
  const server = app.getHttpServer();
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  const addr = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: async () => {
      await new Promise<void>((ok) => server.close(() => ok()));
      await app.close();
    },
  };
}

test("OriginalMedia.protect prevents deleting an asset still displayed via canvas_job_links.fallback_media_id", async (t) => {
  const f = await canvasRunsFixture();
  t.after(f.cleanup);

  const png = await sharp({
    create: { width: 64, height: 64, channels: 3, background: "#336699" },
  }).png().toBuffer();
  const assetId = randomUUID();
  const pubId = assetId.replaceAll("-", "");
  await f.p.storage.put(`ref-${assetId}`, png, "image/png");
  await f.db.query(
    `INSERT INTO assets(id, public_id, workspace_id, owner_id, object_key, mime, size, state, original_kind, metadata)
     VALUES ($1, $2, $3, $4, $5, 'image/png', $6, 'ready', 'ref', '{"width":64,"height":64}'::jsonb)`,
    [assetId, pubId, f.workspace.id, f.admin.id, `ref-${assetId}`, png.length],
  );

  const canvasId = await f.project(
    [{ id: "n1", type: "image", title: "回退图片节点", x: 0, y: 0, use_media: false, media_id: null, prompt: "harbor" }],
    [],
    String(f.workspace.public_id),
    f.admin,
  );
  const { rows: [proj] } = await f.db.query("SELECT id FROM documents WHERE public_id=$1", [canvasId]);
  const { rows: [pol] } = await f.db.query("SELECT price_revision FROM studio_policy");
  const genJob = await f.runs.generate(f.admin, canvasId, "n1", {
    uid: randomUUID(),
    expected_revision: 2,
    price_revision: Number(pol.price_revision),
  });
  await f.db.query("UPDATE jobs SET state='failed' WHERE public_id=$1", [genJob.id]);
  await f.db.query("UPDATE canvas_job_links SET fallback_media_id=$1 WHERE project_id=$2 AND node='n1'", [pubId, proj.id]);

  const media = new OriginalMedia(f.p);
  await assert.rejects(
    media.remove(f.admin, pubId, String(f.workspace.public_id)),
    { status: 409, message: /素材正在画布中使用/ },
  );
});

test("uploaded and edited ref_video on canvas supports tail-frame extraction, shot download, duplicate, and tail_inherited", async (t) => {
  const f = await canvasRunsFixture();
  t.after(f.cleanup);

  const mp4 = makeMp4Bytes({ fps: 24, seconds: 2.5, audio: true });
  const assetId = randomUUID();
  const pubId = assetId.replaceAll("-", "");
  const key = `ref-video-${assetId}`;
  await f.p.storage.put(key, mp4, "video/mp4");
  await f.db.query(
    `INSERT INTO assets(id, public_id, workspace_id, owner_id, object_key, mime, size, state, original_kind, metadata)
     VALUES ($1, $2, $3, $4, $5, 'video/mp4', $6, 'ready', 'ref_video', '{"width":320,"height":180}'::jsonb)`,
    [assetId, pubId, f.workspace.id, f.admin.id, key, mp4.length],
  );
  await f.db.query(
    `INSERT INTO asset_reference_media(asset_id, seconds, fps, has_audio, name)
     VALUES ($1, 2.5, 24, true, 'edited.mp4')`,
    [assetId],
  );

  const created = await f.canvases.create(f.admin, {}, String(f.workspace.public_id));
  const saved = await f.canvases.save(
    f.admin,
    created.id,
    {
      title: "剪辑视频画布",
      expected_revision: created.revision,
      document: {
        nodes: [
          { id: "s1", type: "video", title: "镜头1", x: 0, y: 0, use_media: true, media_id: pubId, prompt: "shot 1" },
          { id: "s2", type: "video", title: "镜头2", x: 400, y: 0, tail_inherited: true, prompt: "shot 2" },
        ],
        edges: [],
        shots: ["s1"],
      },
    },
  );

  const tailExtracted = await f.canvases.extractTailFrame(f.admin, created.id, "s1");
  assert.ok(tailExtracted.asset_id, "extractTailFrame should succeed on ref_video node");

  const ticket = await f.canvases.downloadShots(f.admin, created.id, {
    expected_revision: saved.revision,
  });
  assert.ok(ticket.url, "downloadShots should succeed when shot uses ref_video");

  const { rows: [proj] } = await f.db.query("SELECT id FROM documents WHERE public_id=$1", [created.id]);
  const s1Node = saved.document.nodes.find((n: any) => n.id === "s1")!;
  const tail = await readCanvasTail(f.db, proj.id, f.workspace.id, s1Node, []);
  assert.equal(tail?.state, "completed");
  assert.equal(tail?.source.public_id, pubId);

  const dup = await f.canvases.duplicate(f.admin, created.id);
  const dupDoc = await f.canvases.get(f.admin, dup.id);
  assert.equal(dupDoc.document.nodes.find((n: any) => n.id === "s1")?.media_id, pubId);
});

test("workbench motion targetPort and workbench nodes in groups do not pollute model sources or batch precheck", async (t) => {
  const f = await canvasRunsFixture();
  t.after(f.cleanup);

  const created = await f.canvases.create(f.admin, {}, String(f.workspace.public_id));
  const saved = await f.canvases.save(
    f.admin,
    created.id,
    {
      title: "工作台隔离",
      expected_revision: created.revision,
      document: {
        nodes: [
          { id: "g1", type: "group", title: "分组", x: 0, y: 0, width: 900, height: 600 },
          { id: "v_unready", type: "video", title: "动作参考", x: 20, y: 20, parent_id: "g1", prompt: "walk" },
          {
            id: "dir1",
            type: "image",
            title: "3D导演台",
            x: 320,
            y: 20,
            parent_id: "g1",
            workbench: { kind: "director", scene: emptyStage() },
          },
          {
            id: "tl1",
            type: "video",
            title: "多轨时间线",
            x: 320,
            y: 260,
            parent_id: "g1",
            workbench: { kind: "timeline", ratio: "16:9", items: [] },
          },
          {
            id: "img1",
            type: "image",
            title: "待生成图",
            x: 620,
            y: 20,
            parent_id: "g1",
            prompt: "cinematic alley",
            params: { model: "gpt-image-2.6-sunburst", ratio: "16:9", resolution: "1K" },
          },
        ],
        edges: [{ id: "e_motion", source: "v_unready", target: "dir1", targetPort: "motion" }],
      },
    },
  );

  const { rows: [proj] } = await f.db.query("SELECT id FROM documents WHERE public_id=$1", [created.id]);
  const dirSources = await resolveCanvasSources(f.db, proj.id, saved.document, "dir1");
  assert.deepEqual(dirSources, [], "auxiliary targetPort='motion' must not be treated as a model generation source");

  const precheck = await new OriginalBatchPrecheck(f.p).precheckCanvas(f.admin, created.id, {
    expected_revision: saved.revision,
    node_ids: ["g1"],
    stages: ["image"],
  });
  assert.deepEqual(
    precheck.items.map((i) => i.node_id),
    ["img1"],
    "group batch precheck must skip workbench tool nodes (director/timeline)",
  );
  assert.equal(precheck.items[0].status, "ready");
});

test("H3 omni supports global pack images and connected generated video & audio canvas nodes", async (t) => {
  const f = await canvasRunsFixture();
  t.after(f.cleanup);

  const { rows: [vidModel] } = await f.db.query(
    "SELECT m.id, m.connection_id, c.plugin_id, c.plugin_version FROM models m JOIN connections c ON c.id=m.connection_id WHERE m.catalog_id='MiniMax H3' LIMIT 1",
  );
  const { rows: [audModel] } = await f.db.query(
    "SELECT m.id, m.connection_id, c.plugin_id, c.plugin_version FROM models m JOIN connections c ON c.id=m.connection_id WHERE m.kind='audio' LIMIT 1",
  );

  // Create generated video (30fps, 4s, original_kind='video') and generated audio (3s, original_kind='audio')
  const mp4 = makeMp4Bytes({ fps: 30, seconds: 4, width: 640, height: 360, audio: true });
  const wav = makeWavBytes(3);
  const vAssetId = randomUUID(), vPub = vAssetId.replaceAll("-", "");
  const aAssetId = randomUUID(), aPub = aAssetId.replaceAll("-", "");
  await f.p.storage.put(`gen-v-${vAssetId}`, mp4, "video/mp4");
  await f.p.storage.put(`gen-a-${aAssetId}`, wav, "audio/wav");
  await f.db.query(
    `INSERT INTO assets(id, public_id, workspace_id, owner_id, object_key, mime, size, state, original_kind, metadata)
     VALUES ($1, $2, $3, $4, $5, 'video/mp4', $6, 'ready', 'video', '{"mime":"video/mp4","width":640,"height":360,"duration":4}'::jsonb),
            ($7, $8, $3, $4, $9, 'audio/wav', $10, 'ready', 'audio', '{"mime":"audio/wav","duration":3}'::jsonb)`,
    [vAssetId, vPub, f.workspace.id, f.admin.id, `gen-v-${vAssetId}`, mp4.length, aAssetId, aPub, `gen-a-${aAssetId}`, wav.length],
  );
  const vJobId = randomUUID(), aJobId = randomUUID();
  const { rows: [vJob] } = await f.db.query(
    `INSERT INTO jobs(id, workspace_id, owner_id, model_id, connection_id, plugin_id, plugin_version, config_snapshot, kind, state, catalog_id, provider_model, price, idempotency_key, request_hash, input)
     VALUES ($1, $2, $3, $4, $5, $6, $7, '{}', 'video', 'completed', 'MiniMax H3', 'MiniMax H3', 2, $8, 'h1', '{}'::jsonb) RETURNING public_id`,
    [vJobId, f.workspace.id, f.admin.id, vidModel.id, vidModel.connection_id, vidModel.plugin_id, vidModel.plugin_version, randomUUID()],
  );
  const { rows: [aJob] } = await f.db.query(
    `INSERT INTO jobs(id, workspace_id, owner_id, model_id, connection_id, plugin_id, plugin_version, config_snapshot, kind, state, catalog_id, provider_model, price, idempotency_key, request_hash, input)
     VALUES ($1, $2, $3, $4, $5, $6, $7, '{}', 'audio', 'completed', 'breeze-tts-2', 'breeze-tts-2', 2, $8, 'h2', '{}'::jsonb) RETURNING public_id`,
    [aJobId, f.workspace.id, f.admin.id, audModel.id, audModel.connection_id, audModel.plugin_id, audModel.plugin_version, randomUUID()],
  );
  await f.db.query(
    `INSERT INTO job_assets(job_id, asset_id, role) VALUES ($1, $2, 'output'), ($3, $4, 'output')`,
    [vJobId, vAssetId, aJobId, aAssetId],
  );

  // Also create a global asset pack in another workspace to verify cross-workspace global packMedia in precheck!
  const identity = new OriginalIdentity(f.p);
  const otherTeam = (await identity.createWorkspace(f.admin, { name: "GlobalPackSource", members: [] })) as { id: number };
  const { rows: [otherWs] } = await f.db.query("SELECT id FROM workspaces WHERE public_id=$1", [otherTeam.id]);
  const packImgBytes = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#aa4422" } }).png().toBuffer();
  const packImgId = randomUUID(), packImgPub = packImgId.replaceAll("-", "");
  await f.p.storage.put(`pack-img-${packImgId}`, packImgBytes, "image/png");
  await f.db.query(
    `INSERT INTO assets(id, public_id, workspace_id, owner_id, object_key, mime, size, state, original_kind, metadata)
     VALUES ($1, $2, $3, $4, $5, 'image/png', $6, 'ready', 'ref', '{"width":64,"height":64}'::jsonb)`,
    [packImgId, packImgPub, otherWs.id, f.admin.id, `pack-img-${packImgId}`, packImgBytes.length],
  );
  const globalPack = await new ReferencePacks(f.db).save(
    f.db,
    f.admin,
    otherWs.id,
    {
      name: "全局角色包",
      purpose: "subject",
      description: "角色设定",
      media: [packImgPub],
      expected_revision: null,
      scope: "global",
    },
  );
  const { rows: [packDocRow] } = await f.db.query("SELECT public_id FROM documents WHERE id=$1", [globalPack.id]);
  const packPub = String(packDocRow.public_id);

  const created = await f.canvases.create(f.admin, {}, String(f.workspace.public_id));
  const { rows: [proj] } = await f.db.query("SELECT id FROM documents WHERE public_id=$1", [created.id]);
  await f.db.query(
    `INSERT INTO canvas_job_links(project_id, node, job_id, owner_id, uid, inputs, created)
     VALUES ($1, 'src_v', $2, $4, $5, $7, 1), ($1, 'src_a', $3, $4, $6, $7, 2)`,
    [proj.id, vJobId, aJobId, f.admin.id, randomUUID(), randomUUID(), canvasBytes("{}")],
  );
  const saved = await f.canvases.save(
    f.admin,
    created.id,
    {
      title: "H3生成节点连线",
      expected_revision: created.revision,
      document: {
        nodes: [
          { id: "src_v", type: "video", title: "上游生成视频", x: 0, y: 0, active_job: Number(vJob.public_id), prompt: "v" },
          { id: "src_a", type: "audio", title: "上游生成音频", x: 0, y: 240, active_job: Number(aJob.public_id), prompt: "a" },
          {
            id: "h3_target",
            type: "video",
            title: "H3合成镜头",
            x: 420,
            y: 80,
            generation_mode: "omni_ref",
            prompt: "合并 <Video 1> 与 <Audio 1>",
            asset_packs: [{ id: packPub, revision: 1 }],
            params: {
              model: "MiniMax H3",
              quality: 480,
              seconds: 5,
              ratio: "16:9",
              h3: { mode: "reference", first_frame: null, last_frame: null, video_audio: [vPub] },
              h3_refs: [],
            },
          },
        ],
        edges: [
          { id: "ev", source: "src_v", target: "h3_target" },
          { id: "ea", source: "src_a", target: "h3_target" },
        ],
      },
    },
  );

  const precheck = await new OriginalBatchPrecheck(f.p).precheckCanvas(f.admin, created.id, {
    expected_revision: saved.revision,
    node_ids: ["h3_target"],
    stages: ["video"],
  });
  assert.equal(precheck.items[0]?.status, "ready", JSON.stringify(precheck.items[0]));

  const est = await new OriginalEstimates(f.p).read(
    f.admin,
    {
      kind: "video",
      model: "MiniMax H3",
      quality: 480,
      seconds: 5,
      ratio: "16:9",
      refs: [vPub, aPub],
      h3: { mode: "reference", video_audio: [vPub] },
    },
    String(f.workspace.public_id),
  );
  assert.ok(est.duration);

  const { rows: [pol] } = await f.db.query("SELECT price_revision FROM studio_policy");
  const sub = await f.runs.candidates(f.admin, created.id, "h3_target", {
    uid: randomUUID(),
    expected_revision: saved.revision,
    price_revision: Number(pol.price_revision),
    count: 1,
    expected_refs: [vPub, aPub, packImgPub],
  });
  assert.equal(sub.ids.length, 1);
  const { rows: [submittedJob] } = await f.db.query(
    "SELECT id, original_view, input FROM jobs WHERE public_id=$1",
    [sub.ids[0]],
  );
  const { rows: [linkRow] } = await f.db.query(
    "SELECT inputs FROM canvas_job_links WHERE job_id=$1",
    [submittedJob.id],
  );
  const linkInputs = JSON.parse(canvasText(linkRow.inputs));
  assert.ok(linkInputs.refs.includes(vPub));
  assert.ok(linkInputs.refs.includes(aPub));
  const preparedFiles = submittedJob.input.params.h3_inputs.files;
  assert.equal(preparedFiles.find((x: any) => x.kind === "video")?.fps, 24);
  assert.equal(preparedFiles.find((x: any) => x.kind === "audio")?.suffix, "wav");

  // Execution-layer claim + reference fetch must succeed for cross-workspace global-pack asset
  const { rows: [gpuConn] } = await f.db.query(
    `SELECT c.id, COALESCE(v.manifest->'originalSubmission'->>'version' IN ('3','4'), false) AS portable
       FROM connections c JOIN plugin_versions v ON (v.id,v.version)=(c.plugin_id,c.plugin_version)
      WHERE c.plugin_id='gpu' AND c.enabled=true LIMIT 1`,
  );
  const nodes = new OriginalNodes(f.p);
  const pairing = await nodes.pair(f.admin, {
    name: "global-pack-h3-worker",
    models: ["MiniMax H3"],
  });
  const workerToken = randomUUID() + randomUUID();
  await nodes.enroll({
    code: pairing.command.split(" ").at(-1)!,
    secret: workerToken,
  });
  const paired = new OriginalPairedAgent(f.p, "gpu", Boolean(gpuConn.portable));
  const cred = { authorization: `Bearer ${workerToken}`, ticket: "", lane: "" };
  await paired.heartbeat(cred, {
    stage: "ready",
    detail: "",
    ticket: "",
    can_accept: true,
    hardware: "gpu",
    workflow: "h3-v6-native-inputs-turbo4",
    runtime_id: "t1",
    ready_models: ["MiniMax H3"],
    video_steps: [4, 20],
  } as any);
  const claimed = (await paired.claim(cred)).job!;
  assert.equal(claimed.id, sub.ids[0]);
  const fetchedGlobalRef = await paired.reference(
    { ...cred, ticket: String(claimed.ticket) },
    sub.ids[0],
    packImgPub,
  );
  assert.equal(fetchedGlobalRef.public_id, packImgPub);

  // /studio estimate & re-generate ("再次生成") with global-pack image in refs and asset_packs=[]
  const reEst = await new OriginalEstimates(f.p).read(
    f.admin,
    {
      kind: "video",
      model: "MiniMax H3",
      quality: 480,
      seconds: 5,
      ratio: "16:9",
      refs: [vPub, aPub, packImgPub],
      h3: { mode: "reference", video_audio: [vPub] },
    },
    String(f.workspace.public_id),
  );
  assert.ok(reEst.duration);
  const gen = new OriginalGeneration(f.p);
  const reSubUid = randomUUID();
  const reSub = await gen.submit(
    f.admin,
    {
      uid: reSubUid,
      kind: "video",
      model: "MiniMax H3",
      prompt: "regenerate global pack shot",
      ratio: "16:9",
      quality: 480,
      seconds: 5,
      seed: null,
      parent: null,
      refs: [vPub, aPub, packImgPub],
      asset_packs: [],
      provided: ["seconds"],
      price_revision: Number(pol.price_revision),
      h3: { mode: "reference", first_frame: null, last_frame: null, video_audio: [vPub], fast: false },
    },
    String(f.workspace.public_id),
  );
  assert.ok(reSub.id > 0);

  // Idempotent uid replay after deleting a 30fps H3 ref_video upload must return the existing job
  const fps30Bytes = makeMp4Bytes({ fps: 30, seconds: 2.5, audio: true });
  const fps30Asset = await f.p.upload(f.admin, f.workspace.id, fps30Bytes, "video/mp4");
  await f.db.query("UPDATE assets SET original_kind='ref_video' WHERE id=$1", [fps30Asset.id]);
  const { rows: [fps30Row] } = await f.db.query("SELECT public_id FROM assets WHERE id=$1", [fps30Asset.id]);
  await f.db.query(
    "INSERT INTO asset_reference_media(asset_id, seconds, fps, has_audio, name) VALUES ($1, 2.5, 30, true, '30fps.mp4') ON CONFLICT (asset_id) DO UPDATE SET fps=30, seconds=2.5, has_audio=true",
    [fps30Asset.id],
  );
  const replayUid = randomUUID();
  const replayDraft = {
    uid: replayUid,
    kind: "video" as const,
    model: "MiniMax H3",
    prompt: "30fps replay test",
    ratio: "16:9" as const,
    quality: 480 as const,
    seconds: 5,
    seed: null,
    parent: null,
    refs: [String(fps30Row.public_id)],
    asset_packs: [],
    provided: ["seconds"],
    price_revision: Number(pol.price_revision),
    h3: { mode: "reference" as const, first_frame: null, last_frame: null, video_audio: [], fast: false },
  };
  const first30 = await gen.submit(f.admin, replayDraft, String(f.workspace.public_id));
  await new OriginalMedia(f.p).remove(f.admin, String(fps30Row.public_id), String(f.workspace.public_id));
  const replayed30 = await gen.submit(f.admin, replayDraft, String(f.workspace.public_id));
  assert.equal(replayed30.id, first30.id);
});

test("surrogate-safe code-point truncation, update_edge port clearing, layerSize cap, and OpenAPI session routes", async (t) => {
  const emojiTitle = "A".repeat(79) + "🎬";
  const emojiText = "B".repeat(11999) + "🎬";
  const emojiNarration = "C".repeat(299) + "🎬";
  const applied = applyCanvasProposalOps(
    {
      nodes: [],
      edges: [],
    } as any,
    [
      {
        op: "add_node",
        temp_id: "t1",
        type: "video",
        title: emojiTitle,
        text: emojiText,
        prompt: emojiText,
        narration_text: emojiNarration,
        x: 0,
        y: 0,
      },
      { op: "add_node", temp_id: "t2", type: "video", title: "B", x: 300, y: 0 },
      { op: "add_edge", source: "t1", target: "t2" },
    ],
  );
  const n1 = applied.document.nodes[0];
  assert.doesNotThrow(() => canvasBytes(JSON.stringify(applied.document)), "must not leave lone surrogates");
  assert.equal([...n1.title].length, 80);

  const edgeId = applied.document.edges[0].id;
  assert.throws(() => applyCanvasProposalOps(applied.document, [{ op: "update_edge", id: edgeId, patch: [] }]), {
    status: 400,
  });
  const cleared = applyCanvasProposalOps(applied.document, [
    { op: "update_edge", id: edgeId, patch: { targetPort: null, sourcePort: "" } },
  ]);
  assert.equal("targetPort" in cleared.document.edges[0], false);
  assert.equal("sourcePort" in cleared.document.edges[0], false);

  assert.equal(validWorkbench({ kind: "layers", ratio: "16:9", items: [], layerSize: { width: 100000, height: 100000, useOriginal: false } }, "image"), false);
  assert.equal(validWorkbench({ kind: "layers", ratio: "16:9", items: [], layerSize: { width: 4000, height: 8000, useOriginal: false } }, "image"), true);
  assert.equal(/[\uD800-\uDFFF]/.test(truncateCanvasLabel("X".repeat(79) + "\uD83D", 80)), false);

  const templates = SESSION_ONLY_OPENAPI_ROUTES.map((r) => r.template);
  assert.equal(templates.includes("/api/canvases/:key/proposals/:pid/apply"), true);
  assert.equal(templates.includes("/api/canvases/:key/proposals/:pid/reject"), true);
  assert.equal(templates.includes("/api/canvases/:key/changes"), true);
  assert.equal(templates.includes("/api/assets/:key/clip"), true);
  assert.equal(templates.includes("/api/chats/:cid/video-retry"), false);

  // OpenAI Responses sandbox returning >8 parallel tool calls must not throw ZodError in sandbox-chat
  const compatManifest = manifestSchema.parse(
    JSON.parse(await readFile("plugins/compatible-chat/compatible-chat.fmplugin.json", "utf8")).manifest,
  );
  const tenCalls = Array.from({ length: 10 }, (_, idx) => ({
    type: "function_call",
    call_id: `call_${idx}`,
    name: "fm_read_canvas_graph",
    arguments: "{}",
  }));
  const sseBody = `data: ${JSON.stringify({
    type: "response.completed",
    response: { id: "resp_10", status: "completed", output: tenCalls, usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } },
  })}\n\n`;
  const chatPlugin = await sandboxChat(compatManifest, async () => ({
    status: 200,
    headers: { "content-type": "text/event-stream" },
    body: (async function* () {
      yield Buffer.from(sseBody);
    })(),
    close() {},
  }));
  const chunks: unknown[] = [];
  for await (const ch of chatPlugin.chatStream!({
    model: "gpt-6.2-sol",
    config: { provider: "openai", apiKey: "sk-test" },
    messages: [{ role: "user", content: "read all" }],
    tools: [
      {
        type: "function",
        function: {
          name: "fm_read_canvas_graph",
          description: "read graph",
          parameters: { type: "object", properties: {}, additionalProperties: false },
        },
      },
    ],
    signal: new AbortController().signal,
  })) {
    chunks.push(ch);
  }
  const toolChunk = chunks.find((c: any) => c.toolCalls) as any;
  assert.equal(toolChunk?.toolCalls?.length, 10);
  const acc = new ChatToolCalls();
  acc.append(toolChunk.toolCalls);
  const toolMap = new Map([
    [
      "fm_read_canvas_graph",
      {
        declaration: { parameters: { type: "object", properties: {}, additionalProperties: false } },
      } as any,
    ],
  ]);
  assert.throws(() => acc.prepare(toolMap, new Set()), /对话工具调用数量无效或超出限制/);
});

test("migration 063->065 upgrades legacy video action cards, supports multi-attempt retryCanvasVideo, enforces assistant=false 403 and new route token scopes", async (t) => {
  const leg = await databaseFixture("063_canvas_director_batch_basis.sql");
  t.after(leg.cleanup);
  await migrate(leg.db);
  const cols = (
    await leg.db.query(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = current_schema()
         AND ((table_name='canvas_job_links' AND column_name='fallback_media_id')
          OR (table_name='canvas_batch_runs' AND column_name='assistant_retry_uid'))`,
    )
  ).rows;
  assert.equal(cols.length, 2, "064 and 065 columns must exist after migrating from 063");

  const f = await canvasRunsFixture();
  t.after(f.cleanup);
  const chats = new OriginalChats(f.p);
  const runs = new OriginalCanvasRuns(f.p);

  const canvasId = await f.project(
    [
      { id: "v1", type: "video", title: "重试镜头", x: 0, y: 0, prompt: "rainy neon street" },
      { id: "tl_wb", type: "video", title: "时间线", x: 300, y: 0, workbench: { kind: "timeline", ratio: "16:9", items: [] } },
    ],
    [],
    String(f.workspace.public_id),
    f.admin,
  );
  const { rows: [proj] } = await f.db.query("SELECT id FROM documents WHERE public_id=$1", [canvasId]);
  const conv = await chats.create(f.admin, {}, String(f.workspace.public_id));
  const { rows: [convRow] } = await f.db.query("SELECT id FROM chat_conversations WHERE public_id=$1", [conv.conversation.id]);
  const userMsgId = randomUUID(), asstMsgId = randomUUID(), turnId = randomUUID(), lease = randomUUID();
  const initialUid = randomUUID();
  const legacyContext = JSON.stringify({
    canvas_actions: [
      {
        project: canvasId,
        call: "call_1",
        signature: "sig_1",
        revision: 2,
        video: { uid: initialUid, node: "v1", title: "重试镜头", owner: Number(f.admin.public_id) },
      },
    ],
  });
  const nowSec = Date.now() / 1000;
  await f.db.query(
    `INSERT INTO chat_messages(id, public_id, conversation_id, role, state, content, created, context)
     VALUES ($1, 101, $3, 'user', 'complete', $4, $7, $8),
            ($2, 102, $3, 'assistant', 'complete', $5, $7, $6)`,
    [
      userMsgId,
      asstMsgId,
      convRow.id,
      canvasBytes("生成视频"),
      canvasBytes("已准备"),
      legacyContext,
      nowSec,
      JSON.stringify({ project: canvasId, canvas_assistant: false, expected_revision: 2 }),
    ],
  );
  const { rows: [chatConn] } = await f.db.query("SELECT id, plugin_id, plugin_version FROM connections LIMIT 1");
  await f.db.query(
    `INSERT INTO chat_turns(id, uid, conversation_id, owner_id, user_message, assistant_message, model, state, created, updated, lease_token, lease_until, connection_id, plugin_id, plugin_version, config_snapshot)
     VALUES ($1, $2, $3, $4, $5, $6, 'gpt-4.1', 'running', $7, $7, $8, $9, $10, $11, $12, '{}')`,
    [turnId, randomUUID(), convRow.id, f.admin.id, userMsgId, asstMsgId, nowSec, lease, nowSec + 300, chatConn.id, chatConn.plugin_id, chatConn.plugin_version],
  );

  // Assistant=false write tool call must return 403
  const chatExec = new ChatExecution(chats);
  const forbiddenWrite = JSON.parse(
    await runCanvasChatTool(
      chatExec,
      turnId,
      lease,
      {
        name: "fm_edit_canvas",
        description: "",
        parameters: {},
        source: "builtin",
        builtin: "edit_canvas",
        boundProject: canvasId,
      } as any,
      "c_write",
      { base_revision: 2, operations_json: JSON.stringify([{ op: "set_canvas", title: "x" }]) },
      new AbortController().signal,
    ),
  );
  assert.equal(forbiddenWrite.ok, false);
  assert.equal(forbiddenWrite.status, 403);

  // Assistant=true fm_generate_canvas_video on a timeline workbench node must fail with 400
  await f.db.query(
    "UPDATE chat_messages SET context = jsonb_set(context::jsonb, '{canvas_assistant}', 'true'::jsonb)::text WHERE id = $1",
    [userMsgId],
  );
  const timelineRejected = JSON.parse(
    await runCanvasChatTool(
      chatExec,
      turnId,
      lease,
      {
        name: "fm_generate_canvas_video",
        description: "",
        parameters: {},
        source: "builtin",
        builtin: "generate_canvas_video",
        boundProject: canvasId,
      } as any,
      "c_tl",
      { base_revision: 2, node_id: "tl_wb" },
      new AbortController().signal,
    ),
  );
  assert.equal(timelineRejected.ok, false);
  assert.equal(timelineRejected.status, 400);

  await f.db.query("UPDATE chat_turns SET state='complete' WHERE id=$1", [turnId]);

  // Legacy card (no `attempts` field) + two consecutive skipped batch runs -> two consecutive retryCanvasVideo rotations!
  const skipped = { submitted: [], skipped: [{ node: "v1", stage: "video", reason: "版本变化" }], total_credits: 0, exact_total_credits: "0" };
  await f.db.query(
    `INSERT INTO canvas_batch_runs(owner_id, project_id, uid, request_hash, status, expected_revision, response)
     VALUES ($1, $2, $3, $4, 'completed', 2, $5::jsonb)`,
    [f.admin.id, proj.id, initialUid, canvasBatchRequestHash({ node_ids: ["v1"], stages: ["video"] }), JSON.stringify(skipped)],
  );
  const r1 = await chats.retryCanvasVideo(f.admin, conv.conversation.id, {
    uid: initialUid,
    message: 102,
    call: "call_1",
    node: "v1",
  });
  const attempt1 = JSON.parse(r1.messages.find((m: any) => m.id === 102)!.context).canvas_actions[0].video.uid;
  assert.notEqual(attempt1, initialUid);

  await f.db.query(
    `INSERT INTO canvas_batch_runs(owner_id, project_id, uid, request_hash, status, expected_revision, response)
     VALUES ($1, $2, $3, $4, 'completed', 2, $5::jsonb)`,
    [f.admin.id, proj.id, attempt1, canvasBatchRequestHash({ node_ids: ["v1"], stages: ["video"] }), JSON.stringify(skipped)],
  );
  const r2 = await chats.retryCanvasVideo(f.admin, conv.conversation.id, {
    uid: attempt1,
    message: 102,
    call: "call_1",
    node: "v1",
  });
  const attempt2 = JSON.parse(r2.messages.find((m: any) => m.id === 102)!.context).canvas_actions[0].video.uid;
  assert.notEqual(attempt2, attempt1);
  assert.equal((await runs.list(f.admin, canvasId)).runs.length, 0);

  // Token scope & browser-session-only checks on new PR #233 routes
  const app = await createOriginalApp(f.p);
  const http = await startHttp(app);
  t.after(() => http.close());
  const tokens = new OriginalApiTokens(f.p);
  const canvasOnlyTok = await tokens.create(
    f.admin,
    { name: "canvas-only", scopes: ["canvas:read", "canvas:write"] },
    String(f.workspace.public_id),
  );
  const headers = {
    Authorization: `Bearer ${canvasOnlyTok.token}`,
    "Content-Type": "application/json",
  };
  const splitRes = await fetch(`${http.url}/api/canvases/${canvasId}/nodes/v1/grid-split`, {
    method: "POST",
    headers,
    body: JSON.stringify({ media_id: "0".repeat(32), rows: 2, cols: 2 }),
  });
  assert.equal(splitRes.status, 403, "grid-split must require asset:write in addition to canvas:write");

  for (const [method, path] of [
    ["GET", `/api/canvases/${canvasId}/changes`],
    ["POST", `/api/assets/${randomUUID().replaceAll("-", "")}/clip`],
    ["POST", `/api/chats/${conv.conversation.id}/video-retry`],
  ] as const) {
    const res = await fetch(`${http.url}${path}`, {
      method,
      headers,
      ...(method === "POST" ? { body: "{}" } : {}),
    });
    assert.equal(res.status, 403, `${method} ${path} must reject Bearer API tokens as session-only`);
  }
});

test("canvas H3 generated node media recognition, shared client validation, drawGuidance marker radius, and ClipEditor helpers", async () => {
  const h3Mod: any = await import("../../apps/web/canvas-editor/h3References.js");
  assert.equal(typeof h3Mod.buildCanvasH3Assets, "function", "buildCanvasH3Assets must be exported");
  assert.equal(typeof h3Mod.validateCanvasH3References, "function", "validateCanvasH3References must be exported");

  const mergedAssets = h3Mod.buildCanvasH3Assets(
    [{ id: "img_up", kind: "ref", w: 800, h: 450, size: 1000, created: 1, owner: 1 }],
    [
      { id: "n_vid", type: "video", width: 320, height: 180 },
      { id: "n_aud", type: "audio", width: 280, height: 120 },
    ],
    [
      { id: 10, canvas_node: "n_vid", kind: "video", status: "done", result: "vid_gen", width: 1280, height: 720, seconds: 8 },
      { id: 11, canvas_node: "n_aud", kind: "audio", status: "done", result: "aud_gen", seconds: 4 },
    ],
    [],
  );
  assert.equal(h3Mod.h3MediaType("img_up", mergedAssets), "Picture");
  assert.equal(h3Mod.h3MediaType("vid_gen", mergedAssets), "Video");
  assert.equal(h3Mod.h3MediaType("aud_gen", mergedAssets), "Audio");

  assert.match(
    h3Mod.validateCanvasH3References(
      { mode: "reference", video_audio: [] },
      ["vid_gen"],
      mergedAssets,
      5,
      { min: 0, max: 12, minSeconds: 2, maxSeconds: 15, counts: { image: 9, video: 3, audio: 3 } },
    ),
    /生成时长不能短于参考视频/,
  );
  const silentVideoAssets = [
    ...mergedAssets,
    { id: "vid_silent", kind: "ref_video", w: 640, h: 360, seconds: 4, fps: 24, has_audio: false, size: 100, created: 1, owner: 1 },
  ];
  assert.match(
    h3Mod.validateCanvasH3References(
      { mode: "reference", video_audio: ["vid_silent"] },
      ["vid_silent"],
      silentVideoAssets,
      6,
      { min: 0, max: 12, minSeconds: 2, maxSeconds: 15, counts: { image: 9, video: 3, audio: 3 } },
    ),
    /所选视频没有可引用的声音/,
  );

  // drawGuidance non-brush marker radius must stay 0.025 * unit in mask mode (preview=false), not brush weight
  const { drawGuidance } = await import("../../apps/web/canvas-editor/workbench/image-guidance.js");
  const radii: number[] = [];
  const fakeCanvas = {
    width: 1000,
    height: 1000,
    getContext: () => ({
      save() {},
      restore() {},
      beginPath() {},
      arc(_x: number, _y: number, r: number) {
        radii.push(r);
      },
      fill() {},
    }),
  } as unknown as HTMLCanvasElement;
  drawGuidance(fakeCanvas, [{ mode: "标记", path: [{ x: 0.5, y: 0.5 }], weight: 0.3 }], false);
  assert.deepEqual(radii, [25], "mask spot for non-brush marker must use 0.025*unit (25px), not weight*unit (300px)");

  // ClipEditor pure helpers: switching away from 音频分离 or 倒放 must not leak audioOnly or reverse, and 超清 caps size at 3840
  const clipMod = await import("../../apps/web/canvas-editor/workbench/clip-tools.js");
  assert.equal(clipMod.effectiveClipAudioOnly(true, "截取", true), false);
  assert.equal(clipMod.effectiveClipAudioOnly(true, "音频分离", true), true);
  assert.equal(clipMod.effectiveClipAudioOnly(true, "提取人声", false), true);
  assert.equal(clipMod.effectiveClipReverse("截取", true), false);
  assert.equal(clipMod.effectiveClipReverse("倒放", true), true);
  assert.ok(clipMod.clipToolbarTools(true, "超清").includes("超清"));
  assert.deepEqual(clipMod.clipPublishedVideoSize(1920, 1080, "超清", 3), { width: 3840, height: 2160 });

  // PortraitEdit must keep model selector visible even when generation.authorization is truthy
  const portraitSrc = await readFile("apps/web/canvas-editor/workbench/PortraitEdit.tsx", "utf8");
  assert.equal(portraitSrc.includes("!generation.authorization && models.length > 1"), false);
});
