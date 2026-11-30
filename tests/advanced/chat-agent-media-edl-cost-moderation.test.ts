import { OriginalCanvasRuns } from "@fumiao/original-api/canvas-runs.js";
import { OriginalBatchPrecheck, canvasBatchRequestHash } from "@fumiao/original-api/batch-precheck.js";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import sharp from "sharp";
import {
  ProviderError,
  type ChatChunk,
  type ChatRequest,
  type ProviderPlugin,
} from "@fumiao/plugin-sdk/index.js";
import { evaluateFormConstraints } from "@fumiao/plugin-sdk/model-form.js";
import { packageFile } from "@fumiao/plugin-sdk/package-file.js";
import { Executor } from "@fumiao/platform/executor.js";
import { loadProgram } from "@fumiao/platform/plugin-program.js";
import { StudioPackages } from "@fumiao/platform/studio-packages.js";
import { OriginalObservability } from "@fumiao/original-api/admin-observability.js";
import { OriginalBudgets } from "@fumiao/original-api/budgets-api.js";
import { ChatExecution } from "@fumiao/original-api/chat-execution.js";
import { ChatRuntime } from "@fumiao/original-api/chat-runtime.js";
import { OriginalChats } from "@fumiao/original-api/chats.js";

import { OriginalSkills } from "@fumiao/original-api/skills.js";
import { OriginalStoryboardExports } from "@fumiao/original-api/storyboard-exports.js";
import { canvasRunsFixture } from "../helpers/canvas-runs.js";

