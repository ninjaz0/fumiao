import { readFile } from "node:fs/promises";
import { StudioPackages } from "@fumiao/platform/studio-packages.js";
import { StudioCatalog } from "@fumiao/platform/catalog.js";
import assert from "node:assert/strict";
import { readPose } from "../../apps/web/studio/creative/pose.js";
import { randomUUID } from "node:crypto";
import test from "node:test";
import sharp from "sharp";
import {
  creativeTools,
  type CreativeToolId,
  type ToolDefinition,
} from "@fumiao/web-compat/creative-tools.js";
import { parseCreativeCanvas } from "@fumiao/original-api/creative-tools.js";
import { OriginalModelAccess } from "@fumiao/original-api/model-access.js";
import { ChatExecution } from "@fumiao/original-api/chat-execution.js";
import { ChatRuntime } from "@fumiao/original-api/chat-runtime.js";
import { one } from "@fumiao/platform/db.js";
import { fitCanvasImage } from "@fumiao/platform/media.js";
import { Executor } from "@fumiao/platform/executor.js";
import { animationSheet } from "@fumiao/platform/model-access/creative-animation.js";
import {
  creativeDocument,
  toolUsesFilm,
  type Source,
} from "../../apps/web/studio/creative/tool-draft.js";
import { chatsFixture } from "../helpers/chats.js";

test("动作采样保留时序和关节，可在导演台编辑并拒绝重复或越界帧", () => {
  const frame = { index: 0, x: 0, z: 0, yaw: 0, joints: Array(8).fill(0) };
  const moved = {
    index: 8,
    x: 1.5,
    z: -1,
    yaw: 40,
    joints: [10, -10, -15, -20, 15, 0, 5, 20],
  };
  const result = readPose(JSON.stringify({ frames: [frame, moved] }), 2.5);
  assert.deepEqual(
    result.frames?.map((f) => f.time),
    [0, 2.5],
  );
  assert.deepEqual(result.objects[0].position, [0, 0, 0]);
  assert.deepEqual(result.frames?.[1].actors[0].position, [1.5, 0, -1]);
  assert.equal(result.frames?.[1].actors[0].joints?.leftElbow, -15);
  for (const frames of [
    [],
    [frame, frame],
    [{ ...frame, index: 9 }],
    [{ ...frame, joints: [500] }],
  ])
    assert.throws(() => readPose(JSON.stringify({ frames }), 2.5));
});

const frame: Source = {
  id: "a".repeat(32),
  kind: "image",
  title: "画面",
  w: 640,
  h: 360,
};
const film = { seconds: 5, start: 0, end: 2, ratio: "16:9", x: 0.5, y: 0.5 };

