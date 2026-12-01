import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { databaseFixture } from "../helpers/database.js";
import {
  chatToolProvider,
  toolTestOrigin,
} from "../helpers/chat-tool-provider.js";
import { one } from "@fumiao/platform/db.js";
import { PluginRegistry } from "@fumiao/platform/plugins.js";
import { StudioPackages } from "@fumiao/platform/studio-packages.js";
import { OriginalIdentity } from "@fumiao/original-api/identity.js";
import { OriginalChats } from "@fumiao/original-api/chats.js";
import { ChatExecution } from "@fumiao/original-api/chat-execution.js";
import { ChatRuntime } from "@fumiao/original-api/chat-runtime.js";
import { turnTools } from "@fumiao/original-api/chat-tools.js";
import { OriginalCanvases } from "@fumiao/original-api/canvases.js";
import { OriginalChatSettings } from "@fumiao/original-api/chat-settings.js";
import type { chatHttp } from "@fumiao/plugin-sdk/chat-transport.js";

const load = async (path: string) =>
  JSON.parse(await readFile("plugins/" + path, "utf8"));
async function setup(
  t: test.TestContext,
  filename = "compatible-chat/compatible-chat.fmplugin.json",
  officialTransport?: typeof chatHttp,
) {
  const f = await databaseFixture();
  t.after(f.cleanup);
  const provider = chatToolProvider();
  f.p.registry = new PluginRegistry(undefined, [], officialTransport ?? provider.send);
  await f.p.registry.initializeStudio(f.db, false);
  const identity = new OriginalIdentity(f.p);
  const credentials = { name: "admin", password: randomUUID() };
  await identity.bootstrap({ ...credentials, nickname: "验收" });
  const actor = await identity.actor(
    await identity.login(credentials, "tools"),
  );
  const packages = new StudioPackages(f.p);
  const pkg = await load(filename);
  await packages.install(actor, pkg);
  await f.p.createConnection(
    actor,
    {
      name: "fixture",
      pluginId: pkg.id,
      version: pkg.adapterVersion,
      config: {
        provider: "openai",
        baseUrl: officialTransport ? "https://api.openai.com/v1" : toolTestOrigin + "/v1",
        apiKey: "synthetic-credential",
      },
    },
    true,
  );
  await packages.change(actor, pkg.id, 1, "enable");
  const tool = await load(
    "example-reading-time/example-reading-time.fmplugin.json",
  );
  const chats = new OriginalChats(f.p);
  const admit = async (user = actor) => {
    const view = await chats.create(user, {});
    const result = await chats.send(user, view.conversation.id, {
      uid: randomUUID(),
      expected_revision: view.conversation.revision,
      price_revision: (
        await one(f.db, "SELECT price_revision FROM studio_policy")
      ).price_revision,
      model: "gpt-4.1",
      text: "请估算旁白时长",
    });
    const turn = await one(
      f.db,
      "SELECT * FROM chat_turns WHERE public_id=$1",
      [result.conversation.active_turn],
    );
    return { turn, conversation: view.conversation.id };
  };
  const execute = async (id: string) => {
    const a = new ChatRuntime(new ChatExecution(chats)),
      b = new ChatRuntime(new ChatExecution(chats));
    try {
      await Promise.all([a.execute(id), b.execute(id)]);
    } finally {
      await Promise.all([a.close(), b.close()]);
    }
  };
  await f.db.query("UPDATE wallets SET balance=100");
  return {
    ...f,
    identity,
    actor,
    packages,
    tool,
    pkg,
    chats,
    provider,
    admit,
    execute,
  };
}