function generateValidMp4Bytes(color = "#225599", secs = 0.8): Buffer {
  const dir = mkdtempSync(join(tmpdir(), "fm-d-mp4-"));
  try {
    const out = join(dir, "clip.mp4");
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-f",
        "lavfi",
        "-i",
        `color=c=${color}:s=320x180:d=${secs}:r=30`,
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        out,
      ],
      { stdio: "ignore" },
    );
    return readFileSync(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function generateValidWavBytes(secs = 0.6): Buffer {
  const dir = mkdtempSync(join(tmpdir(), "fm-d-wav-"));
  try {
    const out = join(dir, "voice.wav");
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-f",
        "lavfi",
        "-i",
        `sine=frequency=440:duration=${secs}`,
        "-ac",
        "1",
        "-ar",
        "24000",
        out,
      ],
      { stdio: "ignore" },
    );
    return readFileSync(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function listZipEntries(buf: Buffer): Map<string, Buffer> {
  // Parse ZIP local file headers cleanly (STORE / DEFLATE inspection via python3 zipfile)
  const dir = mkdtempSync(join(tmpdir(), "fm-d-zip-"));
  try {
    const zpath = join(dir, "bundle.zip");
    writeFileSync(zpath, buf);
    const out = execFileSync(
      "python3",
      [
        "-c",
        `import json, base64, sys, zipfile
res = {}
with zipfile.ZipFile(sys.argv[1], "r") as z:
    for info in z.infolist():
        res[info.filename] = base64.b64encode(z.read(info.filename)).decode("ascii")
print(json.dumps(res))`,
        zpath,
      ],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    const parsed = JSON.parse(out) as Record<string, string>;
    const map = new Map<string, Buffer>();
    for (const [k, v] of Object.entries(parsed)) {
      map.set(k, Buffer.from(v, "base64"));
    }
    return map;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("#13 F018/F017: canvas assistant retries inherit committed edits and one video receipt", async (t) => {
  const f = await canvasRunsFixture();
  t.after(() => f.cleanup());

  const wsPublicId = String(f.workspace.public_id);
  const skills = new OriginalSkills(f.p);

  const chats = new OriginalChats(f.p);
  const chatExec = new ChatExecution(chats);
  const chatRuntime = new ChatRuntime(chatExec);
  t.after(() => chatRuntime.close());

  // 1. Seed a workspace SKILL.md skill
  await skills.create(
    f.admin,
    {
      name: "悬疑分镜镜头法则",
      slug: "suspense-framing",
      description: "悬疑短剧分镜构图规范",
      raw_md:
        "---\nname: 悬疑分镜镜头法则\n---\n所有雨夜镜头必须使用低角度推镜并附带旁白钩子。",
      enabled: true,
    },
    wsPublicId,
  );

  // 2. Create a canvas with a text node
  const canvasId = await f.project(
    [
      {
        id: "txt1",
        type: "text",
        title: "剧本梗概",
        x: 40,
        y: 60,
        width: 300,
        height: 180,
        text: "雨夜侦探林墨在废弃码头发现一只发光怀表。",
        params: {},
      },
    ],
    [],
    wsPublicId,
    f.admin,
  );
  const initialCanvas = await f.canvases.get(f.admin, canvasId);
  assert.equal(initialCanvas.revision, 2);

  // 3. Register a mock tool-capable chat plugin verifying skills injection + driving built-in canvas Agent tools
  const seenRequests: ChatRequest[] = [];
  let round = 0;
  let staleToolResult: Record<string, unknown> | null = null;
  let validToolResult: Record<string, unknown> | null = null;
  let replayedEdit: unknown;
  let continuedEdit: unknown;
  let repeatedVideo: unknown;
  let unrelatedEdit: unknown;
  const initialEdit = {
    base_revision: initialCanvas.revision,
    operations_json: JSON.stringify([
      {
        op: "add_node",
        temp_id: "shot_rain",
        type: "video",
        title: "雨夜码头低角度推镜",
        x: 420,
        y: 60,
        prompt: "low angle push-in shot on glowing pocket watch at rainy pier",
        narration_text: "那块怀表，竟然还在逆时针走动。",
      },
      { op: "add_edge", source: "txt1", target: "shot_rain" },
    ]),
  };
  const toolCall = (name: string, id: string, args: object): ChatChunk => ({
    text: "",
    toolCalls: [{
      index: 0,
      id,
      type: "function",
      function: { name, arguments: JSON.stringify(args) },
    }],
    reason: "tool_calls",
  });

  const mockAgentChatPlugin: ProviderPlugin = {
    manifest: {
      id: "mock-canvas-agent-chat",
      label: "Mock Canvas Agent Chat",
      version: "1.0.0",
      contractVersion: 1,
      mode: "request",
      configSchema: { type: "object", properties: {} },
      models: [
        {
          id: "mock-agent-llm",
          label: "Mock Agent LLM",
          kind: "chat",
          inputSchema: { type: "object", properties: {} },
        },
      ],
      chat: {
        version: 1,
        providers: [
          {
            id: "mock-agent",
            label: "Mock Agent",
            models: ["mock-agent-llm"],
            defaultConfig: {},
          },
        ],
      },
    },
    health: async () => true,
    submit: async () => ({ state: "failed", error: "chat only" }),
    chatProvider: () => "mock-agent",
    chatConfigured: () => true,
    chatConfigure: (cfg) => cfg,
    chatTitle: async () => "雨夜分镜提案",
    chatProbe: async () => {},
    async *chatStream(req: ChatRequest): AsyncGenerator<ChatChunk> {
      seenRequests.push(req);
      round++;
      if (round === 1) {
        // Call built-in fm_read_canvas_graph first
        yield {
          text: "",
          toolCalls: [
            {
              index: 0,
              id: "call_read_1",
              type: "function",
              function: { name: "fm_read_canvas_graph", arguments: "{}" },
            },
          ],
          reason: "tool_calls",
        };
        return;
      }
      if (round === 2) {
        // Attempt stale base_revision=1 (must be rejected with 409!)
        yield {
          text: "",
          toolCalls: [
            {
              index: 0,
              id: "call_stale_2",
              type: "function",
              function: {
                name: "fm_edit_canvas",
                arguments: JSON.stringify({
                  base_revision: 1,
                  operations_json: JSON.stringify([
                    {
                      op: "add_node",
                      temp_id: "stale_vid",
                      type: "video",
                      title: "过时镜头",
                      x: 420,
                      y: 60,
                      prompt: "rainy harbor",
                    },
                  ]),
                }),
              },
            },
          ],
          reason: "tool_calls",
        };
        return;
      }
      if (round === 3) {
        const lastToolMsg = req.messages.filter((m) => m.role === "tool").pop();
        staleToolResult = JSON.parse(String(lastToolMsg?.content || "{}"));
        yield toolCall("fm_edit_canvas", "call_valid_3", initialEdit);
        return;
      }
      const lastToolMsg = req.messages.filter((m) => m.role === "tool").pop();
      if (round === 4) {
        const edit = JSON.parse(String(lastToolMsg?.content));
        validToolResult = edit;
        yield { text:"", toolCalls:[{index:0,id:"render",type:"function",function:{
          name:"fm_generate_canvas_video", arguments:JSON.stringify({base_revision:edit.revision,node_id:edit.nodes.shot_rain}),
        }}], reason:"tool_calls" };
        return;
      }
      if (round === 5) throw new Error("模拟提供方中断");
      if (round === 6) {
        yield toolCall("fm_edit_canvas", "replay", initialEdit);
        return;
      }
      if (round === 7) {
        const result = JSON.parse(String(lastToolMsg?.content));
        replayedEdit = result;
        if (!result.ok) {
          yield { text: "无法恢复已提交的操作。", reason: "stop" };
          return;
        }
        yield toolCall("fm_edit_canvas", "call_valid_3", {
          base_revision: result.revision,
          operations_json: JSON.stringify([{
            op: "update_node",
            id: result.nodes.shot_rain,
            patch: { title: "补充取景的雨夜镜头" },
          }]),
        });
        return;
      }
      if (round === 8) {
        const result = JSON.parse(String(lastToolMsg?.content));
        continuedEdit = result;
        const { nodes } = replayedEdit as { nodes: Record<string, string> };
        yield toolCall("fm_generate_canvas_video", "render", {
          base_revision: result.revision,
          node_id: nodes.shot_rain,
        });
        return;
      }
      if (round === 9) {
        repeatedVideo = JSON.parse(String(lastToolMsg?.content));
        const before = await f.canvases.get(f.admin, canvasId);
        const remote = await f.canvases.save(f.admin, canvasId, {
          expected_revision: before.revision,
          title: "协作者更新标题",
          document: before.document,
        });
        yield toolCall("fm_edit_canvas", "remote", {
          base_revision: remote.revision,
          operations_json: JSON.stringify([{ op: "set_canvas", title: "覆盖协作者" }]),
        });
        return;
      }
      unrelatedEdit = JSON.parse(String(lastToolMsg?.content));
      yield {
        text: "已更新雨夜镜头，可在此生成视频。",
        reason: "stop",
      };
    },
  };

  f.p.registry.registerBuiltin(mockAgentChatPlugin);
  await f.p.db.query(
    `INSERT INTO plugin_versions(id, version, manifest) VALUES ('mock-canvas-agent-chat', '1.0.0', $1::jsonb)`,
    [JSON.stringify(mockAgentChatPlugin.manifest)],
  );
  await f.p.db.query(
    `INSERT INTO studio_catalog(id, plugin_id, plugin_version, descriptor, runtime, position, price_position, hidden)
     VALUES ('mock-agent-llm', 'mock-canvas-agent-chat', '1.0.0', '{"kind":"chat","label":"Mock Agent LLM","provider":"mock-agent"}'::jsonb, '{}'::jsonb, 10, 100, FALSE)`,
  );
  await f.p.db.query(
    `INSERT INTO studio_prices(key, model_id, tier, label, position, matcher, amount)
     VALUES ('mock-agent-llm|reply', 'mock-agent-llm', 'reply', '对话', 100, '{"type":"object"}'::jsonb, 0)`,
  );
  await f.p.db.query(
    `UPDATE studio_policy SET flags = flags || '{"mock-agent-llm":true}'::jsonb WHERE singleton`,
  );
  const chatConnId = randomUUID();
  await f.p.db.query(
    `INSERT INTO connections(id, name, plugin_id, plugin_version, config, enabled)
     VALUES ($1, 'Mock Agent Chat', 'mock-canvas-agent-chat', '1.0.0', $2, TRUE)`,
    [chatConnId, f.p.vault.seal({})],
  );
  await f.p.db.query(
    `INSERT INTO models(id, connection_id, catalog_id, provider_model, label, kind, schema, enabled)
     VALUES ($1, $2, 'mock-agent-llm', 'mock-agent-llm', 'Mock Agent LLM', 'chat', '{"type":"object"}'::jsonb, TRUE)`,
    [randomUUID(), chatConnId],
  );

  // 4. Create canvas-bound conversation & send message -> execute ChatRuntime
  const conv = await chats.create(f.admin, { model: "mock-agent-llm" }, wsPublicId);
  const policyRow = (await f.p.db.query("SELECT price_revision FROM studio_policy WHERE singleton")).rows[0];
  const sent = await chats.send(f.admin, conv.conversation.id, {
    uid: randomUUID(),
    model: "mock-agent-llm",
    text: "请根据当前画布梗概和工作区技能包，帮我提案一个雨夜镜头",
    expected_revision: conv.conversation.revision,
    price_revision: Number(policyRow.price_revision),
    context: {
      project: canvasId,
      node: "txt1",
      expected_revision: initialCanvas.revision,
      writeback: false,
      canvas_assistant: true,
      selected_node_ids: ["txt1", "no-longer-on-the-canvas"],
    },
  });
  const turnRow = (
    await f.p.db.query(
      `SELECT t.id FROM chat_turns t
       JOIN chat_conversations c ON c.id = t.conversation_id
       WHERE c.public_id = $1
       ORDER BY t.created DESC LIMIT 1`,
      [conv.conversation.id],
    )
  ).rows[0];
  assert.ok(sent && turnRow?.id);
  await chatRuntime.execute(turnRow.id);

  // 5. Verify workspace skill was injected into system context AND built-in tools were provided!
  assert.ok(seenRequests.length === 5, `Expected 5 rounds, got ${seenRequests.length}`);
  const sysText = seenRequests[0].messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n");
  assert.ok(sysText.includes("悬疑分镜镜头法则"), "Workspace SKILL.md must be injected into Agent chat context");
  assert.ok(sysText.includes("低角度推镜"));
  const userMessage = seenRequests[0].messages.find((m) => m.role === "user")!;
  assert.match(String(userMessage.content), /当前选中或引用的节点 ID：txt1/);
  assert.doesNotMatch(String(userMessage.content), /no-longer-on-the-canvas/);
  const toolNames = (seenRequests[0].tools ?? []).map((tl) => tl.function.name);
  assert.ok(toolNames.includes("fm_read_canvas_graph"));
  assert.ok(toolNames.includes("fm_edit_canvas"));

  // The stale edit was rejected, while the committed edit and video card survived the failure.
  const staleRes = staleToolResult as Record<string, unknown> | null;
  const validRes = validToolResult as Record<string, unknown> | null;
  assert.equal(staleRes?.ok, false);
  assert.equal(staleRes?.status, 409);
  assert.equal(validRes?.ok, true);
  const messages = (await chats.get(f.admin, conv.conversation.id)).messages;
  const failed = messages.at(-1)!;
  assert.equal(failed.state, "failed");
  const actions = JSON.parse(messages.at(-1)!.context).canvas_actions;
  const video = actions.at(-1).video;
  assert.equal(video.node, actions[0].nodes.shot_rain);
  const precheck = await new OriginalBatchPrecheck(f.p).precheckCanvas(f.admin, canvasId, {
    expected_revision:3, node_ids:[video.node], stages:["video"],
  });
  assert.equal(precheck.summary.runnable, 1);
  const runs = new OriginalCanvasRuns(f.p);
  const request = { expected_revision:3, price_revision:precheck.price_revision, expected_total_credits:precheck.summary.exact_total_credits,
    precheck_token:precheck.precheck_token, node_ids:[video.node], stages:["video"], uid:video.uid };
  const skipped = { submitted: [], skipped: [{ node: video.node, stage: "video", reason: "画布版本已变更" }], total_credits: 0, exact_total_credits: "0" };
  const { rows: [project] } = await f.db.query("SELECT id FROM documents WHERE public_id=$1", [canvasId]);
  await f.db.query(
    `INSERT INTO canvas_batch_runs(owner_id, project_id, uid, request_hash, status, expected_revision, response)
      VALUES($1,$2,$3,$4,'in_progress',3,$5::jsonb)`,
    [f.admin.id, project.id, video.uid, canvasBatchRequestHash({ node_ids: [video.node], stages: ["video"] }), JSON.stringify(skipped)],
  );
  const retryVideo = (uid: string) => chats.retryCanvasVideo(f.admin, conv.conversation.id, {
    uid, message: failed.id, call: actions.at(-1).call, node: video.node,
  });
  await assert.rejects(retryVideo(video.uid), { status: 409 });
  await f.db.query("UPDATE canvas_batch_runs SET status='completed' WHERE owner_id=$1 AND project_id=$2 AND uid=$3",
    [f.admin.id, project.id, video.uid]);
  assert.deepEqual(await runs.batchRun(f.admin, canvasId, request), skipped);
  const receipt = (snapshot: { messages: { context: string }[] }) => JSON.parse(snapshot.messages.at(-1)!.context).canvas_actions.at(-1).video;
  assert.equal(receipt(await chats.get(f.admin, conv.conversation.id)).retryReason, skipped.skipped[0].reason);
  const [rotated, replay] = await Promise.all([retryVideo(video.uid), retryVideo(video.uid)]);
  const attempt = receipt(rotated).uid;
  assert.notEqual(attempt, video.uid);
  assert.equal(receipt(replay).uid, attempt);
  assert.equal(receipt(await chats.get(f.admin, conv.conversation.id)).uid, attempt);
  await assert.rejects(retryVideo(attempt), { status: 409 });
  const quote = await new OriginalBatchPrecheck(f.p).precheckCanvas(f.admin, canvasId, {
    expected_revision: rotated.canvas_revision, node_ids: [video.node], stages: ["video"],
  });
  const confirmation = { ...request, uid: attempt, precheck_token: quote.precheck_token };
  const first = await runs.batchRun(f.admin, canvasId, confirmation);
  assert.equal(first.submitted.length,1, JSON.stringify(first));
  assert.deepEqual(await runs.batchRun(f.admin, canvasId, confirmation),first);
  await assert.rejects(retryVideo(attempt), { status: 409 });
  await f.db.query("UPDATE canvas_batch_runs SET response=$4::jsonb WHERE owner_id=$1 AND project_id=$2 AND uid=$3",
    [f.admin.id, project.id, attempt, JSON.stringify(skipped)]);
  await assert.rejects(retryVideo(attempt), { status: 409 });
  await f.db.query("UPDATE canvas_batch_runs SET response=$4::jsonb WHERE owner_id=$1 AND project_id=$2 AND uid=$3",
    [f.admin.id, project.id, attempt, JSON.stringify(first)]);
  const reopened = (await chats.get(f.admin, conv.conversation.id)).messages.at(-1)!;
  assert.equal(JSON.parse(reopened.context).canvas_actions.at(-1).video.job, first.submitted[0].job_id);
  const chat = await chats.get(f.admin, conv.conversation.id);
  const retry = await chats.send(f.admin, chat.conversation.id, {
    uid: randomUUID(),
    model: "mock-agent-llm",
    text: "",
    retry: failed.id,
    expected_revision: chat.conversation.revision,
    price_revision: Number(policyRow.price_revision),
    context: { project: canvasId, canvas_assistant: true, expected_revision: 3 },
  });
  const { rows: [retryTurn] } = await f.db.query(
    "SELECT id FROM chat_turns WHERE public_id=$1",
    [retry.conversation.active_turn],
  );
  await chatRuntime.execute(retryTurn.id);
  assert.deepEqual(replayedEdit, validToolResult);
  assert.match(String(seenRequests[5].messages[0].content), new RegExp(video.node));
  assert.equal((continuedEdit as { revision: number }).revision, 4);
  assert.equal((repeatedVideo as { ok: boolean }).ok, true);
  assert.equal((unrelatedEdit as { status: number }).status, 409);
  const final = await f.canvases.get(f.admin, canvasId);
  assert.equal(final.revision, 5);
  assert.equal(final.title, "协作者更新标题");
  assert.equal(final.document.nodes.length, 2);
  assert.equal(final.document.edges.length, 1);
  assert.equal(final.document.nodes.find((n: { id: string }) => n.id === video.node).title, "补充取景的雨夜镜头");
  const resumed = (await chats.get(f.admin, conv.conversation.id)).messages.at(-1)!;
  assert.equal(resumed.state, "complete");
  assert.equal(resumed.reply_to, failed.reply_to);
  const resumedActions = JSON.parse(resumed.context).canvas_actions;
  assert.equal(resumedActions.length, 3);
  assert.deepEqual(resumedActions[1].video, { ...video, uid: attempt, job: first.submitted[0].job_id });
  assert.deepEqual(await runs.batchRun(f.admin, canvasId, confirmation), first);
  assert.deepEqual(await runs.batchRun(f.admin, canvasId, request), skipped);
  assert.equal((await f.db.query("SELECT * FROM jobs WHERE kind='video'")).rows.length, 1);
});

test("#14 F006/F025: OpenRouter/New API unified gateway ships chat + image/video media models, conditional reference slots & custom canvas extra_params reach backend intact", async (t) => {
  const f = await canvasRunsFixture();
  t.after(() => f.cleanup());

  const pkgPath = resolve(
    process.cwd(),
    "plugins/openrouter-gateway/openrouter-gateway.fmplugin.json",
  );
  const rawPkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const parsedPkg = packageFile.parse(rawPkg);
  assert.equal(parsedPkg.id, "openrouter-gateway");
  assert.ok(parsedPkg.studioProgram, "openrouter-gateway must include studioProgram for media generation");
  assert.ok((parsedPkg.manifest as any)?.chat?.sandbox?.program, "openrouter-gateway must keep chat sandbox");

  const pkgs = new StudioPackages(f.p);
  await pkgs.install(f.admin, parsedPkg);
  // Configure OpenRouter connection BEFORE enabling the unified package (matches real admin workflow)
  const connId = randomUUID();
  await f.p.db.query(
    `INSERT INTO connections(id, name, plugin_id, plugin_version, config, enabled)
     VALUES ($1, 'OpenRouter Gateway', 'openrouter-gateway', $2, $3, TRUE)`,
    [connId, parsedPkg.version, f.p.vault.seal({ provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1/", apiKey: "sk-test" })],
  );
  await f.p.db.query(
    `INSERT INTO models(id, connection_id, catalog_id, provider_model, label, kind, schema, enabled)
     VALUES ($1, $2, 'openrouter/flux-1.1-pro', 'openrouter/flux-1.1-pro', 'Flux 1.1 Pro', 'image', '{"type":"object","additionalProperties":true}'::jsonb, TRUE)`,
    [randomUUID(), connId],
  );
  await f.p.db.query(
    `UPDATE studio_policy SET flags = flags || '{"openrouter/flux-1.1-pro":true}'::jsonb WHERE singleton`,
  );
  const pkgRow = (
    await f.p.db.query("SELECT revision FROM studio_packages WHERE id='openrouter-gateway'")
  ).rows[0];
  await pkgs.change(f.admin, "openrouter-gateway", Number(pkgRow.revision), "enable");

  // Verify modelForm for openrouter/flux-1.1-pro evaluates conditional reference limits dynamically!
  const invoke = await loadProgram(parsedPkg.studioProgram!);
  const fluxForm = invoke("modelForm", { id: "openrouter/flux-1.1-pro" }) as any;
  assert.ok(fluxForm.fields.style_preset);
  assert.ok(fluxForm.fields.guidance_scale);
  const withoutBlend = evaluateFormConstraints(fluxForm, {
    ratio: "16:9",
    resolution: "1K",
    style_preset: "anime",
    guidance_scale: 7.5,
    use_reference_blend: false,
  });
  const withBlend = evaluateFormConstraints(fluxForm, {
    ratio: "16:9",
    resolution: "1K",
    style_preset: "anime",
    guidance_scale: 7.5,
    use_reference_blend: true,
  });
  assert.equal(withoutBlend.references.min, 0);
  assert.equal(withBlend.references.min, 1);

  // Verify sandbox request() + result() for image generation AND moderation rejection!
  const imgReq = invoke("request", {
    kind: "image",
    model: "openrouter/flux-1.1-pro",
    prompt: "cyberpunk skyline",
    params: { style_preset: "anime", guidance_scale: 7.5, resolution: "2K" },
    references: ["https://cdn.example/ref1.png"],
  }) as { path: string; body: Record<string, unknown> };
  assert.equal(imgReq.path, "/images/generations");
  assert.equal(imgReq.body.style_preset, "anime");
  assert.equal(imgReq.body.guidance_scale, 7.5);
  assert.deepEqual(imgReq.body.references, ["https://cdn.example/ref1.png"]);

  const okRes = invoke("result", { status: 200, text: JSON.stringify({ data: [{ b64_json: "AAAA" }] }) }, null, { kind: "image" }) as any;
  assert.equal(okRes.receipt?.state, "completed");
  const modRes = invoke("result", { status: 400, text: JSON.stringify({ error: { code: "content_policy_violation" } }) }, null, { kind: "image" }) as any;
  assert.equal(modRes.disposition?.reason, "moderation_blocked");
  assert.equal(modRes.disposition?.billable, false);

  const wsPublicId = String(f.workspace.public_id);
  const canvasId = await f.project(
    [
      {
        id: "img_or",
        type: "image",
        title: "OpenRouter 自定义参数节点",
        x: 0,
        y: 0,
        width: 320,
        height: 220,
        prompt: "rainy Tokyo neon street",
        extra_params: {
          style_preset: "anime",
          guidance_scale: 8.5,
          use_reference_blend: false,
        },
        params: { model: "openrouter/flux-1.1-pro", ratio: "16:9", resolution: "2K" },
      },
    ],
    [],
    wsPublicId,
    f.admin,
  );
  const submitted = await f.runs.generate(f.admin, canvasId, "img_or", {
    expected_revision: 2,
    uid: randomUUID(),
  });
  const job = (
    await f.p.db.query("SELECT input FROM jobs WHERE public_id=$1", [submitted.id])
  ).rows[0];
  assert.equal(job.input?.params?.style_preset, "anime");
  assert.equal(job.input?.params?.guidance_scale, 8.5);
});

test("#15 F021/F033: real FFmpeg MP4 + WAV assets export cleanly to Jianying ZIP, FCPXML 1.11 ZIP, and CMX 3600 EDL with verifiable media bytes & SMPTE timecodes", async (t) => {
  const f = await canvasRunsFixture();
  t.after(() => f.cleanup());

  const pkgs = new StudioPackages(f.p);
  for (const relPath of [
    "plugins/jianying-exporter/jianying-exporter.fmplugin.json",
    "plugins/fcpxml-exporter/fcpxml-exporter.fmplugin.json",
  ]) {
    const pkg = packageFile.parse(JSON.parse(readFileSync(resolve(process.cwd(), relPath), "utf8")));
    await pkgs.install(f.admin, pkg);
    const row = (await f.p.db.query("SELECT revision FROM studio_packages WHERE id=$1", [pkg.id])).rows[0];
    await pkgs.change(f.admin, pkg.id, Number(row.revision), "enable");
  }

  // Seed 2 real FFmpeg MP4 clips + 1 real FFmpeg WAV voice track
  const mp4A = generateValidMp4Bytes("#224488", 1.0);
  const mp4B = generateValidMp4Bytes("#884422", 1.0);
  const wavA = generateValidWavBytes(0.8);

  const seedAsset = async (bytes: Buffer, mime: string, kind: string, meta: Record<string, unknown>) => {
    const id = randomUUID();
    const pub = randomUUID().replaceAll("-", "");
    await f.p.storage.put(id, bytes, mime);
    await f.p.db.query(
      `INSERT INTO assets(id, public_id, workspace_id, owner_id, object_key, mime, size, state, original_kind, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'ready',$8,$9::jsonb)`,
      [id, pub, f.workspace.id, f.admin.id, id, mime, bytes.length, kind, JSON.stringify(meta)],
    );
    return { id, pub };
  };
  const v1 = await seedAsset(mp4A, "video/mp4", "video", { width: 320, height: 180, duration: 1.0 });
  const v2 = await seedAsset(mp4B, "video/mp4", "video", { width: 320, height: 180, duration: 1.0 });
  const a1 = await seedAsset(wavA, "audio/wav", "audio", { duration: 0.8 });

  // Create synthetic completed audio job for shot1 narration
  const anyModel = (await f.p.db.query("SELECT m.id, m.connection_id, c.plugin_id, c.plugin_version, m.provider_model FROM models m JOIN connections c ON c.id=m.connection_id LIMIT 1")).rows[0];
  const voiceJobId = randomUUID();
  const voiceJobPub = (
    await f.p.db.query(
      `INSERT INTO jobs(id, workspace_id, owner_id, model_id, connection_id, plugin_id, plugin_version, config_snapshot, provider_model, kind, input, idempotency_key, request_hash, price, state, original_view, attempts)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'audio','{"prompt":"开场旁白"}'::jsonb,$10,'h',0,'completed','{}'::jsonb,1)
       RETURNING public_id`,
      [voiceJobId, f.workspace.id, f.admin.id, anyModel.id, anyModel.connection_id, anyModel.plugin_id, anyModel.plugin_version, f.p.vault.seal({}), anyModel.provider_model, randomUUID()],
    )
  ).rows[0].public_id;
  await f.p.db.query("INSERT INTO job_assets(job_id, asset_id, role) VALUES ($1,$2,'output')", [voiceJobId, a1.id]);

  const wsPublicId = String(f.workspace.public_id);
  const canvasId = await f.project(
    [
      {
        id: "s1",
        type: "video",
        title: "镜头一_开场",
        x: 0,
        y: 0,
        width: 320,
        height: 220,
        prompt: "opening",
        use_media: true,
        media_id: v1.pub,
        narration_text: "开场旁白",
        params: {},
      },
      {
        id: "s2",
        type: "video",
        title: "镜头二_反转",
        x: 360,
        y: 0,
        width: 320,
        height: 220,
        prompt: "twist",
        use_media: true,
        media_id: v2.pub,
        params: {},
      },
    ],
    [],
    wsPublicId,
    f.admin,
  );
  const docRow = (await f.p.db.query("SELECT id FROM documents WHERE public_id=$1", [canvasId])).rows[0];
  await f.p.db.query(
    `INSERT INTO canvas_job_links(project_id, node, job_id, owner_id, uid, inputs, created)
     VALUES ($1, 'voice:s1', $2, $3, $4, '{}'::bytea, 1800000000)`,
    [docRow.id, voiceJobId, f.admin.id, randomUUID()],
  );
  const docGet = await f.canvases.get(f.admin, canvasId);
  const saved = await f.canvases.save(f.admin, canvasId, {
    title: "NLE真媒体导出验收",
    expected_revision: docGet.revision,
    document: {
      ...docGet.document,
      nodes: docGet.document.nodes.map((n: any) =>
        n.id === "s1" ? { ...n, narration_job: Number(voiceJobPub) } : n,
      ),
      shots: ["s1", "s2"],
    },
  });

  const exportsSvc = new OriginalStoryboardExports(f.p);
  const runExport = async (exporterKey: string) => {
    const created = await exportsSvc.create(f.admin, canvasId, {
      expected_revision: saved.revision,
      exporter: exporterKey,
      uid: randomUUID(),
    });
    const row = (await f.p.db.query("SELECT id FROM storyboard_exports WHERE public_id=$1", [created.id])).rows[0];
    await exportsSvc.execute(row.id);
    const done = (await f.p.db.query(
      `SELECT e.state, e.error, a.object_key, a.mime
         FROM storyboard_exports e
         LEFT JOIN assets a ON a.id = e.result_id
        WHERE e.id = $1`,
      [row.id],
    )).rows[0];
    assert.equal(done.state, "done", `${exporterKey} failed: ${done.error}`);
    const chunks: Buffer[] = [];
    const rs = await f.p.storage.stream(done.object_key);
    for await (const ch of rs) chunks.push(Buffer.from(ch));
    return Buffer.concat(chunks);
  };

  // 1. Jianying ZIP with real embedded MP4 + WAV + valid draft_content.json
  const jyZip = listZipEntries(await runExport("jianying-exporter/draft-zip"));
  const jyDraftKey = [...jyZip.keys()].find((k) => k.endsWith("draft_content.json"));
  assert.ok(jyDraftKey, "Jianying ZIP must contain draft_content.json");
  const jyDraft = JSON.parse(jyZip.get(jyDraftKey!)!.toString("utf8"));
  assert.ok(Array.isArray(jyDraft.tracks) && jyDraft.tracks.length >= 2);
  const jyMedia = [...jyZip.entries()].filter(([k]) => /\.(mp4|wav|mp3|mov)$/i.test(k));
  assert.ok(jyMedia.length >= 3, `Expected 2 MP4 + 1 WAV embedded, got ${[...jyZip.keys()].join(", ")}`);
  assert.ok(jyMedia.every(([, b]) => b.length > 500));

  // 2. FCPXML 1.11 ZIP with real embedded MP4 + WAV
  const fcpZip = listZipEntries(await runExport("fcpxml-exporter/bundle-zip"));
  const fcpXmlKey = [...fcpZip.keys()].find((k) => k.endsWith(".fcpxml"));
  assert.ok(fcpXmlKey);
  const fcpXml = fcpZip.get(fcpXmlKey!)!.toString("utf8");
  assert.ok(fcpXml.includes('<fcpxml version="1.11">'));
  assert.ok(fcpXml.includes("shot_001_"));
  assert.ok(fcpXml.includes("shot_002_"));
  const fcpMedia = [...fcpZip.entries()].filter(([k]) => k.startsWith("media/"));
  assert.ok(fcpMedia.length >= 3);

  // 3. CMX 3600 EDL with exact SMPTE timecodes & clip comments
  const edlText = (await runExport("fcpxml-exporter/edl")).toString("utf8");
  assert.ok(edlText.includes("TITLE: NLE真媒体导出验收"));
  assert.ok(edlText.includes("FCM: NON-DROP FRAME"));
  assert.ok(edlText.includes("01:00:00:00"));
  assert.ok(edlText.includes("* FROM CLIP NAME: shot_001_"));
  assert.ok(edlText.includes("* FROM CLIP NAME: shot_002_"));
  assert.ok(edlText.includes("VOICE_TRACK"));
});

test("#17 F005/F024: observability distinguishes unknown vs configured real upstream costs, and moderation rejection rewrites then falls back to equivalent model with single-settlement accuracy", async (t) => {
  const f = await canvasRunsFixture();
  t.after(() => f.cleanup());

  const wsPublicId = String(f.workspace.public_id);
  const obs = new OriginalObservability(f.p);
  const budgets = new OriginalBudgets(f.p);
  const executor = new Executor(f.p);
  const pngB64 = (
    await sharp({ create: { width: 64, height: 64, channels: 3, background: "#3355cc" } })
      .png()
      .toBuffer()
  ).toString("base64");

  // Register Primary (always moderation-blocks) + Equivalent Fallback (succeeds, costs 15 fen, priced 3 credits) + Unknown-Cost model (succeeds, no cost config)
  const makeImagePlugin = (
    id: string,
    modelId: string,
    behavior: "moderate" | "ok",
  ): ProviderPlugin => ({
    manifest: {
      id,
      label: id,
      version: "1.0.0",
      contractVersion: 1,
      mode: "request",
      configSchema: { type: "object", properties: {} },
      models: [{ id: modelId, label: modelId, kind: "image", inputSchema: { type: "object", properties: {} } }],
      canvas: { version: 1, models: [{ model: modelId, kind: "image", defaultForKind: false }] },
      canvasSubmission: { version: 1, models: [{ model: modelId, kind: "image", defaultForKind: false }] },
      originalSubmission: { version: 1 },
      originalState: { version: 1, fields: [], queueLane: "kind" },
    },
    health: async () => true,
    originalSubmission: {
      validate: () => {},
      namespace: () => `-${id}`,
      plan: () => ({ namespace: `-${id}`, parentKind: "any", refs: [], roles: [], missing: { status: 400, message: "" } }),
      prepare: async () => ({
        params: {},
        references: [],
        view: {
          ratio: "16:9", quality: null, seconds: null, sampling_steps: null, seed: null,
          width: 64, height: 64, image_quality: "medium", audio_settings: null, h3_inputs: null, refs: [],
        },
      }),
    },
    originalState: { configured: () => true, configuration: () => ({}), project: () => ({}) },
    submit: async () => {
      if (behavior === "moderate") {
        throw new ProviderError("content_policy_violation: blocked by safety filter", "rejected");
      }
      return {
        state: "completed",
        artifacts: [{ mime: "image/png", url: `data:image/png;base64,${pngB64}` }],
      };
    },
  });

  const registerModel = async (
    plugin: ProviderPlugin,
    modelId: string,
    price: number,
    configObj: Record<string, unknown>,
  ) => {
    f.p.registry.registerBuiltin(plugin);
    await f.p.db.query(
      `INSERT INTO plugin_versions(id, version, manifest) VALUES ($1, '1.0.0', $2::jsonb)`,
      [plugin.manifest.id, JSON.stringify(plugin.manifest)],
    );
    await f.p.db.query(
      `INSERT INTO studio_catalog(id, plugin_id, plugin_version, descriptor, runtime, position, price_position, hidden)
       VALUES ($1, $2, '1.0.0', $3::jsonb, '{}'::jsonb, 50, 500, FALSE)`,
      [modelId, plugin.manifest.id, JSON.stringify({ kind: "image", label: modelId })],
    );
    await f.p.db.query(
      `INSERT INTO studio_prices(key, model_id, tier, label, position, matcher, amount)
       VALUES ($1, $2, 'std', '标准', 500, '{"type":"object","properties":{}}'::jsonb, $3)`,
      [`${modelId}|std`, modelId, price],
    );
    await f.p.db.query(
      `UPDATE studio_policy SET flags = flags || $1::jsonb WHERE singleton`,
      [JSON.stringify({ [modelId]: true })],
    );
    const cid = randomUUID();
    await f.p.db.query(
      `INSERT INTO connections(id, name, plugin_id, plugin_version, config, enabled) VALUES ($1, $2, $3, '1.0.0', $4, TRUE)`,
      [cid, modelId, plugin.manifest.id, f.p.vault.seal(configObj)],
    );
    await f.p.db.query(
      `INSERT INTO models(id, connection_id, catalog_id, provider_model, label, kind, schema, enabled)
       VALUES ($1, $2, $3, $3, $3, 'image', '{"type":"object"}'::jsonb, TRUE)`,
      [randomUUID(), cid, modelId],
    );
  };

  await registerModel(makeImagePlugin("mock-unknown-cost", "img-unknown-cost", "ok"), "img-unknown-cost", 4, {});
  await registerModel(makeImagePlugin("mock-mod-fallback", "img-mod-fallback", "ok"), "img-mod-fallback", 3, {
    upstreamCostFen: 15,
  });
  await registerModel(makeImagePlugin("mock-mod-primary", "img-mod-primary", "moderate"), "img-mod-primary", 5, {
    fallbackModel: "img-mod-fallback",
  });

  await f.p.db.query("UPDATE wallets SET balance = 100, held = 0 WHERE workspace_id = $1", [f.workspace.id]);
  await budgets.updateModeration(f.admin, { auto_rewrite: true, max_attempts: 1 }, wsPublicId);

  // 1. Complete a job whose connection has NO cost config -> observability MUST report cost_status="unknown", gross_margin_fen=null!
  const canvas1 = await f.project(
    [
      {
        id: "u1",
        type: "image",
        title: "无成本配置任务",
        x: 0,
        y: 0,
        width: 280,
        height: 200,
        prompt: "mountain sunrise",
        params: { model: "img-unknown-cost", ratio: "16:9", resolution: "1K" },
      },
    ],
    [],
    wsPublicId,
    f.admin,
  );
  const sub1 = await f.runs.generate(f.admin, canvas1, "u1", { expected_revision: 2, uid: randomUUID() });
  const j1Id = (await f.p.db.query("SELECT id FROM jobs WHERE public_id=$1", [sub1.id])).rows[0].id;
  await executor.execute(j1Id);

  const summaryUnknown = await obs.summary(f.admin, 7);
  assert.equal(summaryUnknown.totals.cost_status, "unknown");
  assert.equal(summaryUnknown.totals.upstream_cost_fen, null);
  assert.equal(summaryUnknown.totals.gross_margin_fen, null);
  assert.equal(summaryUnknown.totals.cost_unknown_jobs, 1);

  // 2. Submit a job on Primary (5 credits) with sensitive prompt ->
  //    Exec 1: rejected moderation -> neutralizes prompt & re-queues (attempt 1/1)
  //    Exec 2: rejected again -> rewrite exhausted -> equivalent-model fallback to img-mod-fallback (3 credits, refunds 2-credit delta!)
  //    Exec 3: completes on fallback & records real upstreamCostFen=15!
  const canvas2 = await f.project(
    [
      {
        id: "m1",
        type: "image",
        title: "审核改写加等价降级任务",
        x: 0,
        y: 0,
        width: 280,
        height: 200,
        prompt: "bloody battle scene with explosions",
        params: { model: "img-mod-primary", ratio: "16:9", resolution: "1K" },
      },
    ],
    [],
    wsPublicId,
    f.admin,
  );
  const sub2 = await f.runs.generate(f.admin, canvas2, "m1", { expected_revision: 2, uid: randomUUID() });
  const j2Id = (await f.p.db.query("SELECT id FROM jobs WHERE public_id=$1", [sub2.id])).rows[0].id;

  // Exec 1 -> moderation rewrite
  await executor.execute(j2Id);
  await f.p.db.query("UPDATE jobs SET request_retry_at = NULL WHERE id=$1", [j2Id]);
  const j2AfterRewrite = (await f.p.db.query("SELECT state, input, catalog_id, price FROM jobs WHERE id=$1", [j2Id])).rows[0];
  assert.equal(j2AfterRewrite.state, "queued");
  assert.equal(j2AfterRewrite.catalog_id, "img-mod-primary");
  assert.ok(!String(j2AfterRewrite.input?.prompt).includes("bloody"));

  // Exec 2 -> rewrite exhausted -> equivalent model fallback (price 5 -> 3, refunding 2-credit delta!)
  await executor.execute(j2Id);
  await f.p.db.query("UPDATE jobs SET request_retry_at = NULL WHERE id=$1", [j2Id]);
  const j2AfterFallback = (await f.p.db.query("SELECT state, catalog_id, price FROM jobs WHERE id=$1", [j2Id])).rows[0];
  assert.equal(j2AfterFallback.state, "queued");
  assert.equal(j2AfterFallback.catalog_id, "img-mod-fallback");
  assert.equal(Number(j2AfterFallback.price), 3);

  // Exec 3 -> completes cleanly on equivalent fallback model & records real upstream cost (15 fen)!
  await executor.execute(j2Id);
  const j2Final = (await f.p.db.query("SELECT state FROM jobs WHERE id=$1", [j2Id])).rows[0];
  assert.equal(j2Final.state, "completed");

  // Wallet: started at 100, spent 4 (u1) + 3 (m1 after 2-credit fallback delta refund) = 93 remaining, 0 held!
  const wallet = (await f.p.db.query("SELECT balance, held FROM wallets WHERE workspace_id=$1", [f.workspace.id])).rows[0];
  assert.equal(Number(wallet.balance), 93);
  assert.equal(Number(wallet.held), 0);

  // Observability now reports partial cost coverage (1 known / 2 completed = 50%), real cost 15 fen,
  // and gross margin strictly over cost-known revenue (3 credits * 10 = 30 fen - 15 fen = 15 fen)!
  const summaryPartial = await obs.summary(f.admin, 7);
  assert.equal(summaryPartial.totals.cost_status, "partial");
  assert.equal(summaryPartial.totals.cost_known_jobs, 1);
  assert.equal(summaryPartial.totals.cost_unknown_jobs, 1);
  assert.equal(summaryPartial.totals.cost_coverage_pct, 50);
  assert.equal(summaryPartial.totals.upstream_cost_fen, 15);
  assert.equal(summaryPartial.totals.gross_margin_fen, 15);
  assert.equal(summaryPartial.totals.rewritten_jobs, 1);

  // 3. Reconcile endpoint ID validation boundary: invalid format -> 400 (NOT 500 ZodError!),
  //    unknown numeric/UUID -> 404, valid numeric public_id & UUID both reconcile cleanly 200!
  await assert.rejects(
    obs.reconcileJob(f.admin, "not-a-valid-id", {
      action: "refund",
      reason: "format validation check",
    }),
    (err: any) => err?.status === 400,
  );
  await assert.rejects(
    obs.reconcileJob(f.admin, "0", {
      action: "refund",
      reason: "zero id validation check",
    }),
    (err: any) => err?.status === 400,
  );
  await assert.rejects(
    obs.reconcileJob(f.admin, "999999999", {
      action: "refund",
      reason: "missing numeric id check",
    }),
    (err: any) => err?.status === 404,
  );
  await assert.rejects(
    obs.reconcileJob(f.admin, randomUUID(), {
      action: "refund",
      reason: "missing uuid check",
    }),
    (err: any) => err?.status === 404,
  );

  // Create a synthetic uncertain job with 4 held credits and reconcile it using its numeric public_id!
  const canvasUnc = await f.project(
    [
      {
        id: "unc1",
        type: "image",
        title: "待核对任务",
        x: 0,
        y: 0,
        width: 280,
        height: 200,
        prompt: "sunset cliff",
        params: { model: "img-unknown-cost", ratio: "16:9", resolution: "1K" },
      },
    ],
    [],
    wsPublicId,
    f.admin,
  );
  const uncSub = await f.runs.generate(f.admin, canvasUnc, "unc1", {
    expected_revision: 2,
    uid: randomUUID(),
  });
  await f.p.db.query("UPDATE jobs SET state = 'uncertain' WHERE public_id = $1", [
    uncSub.id,
  ]);
  const uncReconciled = await obs.reconcileJob(f.admin, String(uncSub.id), {
    action: "refund",
    reason: "reconcile via numeric public_id",
  });
  assert.equal(uncReconciled.ok, true);
  const walletAfterReconcile = (
    await f.p.db.query("SELECT balance, held FROM wallets WHERE workspace_id=$1", [
      f.workspace.id,
    ])
  ).rows[0];
  assert.equal(Number(walletAfterReconcile.balance), 93);
  assert.equal(Number(walletAfterReconcile.held), 0);
});