test("官方短片按已受理的设置生成动画，帧序和计费随私有成品保存", async (t) => {
  const f = await chatsFixture();
  t.after(f.cleanup);
  await f.db.query(
    "INSERT INTO studio_plugin_profile(mode) VALUES('compatible') ON CONFLICT DO NOTHING",
  );
  const api = new OriginalModelAccess(f.identity);
  const conn = await api.create(f.admin, {
    base_url: "https://api.openai.com/v1",
    api_key: "synthetic-animation",
  });
  const id = randomUUID();
  const draft = await api.saveDraft(f.admin, id, {
    expected_revision: 0,
    connection_id: conn.id,
    connection_revision: 1,
    upstream_id: "gpt-image-2.6-sunburst",
    purpose: "image",
    price: "1",
  });
  assert.deepEqual(draft.draft.parameters.definitions?.n, {
    type: "range",
    min: 1,
    max: 10,
  });
  const quality = draft.draft.parameters.definitions?.quality;
  assert.ok(quality?.type === "enum" && quality.values.includes("high"));
  await api.publish(f.admin, {
    uid: randomUUID(),
    items: [{ draft_id: id, draft_revision: 1, action: "create" }],
  });
  const project = await f.request("POST", "/api/canvases", {
    ...creativeDocument(
      "video-generate",
      [],
      "一只小船缓缓驶入画面",
      "",
      film.ratio,
      film,
    ),
    uid: randomUUID(),
  });
  assert.equal(project.status, 200);
  const base = "/api/canvases/" + project.body.id;
  const requested = {
    node_ids: ["tool-output"],
    stages: ["image"],
    expected_revision: 1,
  };
  const pre = await f.request("POST", base + "/batch-precheck", requested);
  assert.equal(pre.body.summary.exact_total_credits, "1");
  const submit = {
    ...requested,
    uid: randomUUID(),
    price_revision: pre.body.price_revision,
    expected_total_credits: pre.body.summary.exact_total_credits,
    precheck_token: pre.body.precheck_token,
  };
  const batch = await f.request("POST", base + "/batch-runs", submit);
  assert.equal(batch.status, 200, JSON.stringify(batch.body));
  const job = await one(f.db, "SELECT id,input FROM jobs WHERE public_id=$1", [
    batch.body.submitted[0].job_id,
  ]);
  assert.deepEqual(job.input.canvasAnimation, {
    frames: 16,
    durationMs: 310,
    size: "640x368",
  });
  const raw = Buffer.alloc(16 * 16 * 2 * 3);
  for (let i = 0; i < 16 * 16 * 2; i++) raw[i * 3 + (i < 256 ? 0 : 2)] = 255;
  const gif = await sharp(raw, {
    raw: { width: 16, height: 32, channels: 3, pageHeight: 16 },
  })
    .gif({ delay: [100, 100] })
    .toBuffer();
  assert.equal(await animationSheet(Buffer.from("not an animation")), null);
  let requests = 0;
  const worker = new Executor(f.p, async (_url, init) => {
    const body = JSON.parse(String(init.body));
    assert.equal(body.output_format, "gif");
    assert.equal(body.frame_count, 16);
    assert.equal(body.frame_duration_ms, 310);
    assert.doesNotMatch(body.prompt, /2×2 四格/);
    assert.match(body.prompt, /小船/);
    requests++;
    return {
      status: 200,
      contentType: "application/json",
      body: Buffer.from(
        JSON.stringify({ data: [{ b64_json: gif.toString("base64") }] }),
      ),
    };
  });
  await worker.execute(job.id);
  await worker.execute(job.id);
  assert.equal(requests, 1);
  const run = (await f.request("GET", base + "/runs")).body.runs[0];
  assert.equal(run.animation_frames, 16);
  assert.equal(run.status, "done");
  const asset = await one(
    f.db,
    "SELECT object_key,mime FROM assets WHERE public_id=$1",
    [run.result],
  );
  assert.equal(asset.mime, "image/png");
  const sheet = await sharp(await f.p.storage.read(asset.object_key))
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.deepEqual([sheet.info.width, sheet.info.height], [64, 64]);
  assert.deepEqual([...sheet.data.subarray(0, 3)], [255, 0, 0]);
  assert.deepEqual([...sheet.data.subarray(-3)], [0, 0, 255]);
});
test("目录的 31 种工具构建可保存的画布，分开参考与主体，保留视频原片", () => {
  assert.equal(Object.keys(creativeTools).length, 31);
  for (const id of Object.keys(creativeTools) as CreativeToolId[]) {
    const tool: ToolDefinition = creativeTools[id];
    const slots = tool.slots.map((s, i) => [
      { ...frame, id: (i + 1).toString().repeat(32), kind: s.kinds[0] },
    ]);
    for (const format of tool.motionOption ? ["image", "video"] : ["image"]) {
      const settings = toolUsesFilm(tool, slots[0]?.[0], format)
        ? film
        : undefined;
      const sample =
        slots[0]?.[0].kind === "video" && (settings || id === "describe")
          ? frame
          : undefined;
      const req = creativeDocument(
        id,
        slots,
        "补充要求",
        tool.choice?.options[0] || "",
        "16:9",
        settings,
        sample,
      );
      const result = parseCreativeCanvas({ ...req, uid: randomUUID() });
      assert.equal(result.title, tool.title);
      if (settings)
        assert.equal(
          result.document.nodes.find((n) => n.id === "tool-output")?.type,
          "image",
        );
      if (sample)
        assert.ok(
          result.document.nodes.some(
            (n) => n.id === "source-1-1" && n.type === "video",
          ),
        );
      if (id === "image-remake")
        assert.deepEqual(
          result.document.nodes.at(-1)?.reference_order,
          slots.flat().map((n) => n.id),
        );
    }
  }
});