test("accepted tools retain their enabled release through removal, fragmented calls resume the model and one wallet charge settles", async (t) => {
  const f = await setup(t);
  const config = await new OriginalChatSettings(f.p).config(f.actor);
  assert.equal(config.default_model, undefined);
  assert.equal(config.models["gpt-6.2-sol"], undefined);
  const other = await f.admit();
  await f.packages.install(f.actor, f.tool);
  await f.packages.change(f.actor, f.tool.id, 1, "enable");
  const { turn, conversation } = await f.admit();
  assert.equal((await turnTools(f.db, other.turn.id)).size, 0);
  assert.equal((await turnTools(f.db, turn.id)).size, 1);
  await f.packages.change(f.actor, f.tool.id, 2, "remove");
  await f.execute(turn.id);
  const reply = (await f.chats.get(f.actor, conversation)).messages[1];
  assert.equal(reply.state, "complete", JSON.stringify(reply));
  assert.equal(reply.content, "旁白预计 2 秒。");
  assert.match(reply.usage, /9007199254741008/);
  assert.match(reply.usage, /"prompt_tokens": 16/);
  const [initial, continued] = f.provider.streams;
  assert.equal(initial.tools.length, 1);
  assert.equal(
    initial.tools[0].function.parameters.additionalProperties,
    false,
  );
  assert.equal(JSON.stringify(initial.tools).includes("program"), false);
  const [call, result] = continued.messages.slice(-2);
  assert.equal(
    call.tool_calls[0].function.name,
    initial.tools[0].function.name,
  );
  assert.equal(result.tool_call_id, call.tool_calls[0].id);
  assert.equal(result.role, "tool");
  assert.deepEqual(JSON.parse(result.content), {
    characters: 8,
    charactersPerMinute: 240,
    estimatedSeconds: 2,
  });
  assert.equal(
    (
      await one(
        f.db,
        "SELECT count(*)::int AS n FROM ledger WHERE chat_turn_id=$1",
        [turn.id],
      )
    ).n,
    2,
  );
  assert.equal(
    (
      await one(
        f.db,
        "SELECT count(*)::int AS n FROM studio_plugin_audit WHERE page_id='chat' AND target=$1 AND outcome='succeeded'",
        [turn.id],
      )
    ).n,
    1,
  );
  await f.execute(other.turn.id);
  assert.equal(f.provider.streams.at(-1)?.tools, undefined);
  assert.equal((await turnTools(f.db, (await f.admit()).turn.id)).size, 0);
});

test("tool schemas and audience are enforced; malformed, unknown and repeated calls refund once", async (t) => {
  const f = await setup(t);
  const decl = f.tool.contributes.chatTools[0];
  decl.audience = "admin";
  await assert.rejects(
    f.packages.preview(f.actor, {
      ...f.tool,
      contributes: { version: 1, chatTools: [decl, decl] },
    }),
  );
  await assert.rejects(
    f.packages.preview(f.actor, {
      ...f.tool,
      contributes: {
        version: 1,
        chatTools: [
          { ...decl, parameters: { ...decl.parameters, required: ["ghost"] } },
        ],
      },
    }),
  );
  await f.packages.install(f.actor, f.tool);
  await f.packages.change(f.actor, f.tool.id, 1, "enable");
  const credentials = { name: "reader", password: randomUUID() };
  await f.identity.createMember(f.actor, { ...credentials, nickname: "成员" });
  const member = await f.identity.actor(
    await f.identity.login(credentials, "tools"),
  );
  await f.db.query("UPDATE wallets SET balance=100");
  assert.equal(
    (await turnTools(f.db, (await f.admit(member)).turn.id)).size,
    0,
  );
  for (const mode of ["bad-arguments", "unknown", "repeat"] as const) {
    f.provider.setMode(mode);
    const { turn, conversation } = await f.admit();
    await f.execute(turn.id);
    const reply = (await f.chats.get(f.actor, conversation)).messages[1];
    assert.equal(reply.state, "failed");
    assert.match(reply.error ?? "", /工具/);
    assert.equal(
      (
        await one(f.db, "SELECT state FROM chat_charges WHERE turn_id=$1", [
          turn.id,
        ])
      ).state,
      "refunded",
    );
    assert.equal(
      (
        await one(
          f.db,
          "SELECT count(*)::int AS n FROM studio_plugin_audit WHERE page_id='chat' AND target=$1",
          [turn.id],
        )
      ).n,
      mode === "repeat" ? 1 : 0,
    );
  }
  const revoked = await f.admit();
  await f.db.query("UPDATE users SET role='member' WHERE id=$1", [f.actor.id]);
  f.provider.setMode("normal");
  await f.execute(revoked.turn.id);
  assert.equal(
    (
      await one(f.db, "SELECT state FROM chat_charges WHERE turn_id=$1", [
        revoked.turn.id,
      ])
    ).state,
    "refunded",
  );
  assert.equal(
    (
      await one(
        f.db,
        "SELECT count(*)::int AS n FROM studio_plugin_audit WHERE target=$1",
        [revoked.turn.id],
      )
    ).n,
    0,
  );
});

test("upgrading the signed-in service from sandbox 2.0 retains pending plain chat and enables tools on new turns", async (t) => {
  const f = await setup(
    t,
    "compatible-chat/package/legacy-2.0.0.fmplugin.json",
  );
  await f.packages.install(f.actor, f.tool);
  await f.packages.change(f.actor, f.tool.id, 1, "enable");
  const old = await f.admit();
  const next = await load("compatible-chat/compatible-chat.fmplugin.json");
  const installed = (await f.packages.list(f.actor)).find(
    (p) => p.id === next.id,
  )!;
  await f.packages.install(f.actor, next, installed.revision);
  const current = await f.admit();
  assert.equal(old.turn.plugin_version, "2.0.0");
  assert.equal(current.turn.plugin_version, next.adapterVersion);
  assert.equal((await turnTools(f.db, old.turn.id)).size, 0);
  assert.equal((await turnTools(f.db, current.turn.id)).size, 1);
  await f.execute(old.turn.id);
  assert.equal(f.provider.streams.length, 1);
  assert.equal(f.provider.streams[0].tools, undefined);
  assert.equal(
    (await f.chats.get(f.actor, old.conversation)).messages[1].content,
    "普通对话",
  );
  await f.execute(current.turn.id);
  assert.equal(
    (await f.chats.get(f.actor, current.conversation)).messages[1].content,
    "旁白预计 2 秒。",
  );
});

test("invalid tool output rolls back workspace writes and audits without retaining the script", async (t) => {
  const f = await setup(t);
  f.tool.contributes.hostCapabilities = ["data"];
  f.tool.contributes.chatTools[0].program =
    '({ async run(args, context, host) { await host.data.put("draft",args.script); return {invalid:true}; } })';
  await f.packages.install(f.actor, f.tool);
  await f.packages.change(f.actor, f.tool.id, 1, "enable");
  const { turn, conversation } = await f.admit();
  await f.execute(turn.id);
  assert.equal(
    (await f.chats.get(f.actor, conversation)).messages[1].state,
    "failed",
  );
  assert.equal(
    (
      await one(
        f.db,
        "SELECT count(*)::int AS n FROM studio_plugin_data WHERE plugin_id=$1",
        [f.tool.id],
      )
    ).n,
    0,
  );
  const audit = await one(
    f.db,
    "SELECT outcome,detail FROM studio_plugin_audit WHERE target=$1",
    [turn.id],
  );
  assert.equal(audit.outcome, "failed");
  assert.match(JSON.stringify(audit.detail), /data.put/);
  assert.equal(JSON.stringify(audit.detail).includes("海面日出"), false);
});