test("工具创建的正式 API 幂等、隔离工作区，视觉对话按官方冻结线路发送、重试、结算", async (t) => {
  const f = await chatsFixture();
  t.after(f.cleanup);
  await f.db.query(
    "INSERT INTO studio_plugin_profile(mode) VALUES('compatible') ON CONFLICT DO NOTHING",
  );
  const png = await sharp({
    create: { width: 47, height: 23, channels: 3, background: "#c13428" },
  })
    .png()
    .toBuffer();
  const a = await f.p.upload(f.admin, f.workspace.id, png, "image/png");
  const media = await one(f.db, "SELECT public_id FROM assets WHERE id=$1", [
    a.id,
  ]);
  const creation = {
    uid: randomUUID(),
    tool: "describe",
    document: {
      nodes: [
        {
          id: "source-1-1",
          type: "image",
          x: 0,
          y: 0,
          media_id: media.public_id,
          use_media: true,
        },
      ],
    },
  };
  const create = () => f.request("POST", "/api/canvases", creation);
  const [first, second] = await Promise.all([create(), create()]);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(second.body.id, first.body.id);
  assert.equal(
    (await f.request("POST", "/api/canvases", { ...creation, tool: "repaint" }))
      .status,
    409,
  );
  assert.equal(
    (await f.request("POST", "/api/canvases", creation, 1)).status,
    404,
  );
  const canvas = first.body;
  const info = () => f.request("GET", "/api/canvases/" + canvas.id);
  assert.deepEqual((await info()).body.tool_models, { image: [], chat: [] });
  const api = new OriginalModelAccess(f.identity);
  const conn = await api.create(f.admin, {
    base_url: "https://api.openai.com/v1",
    api_key: "synthetic-official-vision",
  });
  const draft = randomUUID();
  await api.saveDraft(f.admin, draft, {
    expected_revision: 0,
    connection_id: conn.id,
    connection_revision: 1,
    upstream_id: "synthetic-vision",
    purpose: "chat",
    chat_prices: { input: "1", output: "2" },
  });
  const {
    items: [{ catalog_id: model }],
  } = await api.publish(f.admin, {
    uid: randomUUID(),
    items: [{ draft_id: draft, draft_revision: 1, action: "create" }],
  });
  assert.deepEqual((await info()).body.tool_models.chat, [model]);
  const context = {
    project: canvas.id,
    node: "",
    canvas_assistant: true,
    selected_node_ids: ["source-1-1"],
    expected_revision: canvas.revision,
  };
  const created = await f.chats.create(f.admin, { model, context });
  const cid = created.conversation.id;
  const text = "观察这张画面，写一份中文提示词。";
  const revision = created.conversation.revision;
  await assert.rejects(
    f.chats.send(f.admin, cid, await f.draft(created, { context })),
    /官方对话线路/,
  );
  const quote = await f.chats.quote(f.admin, { cid, text, model, context });
  const sent = await f.chats.send(f.admin, cid, {
    uid: randomUUID(),
    model,
    text,
    context,
    expected_revision: revision,
    ...quote,
  });
  const turn = await f.turn(sent.conversation.active_turn);
  await f.chats.finish(turn.id, { state: "failed", error: "模拟失败" });
  const failed = await f.chats.get(f.admin, cid);
  const retry = failed.messages.at(-1)!.id;
  await assert.rejects(
    f.chats.send(f.admin, cid, await f.draft(failed, { text: "", retry })),
    /官方对话线路/,
  );
  const q = await f.chats.quote(f.admin, { cid, model, retry, text: "" });
  const again = await f.chats.send(f.admin, cid, {
    uid: randomUUID(),
    model,
    retry,
    text: "",
    expected_revision: failed.conversation.revision,
    ...q,
  });
  const resumed = await f.turn(again.conversation.active_turn);
  let deliveries = 0;
  const runtime = new ChatRuntime(new ChatExecution(f.chats), {
    nativeHttp: async (url, request) => {
      assert.equal(url.href, "https://api.openai.com/v1/chat/completions");
      const message = JSON.parse(String(request.body)).messages.at(-1);
      if (Array.isArray(message.content)) {
        assert.match(message.content[0].text, /中文提示词/);
        assert.match(
          message.content[1].image_url.url,
          /^data:image\/jpeg;base64,/,
        );
        deliveries++;
      }
      return {
        status: 200,
        contentType: "application/json",
        body: Buffer.from(
          JSON.stringify({
            usage: { prompt_tokens: 85, completion_tokens: 8 },
            choices: [
              {
                message: { content: "红色画面的提示词" },
                finish_reason: "stop",
              },
            ],
          }),
        ),
      };
    },
  });
  await runtime.execute(resumed.id);
  await runtime.close();
  assert.equal(deliveries, 1);
  const done = await f.chats.get(f.admin, cid);
  assert.equal(done.messages.at(-1)?.content, "红色画面的提示词");
  assert.ok(!JSON.stringify(done.messages).includes("data:image"));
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
  const translated = await fitCanvasImage(
    png,
    { mime: "image/png" },
    { width: 160, height: 36 },
    true,
  );
  const { width, height } = await sharp(translated.bytes).metadata();
  assert.deepEqual([width, height], [160, 36]);
});