test("官方 Sol high 通过 Responses 连续读取并修改画布，仅向同一回合回传加密推理项", async (t) => {
  const model = "gpt-6.2-sol";
  const streams: Record<string, any>[] = [];
  const wire: typeof chatHttp = async (url, init) => {
    const body = init.body as Record<string, any> | undefined;
    let raw: string;
    if (!body) {
      assert.equal(url.href, "https://api.openai.com/v1/models");
      raw = JSON.stringify({ data: [{ id: model }] });
    } else {
      assert.equal(url.href, "https://api.openai.com/v1/responses");
      assert.equal(body.model, model);
      assert.deepEqual(body.reasoning, { effort: "high" });
      assert.equal(body.store, false);
      const message = (text: string) => ({
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text }],
      });
      if (!body.stream) {
        raw = JSON.stringify({
          status: "completed",
          output: [message("布景验收")],
        });
      } else {
        streams.push(body);
        const index = streams.length;
        const sse = (event: object) =>
          "data: " + JSON.stringify(event) + "\n\n";
        const call = (name: string, args: object) => [
          {
            type: "reasoning",
            id: "rs_" + index,
            summary: [],
            encrypted_content: "opaque-test-" + index,
          },
          {
            type: "function_call",
            call_id: "call_" + index,
            name,
            arguments: JSON.stringify(args),
            status: "completed",
          },
        ];
        const previous = body.input.at(-1);
        const output =
          index === 1
            ? call("fm_read_canvas_graph", {})
            : index === 2
              ? call("fm_edit_canvas", {
                  base_revision: JSON.parse(previous.output).graph.revision,
                  operations_json: JSON.stringify([
                    {
                      op: "add_node",
                      temp_id: "intro",
                      type: "text",
                      title: "片头",
                      text: "日出",
                      x: 20,
                      y: 40,
                    },
                  ]),
                })
              : [message("已添加片头")];
        raw =
          index === 3
            ? sse({ type: "response.output_text.delta", delta: "已添加片头" })
            : "";
        raw += sse({
          type: "response.completed",
          response: {
            status: "completed",
            output,
            usage: { input_tokens: 17, output_tokens: 10, total_tokens: 27 },
          },
        });
      }
    }
    return {
      status: 200,
      headers: {
        "content-type": body?.stream ? "text/event-stream" : "application/json",
      },
      body: (async function* () {
        yield Buffer.from(raw);
      })(),
      close() {},
    };
  };
  const f = await setup(t, undefined, wire);
  const config = await new OriginalChatSettings(f.p).config(f.actor);
  assert.equal(config.default_model, model);
  assert.ok(config.models[model]);
  const canvases = new OriginalCanvases(f.p);
  const { id } = await canvases.create(f.actor, { title: "验收" });
  const canvas = await canvases.get(f.actor, id);
  const context = {
    project: id,
    canvas_assistant: true,
    expected_revision: canvas.revision,
  };
  const { conversation } = await f.chats.create(f.actor, { context });
  assert.equal(conversation.model, model);
  const sent = await f.chats.send(f.actor, conversation.id, {
    uid: randomUUID(),
    expected_revision: conversation.revision,
    price_revision: config.pricing.revision,
    model,
    context,
    text: "添加片头",
  });
  const turn = await one(f.db, "SELECT id FROM chat_turns WHERE public_id=$1", [
    sent.conversation.active_turn,
  ]);
  await f.execute(turn.id);
  const snapshot = await f.chats.get(f.actor, conversation.id);
  assert.equal(
    snapshot.messages.at(-1)?.content,
    "已添加片头",
    JSON.stringify(snapshot.messages.at(-1)),
  );
  assert.equal(snapshot.conversation.title, "布景验收");
  assert.equal(streams.length, 3);
  assert.equal(
    streams[0].tools.find(
      (tool: any) => tool.name === "fm_generate_canvas_video",
    ).strict,
    false,
  );
  assert.deepEqual(streams[0].include, ["reasoning.encrypted_content"]);
  assert.deepEqual(
    streams[1].input.slice(-3).map((item: any) => item.type),
    ["reasoning", "function_call", "function_call_output"],
  );
  assert.equal(streams[2].input.at(-3).encrypted_content, "opaque-test-2");
  assert.equal(JSON.parse(streams[2].input.at(-1).output).ok, true);
  assert.equal(
    (await canvases.get(f.actor, id)).document.nodes[0].title,
    "片头",
  );
  assert.doesNotMatch(JSON.stringify(snapshot), /opaque-test/);
});