test("50 份多模态参考保留原件，视频模型输入使用视觉拼图", () => {
  const originals: Source[] = Array.from({ length: 49 }, (_, i) => ({
    ...frame,
    id: (i + 1).toString(16).padStart(32, "0"),
    kind: i % 2 ? "video" : "image",
  }));
  const audio: Source = { ...frame, id: "f".repeat(32), kind: "audio" };
  const request = creativeDocument(
    "video-generate",
    [originals, [audio]],
    "组合不同材质的镜头",
    "",
    "16:9",
    film,
    frame,
  );
  const { document } = parseCreativeCanvas({ ...request, uid: randomUUID() });
  assert.equal(document.nodes.length, 52);
  assert.equal(document.edges.length, 1);
  assert.equal(document.edges[0].source, "tool-frames");
  assert.equal(
    document.nodes.find((n) => n.id === "source-2-1")?.media_id,
    audio.id,
  );
});

test("台词驱动数字人使用同工作区官方语音插件，确认音色、积分和幂等回执", async (t) => {
  const f = await chatsFixture();
  t.after(f.cleanup);
  const raw = JSON.parse(
    await readFile(
      "plugins/tts-commercial/tts-commercial.fmplugin.json",
      "utf8",
    ),
  );
  await new StudioPackages(f.p).install(f.admin, raw);
  const pkg = await one(
    f.db,
    "SELECT r.package->>'adapterVersion' AS v FROM studio_packages p JOIN studio_package_releases r USING(id,version) WHERE p.id='tts-commercial'",
  );
  await f.p.createConnection(
    f.admin,
    {
      name: "官方语音",
      pluginId: "tts-commercial",
      version: pkg.v,
      config: { baseUrl: "https://api.openai.com", apiKey: "synthetic-speech" },
    },
    true,
  );
  const installed = await one(
    f.db,
    "SELECT revision FROM studio_packages WHERE id='tts-commercial'",
  );
  await new StudioPackages(f.p).change(
    f.admin,
    "tts-commercial",
    installed.revision,
    "enable",
  );
  const uploaded = await f.p.upload(
    f.admin,
    f.workspace.id,
    await sharp({
      create: { width: 100, height: 100, channels: 3, background: "orange" },
    })
      .png()
      .toBuffer(),
    "image/png",
  );
  const asset = await one(f.db, "SELECT public_id FROM assets WHERE id=$1", [
    uploaded.id,
  ]);
  const request = creativeDocument(
    "avatar",
    [[{ ...frame, id: asset.public_id }], []],
    "固定镜头",
    "",
    "1:1",
    film,
    undefined,
    undefined,
    undefined,
    { text: "这是我的一句台词。", voice: "echo" },
  );
  const reply = await f.request("POST", "/api/canvases", {
    ...request,
    uid: randomUUID(),
  });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  const path = "/api/canvases/" + reply.body.id;
  const p = (await f.request("GET", path)).body;
  assert.ok(p.tool_models.speech.includes("tts-1"));
  const price = (await new StudioCatalog(f.db).prices(f.db)).revision;
  const body = {
    uid: randomUUID(),
    line_id: "speech",
    expected_revision: p.revision,
    price_revision: price,
  };
  const url = path + "/nodes/tool-speaker/dialogue";
  const run = await f.request("POST", url, body);
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.deepEqual((await f.request("POST", url, body)).body, run.body);
  const jobs = (
    await f.db.query("SELECT input,price FROM jobs WHERE catalog_id='tts-1'")
  ).rows;
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].input.params.voice, "echo");
  assert.equal(Number(jobs[0].price), 2);
});
