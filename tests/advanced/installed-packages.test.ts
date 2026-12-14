import { legacyPackage, seedLegacyPackage } from "../helpers/legacy-studio.js";
import { deliverPluginEvent } from "@fumiao/platform/plugin-extensions.js";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID, createHash } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { databaseFixture, financialRows } from "../helpers/database.js";
import { OriginalIdentity } from "@fumiao/original-api/identity.js";
import { OriginalGeneration } from "@fumiao/original-api/generation.js";
import { OriginalState } from "@fumiao/original-api/state.js";
import {
  StudioPackages,
  type PackageFile,
} from "@fumiao/platform/studio-packages.js";
import { StudioUpdates } from "@fumiao/platform/studio-updates.js";
import { PluginRegistry } from "@fumiao/platform/plugins.js";
import { QueueHealthPoller } from "@fumiao/platform/queue-health.js";
import { QueueForecasts } from "@fumiao/platform/queue-snapshot.js";
import { Executor } from "@fumiao/platform/executor.js";
import { migrate, one } from "@fumiao/platform/db.js";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { StudioCatalog } from "@fumiao/platform/catalog.js";
import { wavFixture } from "../helpers/timing.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { secret } from "@fumiao/platform/security.js";
import { OriginalNodes } from "@fumiao/platform/node-management.js";
import { OriginalCanvases } from "@fumiao/original-api/canvases.js";
import { OriginalCanvasRuns } from "@fumiao/original-api/canvas-runs.js";
import { OriginalChatSettings } from "@fumiao/original-api/chat-settings.js";
import { OriginalChats } from "@fumiao/original-api/chats.js";
import { ChatExecution } from "@fumiao/original-api/chat-execution.js";
import { ChatRuntime } from "@fumiao/original-api/chat-runtime.js";
import { manifestSchema } from "@fumiao/plugin-sdk/index.js";
import { chatHttp } from "@fumiao/plugin-sdk/chat-transport.js";
import { chatProviderFixture } from "../helpers/chat-provider.js";
const load = async (id: string): Promise<PackageFile> =>
  JSON.parse(
    await readFile("plugins/" + id + "/" + id + ".fmplugin.json", "utf8"),
  );
async function nodePoolFixture(): Promise<PackageFile> {
  const [fixture, gpu] = await Promise.all([
    readFile("tests/fixtures/node-pool-package.json", "utf8"),
    load("gpu"),
  ]);
  return { ...JSON.parse(fixture), nodeClient: gpu.nodeClient };
}
async function setup(through?: string) {
  const f = await databaseFixture(through);
  await f.p.registry.initializeStudio(f.db, false);
  const identity = new OriginalIdentity(f.p),
    user = { name: "admin", password: randomUUID() };
  await identity.bootstrap({ ...user, nickname: "隔离测试" });
  const session = await identity.login(user, "fixture"),
    actor = await identity.actor(session);
  return { ...f, session, actor, packages: new StudioPackages(f.p) };
}
for (const id of ["flow", "muse"]) {
  test(
    "restore " +
      id +
      " from an old installation and drain a frozen job across upgrade, restart and disable",
    async () => {
      const f = await setup(),
        file = await legacyPackage(id),
        seen: string[] = [],
        png = await sharp({
          create: { width: 16, height: 16, channels: 3, background: "#345678" },
        })
          .png()
          .toBuffer();
      let video: Buffer = Buffer.alloc(0);
      if (id === "flow") {
        const path = join(f.directory, "clip.mp4");
        execFileSync("ffmpeg", [
          "-loglevel",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=s=32x32:r=8",
          "-t",
          "1",
          "-pix_fmt",
          "yuv420p",
          path,
        ]);
        video = await readFile(path);
      }
      let base = "";
      const server = createServer((req, res) => {
        assert.equal(req.headers.authorization, "Bearer fixture-key");
        const path = req.url!;
        if (path === "/v1/models")
          return void res.end(JSON.stringify({ data: [{ id: "fixture" }] }));
        if (path === "/readyz")
          return void res.end('{"status":"ready","accounts":[1]}');
        if (path === "/v1/queue")
          return void res.end('{"capacity":1,"tasks":[]}');
        if (path === "/health")
          return void res.end(
            JSON.stringify({
              backend_running: true,
              has_active_tokens: true,
              ready: true,
            }),
          );
        if (path === "/tmp/video.mp4") return void res.end(video);
        if (path === "/tmp/image.png" || path === "/v1/media/image.png")
          return void res.end(png);
        seen.push(path);
        if (id === "flow") {
          res.end(
            "data: " +
              JSON.stringify({
                choices: [
                  {
                    delta: {
                      content:
                        '<video src="' + base + '/tmp/video.mp4"></video>',
                    },
                  },
                ],
              }) +
              "\n\ndata: [DONE]\n\n",
          );
          return;
        }
        res.end(
          JSON.stringify(
            req.method === "POST"
              ? { task_id: "task_" + "a".repeat(32) }
              : { status: "completed", url: base + "/v1/media/image.png" },
          ),
        );
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      base = "http://127.0.0.1:" + (server.address() as { port: number }).port;
      try {
        assert.deepEqual(await f.packages.list(f.actor), []);
        await assert.rejects(
          f.packages.preview(f.actor, file),
          /原生插件已停止导入/,
        );
        await assert.rejects(
          f.packages.install(f.actor, file),
          /原生插件已停止导入/,
        );
        await seedLegacyPackage(f.p, file);
        const pkg = async () => (await f.packages.list(f.actor))[0];
        assert.equal((await pkg()).enabled, false);
        const service = await f.p.createConnection(
          f.actor,
          {
            name: "测试服务",
            pluginId: id,
            version: file.adapterVersion,
            config: { baseUrl: base, apiKey: "fixture-key" },
          },
          true,
        );
        assert.equal(
          (await f.p.connectionHealth(f.actor, service.id)).ready,
          true,
        );
        const kind = id === "flow" ? "video" : "image";
        const image = await one(
          f.db,
          "SELECT id FROM studio_catalog WHERE plugin_id=$1 AND descriptor->>'kind'=$2 AND NOT hidden ORDER BY position LIMIT 1",
          [id, kind],
        );
        const catalog = new StudioCatalog(f.db),
          prices = await catalog.prices();
        await f.db.transaction((sql) =>
          catalog.savePrices(
            sql,
            Object.fromEntries(prices.items.map((t) => [t.key, 2])),
            prices.revision,
          ),
        );
        const generation = new OriginalGeneration(f.p),
          team = await one(f.db, "SELECT * FROM workspaces WHERE kind='team'");
        await f.db.transaction((sql) =>
          f.p.credit(sql, team.id, 100, randomUUID(), "adjust"),
        );
        const submit = async () =>
          generation.submit(
            f.actor,
            await generation.parse(kind, {
              uid: randomUUID(),
              prompt: "local fixture",
              model: image.id,
            }),
            String(team.public_id),
          );
        await assert.rejects(submit);
        await f.packages.change(f.actor, id, (await pkg()).revision, "enable");
        const result = await submit(),
          job = await one(f.db, "SELECT * FROM jobs WHERE public_id=$1", [
            result.id,
          ]);
        assert.equal(job.package_version, file.version);
        const next = await load(id);
        await f.packages.install(f.actor, next, (await pkg()).revision);
        await f.packages.change(f.actor, id, (await pkg()).revision, "disable");
        await assert.rejects(submit);
        await assert.rejects(
          f.packages.install(f.actor, file, (await pkg()).revision, true),
          /已停止导入/,
        );
        await f.packages.change(f.actor, id, (await pkg()).revision, "remove");
        assert.equal((await pkg()).removing, true);
        f.p.registry = new PluginRegistry();
        await f.db.query(
          "UPDATE connections SET queue_health_revision=revision,queue_health=$2 WHERE id=$1",
          [
            service.id,
            JSON.stringify({ ready: true, checked: Date.now() / 1000 }),
          ],
        );
        const executor = new Executor(f.p);
        await executor.execute(job.id);
        if (id === "muse") await executor.execute(job.id);
        const done = await one(
          f.db,
          "SELECT state,error FROM jobs WHERE id=$1",
          [job.id],
        );
        assert.equal(done.state, "completed", JSON.stringify({ done, seen }));
        assert.ok(seen.length > 0);
        await f.packages.finishRemovals();
        assert.deepEqual(await f.packages.list(f.actor), []);
        assert.ok(
          (
            await new OriginalState(f.p).read(f.actor, String(team.public_id))
          ).jobs.some((j: { id: number }) => j.id === result.id),
        );
      } finally {
        server.closeAllConnections();
        await new Promise<void>((r) => server.close(() => r()));
        await f.cleanup();
      }
    },
  );
}
for (const release of ["native", "sandbox"])
  test(
    release +
      " chat package drains accepted replies and enforces its reinstall policy",
    async () => {
      const f = await setup(),
        wire = await chatProviderFixture();
      const native =
        release === "native"
          ? await legacyPackage("compatible-chat")
          : undefined;
      const file = native ?? (await load("compatible-chat"));
      // The transport fixture represents one authorized upstream HTTPS origin.
      const send: typeof chatHttp = (url, init) => {
        assert.equal(url.origin, "https://1.1.1.1");
        return chatHttp(new URL(url.pathname, wire.origin), {
          ...init,
          lookup: undefined,
        });
      };
      const registry = () =>
        new PluginRegistry(
          undefined,
          [],
          release === "sandbox" ? send : undefined,
        );
      f.p.registry = registry();
      const settings = new OriginalChatSettings(f.p),
        chats = new OriginalChats(f.p);
      const models = async () =>
        Object.keys((await settings.config(f.actor)).models).sort();
      const pkg = async () => (await f.packages.list(f.actor))[0];
      const change = async (action: "enable" | "disable" | "remove") =>
        f.packages.change(f.actor, file.id, (await pkg()).revision, action);
      const connect = (model: string) =>
        f.p.createConnection(
          f.actor,
          {
            name: model,
            pluginId: file.id,
            version: file.adapterVersion,
            config:
              release === "native"
                ? wire.config(model)
                : {
                    ...wire.config(model),
                    baseUrl:
                      "https://1.1.1.1" +
                      new URL(wire.config(model).baseUrl).pathname,
                  },
          },
          true,
        );
      try {
        assert.deepEqual(await models(), []);
        if (native) await seedLegacyPackage(f.p, native);
        else await f.packages.install(f.actor, file);
        await connect("gpt-4.1");
        await connect("deepseek-flash");
        await assert.rejects(connect("deepseek-flash"), { status: 409 });
        assert.deepEqual(await models(), []);
        await change("enable");
        assert.deepEqual(await models(), ["deepseek-flash", "gpt-4.1"]);
        await f.db.query("UPDATE wallets SET balance=10");
        const { conversation } = await chats.create(f.actor, {});
        const draft = {
          uid: randomUUID(),
          model: "gpt-4.1",
          text: "插件回复验证",
          expected_revision: conversation.revision,
          price_revision: (await settings.config(f.actor)).pricing.revision,
        };
        const send = () => chats.send(f.actor, conversation.id, draft);
        await change("disable");
        await assert.rejects(send, { status: 403 });
        await change("enable");
        await send();
        const turn = await one(f.db, "SELECT id FROM chat_turns WHERE uid=$1", [
          draft.uid,
        ]);
        await change("remove");
        assert.equal((await pkg()).removing, true);
        assert.deepEqual(await models(), []);
        await send(); // Retrying the accepted UID during removal returns the same turn.
        f.p.registry = registry();
        wire.setWire("stream", {
          raw: 'data: {"choices":[{"delta":{"content":"已完成"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        });
        const runtime = new ChatRuntime(new ChatExecution(chats));
        await runtime.execute(turn.id);
        await runtime.execute(turn.id);
        assert.equal(
          (await chats.get(f.actor, conversation.id)).messages.at(-1)?.content,
          "已完成",
        );
        assert.deepEqual(
          wire.requests.filter((r) => r.body?.stream).map((r) => r.path),
          ["/v1/chat/completions"],
        );
        assert.deepEqual(
          await one(
            f.db,
            "SELECT balance::int,held::int FROM wallets JOIN chat_charges USING(workspace_id) WHERE turn_id=$1",
            [turn.id],
          ),
          { balance: 9, held: 0 },
        );
        await f.packages.finishRemovals();
        assert.deepEqual(await f.packages.list(f.actor), []);
        assert.deepEqual((await settings.read(f.actor)).providers, {});
        if (release === "native") {
          await assert.rejects(f.packages.install(f.actor, file), /已停止导入/);
          return;
        }
        await f.packages.install(f.actor, file);
        assert.ok(
          Object.values((await settings.read(f.actor)).providers).every(
            (p) => !p.configured,
          ),
        );
        await connect("deepseek-flash");
        await change("enable");
        assert.deepEqual(await models(), ["deepseek-flash"]);
      } finally {
        await wire.cleanup();
        await f.cleanup();
      }
    },
  );

test("upgrading a private connection pauses only new admissions and keeps the accepted turn and wallet snapshot", async () => {
  const f = await setup(),
    wire = await chatProviderFixture(),
    legacy = await legacyPackage("compatible-chat"),
    next = await load("compatible-chat");
  let publicProbes = 0;
  const send: typeof chatHttp = async (url, init) => {
    assert.equal(url.origin, "https://1.1.1.1");
    assert.equal(init.method, "GET");
    publicProbes++;
    return {
      status: 200,
      headers: {},
      body: (async function* () {
        yield Buffer.from('{"data":[{"id":"gpt-4.1"}]}');
      })(),
      close() {},
    };
  };
  f.p.registry = new PluginRegistry(undefined, [], send);
  const settings = new OriginalChatSettings(f.p),
    chats = new OriginalChats(f.p);
  try {
    await seedLegacyPackage(f.p, legacy);
    const previous = wire.config("deepseek-flash");
    const { id: privateId } = await f.p.createConnection(
      f.actor,
      {
        pluginId: legacy.id,
        version: legacy.adapterVersion,
        name: "内网服务",
        config: previous,
      },
      true,
    );
    const { id: publicId } = await f.p.createConnection(
      f.actor,
      {
        pluginId: legacy.id,
        version: legacy.adapterVersion,
        name: "公网服务",
        config: {
          provider: "openai",
          baseUrl: "https://1.1.1.1/v1/",
          apiKey: "test-public-key",
        },
      },
      true,
    );
    await f.packages.change(f.actor, legacy.id, 1, "enable");
    await f.db.query("UPDATE wallets SET balance=10");
    const { conversation } = await chats.create(f.actor, {});
    const draft = {
      uid: randomUUID(),
      model: "deepseek-flash",
      text: "冻结的请求",
      expected_revision: conversation.revision,
      price_revision: (await settings.config(f.actor)).pricing.revision,
    };
    await chats.send(f.actor, conversation.id, draft);
    const frozen = await one(f.db, "SELECT * FROM chat_turns WHERE uid=$1", [
      draft.uid,
    ]);
    const [pkg] = await f.packages.list(f.actor);
    await f.packages.install(f.actor, next, pkg.revision);
    assert.equal(publicProbes, 1);
    const rows = await f.p.studioConnections(f.actor);
    assert.equal(
      rows.find((r) => r.id === privateId)?.addressPause,
      "non-public",
    );
    assert.equal(rows.find((r) => r.id === publicId)?.addressPause, undefined);
    const saved = await one(f.db, "SELECT * FROM connections WHERE id=$1", [
      privateId,
    ]);
    assert.equal(saved.enabled, true);
    assert.deepEqual(f.p.vault.open(saved.config), previous);
    assert.equal(saved.plugin_version, next.adapterVersion);
    assert.deepEqual(Object.keys((await settings.config(f.actor)).models), [
      "gpt-4.1",
    ]);
    f.p.registry = new PluginRegistry(undefined, [], send);
    wire.setWire("stream", {
      raw: 'data: {"choices":[{"delta":{"content":"完成"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n',
    });
    await chats.send(f.actor, conversation.id, draft);
    await new ChatRuntime(new ChatExecution(chats)).execute(frozen.id);
    const completed = await one(f.db, "SELECT * FROM chat_turns WHERE id=$1", [
      frozen.id,
    ]);
    assert.equal(completed.plugin_version, legacy.adapterVersion);
    assert.equal(completed.config_snapshot, frozen.config_snapshot);
    assert.equal(
      (await chats.get(f.actor, conversation.id)).messages.at(-1)?.content,
      "完成",
    );
    const fresh = (await chats.create(f.actor, {})).conversation;
    await assert.rejects(
      chats.send(f.actor, fresh.id, {
        ...draft,
        uid: randomUUID(),
        expected_revision: fresh.revision,
        price_revision: (await settings.config(f.actor)).pricing.revision,
      }),
      { status: 409 },
    );
    assert.deepEqual(
      await one(
        f.db,
        "SELECT balance::int, held::int FROM wallets JOIN chat_charges USING(workspace_id) WHERE turn_id=$1",
        [frozen.id],
      ),
      { balance: 9, held: 0 },
    );
    const change = {
      revision: saved.revision,
      enabled: true,
      concurrency: 1,
      preserveCredentials: true,
    };
    await assert.rejects(
      f.p.updateConnection(f.actor, privateId, {
        ...change,
        config: { baseUrl: "https://1.1.1.1/" },
      }),
      /重新填写密钥/,
    );
    await f.p.updateConnection(f.actor, privateId, {
      ...change,
      config: { baseUrl: "https://1.1.1.1/", apiKey: "new-key" },
    });
    assert.deepEqual(
      Object.keys((await settings.config(f.actor)).models).sort(),
      ["deepseek-flash", "gpt-4.1"],
    );
    assert.equal(
      (await f.p.studioConnections(f.actor)).find((r) => r.id === privateId)
        ?.addressPause,
      undefined,
    );
    assert.equal(
      (
        await one(
          f.db,
          "SELECT count(*)::int AS n FROM chat_turns WHERE uid=$1",
          [draft.uid],
        )
      ).n,
      1,
    );
  } finally {
    await wire.cleanup();
    await f.cleanup();
  }
});

test("sandbox chat import freezes the program, requires HTTP and secrets, and reloads without a native module", async () => {
  const f = await setup(),
    file = await load("compatible-chat");
  try {
    const preview = await f.packages.preview(f.actor, file);
    assert.match(JSON.stringify(preview), /注入连接密钥/);
    assert.equal(Object.hasOwn(file, "adapterModule"), false);
    const denied = structuredClone(file);
    denied.contributes!.hostCapabilities = ["http"];
    await assert.rejects(f.packages.install(f.actor, denied), /密钥注入/);
    await f.packages.install(f.actor, file);
    const restarted = new PluginRegistry();
    const plugin = await restarted.resolve(f.db, file.id, file.adapterVersion);
    assert.equal(plugin.chatProvider!({ provider: "deepseek" }), "deepseek");
    assert.equal(
      await plugin.health(
        { provider: "deepseek", baseUrl: "https://127.0.0.1" },
        new AbortController().signal,
      ),
      false,
    );
    assert.equal(
      await one(
        f.db,
        "SELECT 1 FROM studio_adapter_modules WHERE id=$1 AND version=$2",
        [file.id, file.adapterVersion],
      ),
      undefined,
    );
    const changed = structuredClone(file);
    const [major, minor, patch] = file.version.split(".").map(Number);
    changed.version = `${major}.${minor}.${patch + 1}`;
    const chat = changed.manifest!.chat as { sandbox: { program: string } };
    chat.sandbox.program += " ";
    const [installed] = await f.packages.list(f.actor);
    await assert.rejects(
      f.packages.install(f.actor, changed, installed.revision),
      /同一插件版本内容不可修改/,
    );
  } finally {
    await f.cleanup();
  }
});

test("GPU package installs its administrator panel while disabled and removes the pairing capability", async () => {
  const f = await setup("036_plugin_data.sql"),
    file = await legacyPackage("gpu");
  const app = await createOriginalApp(f.p);
  try {
    await assert.rejects(
      f.packages.install(f.actor, {
        ...file,
        adapterModule: Buffer.from("modified").toString("base64"),
      }),
      /已停止导入/,
    );
    await seedLegacyPackage(f.p, file);
    const state = new OriginalState(f.p);
    assert.equal(
      (await state.read(f.actor)).gpu_node_settings.title,
      "GPU 节点",
    );
    const nodes = new OriginalNodes(f.p);
    await assert.rejects(
      nodes.pair(
        { ...f.actor, role: "member" },
        { name: "test", models: ["MiniMax H3"] },
      ),
      { status: 403 },
    );
    await app.listen(0, "127.0.0.1");
    const url = await app.getUrl(),
      voice = "breeze-tts-2",
      token = secret();
    const call = async (path: string, init: RequestInit = {}) => {
      const r = await fetch(url + path, {
        ...init,
        headers: { authorization: "Bearer " + token, ...init.headers },
      });
      const data = await r.json();
      assert.equal(r.status, 200, JSON.stringify(data));
      return data;
    };
    const post = (path: string, body: object) =>
      call(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const installed = await fetch(url + "/connect/agent.tgz");
    assert.deepEqual(
      Buffer.from(await installed.arrayBuffer()),
      Buffer.from(file.nodeClient!["agent.tgz"], "base64"),
    );
    const pairing = await nodes.pair(f.actor, {
      name: "test",
      models: [voice],
    });
    await post("/agent/enroll", {
      code: pairing.command.split(" ").at(-1),
      secret: token,
    });
    await post("/agent/heartbeat", { stage: "ready", ready_models: [voice] });
    await f.packages.change(f.actor, "gpu", 1, "enable");
    const catalog = new StudioCatalog(f.db),
      prices = await catalog.prices();
    await f.db.transaction((sql) =>
      catalog.savePrices(
        sql,
        Object.fromEntries(prices.items.map((t) => [t.key, 0])),
        prices.revision,
      ),
    );
    const gen = new OriginalGeneration(f.p),
      job = await gen.submit(
        f.actor,
        await gen.parse("audio", {
          uid: randomUUID(),
          prompt: "free test",
          model: voice,
        }),
      );
    await f.packages.change(f.actor, "gpu", 2, "disable");
    const claimed = (await call("/agent/claim", { method: "POST" })).job;
    assert.equal(claimed.id, job.id);
    const snapshot = async () =>
      Promise.all(
        ["jobs", "ledger", "wallets", "gpu_pairings", "gpu_nodes"].map(
          async (table) =>
            financialRows(table, (await f.db.query("SELECT * FROM " + table + " ORDER BY 1")).rows),
        ),
      );
    const prior = await snapshot();
    prior[0] = prior[0].map((row) => ({
      ...row,
      source_kind: "plugin",
      route_revision_id: null,
      price_revision_id: null,
      native_snapshot: null,
      native_polling_url: null,
      meter: null,
      metered_by_second: false,
    }));
    await migrate(f.db);
    assert.deepEqual(await snapshot(), prior);
    assert.equal(
      (await call("/agent/claim", { method: "POST" })).job.ticket,
      claimed.ticket,
    );
    const wav = wavFixture();
    for (let i = 44; i < wav.length; i += 2) wav.writeInt16LE(1100, i);
    const delivered = await call("/agent/jobs/" + job.id + "/result", {
      method: "PUT",
      body: new Uint8Array(wav),
      headers: {
        "X-Job-Ticket": claimed.ticket,
        "X-SHA256": createHash("sha256").update(wav).digest("hex"),
        "Content-Type": "application/octet-stream",
      },
    });
    assert.ok(delivered.id);
    assert.equal(
      Number(
        (await one(f.db, "SELECT price FROM jobs WHERE public_id=$1", [job.id]))
          .price,
      ),
      0,
    );
    await f.packages.change(f.actor, file.id, 3, "remove");
    assert.equal((await state.read(f.actor)).gpu_node_settings, null);
    assert.equal((await fetch(url + "/connect/agent.tgz")).status, 404);
    await assert.rejects(f.packages.install(f.actor, file), /已停止导入/);
  } finally {
    await app.close();
    await f.cleanup();
  }
});
test("update source pins package identity and checksum before activation and preserves disabled state", async () => {
  const f = await setup(),
    file = await load("muse"),
    updates = new StudioUpdates(f.p),
    next = {
      ...file,
      version: file.version.replace(/\.(\d+)$/, (_, n) => "." + (Number(n) + 1)),
    },
    raw = JSON.stringify(next);
  let digest = createHash("sha256").update(raw).digest("hex");
  const server = createServer((req, res) => {
    assert.equal(req.headers.authorization, "Bearer read-only");
    res.end(
      req.url === "/update.json"
        ? JSON.stringify({
            id: file.id,
            version: next.version,
            package: "release.json",
            notes: "更新测试",
            sha256: digest,
          })
        : raw,
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await f.packages.install(f.actor, file);
    await updates.configure(f.actor, file.id, {
      revision: 1,
      url:
        "http://127.0.0.1:" +
        (server.address() as { port: number }).port +
        "/update.json",
      token: "read-only",
    });
    await updates.check(file.id);
    const row = (await f.packages.list(f.actor))[0];
    assert.ok(!JSON.stringify(row).includes("read-only"));
    assert.equal(row.updateInfo.version, next.version);
    digest = "0".repeat(64);
    await assert.rejects(
      updates.check(file.id, {
        actor: f.actor,
        sha256: row.updateInfo.sha256,
        revision: row.revision,
      }),
      /校验失败/,
    );
    digest = row.updateInfo.sha256;
    await updates.check(file.id, {
      actor: f.actor,
      sha256: digest,
      revision: row.revision,
    });
    assert.equal((await f.packages.list(f.actor))[0].enabled, false);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await f.cleanup();
  }
});

test("portable image outputs use the host decoder before storage and settlement", async () => {
  const f = await setup();
  const id = "portable-image",
    model = id + "-model";
  let bytes = await sharp({
    create: { width: 24, height: 16, channels: 3, background: "#345678" },
  })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  const seen = { count: 0 };
  const server = createServer((_req, res) => {
    seen.count++;
    res.end(
      JSON.stringify({
        url: "data:image/jpeg;base64," + bytes.toString("base64"),
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl =
    "http://127.0.0.1:" + (server.address() as { port: number }).port;
  const file = {
    format: 1,
    id,
    label: id,
    version: "1.0.0",
    adapterVersion: "1.0.0",
    contributes: { version: 1, hostCapabilities: ["media"] },
    manifest: {
      id,
      label: id,
      version: "1.0.0",
      contractVersion: 1,
      mode: "request",
      originalSubmission: { version: 3 },
      artifactValidation: {
        version: 3,
        errors: {
          imageFormat: "图片格式不受支持",
          imageDecode: "无法解码图片",
          video: "视频无效",
          failed: "未保存成品",
        },
      },
      configSchema: {
        type: "object",
        properties: {
          baseUrl: { type: "string" },
          apiKey: { type: "string", writeOnly: true },
        },
        required: ["baseUrl", "apiKey"],
      },
      models: [
        {
          id: model,
          label: model,
          kind: "image",
          inputSchema: {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
          studio: {
            order: 1,
            priceOrder: 1,
            descriptor: { kind: "image", label: model },
            prices: [
              {
                tier: "standard",
                amount: 1,
                label: "图片",
                match: { type: "object" },
              },
            ],
          },
        },
      ],
    },
    program:
      "({request(){return {path:'/images',body:{}}},result({raw}){return {state:'completed',artifacts:[{url:raw.url}]}}})",
  };
  try {
    await assert.rejects(
      f.packages.install(f.actor, { ...file, contributes: { version: 1 } }),
      /media/,
    );
    await f.packages.install(f.actor, file);
    await f.p.createConnection(
      f.actor,
      {
        pluginId: id,
        version: file.adapterVersion,
        name: id,
        config: { baseUrl, apiKey: "fixture" },
      },
      true,
    );
    await f.packages.change(f.actor, id, 1, "enable");
    await f.db.query("UPDATE wallets SET balance=10");
    const gen = new OriginalGeneration(f.p);
    const execute = async () => {
      const { id: publicId } = await gen.submit(
        f.actor,
        await gen.parse("image", {
          model,
          prompt: "fixture",
          uid: randomUUID(),
          params: {},
        }),
      );
      const job = await one(f.db, "SELECT id FROM jobs WHERE public_id=$1", [
        publicId,
      ]);
      const executor = new Executor(f.p);
      await executor.execute(job.id);
      await executor.execute(job.id);
      return one(f.db, "SELECT * FROM jobs WHERE id=$1", [job.id]);
    };
    const ok = await execute();
    assert.equal(ok.state, "completed", ok.error);
    const asset = await one(
      f.db,
      "SELECT a.* FROM assets a JOIN job_assets j ON a.id=j.asset_id WHERE j.job_id=$1 AND j.role='output'",
      [ok.id],
    );
    assert.equal(asset.metadata.width, 16);
    assert.equal(asset.metadata.height, 24);
    assert.deepEqual(await f.p.storage.read(asset.object_key), bytes);
    bytes = Buffer.from("invalid");
    const bad = await execute();
    assert.equal(bad.state, "failed");
    assert.equal(bad.error, "无法解码图片");
    assert.equal(seen.count, 2);
    assert.equal(
      (
        await one(
          f.db,
          "SELECT count(*)::int AS refunds FROM ledger WHERE job_id=$1 AND action='refund'",
          [bad.id],
        )
      ).refunds,
      1,
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    await f.cleanup();
  }
});

test("portable packages share a declared model across services without changing frozen jobs", async () => {
  const f = await setup(),
    app = await createOriginalApp(f.p),
    paths: string[] = [];
  const server = createServer(async (req, res) => {
    paths.push(req.url!);
    assert.ok(req.headers.authorization?.startsWith("Bearer private-"));
    res.end(JSON.stringify({ message: "fixture rejected" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl =
    "http://127.0.0.1:" + (server.address() as { port: number }).port;
  const model = {
    id: "shared-audio",
    label: "共享语音",
    kind: "audio",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    studio: {
      order: 1,
      priceOrder: 1,
      descriptor: { kind: "audio", label: "共享语音" },
      prices: [
        {
          tier: "standard",
          label: "语音",
          amount: 0,
          match: { type: "object" },
        },
      ],
    },
  };
  const spec = (id: string) => ({
    format: 1,
    id,
    version: "1.0.0",
    adapterVersion: "1.0.0",
    label: id,
    equivalentModels: [model.id],
    manifest: {
      id,
      label: id,
      version: "1.0.0",
      contractVersion: 1,
      mode: "request",
      models: [model],
      originalSubmission: { version: 3 },
      configSchema: {
        type: "object",
        properties: {
          baseUrl: { type: "string" },
          apiKey: { type: "string", writeOnly: true },
        },
        required: ["baseUrl", "apiKey"],
      },
    },
    program:
      "({request(){return {path:'/" +
      id +
      "',body:{}}},result({raw}){return {state:'failed',error:raw.message}}})",
  });
  try {
    await app.listen(0, "127.0.0.1");
    const services: string[] = [];
    for (const id of ["station-a", "station-b"]) {
      const file = spec(id);
      await f.packages.install(f.actor, file);
      const { id: service } = await f.p.createConnection(
        f.actor,
        {
          pluginId: id,
          version: file.adapterVersion,
          name: id,
          config: { baseUrl, apiKey: "private-" + id },
        },
        true,
      );
      services.push(service);
      await f.packages.change(f.actor, id, 1, "enable");
    }
    const pkgs = () => f.packages.list(f.actor);
    assert.equal((await pkgs())[0].choices[0].services.length, 2);
    const gen = new OriginalGeneration(f.p),
      userKey = randomUUID();
    const submit = async (uid: string) =>
      gen.submit(
        f.actor,
        await gen.parse("audio", {
          model: model.id,
          prompt: "fixture",
          uid,
          params: {},
        }),
      );
    const old = await submit(userKey);
    const response = await fetch(
      (await app.getUrl()) + "/api/admin/plugins/station-b/model",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "fm_session=" + f.session,
        },
        body: JSON.stringify({
          revision: 2,
          service: services[1],
          model: model.id,
          enabled: true,
          label: "试音",
        }),
      },
    );
    assert.equal(response.status, 201, await response.text());
    assert.deepEqual(await submit(userKey), old);
    const fresh = await submit(randomUUID());
    f.p.registry = new PluginRegistry();
    for (const [job, service] of [
      [old, services[0]],
      [fresh, services[1]],
    ] as const) {
      const frozen = await one(f.db, "SELECT * FROM jobs WHERE public_id=$1", [
        job.id,
      ]);
      assert.equal(frozen.connection_id, service);
      await new Executor(f.p).execute(frozen.id);
      assert.equal(
        (await one(f.db, "SELECT state FROM jobs WHERE id=$1", [frozen.id]))
          .state,
        "failed",
      );
    }
    assert.deepEqual(paths, ["/station-a", "/station-b"]);
    const state = await new OriginalState(f.p).read(f.actor);
    assert.deepEqual(Object.keys(state.model_catalog), [model.id]);
    assert.equal(state.model_catalog[model.id].label, "试音");
    const previous = spec("station-b"),
      next = {
        ...previous,
        version: "2.0.0",
        adapterVersion: "2.0.0",
        manifest: {
          ...previous.manifest,
          version: "2.0.0",
          configSchema: {
            ...previous.manifest.configSchema,
            additionalProperties: false,
            properties: {
              ...previous.manifest.configSchema.properties,
              tenant: { type: "string", writeOnly: true },
            },
            required: ["baseUrl", "apiKey", "tenant"],
          },
        },
      };
    const pkg = async () => (await pkgs()).find((p) => p.id === "station-b")!;
    const preview = await f.packages.preview(f.actor, next);
    assert.deepEqual(
      preview.missing.map((s) => s.fields.map((f) => f.key)),
      [["tenant"]],
    );
    await assert.rejects(
      f.packages.install(f.actor, next, (await pkg()).revision),
      /缺少/,
    );
    assert.equal((await pkg()).version, "1.0.0");
    await f.packages.install(f.actor, next, (await pkg()).revision, false, {
      [services[1]]: { tenant: "test-tenant" },
    });
    await f.packages.install(f.actor, previous, (await pkg()).revision, true);
    assert.equal((await pkg()).version, "1.0.0");
    const requestsBefore = paths.length;
    const { program: _program, manifest, ...header } = previous;
    await assert.rejects(
      f.packages.install(
        f.actor,
        {
          ...header,
          version: "3.0.0",
          remote: { endpoint: baseUrl, manifest },
        },
        (await pkg()).revision,
      ),
      /不能向新的服务地址/,
    );
    assert.equal(paths.length, requestsBefore);

    await f.packages.change(
      f.actor,
      "station-b",
      (await pkg()).revision,
      "remove",
    );
    const catalog = new StudioCatalog(f.db);
    const remaining = await catalog.prices();
    assert.deepEqual(
      remaining.items.map((price) => price.model),
      [model.id],
    );
    assert.ok(Object.hasOwn(await catalog.catalog(), model.id));
    await f.db.transaction((sql) =>
      catalog.savePrices(
        sql,
        { [remaining.items[0].key]: 3 },
        remaining.revision,
      ),
    );
    const [last] = await pkgs();
    await f.packages.change(f.actor, last.id, last.revision, "remove");
    assert.deepEqual((await catalog.prices()).items, []);
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await f.cleanup();
  }
});

test("an authenticated Git update uses the repository default branch and its committed package", async () => {
  const f = await setup(),
    file = await load("muse"),
    next = { ...file, version: "2.3.0" };
  const repo = join(f.directory, "updates.git"),
    work = join(f.directory, "source");
  const git = (args: string[], cwd: string) =>
    execFileSync("git", args, { cwd, stdio: "pipe" });
  const raw = JSON.stringify(next),
    sha256 = createHash("sha256").update(raw).digest("hex");
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer fixture-read") {
      res.writeHead(401).end();
      return;
    }
    try {
      const url = new URL(req.url!, "http://localhost"),
        chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const out = execFileSync("git", ["http-backend"], {
        env: {
          PATH: process.env.PATH,
          GIT_PROJECT_ROOT: f.directory,
          GIT_HTTP_EXPORT_ALL: "1",
          PATH_INFO: url.pathname,
          QUERY_STRING: url.search.slice(1),
          REQUEST_METHOD: req.method!,
          CONTENT_TYPE: req.headers["content-type"] || "",
          REMOTE_USER: "fixture",
        },
        input: Buffer.concat(chunks),
      });
      const split = out.indexOf("\r\n\r\n");
      assert.ok(split > 0);
      for (const line of out.subarray(0, split).toString().split("\r\n")) {
        const i = line.indexOf(":");
        res.setHeader(line.slice(0, i), line.slice(i + 1).trim());
      }
      res.end(out.subarray(split + 4));
    } catch {
      res.writeHead(500).end();
    }
  });
  try {
    await mkdir(work);
    git(["init", "-q", "-b", "stable"], work);
    await writeFile(join(work, "release.json"), raw);
    await writeFile(
      join(work, "update.json"),
      JSON.stringify({
        id: file.id,
        version: next.version,
        notes: "私有仓库测试",
        package: "release.json",
        sha256,
      }),
    );
    git(["add", "."], work);
    git(
      [
        "-c",
        "user.name=fixture",
        "-c",
        "user.email=fixture@localhost",
        "commit",
        "-qm",
        "fixture",
      ],
      work,
    );
    git(["clone", "--bare", "-q", work, repo], work);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const updates = new StudioUpdates(f.p);
    await f.packages.install(f.actor, file);
    await updates.configure(f.actor, file.id, {
      revision: 1,
      url:
        "http://127.0.0.1:" +
        (server.address() as { port: number }).port +
        "/updates.git",
      token: "fixture-read",
    });
    assert.equal((await updates.check(file.id))?.version, next.version);
    await updates.check(file.id, { actor: f.actor, revision: 2, sha256 });
    assert.equal((await f.packages.list(f.actor))[0].version, next.version);
  } finally {
    server.closeAllConnections();
    if (server.listening)
      await new Promise<void>((r) => server.close(() => r()));
    await f.cleanup();
  }
});

test("a previously restored chat connection adopts the packaged adapter on restart", async () => {
  const f = await databaseFixture("033_studio_plugin_profile.sql"),
    file = await legacyPackage("compatible-chat");
  try {
    await f.p.registry.initializeStudio(f.db, false);
    await f.db.transaction((sql) =>
      f.p.registry.installStudioPackage(sql, file.id, file.adapterVersion),
    );
    const identity = new OriginalIdentity(f.p),
      user = { name: "admin", password: randomUUID() };
    await identity.bootstrap({ ...user, nickname: "对话管理员" });
    const actor = await identity.actor(await identity.login(user, "upgrade"));
    const { id } = await f.p.createConnection(actor, {
      name: "已有对话服务",
      pluginId: file.id,
      version: file.adapterVersion,
      config: { provider: "deepseek", apiKey: "fixture-key" },
    });
    await f.p.updateConnection(actor, id, {
      revision: 1,
      enabled: true,
      concurrency: 1,
    });
    await assert.rejects(
      f.p.updateConnection(actor, id, {
        revision: 2,
        enabled: true,
        concurrency: 1,
        preserveCredentials: true,
        config: { baseUrl: "http://127.0.0.1" },
      }),
      /切换服务地址/,
    );
    await f.db.query(
      await readFile("migrations/034_studio_packages.sql", "utf8"),
    );
    // Simulate a previous platform boot which restored the historical adapter.
    await f.db.query(
      `UPDATE studio_package_releases SET package=package||'{"restored":true}'::jsonb WHERE id=$1`,
      [file.id],
    );
    const registry = (f.p.registry = new PluginRegistry());
    await registry.initializeStudio(f.db, false);
    await registry.initializeStudio(f.db, false);
    const [pkg] = await new StudioPackages(f.p).list(actor);
    assert.equal(pkg.version, file.version);
    assert.equal(pkg.enabled, true);
    assert.deepEqual(
      await one(
        f.db,
        "SELECT version,code FROM studio_adapter_modules WHERE id=$1",
        [file.id],
      ),
      undefined,
    );
    assert.deepEqual(
      Object.keys((await new OriginalChatSettings(f.p).config(actor)).models),
      ["deepseek-flash"],
    );
    assert.equal((await f.p.studioConnections(actor))[0].id, id);
  } finally {
    await f.cleanup();
  }
});

test("current installation upgrades its configured GPU service without requiring fresh pairing", async () => {
  const f = await databaseFixture("033_studio_plugin_profile.sql");
  const file = await legacyPackage("gpu");
  try {
    await f.p.registry.initializeStudio(f.db, false);
    await f.db.transaction((sql) =>
      f.p.registry.installStudioPackage(sql, file.id, file.adapterVersion),
    );
    const identity = new OriginalIdentity(f.p),
      user = { name: "admin", password: randomUUID() };
    await identity.bootstrap({ ...user, nickname: "节点管理员" });
    const actor = await identity.actor(
      await identity.login(user, "upgrade-test"),
    );
    const service = await f.p.createConnection(
      actor,
      {
        name: "原有节点服务",
        pluginId: "gpu",
        version: file.adapterVersion,
        config: {},
      },
      false,
    );
    await f.p.updateConnection(actor, service.id, {
      revision: 1,
      enabled: true,
      concurrency: 1,
    });
    const nodes = new OriginalNodes(f.p),
      pair = await nodes.pair(actor, {
        name: "现有机器",
        models: ["breeze-tts-2"],
      }),
      token = secret();
    await nodes.enroll({
      code: pair.command.split(" ").at(-1)!,
      secret: token,
    });
    const before = await nodes.registration("Bearer " + token);
    await f.db.query(
      await readFile("migrations/034_studio_packages.sql", "utf8"),
    );
    const registry = (f.p.registry = new PluginRegistry());
    await registry.initializeStudio(f.db, false);
    await registry.initializeStudio(f.db, false);
    const [pkg] = await new StudioPackages(f.p).list(actor);
    assert.equal(pkg.version, file.version);
    assert.equal(pkg.enabled, true);
    await registry.requireNodeExtension(f.db);
    assert.deepEqual(
      await new OriginalNodes(f.p).registration("Bearer " + token),
      before,
    );
    assert.equal((await f.p.studioConnections(actor))[0].id, service.id);
  } finally {
    await f.cleanup();
  }
});

test("installed settings pages isolate values by package, reject stale saves and survive renames", async () => {
  const f = await setup();
  try {
    const pages = [
      {
        id: "defaults",
        title: "导出偏好",
        view: "fields" as const,
        fields: [{ id: "format", label: "格式", options: ["SRT", "WebVTT"] }],
      },
    ];
    const first = { ...(await load("muse")), settingsPages: pages };
    const second = { ...(await load("flow")), settingsPages: pages };
    const state = new OriginalState(f.p);
    const read = async () => (await state.read(f.actor)).settings_pages;
    assert.deepEqual(await read(), []);
    await assert.rejects(
      f.packages.install(f.actor, {
        ...first,
        settingsPages: [...pages, ...pages],
      }),
    );
    await f.packages.install(f.actor, first);
    await f.packages.install(f.actor, second);
    const save = (revision: number, value: string) =>
      f.packages.savePage(f.actor, first.id, "defaults", revision, {
        format: value,
      });
    await assert.rejects(
      f.packages.savePage(
        { ...f.actor, role: "member" },
        first.id,
        "defaults",
        1,
        { format: "SRT" },
      ),
      { status: 403 },
    );
    await assert.rejects(save(1, "unknown"), { status: 400 });
    await save(1, "WebVTT");
    await assert.rejects(save(1, "SRT"), { status: 409 });
    const upgraded = {
      ...first,
      version: first.version.replace(
        /\.(\d+)$/,
        (_, n) => "." + (Number(n) + 1),
      ),
      settingsPages: [
        { ...pages[0], title: "字幕选项" },
        { ...pages[0], id: "other" },
      ],
    };
    await f.packages.install(f.actor, upgraded, 2);
    assert.deepEqual(
      (await read()).map(
        (page: {
          plugin: string;
          title: string;
          values: { format: string };
        }) => [page.plugin, page.title, page.values.format],
      ),
      [
        ["flow", "导出偏好", "SRT"],
        ["muse", "字幕选项", "WebVTT"],
        ["muse", "导出偏好", "SRT"],
      ],
    );
    await f.packages.change(f.actor, first.id, 3, "remove");
    await assert.rejects(save(4, "SRT"), { status: 404 });
    assert.equal((await read()).length, 1);
    await f.packages.install(f.actor, first);
    assert.deepEqual((await read())[1].values, { format: "SRT" });
  } finally {
    await f.cleanup();
  }
});

test("blank canvases save sticky edits and list runs across zero-plugin, v3 package and removed-package states", async () => {
  const f = await setup();
  try {
    const canvases = new OriginalCanvases(f.p);
    const runs = new OriginalCanvasRuns(f.p);
    const ext = await load("example-extension");
    const canvas = await canvases.create(f.actor, { title: "未命名画布" });
    assert.deepEqual(await runs.list(f.actor, canvas.id), { runs: [] });

    const r2 = await canvases.save(f.actor, canvas.id, {
      expected_revision: 1,
      title: "零插件便签画布",
      document: {
        nodes: [
          { id: "sticky-1", type: "sticky", x: 0, y: 0, text: "记录想法" },
        ],
      },
    });
    assert.equal(r2.revision, 2);

    await f.packages.install(f.actor, ext);
    assert.deepEqual(await runs.list(f.actor, canvas.id), { runs: [] });
    const r3 = await canvases.save(f.actor, canvas.id, {
      expected_revision: 2,
      title: "安装 v3 扩展后保存",
      document: {
        nodes: [
          { id: "sticky-1", type: "sticky", x: 0, y: 0, text: "已更新便签" },
          {
            id: "img-1",
            type: "image",
            x: 320,
            y: 0,
            params: { model: "example-extension-image" },
          },
        ],
      },
    });
    assert.equal(r3.revision, 3);
    await assert.rejects(
      canvases.save(f.actor, canvas.id, {
        expected_revision: 3,
        title: "错误节点类型",
        document: {
          nodes: [
            {
              id: "vid-1",
              type: "video",
              x: 0,
              y: 0,
              params: { model: "example-extension-image" },
            },
          ],
        },
      }),
      { status: 400, message: "节点模型与生成类型不匹配" },
    );

    const [installed] = await f.packages.list(f.actor);
    await f.packages.change(f.actor, ext.id, installed.revision, "remove");
    assert.deepEqual(await runs.list(f.actor, canvas.id), { runs: [] });
    const r4 = await canvases.save(f.actor, canvas.id, {
      expected_revision: 3,
      title: "移除插件后仍可编辑便签",
      document: {
        nodes: [
          {
            id: "sticky-1",
            type: "sticky",
            x: 0,
            y: 0,
            text: "卸载后继续编辑",
          },
          { id: "img-blank", type: "image", x: 320, y: 0 },
        ],
      },
    });
    assert.equal(r4.revision, 4);
    await assert.rejects(
      canvases.save(f.actor, canvas.id, {
        expected_revision: 4,
        title: "引用已移除模型",
        document: {
          nodes: [
            {
              id: "img-1",
              type: "image",
              x: 0,
              y: 0,
              params: { model: "example-extension-image" },
            },
          ],
        },
      }),
      { status: 400, message: "节点模型与生成类型不匹配" },
    );
  } finally {
    await f.cleanup();
  }
});

test("a portable node pool pairs, claims and settles its pinned release alongside GPU", async (t) => {
  const f = await setup();
  t.after(() => f.cleanup());
  const file = await nodePoolFixture();
  const gpu = await legacyPackage("gpu");
  await seedLegacyPackage(f.p, gpu);
  await assert.rejects(
    f.packages.preview(f.actor, {
      ...file,
      program:
        "({capabilities:1,eligible(){},dispatch(){},receipt(){},artifactRules(){}})",
    }),
    { status: 400 },
  );
  await assert.rejects(
    f.packages.install(f.actor, {
      ...file,
      nodeClient: {
        ...file.nodeClient,
        "agent.tgz": Buffer.from("broken").toString("base64"),
      },
    }),
    { status: 400 },
  );
  await f.packages.install(f.actor, file);
  await f.packages.change(f.actor, file.id, 1, "enable");
  const app = await createOriginalApp(f.p);
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const url = await app.getUrl();
  const root = "/agent/" + file.id;
  const token = secret();
  const request = async (path: string, body?: object, expected = 200) => {
    const response = await fetch(url + path, {
      method: body ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        cookie: "fm_session=" + f.session,
        authorization: "Bearer " + token,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    assert.equal(response.status, expected, JSON.stringify(data));
    return data;
  };
  const client = await fetch(url + root + "/client/agent.tgz");
  assert.deepEqual(
    Buffer.from(await client.arrayBuffer()),
    Buffer.from(file.nodeClient!["agent.tgz"], "base64"),
  );
  const pair = await request(
    "/api/plugins/" + file.id + "/pages/nodes/actions/pair",
    { payload: { name: "test", models: ["pool-fixture-image"] } },
  );
  const code = pair.result.value.split(" ").at(-1);
  await request("/agent/enroll", { code, secret: token }, 403);
  await request(root + "/enroll", { code, secret: token });
  await request(root + "/enroll", { code, secret: secret() }, 403);
  await request("/agent/registration", undefined, 403);
  await request(root + "/heartbeat", {
    stage: "ready",
    capabilities: { ready: true },
  });
  const gen = new OriginalGeneration(f.p);
  const catalog = new StudioCatalog(f.db);
  const prices = await catalog.prices();
  await f.db.transaction((sql) =>
    catalog.savePrices(
      sql,
      Object.fromEntries(prices.items.map((p) => [p.key, 0])),
      prices.revision,
    ),
  );
  const job = await gen.submit(
    f.actor,
    await gen.parse("image", {
      uid: randomUUID(),
      model: "pool-fixture-image",
      prompt: "test",
      params: {},
    }),
  );
  const [maj, min, pat] = file.version.split(".").map(Number);
  const newer = {
    ...file,
    version: `${maj}.${min}.${pat + 1}`,
    program: file.program!.replace(
      "return { prompt: job.input.prompt };",
      "return { updated: true };",
    ),
  };
  await f.packages.install(f.actor, newer, 2);
  const claim = (await request(root + "/claim", {})).job;
  assert.equal(claim.id, job.id);
  assert.deepEqual(claim.instruction, { prompt: "test" });
  assert.equal((await request(root + "/claim", {})).job.ticket, claim.ticket);
  const heartbeat = await request(root + "/heartbeat", {
    stage: "busy",
    ticket: claim.ticket,
    capabilities: { ready: true, comfy_object_info_hash: "legacy-info-hash" },
  });
  assert.equal(heartbeat.held, true);
  const bytes = await sharp({
    create: { width: 12, height: 12, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  const endpoint = root + "/jobs/" + job.id + "/result";
  const result = async (data: Buffer, report: unknown) =>
    fetch(url + endpoint, {
      method: "PUT",
      body: new Uint8Array(data),
      headers: {
        authorization: "Bearer " + token,
        "X-Job-Ticket": claim.ticket,
        "X-SHA256": createHash("sha256").update(data).digest("hex"),
        "X-Job-Timing": JSON.stringify(report),
      },
    });
  assert.equal((await result(bytes, {})).status, 422);
  assert.equal(
    (await result(Buffer.from("invalid"), { prompt_id: "test" })).status,
    422,
  );
  const [a, b] = await Promise.all([
    result(bytes, { prompt_id: "test" }),
    result(bytes, { prompt_id: "test" }),
  ]);
  assert.equal(a.status, 200, await a.clone().text());
  assert.deepEqual(await a.json(), await b.json());
  const settled = await one(
    f.db,
    `SELECT j.state, j.package_version,
     (SELECT count(*)::int FROM job_assets WHERE job_id=j.id AND role='output') AS outputs,
     (SELECT count(*)::int FROM ledger WHERE job_id=j.id AND action='spend') AS charges
     FROM jobs j WHERE j.public_id=$1`,
    [job.id],
  );
  assert.deepEqual(settled, {
    state: "completed",
    package_version: file.version,
    outputs: 1,
    charges: 1,
  });
});

test("GPU 2.0 dispatches H3 and Breeze through its sandbox, validates media and fences protocol changes", async (t) => {
  const f = await setup();
  t.after(() => f.cleanup());
  const file = await load("gpu");
  assert.equal(Object.hasOwn(file, "adapterModule"), false);
  const old = await legacyPackage("gpu");
  await seedLegacyPackage(f.p, old);
  await f.packages.change(f.actor, "gpu", 1, "enable");
  const nodes = new OriginalNodes(f.p, "gpu");
  const oldPair = await nodes.pair(f.actor, {
    name: "旧节点",
    models: ["MiniMax H3"],
  });
  const revoked = secret();
  await nodes.enroll({
    code: oldPair.command.split(" ").at(-1)!,
    secret: revoked,
  });
  await f.packages.install(f.actor, file, 2);
  const app = await createOriginalApp(f.p);
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const url = await app.getUrl(),
    token = secret();
  const call = async (
    path: string,
    body?: object,
    expected = 200,
    bearer = token,
  ) => {
    const r = await fetch(url + path, {
      method: body ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        cookie: "fm_session=" + f.session,
        authorization: "Bearer " + bearer,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json();
    assert.equal(r.status, expected, JSON.stringify(data));
    return data;
  };
  const root = "/agent/gpu";
  await call(root + "/registration", undefined, 403, revoked);
  const panel = "/api/plugins/gpu/pages/nodes";
  assert.equal((await call(panel + "/view", {})).title, "GPU 实例");
  const pair = await call(panel + "/actions/pair", {
    payload: { name: "验收节点", models: ["MiniMax H3", "breeze-tts-2"] },
  });
  assert.match(pair.result.value, /\/agent\/gpu\/client\/install.sh/);
  await call(root + "/enroll", {
    code: pair.result.value.split(" ").at(-1),
    secret: token,
  });
  const beat = {
    stage: "ready",
    ready_models: ["MiniMax H3", "breeze-tts-2"],
    video_steps: [4, 20],
    workflow: "h3-v6-native-inputs-turbo4",
    execution_plan: { mode: "serial" },
  };
  assert.equal(
    (await call(root + "/heartbeat", beat)).execution_mode,
    "serial",
  );
  const lane = (
    device: number,
    gpu_total_gib: number,
    gpu_budget_gib: number,
    ram_budget_gib: number,
  ) => ({
    backend: "cuda",
    device,
    gpu_total_gib,
    gpu_budget_gib,
    ram_budget_gib,
  });
  const parallel = {
    mode: "parallel",
    policy: "gpu-budget-v1",
    lanes: {
      "MiniMax H3": lane(0, 160, 140, 160),
      "breeze-tts-2": lane(1, 48, 24, 64),
    },
    reserve_vram_gib: { "0": 16, "1": 4 },
    ram_total_gib: 320,
    reserve_ram_gib: 32,
  };
  await call(
    root + "/heartbeat",
    { ...beat, execution_plan: { ...parallel, ram_total_gib: 100 } },
    400,
  );
  assert.equal(
    (await call(root + "/heartbeat", { ...beat, execution_plan: parallel }))
      .execution_mode,
    "parallel",
  );
  assert.equal((await call(root + "/claim", {})).job, null);
  await call(root + "/heartbeat", beat);
  const prices = await new StudioCatalog(f.db).prices();
  await f.db.transaction((sql) =>
    new StudioCatalog(f.db).savePrices(
      sql,
      Object.fromEntries(prices.items.map((p) => [p.key, 1])),
      prices.revision,
    ),
  );
  await f.db.query("UPDATE wallets SET balance=10");
  const gen = new OriginalGeneration(f.p);
  const submit = async (
    kind: "video" | "audio",
    model: string,
    extra: object = {},
  ) =>
    gen.submit(
      f.actor,
      await gen.parse(kind, {
        model,
        prompt: "测试",
        uid: randomUUID(),
        ...extra,
      }),
    );
  const h3 = await submit("video", "MiniMax H3", {
    h3: { mode: "frames" },
    sampling_steps: 4,
  });
  const audio = await submit("audio", "breeze-tts-2");
  await assert.rejects(f.packages.install(f.actor, old, 3, true), {
    status: 400,
    message: "旧版原生插件已停止导入，请选择新版沙箱插件包",
  });
  const settled: string[] = [];
  for (const id of [h3.id, audio.id]) {
    const job = (await call(root + "/claim", {})).job;
    assert.equal(job.id, id);
    assert.equal(
      (
        await call(root + "/heartbeat", {
          ...beat,
          stage: "busy",
          ticket: job.ticket,
        })
      ).held,
      true,
    );
    const inst = job.instruction;
    const result = async (data: Buffer, report: object, status: number) => {
      const response = await fetch(url + root + "/jobs/" + id + "/result", {
        method: "PUT",
        body: new Uint8Array(data),
        headers: {
          authorization: "Bearer " + token,
          "X-Job-Ticket": job.ticket,
          "X-SHA256": createHash("sha256").update(data).digest("hex"),
          "X-Job-Timing": JSON.stringify(report),
        },
      });
      const value = await response.json();
      assert.equal(response.status, status, JSON.stringify(value));
      return value;
    };
    let data: Buffer,
      report: Record<string, unknown> = {};
    if (inst.kind === "video") {
      const path = join(f.directory, "fixture.mp4");
      execFileSync("ffmpeg", [
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=s=864x480:r=24",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=32000:cl=stereo",
        "-t",
        String(124 / 24),
        "-threads",
        "2",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        path,
      ]);
      data = await readFile(path);
      const { inputFingerprint } =
        await import("@fumiao/plugin-gpu/artifacts.js");
      report = {
        h3_input_fingerprint: inputFingerprint(inst.h3_inputs),
        sampling_steps: 4,
        fast_mode: true,
      };
      await result(data, { ...report, sampling_steps: 20 }, 422);
      await result(
        data,
        { ...report, h3_input_fingerprint: "0".repeat(64) },
        422,
      );
      await result(data.subarray(0, 100), report, 422);
    } else {
      data = wavFixture();
      await result(data, report, 422);
      data.writeInt16LE(512, 44);
    }
    const first = await result(data, report, 200);
    assert.deepEqual(await result(data, report, 200), first);
    settled.push(first.id);
    await call(root + "/heartbeat", beat);
  }
  assert.equal(new Set(settled).size, 2);
  const ledger = await one(
    f.db,
    "SELECT count(*)::int AS n FROM ledger WHERE job_id IN (SELECT id FROM jobs WHERE plugin_id='gpu' AND package_version=$1 AND state='completed') AND action='spend'",
    [file.version],
  );
  assert.equal(ledger.n, 2);
});

test("sandbox media tools process private workspace assets and remove rolled-back outputs", async (t) => {
  const { PluginPages } = await import("@fumiao/original-api/plugin-pages.js");
  const f = await setup();
  t.after(() => f.cleanup());
  const file = await nodePoolFixture();
  assert.match(
    (await f.packages.preview(f.actor, file)).changes.join(" "),
    /私有素材/,
  );
  await f.packages.install(f.actor, file);
  const pages = new PluginPages(f.p);
  const workspace = await one(
    f.db,
    "SELECT * FROM workspaces WHERE owner_id=$1",
    [f.actor.id],
  );
  const id = randomUUID(),
    path = join(f.directory, "input.mp4");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=s=64x48:r=24",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440",
    "-t",
    "0.5",
    "-c:v",
    "libx264",
    "-threads",
    "1",
    "-c:a",
    "aac",
    path,
  ]);
  const bytes = await readFile(path);
  await f.p.storage.put(id, bytes, "video/mp4");
  const { public_id: asset } = await one(
    f.db,
    "INSERT INTO assets(id,workspace_id,owner_id,object_key,mime,size,state,original_kind) VALUES($1,$2,$3,$4,'video/mp4',$5,'ready','video') RETURNING public_id",
    [id, workspace.id, f.actor.id, id, bytes.length],
  );
  const act = (name: string, payload: object, space = workspace.public_id) =>
    pages.action(f.actor, String(space), file.id, "media", name, { payload });
  assert.match((await act("probe", { asset })).notice!, /video\/mp4.*64 × 48/);
  const converted = async (name: string, payload: object, mime: string) => {
    const id = (await act(name, payload)).notice!.split(" ").at(-1);
    const a = await one(f.db, "SELECT * FROM assets WHERE public_id=$1", [id]);
    assert.equal(a.workspace_id, workspace.id);
    assert.equal(a.owner_id, f.actor.id);
    assert.equal(a.mime, mime);
    assert.equal((await f.p.storage.stat(a.object_key)).size, Number(a.size));
    return a;
  };
  await converted("frame", { asset, seconds: 0.1 }, "image/png");
  await converted("transcode", { asset, format: "wav" }, "audio/wav");
  const joined = await converted(
    "concat",
    { assets: asset + "\n" + asset, format: "mp4" },
    "video/mp4",
  );
  assert.ok(
    joined.metadata.duration >= 0.95 && joined.metadata.duration <= 1.1,
  );
  const other = await one(
    f.db,
    "INSERT INTO workspaces(id,kind,name,owner_id) VALUES(gen_random_uuid(),'team','隔离工作区',$1) RETURNING public_id",
    [f.actor.id],
  );
  await assert.rejects(act("probe", { asset }, other.public_id), {
    status: 422,
  });
  await assert.rejects(act("frame", { asset, seconds: 2 }), { status: 422 });
  await assert.rejects(
    act("transcode", { asset: "file:///tmp/input", format: "wav" }),
    { status: 422 },
  );
  const updated = structuredClone(file);
  const [uMaj, uMin, uPat] = file.version.split(".").map(Number);
  updated.version = `${uMaj}.${uMin}.${uPat + 1}`;
  const page = updated.contributes!.settingsPages.find(
    (p) => p.id === "media",
  )!;
  page.program =
    '({view(){return {schema:1,title:"测试",blocks:[]}},async action(id,p,_,host){await host.media.transcode(p.asset,{format:"wav"});throw Error("rollback")}})';
  await f.packages.install(f.actor, updated, 1);
  const { readdir } = await import("node:fs/promises");
  const before = await readdir(f.directory);
  await assert.rejects(act("transcode", { asset }), { status: 422 });
  assert.deepEqual(await readdir(f.directory), before);
  const audit = await one(
    f.db,
    "SELECT detail,outcome FROM studio_plugin_audit WHERE plugin_id=$1 ORDER BY id DESC LIMIT 1",
    [file.id],
  );
  assert.equal(audit.outcome, "failed");
  assert.match(audit.detail, /media.transcode×1/);
});

test("resource menus and automatic deliveries use installed grants, active workspace and a durable retry boundary", async () => {
  const f = await setup(),
    app = await createOriginalApp(f.p);
  try {
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl(),
      tags = await load("example-asset-tags");
    const change = async (action: "enable" | "disable") => {
      const pkg = (await f.packages.list(f.actor)).find(
        (row) => row.id === tags.id,
      )!;
      await f.packages.change(f.actor, tags.id, pkg.revision, action);
    };
    const preview = await f.packages.preview(f.actor, tags);
    assert.ok(preview.changes.some((line) => line.includes("asset.created")));
    await f.packages.install(f.actor, tags);
    const { workspace_id: space } = await new OriginalState(f.p).read(f.actor);
    const ws = (
      await one(f.db, "SELECT id FROM workspaces WHERE public_id=$1", [space])
    ).id;
    const asset = async () =>
      (
        await one(
          f.db,
          `INSERT INTO assets(id,workspace_id,owner_id,object_key,mime,size,state)
      VALUES(gen_random_uuid(),$1,$2,gen_random_uuid()::text,'image/png',12,'ready') RETURNING public_id`,
          [ws, f.actor.id],
        )
      ).public_id;
    const call = (
      data: object,
      spaceNumber = space,
      cookie = "fm_session=" + f.session,
    ) =>
      fetch(base + "/api/plugins/example-asset-tags/actions/classification", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-workspace-id": String(spaceNumber),
          cookie,
        },
        body: JSON.stringify(data),
      });
    await asset();
    assert.equal(await deliverPluginEvent(f.p), false);
    await change("enable");
    const target = await asset(),
      data = { version: tags.version, target, requestId: randomUUID() };
    const results = process.env.TEST_DATABASE_URL
      ? await Promise.all([deliverPluginEvent(f.p), deliverPluginEvent(f.p)])
      : [await deliverPluginEvent(f.p), await deliverPluginEvent(f.p)];
    assert.deepEqual(results.sort(), [false, true]);
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await call(data);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { notice: "素材分类：图片" });
    }
    assert.equal(
      (
        await one(
          f.db,
          "SELECT count(*)::int n FROM studio_plugin_audit WHERE page_id='menu' AND outcome='succeeded'",
        )
      ).n,
      1,
    );
    assert.equal((await call({ ...data, target: await asset() })).status, 409);
    assert.equal((await call({ ...data, version: "1.0.1" })).status, 409);
    assert.equal((await call(data, space, "")).status, 401);
    const other = await one(
      f.db,
      "INSERT INTO workspaces(id,name,kind,owner_id) VALUES(gen_random_uuid(),'team','team',$1) RETURNING public_id",
      [f.actor.id],
    );
    assert.equal((await call(data, other.public_id)).status, 404);
    await change("disable");
    assert.equal((await call(data)).status, 404);
    await change("enable");
    assert.equal(await deliverPluginEvent(f.p), true);
    assert.equal(await deliverPluginEvent(f.p), false);
    // A failed handler has no committed data writes. Repeated failures become a dead letter.
    const broken = structuredClone(tags);
    broken.version = "1.0.1";
    broken.contributes!.events![0].program =
      '({async handle(e,h){await h.data.put("partial",true);throw Error("private");}})';
    await f.packages.install(
      f.actor,
      broken,
      (await f.packages.list(f.actor))[0].revision,
    );
    await asset();
    for (let n = 0; n < 5; n++) {
      assert.equal(await deliverPluginEvent(f.p), true);
      await f.db.query("UPDATE studio_event_deliveries SET available_at=now()");
    }
    assert.equal(await deliverPluginEvent(f.p), false);
    assert.equal(
      (
        await one(
          f.db,
          "SELECT attempts FROM studio_event_deliveries WHERE dead",
        )
      ).attempts,
      5,
    );
    assert.equal(
      await one(f.db, "SELECT 1 FROM studio_plugin_data WHERE key='partial'"),
      undefined,
    );
    await assert.rejects(
      f.db.transaction(async (sql) => {
        await sql.query("INSERT INTO members VALUES($1,$2)", [ws, f.actor.id]);
        throw Error("abort");
      }),
    );
    const menus = (await new OriginalState(f.p).read(f.actor)).plugin_actions;
    assert.equal(menus[0].version, "1.0.1");
    assert.ok(!("program" in menus[0]));
  } finally {
    await app.close();
    await f.cleanup();
  }
});

test("subscribers receive committed job transitions and actual team membership changes; menu grants follow the current member", async () => {
  const f = await setup(),
    app = await createOriginalApp(f.p);
  try {
    await app.listen(0, "127.0.0.1");
    const file = await load("example-review-notes"),
      identity = new OriginalIdentity(f.p);
    const program =
      "({async handle(e,h){await h.data.put(e.id,e.type);return true;}})";
    file.contributes!.events = (
      ["member.added", "member.removed", "job.completed", "job.failed"] as const
    ).map((type) => ({ type, program }));
    file.contributes!.actions![0].audience = "admin";
    await f.packages.install(f.actor, file);
    await f.packages.change(f.actor, file.id, 1, "enable");
    const member = await one(
      f.db,
      "INSERT INTO users(id,name,nickname,password,role) VALUES(gen_random_uuid(),'reviewer','Review','disabled','member') RETURNING id,public_id",
    );
    const session = secret();
    await f.db.query(
      "INSERT INTO sessions(token,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
      [createHash("sha256").update(session).digest("hex"), member.id],
    );
    const team = (await identity.createWorkspace(f.actor, {
      name: "审片",
      members: [Number(member.public_id)],
    }))!;
    await identity.updateWorkspace(f.actor, team.id, {
      name: "审片组",
      members: [Number(member.public_id)],
      expected_revision: team.revision,
    });
    const ws = (
      await one(f.db, "SELECT id FROM workspaces WHERE public_id=$1", [team.id])
    ).id;
    await f.packages.install(f.actor, await load("gpu"));
    const model = await one(
      f.db,
      "SELECT m.* FROM models m JOIN connections c ON c.id=m.connection_id WHERE c.plugin_id='gpu' LIMIT 1",
    );
    const current = await identity.actor(session);
    const state = await new OriginalState(f.p).read(current, String(team.id));
    assert.deepEqual(
      state.plugin_actions.map((a: { id: string }) => a.id),
      ["read-note"],
    );
    const newJob = async () =>
      await one(
        f.db,
        `INSERT INTO jobs(id,workspace_id,owner_id,model_id,connection_id,plugin_id,plugin_version,config_snapshot,provider_model,kind,input,idempotency_key,request_hash,price,state)
      VALUES(gen_random_uuid(),$1,$2,$3,$4,'gpu','2.0.0','', $5,'video','{}',gen_random_uuid()::text,'test',1,'queued') RETURNING id,public_id`,
        [ws, f.actor.id, model.id, model.connection_id, model.provider_model],
      );
    const completed = await newJob(),
      failed = await newJob();
    await assert.rejects(
      f.db.transaction(async (sql) => {
        await sql.query("UPDATE jobs SET state='completed' WHERE id=$1", [
          completed.id,
        ]);
        throw Error("rollback");
      }),
    );
    await f.db.query("UPDATE jobs SET state='completed' WHERE id=$1", [
      completed.id,
    ]);
    await f.db.query("UPDATE jobs SET state='completed' WHERE id=$1", [
      completed.id,
    ]);
    await f.db.query("UPDATE jobs SET state='failed' WHERE id=$1", [failed.id]);
    const base = await app.getUrl();
    const call = (action: string) =>
      fetch(base + "/api/plugins/" + file.id + "/actions/" + action, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-workspace-id": String(team.id),
          cookie: "fm_session=" + session,
        },
        body: JSON.stringify({
          version: file.version,
          requestId: randomUUID(),
          target: Number(completed.public_id),
        }),
      });
    assert.equal((await call("note")).status, 403);
    assert.equal((await call("read-note")).status, 200);
    await identity.updateWorkspace(f.actor, team.id, {
      name: "审片组",
      members: [],
      expected_revision: team.revision + 1,
    });
    assert.ok([403, 404].includes((await call("read-note")).status));
    for (let i = 0; i < 4; i++)
      assert.equal(await deliverPluginEvent(f.p), true);
    assert.equal(await deliverPluginEvent(f.p), false);
    const { rows } = await f.db.query(
      "SELECT value FROM studio_plugin_data WHERE workspace_id=$1 ORDER BY value",
      [ws],
    );
    assert.deepEqual(
      rows.map((r) => r.value),
      ["job.completed", "job.failed", "member.added", "member.removed"],
    );
  } finally {
    await app.close();
    await f.cleanup();
  }
});

for (const id of ["muse", "flow"])
  test(
    id +
      " sandbox upgrade pauses an old private service, drains its snapshot and delivers new media through the repaired connection",
    async () => {
      const muse = id === "muse",
        model = muse ? "muse-image" : "flow:veo-3.1-quality-4s-landscape";
      const upstream = model.replace(/^flow:/, "");
      const f = await setup();
      const old = await legacyPackage(id),
        next = await load(id);
      const png = await sharp({
        create: { width: 16, height: 20, channels: 3, background: "#125678" },
      })
        .png()
        .toBuffer();
      let media = png;
      if (!muse) {
        const path = join(f.directory, "result.mp4");
        execFileSync("ffmpeg", [
          "-loglevel",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=s=32x24:r=8",
          "-t",
          "1",
          "-pix_fmt",
          "yuv420p",
          path,
        ]);
        media = await readFile(path);
      }
      const seen: {
        key: string;
        token: string;
        body: Record<string, unknown>;
      }[] = [];
      const fixture = createServer(async (req, res) => {
        const token = String(req.headers.authorization);
        if (!["Bearer previous", "Bearer repaired"].includes(token))
          return void res.writeHead(401).end();
        if (req.url === "/readyz")
          return void res.end('{"status":"ready","accounts":[1]}');
        if (req.url === "/v1/models")
          return void res.end(JSON.stringify({ data: [{ id: upstream }] }));
        if (req.url === "/health")
          return void res.end(
            '{"backend_running":true,"has_active_tokens":true}',
          );
        if (req.url === "/v1/queue")
          return void res.end('{"capacity":2,"tasks":[]}');
        if (req.url === "/v1/media/result.png" || req.url === "/tmp/result.mp4")
          return void res.end(media);
        if (
          req.method === "POST" &&
          req.url === (muse ? "/v1/images/tasks" : "/v1/chat/completions")
        ) {
          const parts = [];
          for await (const chunk of req) parts.push(chunk);
          seen.push({
            key: String(req.headers["idempotency-key"]),
            token,
            body: JSON.parse(Buffer.concat(parts).toString()),
          });
          if (!muse)
            return void res.end(
              `data: {"choices":[{"delta":{"content":"<video src='https://backend.nvmes.com/flow/tmp/result.mp4'>"}}]}\ndata: [DONE]\n`,
            );
          return void res.end(
            JSON.stringify({
              task_id: "task_" + "a".repeat(32),
              status: "queued",
            }),
          );
        }
        if (req.url === "/v1/images/tasks/task_" + "a".repeat(32))
          return void res.end(
            '{"status":"completed","url":"/v1/media/result.png"}',
          );
        res.writeHead(404).end();
      });
      fixture.listen(0, "127.0.0.1");
      await once(fixture, "listening");
      const base =
        "http://127.0.0.1:" + (fixture.address() as { port: number }).port;
      const sandboxSend: typeof chatHttp = (url, options) => {
        assert.equal(url.origin, "https://1.1.1.1");
        assert.ok(options.lookup);
        return chatHttp(new URL(url.pathname, base), {
          ...options,
          lookup: undefined,
        });
      };
      const restart = () => {
        f.p.registry = new PluginRegistry(undefined, [], sandboxSend);
        return new Executor(f.p);
      };
      try {
        restart();
        assert.equal(Object.hasOwn(next, "adapterModule"), false);
        await seedLegacyPackage(f.p, old);
        const c = await f.p.createConnection(
          f.actor,
          {
            pluginId: old.id,
            version: old.adapterVersion,
            name: id,
            config: { baseUrl: base, apiKey: "previous" },
          },
          true,
        );
        const catalog = new StudioCatalog(f.db),
          prices = await catalog.prices();
        await f.db.transaction((sql) =>
          catalog.savePrices(
            sql,
            Object.fromEntries(prices.items.map((i) => [i.key, 3])),
            prices.revision,
          ),
        );
        await f.packages.change(f.actor, id, 1, "enable");
        const team = await one(
          f.db,
          "SELECT * FROM workspaces WHERE kind='team'",
        );
        await f.db.transaction((sql) =>
          f.p.credit(sql, team.id, 100, randomUUID(), "adjust"),
        );
        const submit = async (uid: string) => {
          const g = new OriginalGeneration(f.p);
          return g.submit(
            f.actor,
            await g.parse(muse ? "image" : "video", {
              uid,
              model,
              prompt: "<Picture １> 示例",
            }),
            String(team.public_id),
          );
        };
        const uid = randomUUID(),
          accepted = await submit(uid);
        const job = (id: number) =>
          one(f.db, "SELECT * FROM jobs WHERE public_id=$1", [id]);
        const before = await job(accepted.id);
        await assert.rejects(
          f.packages.install(
            f.actor,
            { ...next, studioProgram: next.studioProgram + " " },
            2,
          ),
          /摘要/,
        );
        await assert.rejects(
          f.packages.install(
            f.actor,
            {
              ...next,
              contributes: {
                version: 1,
                hostCapabilities: ["http", "media"],
                http: next.contributes!.http,
              },
            },
            2,
          ),
          /密钥注入/,
        );
        if (!muse)
          await assert.rejects(
            f.packages.install(
              f.actor,
              {
                ...next,
                contributes: {
                  ...next.contributes!,
                  http: { connection: true, origins: [] },
                },
              },
              2,
            ),
            /成品域名/,
          );
        await f.packages.install(f.actor, next, 2);
        const paused = (await f.p.studioConnections(f.actor))[0];
        assert.equal(paused.addressPause, "non-public");
        assert.equal(paused.enabled, true);
        assert.equal(paused.values.baseUrl, base);
        assert.equal((await submit(uid)).id, accepted.id);
        await assert.rejects(submit(randomUUID()), /执行连接/);
        assert.equal(seen.length, 0);
        assert.equal(
          (await f.packages.list(f.actor)).find((pkg) => pkg.id === id)
            ?.previousVersion,
          null,
        );
        await assert.rejects(
          f.p.createConnection(
            f.actor,
            {
              name: "过期版本",
              pluginId: id,
              version: old.adapterVersion,
              config: { baseUrl: base, apiKey: "previous" },
            },
            true,
          ),
          /版本与已安装的插件不符/,
        );
        // Resolution of accepted work does not consult archived executable bytes.
        await f.db.query("DELETE FROM studio_adapter_modules WHERE id=$1", [
          id,
        ]);
        const oldWorker = restart();
        await oldWorker.execute(before.id);
        await oldWorker.execute(before.id);
        const completed = await job(accepted.id);
        assert.equal(completed.state, "completed", completed.error);
        assert.equal(completed.config_snapshot, before.config_snapshot);
        assert.equal(completed.plugin_version, old.adapterVersion);
        await f.p.updateConnection(f.actor, c.id, {
          revision: paused.revision,
          enabled: true,
          concurrency: 2,
          config: { baseUrl: "https://1.1.1.1", apiKey: "repaired" },
        });
        assert.equal(
          (await f.p.studioConnections(f.actor))[0].addressPause,
          undefined,
        );
        assert.deepEqual(await f.p.connectionHealth(f.actor, c.id), {
          ready: true,
          models: [upstream],
          available: [model],
        });
        await new QueueHealthPoller(f.p).refresh(c.id);
        const newer = await job((await submit(randomUUID())).id);
        assert.equal(newer.package_version, next.version);
        assert.equal(newer.plugin_version, next.adapterVersion);
        const worker = restart();
        await Promise.all([worker.execute(newer.id), worker.execute(newer.id)]);
        await restart().execute(newer.id);
        const done = await job(newer.public_id);
        assert.equal(done.state, "completed", done.error);
        assert.equal(done.attempts, 1);
        assert.deepEqual(
          seen.map((v) => [
            v.key,
            v.token,
            muse ? v.body.prompt : (v.body.messages as any)[0].content[0].text,
          ]),
          [
            [
              muse ? before.id.replaceAll("-", "") : "undefined",
              "Bearer previous",
              muse ? "[图１] 示例" : "<Picture １> 示例",
            ],
            [
              muse ? newer.id.replaceAll("-", "") : "undefined",
              "Bearer repaired",
              muse ? "[图１] 示例" : "<Picture １> 示例",
            ],
          ],
        );
        assert.equal(Number((await f.p.wallet(f.actor, team.id)).balance), 94);
        assert.equal(Number((await f.p.wallet(f.actor, team.id)).held), 0);
        const asset = await one(
          f.db,
          "SELECT metadata FROM assets WHERE id=$1",
          [done.result.assets[0]],
        );
        assert.deepEqual(
          [asset.metadata.mime, asset.metadata.width, asset.metadata.height],
          muse ? ["image/png", 16, 20] : ["video/mp4", 32, 24],
        );
      } finally {
        fixture.closeAllConnections();
        await new Promise<void>((done) => fixture.close(() => done()));
        await f.cleanup();
      }
    },
  );

test("upgrading Muse preserves in-flight videos, connection concurrency, media cleanup and authentication refunds", async () => {
  const f = await setup();
  const v20 = JSON.parse(
    await readFile("plugins/muse/package/legacy-2.0.0.fmplugin.json", "utf8"),
  ) as PackageFile;
  const v21 = JSON.parse(
    await readFile("plugins/muse/package/legacy-2.1.0.fmplugin.json", "utf8"),
  ) as PackageFile;
  const v22 = JSON.parse(
    await readFile("plugins/muse/package/legacy-2.2.0.fmplugin.json", "utf8"),
  ) as PackageFile;
  const mp4Path = join(f.directory, "muse-upgrade.mp4");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=s=32x18:r=8",
    "-t",
    "1",
    "-pix_fmt",
    "yuv420p",
    mp4Path,
  ]);
  const media = await readFile(mp4Path);
  let createdTasks = 0;
  const completedTaskIds = new Set<string>();
  const fixtureDeletes: string[] = [];
  let failureCode = "";
  let deletedCount = 0;
  const fixture = createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer muse-key")
      return void res.writeHead(401).end();
    if (req.url === "/readyz")
      return void res.end('{"status":"ready","accounts":3}');
    if (req.url === "/v1/models")
      return void res.end('{"data":[{"id":"muse-video"}]}');
    if (req.method === "POST" && req.url === "/v1/videos") {
      for await (const _ of req) {
        // consume body
      }
      const n = String(++createdTasks).padStart(32, "0");
      const now = Math.floor(Date.now() / 1000);
      return void res.end(
        JSON.stringify({ id: "task_" + n, status: "queued", created_at: now }),
      );
    }
    if (req.url?.startsWith("/v1/videos/task_")) {
      const id = req.url.slice("/v1/videos/".length);
      const now = Math.floor(Date.now() / 1000);
      if (failureCode)
        return void res.end(
          JSON.stringify({
            id,
            status: "failed",
            error_code: failureCode,
            error: "private provider diagnostic",
          }),
        );
      if (completedTaskIds.has(id))
        return void res.end(
          JSON.stringify({
            id,
            status: "completed",
            url: "/v1/media/upgrade.mp4",
            created_at: now,
            started_at: now,
            generating_at: now,
          }),
        );
      return void res.end(
        JSON.stringify({
          id,
          status: "processing",
          phase: "generating",
          created_at: now,
          started_at: now,
          generating_at: now,
        }),
      );
    }
    if (req.url === "/v1/media/upgrade.mp4") {
      if (req.method === "DELETE") {
        fixtureDeletes.push(req.url);
        deletedCount++;
        return void res.end(
          JSON.stringify({ status: "ok", deleted: deletedCount === 1 }),
        );
      }
      return void res.end(media);
    }
    res.writeHead(404).end();
  });
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  const base =
    "http://127.0.0.1:" + (fixture.address() as { port: number }).port;
  const sandboxSend: typeof chatHttp = (url, options) => {
    assert.equal(url.origin, "https://1.1.1.1");
    assert.ok(options.lookup);
    return chatHttp(new URL(url.pathname, base), {
      ...options,
      lookup: undefined,
    });
  };
  f.p.registry = new PluginRegistry(undefined, [], sandboxSend);
  try {
    assert.equal(v20.version, "2.0.0");
    assert.equal(v21.version, "2.1.0");
    const parsed20 = manifestSchema.parse(v20.manifest);
    assert.ok(
      manifestSchema.parse(v21.manifest).queue?.timingVersions.includes("2.0.0"),
      "Muse 2.1.0 must retain 2.0.0 in timingVersions so 2.0.0 calibration samples survive upgrade",
    );
    await f.packages.install(f.actor, v20);
    const { id: connId } = await f.p.createConnection(
      f.actor,
      {
        name: "Muse 存量连接",
        pluginId: "muse",
        version: "2.0.0",
        concurrency: 3,
        config: { baseUrl: "https://1.1.1.1", apiKey: "muse-key" },
      },
      true,
    );
    const catalog = new StudioCatalog(f.db),
      prices = await catalog.prices();
    await f.db.transaction((sql) =>
      catalog.savePrices(
        sql,
        Object.fromEntries(prices.items.map((i) => [i.key, 5])),
        prices.revision,
      ),
    );
    await f.packages.change(f.actor, "muse", 1, "enable");
    const team = await one(
      f.db,
      "SELECT * FROM workspaces WHERE kind='team'",
    );
    await f.db.transaction((sql) =>
      f.p.credit(sql, team.id, 100, randomUUID(), "adjust"),
    );

    // Seed 2.0.0 calibration samples (60s)
    const vidFeatures = JSON.stringify({
      kind: "video",
      model: "muse-video",
      executor: "muse-api",
      workflow: "muse2api-native-v1",
      width: 0,
      height: 0,
      native_ratio: "16:9",
      seconds: 5,
      steps: 0,
      video_mode: "t2v",
      quality: "native",
      refs: 0,
      ref_pixels: 0,
      hardware: "muse-api",
      profile: {},
      runtime_id: "",
      cold: null,
    });
    for (let i = 0; i < 6; i++) {
      await f.db.query(
        "INSERT INTO job_runs(run_key,attempt,plugin_id,plugin_version,policy,kind,model,features,created,started,finished,status,phase) VALUES($1,1,'muse','2.0.0',$2,'video','muse-video',$3,$4,$4,$5,'done','done')",
        [
          randomUUID(),
          JSON.stringify(parsed20.timing),
          vidFeatures,
          1000 + i * 100,
          1060 + i * 100,
        ],
      );
    }

    await new QueueHealthPoller(f.p).refresh(connId);
    const g = new OriginalGeneration(f.p);
    const executor = new Executor(f.p);
    const submitVideo = async (prompt: string) => {
      const res = await g.submit(
        f.actor,
        await g.parse("video", {
          uid: randomUUID(),
          model: "muse-video",
          prompt,
          ratio: "16:9",
          seconds: 5,
        }),
        String(team.public_id),
      );
      return one(f.db, "SELECT * FROM jobs WHERE public_id=$1", [res.id]);
    };

    const running20 = await submitVideo("旧版运行中视频");
    const queued20 = await submitVideo("旧版排队视频 1");
    const queued20B = await submitVideo("旧版排队视频 2");
    await executor.execute(running20.id);
    await executor.execute(running20.id); // transitions run phase -> generating
    await executor.execute(queued20.id); // blocked by 2.0.0 single-lane capacity
    await executor.execute(queued20B.id); // also blocked by 2.0.0 single-lane capacity

    assert.equal(
      (await one(f.db, "SELECT state FROM jobs WHERE id=$1", [running20.id]))
        .state,
      "running",
    );
    assert.equal(
      (await one(f.db, "SELECT state FROM jobs WHERE id=$1", [queued20.id]))
        .state,
      "queued",
    );
    assert.equal(
      (await one(f.db, "SELECT state FROM jobs WHERE id=$1", [queued20B.id]))
        .state,
      "queued",
    );

    const pkgBefore = (await f.packages.list(f.actor)).find(
      (p) => p.id === "muse",
    )!;
    await f.packages.install(f.actor, v21, pkgBefore.revision);
    const [savedConn] = await f.p.studioConnections(f.actor);
    assert.equal(savedConn.id, connId);
    assert.equal(savedConn.plugin_version, "2.1.0");
    assert.equal(savedConn.concurrency, 3);

    await f.db.query(
      "UPDATE connections SET queue_refresh_until=NULL WHERE id=$1",
      [connId],
    );
    await new QueueHealthPoller(f.p).refresh(connId);
    const connHealth = await one(
      f.db,
      "SELECT queue_health FROM connections WHERE id=$1",
      [connId],
    );
    assert.equal(connHealth.queue_health.capacity, 3);

    const queued21 = await submitVideo("新版排队视频");
    assert.equal(queued21.plugin_version, "2.1.0");

    // QueueForecasts must forecast each cohort independently while keeping real shared active occupancy:
    // - queued20 & queued20B (2.0.0) lack a trusted 2.0.0 health snapshot -> reason: "observing"
    // - queued21 (2.1.0) sees only 1 real running job (running20) out of 3 lanes -> immediate start (median=0),
    //   NOT pushed to >0s by the 2 unclaimable 2.0.0 queued jobs!
    const snapshot = await new QueueForecasts(f.p).forWorkspace(
      f.actor,
      team.id,
    );
    assert.equal(snapshot.jobs[queued20.id].eta.source, "none");
    assert.equal(snapshot.jobs[queued20.id].eta.reason, "observing");
    assert.equal(snapshot.jobs[queued20B.id].eta.source, "none");
    assert.equal(snapshot.jobs[queued20B.id].eta.reason, "observing");
    assert.equal(snapshot.jobs[queued21.id].eta.source, "queue");
    assert.equal(snapshot.jobs[queued21.id].eta.median, 0);

    // Executor respects 2.0.0's 1-lane limit on queued20/queued20B while dispatching 2.1.0's queued21 immediately
    await executor.execute(queued20.id);
    await executor.execute(queued20B.id);
    assert.equal(
      (await one(f.db, "SELECT state FROM jobs WHERE id=$1", [queued20.id]))
        .state,
      "queued",
    );
    assert.equal(
      (await one(f.db, "SELECT state FROM jobs WHERE id=$1", [queued20B.id]))
        .state,
      "queued",
    );
    await executor.execute(queued21.id);
    assert.equal(
      (await one(f.db, "SELECT state FROM jobs WHERE id=$1", [queued21.id]))
        .state,
      "running",
    );

    // Drain all 4 jobs cleanly once upstream finishes
    const run20Remote = (
      await one(f.db, "SELECT remote_id FROM jobs WHERE id=$1", [running20.id])
    ).remote_id;
    const run21Remote = (
      await one(f.db, "SELECT remote_id FROM jobs WHERE id=$1", [queued21.id])
    ).remote_id;
    completedTaskIds.add(run20Remote);
    completedTaskIds.add(run21Remote);
    await executor.execute(running20.id);
    await executor.execute(queued21.id);

    await executor.execute(queued20.id);
    const q20Remote = (
      await one(f.db, "SELECT remote_id FROM jobs WHERE id=$1", [queued20.id])
    ).remote_id;
    completedTaskIds.add(q20Remote);
    await executor.execute(queued20.id);

    await executor.execute(queued20B.id);
    const q20BRemote = (
      await one(f.db, "SELECT remote_id FROM jobs WHERE id=$1", [queued20B.id])
    ).remote_id;
    completedTaskIds.add(q20BRemote);
    await executor.execute(queued20B.id);

    for (const id of [running20.id, queued20.id, queued20B.id, queued21.id]) {
      const done = await one(f.db, "SELECT * FROM jobs WHERE id=$1", [id]);
      assert.equal(done.state, "completed", done.error);
    }
    assert.equal(
      Number((await f.p.wallet(f.actor, team.id)).balance),
      80,
    );
    assert.deepEqual(fixtureDeletes, []);

    // Upgrading from 2.1.0 to 2.2.0 retains 2.0.0 + 2.1.0 timing calibration and deletes staged media after settling
    assert.equal(v22.version, "2.2.0");
    assert.ok(
      ["2.0.0", "2.1.0", "2.2.0"].every((ver) =>
        manifestSchema.parse(v22.manifest).queue?.timingVersions.includes(ver),
      ),
    );
    const pkg21 = (await f.packages.list(f.actor)).find((p) => p.id === "muse")!;
    await f.packages.install(f.actor, v22, pkg21.revision);
    await f.db.query(
      "UPDATE connections SET queue_refresh_until=NULL WHERE id=$1",
      [connId],
    );
    await new QueueHealthPoller(f.p).refresh(connId);
    const job22 = await submitVideo("2.2.0 落库后删盘视频");
    assert.equal(job22.plugin_version, "2.2.0");
    await executor.execute(job22.id);
    const remote22 = (
      await one(f.db, "SELECT remote_id FROM jobs WHERE id=$1", [job22.id])
    ).remote_id;
    completedTaskIds.add(remote22);
    await executor.execute(job22.id);
    const done22 = await one(f.db, "SELECT * FROM jobs WHERE id=$1", [job22.id]);
    assert.equal(done22.state, "completed", done22.error);
    assert.deepEqual(fixtureDeletes, ["/v1/media/upgrade.mp4"]);
    assert.equal(
      Number((await f.p.wallet(f.actor, team.id)).balance),
      75,
    );

    // A session may be rejected after admission, before the next health poll.
    const pkg22 = (await f.packages.list(f.actor)).find((p) => p.id === "muse")!;
    const v221 = JSON.parse(
      await readFile("plugins/muse/package/legacy-2.2.1.fmplugin.json", "utf8"),
    ) as PackageFile;
    await f.packages.install(f.actor, v221, pkg22.revision);
    await f.db.query(
      "UPDATE connections SET queue_refresh_until=NULL WHERE id=$1",
      [connId],
    );
    await new QueueHealthPoller(f.p).refresh(connId);
    const rejected = await submitVideo("失效会话退款");
    assert.equal(rejected.plugin_version, "2.2.1");
    await executor.execute(rejected.id);
    failureCode = "account_auth_failed";
    await executor.execute(rejected.id);
    const studio = await new OriginalState(f.p).read(
      f.actor,
      String(team.public_id),
    );
    const state = studio.jobs.find(
      (job: { id: number }) => job.id === Number(rejected.public_id),
    );
    assert.ok(state);
    assert.equal(state.status, "failed");
    assert.equal(
      state.note,
      "Muse 生成账号认证失败，请联系管理员在 Muse2API 重新登录后再试",
    );
    assert.equal(state.result, null);
    const pkg221 = (await f.packages.list(f.actor)).find((p) => p.id === "muse")!;
    await f.packages.install(f.actor, await load("muse"), pkg221.revision);
    await f.db.query(
      "UPDATE connections SET queue_refresh_until=NULL WHERE id=$1",
      [connId],
    );
    await new QueueHealthPoller(f.p).refresh(connId);
    const timedOut = await submitVideo("等待成品超时退款");
    assert.equal(timedOut.plugin_version, "2.2.2");
    await executor.execute(timedOut.id);
    failureCode = "media_result_timeout";
    const submissions = createdTasks;
    await executor.execute(timedOut.id);
    const outcome = await new OriginalState(f.p).readJob(
      f.actor,
      Number(timedOut.public_id),
      String(team.public_id),
    );
    assert.ok("status" in outcome);
    assert.equal(outcome.status, "failed");
    assert.equal(outcome.note, "等待 Muse 成品超时，请先核对上游任务记录，避免重复生成");
    assert.equal(outcome.result, null);
    assert.equal(createdTasks, submissions);
    const wallet = await f.p.wallet(f.actor, team.id);
    assert.equal(Number(wallet.balance), 75);
    assert.equal(Number(wallet.held), 0);
    assert.deepEqual(fixtureDeletes, ["/v1/media/upgrade.mp4"]);
  } finally {
    fixture.closeAllConnections();
    await new Promise<void>((done) => fixture.close(() => done()));
    await f.cleanup();
  }
});

test("database migrations 066+067 upgrade installed Muse 2.0.0/2.1.0 to 2.2.0, lift legacy 2.0.0 1-slot concurrency while preserving custom limits, unlock multi-account parallel generation, and delete staged media after settlement", async () => {
  const f = await setup("065_canvas_assistant_video_retry.sql");
  const v20 = JSON.parse(
    await readFile("plugins/muse/package/legacy-2.0.0.fmplugin.json", "utf8"),
  ) as PackageFile;
  const v21 = JSON.parse(
    await readFile("plugins/muse/package/legacy-2.1.0.fmplugin.json", "utf8"),
  ) as PackageFile;
  const v22 = JSON.parse(
    await readFile("plugins/muse/package/legacy-2.2.0.fmplugin.json", "utf8"),
  ) as PackageFile;
  const mp4Path = join(f.directory, "muse-migrate-22.mp4");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=s=32x18:r=8",
    "-t",
    "1",
    "-pix_fmt",
    "yuv420p",
    mp4Path,
  ]);
  const media = await readFile(mp4Path);
  let createdTasks = 0;
  const completedTaskIds = new Set<string>();
  const migratedDeletes: string[] = [];
  const fixture = createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer muse-key")
      return void res.writeHead(401).end();
    if (req.url === "/readyz")
      return void res.end(
        '{"status":"ready","accounts":3,"browser_running":true}',
      );
    if (req.url === "/v1/models")
      return void res.end(
        '{"data":[{"id":"muse-video"},{"id":"muse-image"}]}',
      );
    if (req.method === "POST" && req.url === "/v1/videos") {
      for await (const _ of req) {
        // consume body
      }
      const n = String(++createdTasks).padStart(32, "0");
      const now = Math.floor(Date.now() / 1000);
      return void res.end(
        JSON.stringify({ id: "task_" + n, status: "queued", created_at: now }),
      );
    }
    if (req.url?.startsWith("/v1/videos/task_")) {
      const id = req.url.slice("/v1/videos/".length);
      const now = Math.floor(Date.now() / 1000);
      if (completedTaskIds.has(id))
        return void res.end(
          JSON.stringify({
            id,
            status: "completed",
            url: "/v1/media/migrated.mp4",
            created_at: now,
            started_at: now,
            generating_at: now,
          }),
        );
      return void res.end(
        JSON.stringify({
          id,
          status: "processing",
          created_at: now,
          started_at: now,
        }),
      );
    }
    if (req.url === "/v1/media/migrated.mp4") {
      if (req.method === "DELETE") {
        migratedDeletes.push(req.url);
        return void res.end('{"status":"ok","deleted":true}');
      }
      return void res.end(media);
    }
    res.writeHead(404).end();
  });
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  const base =
    "http://127.0.0.1:" + (fixture.address() as { port: number }).port;
  const sandboxSend: typeof chatHttp = (url, options) => {
    assert.equal(url.origin, "https://1.1.1.1");
    assert.ok(options.lookup);
    return chatHttp(new URL(url.pathname, base), {
      ...options,
      lookup: undefined,
    });
  };
  f.p.registry = new PluginRegistry(undefined, [], sandboxSend);
  let f21: Awaited<ReturnType<typeof setup>> | undefined;
  try {
    await f.packages.install(f.actor, v20);
    const { id: legacyDefaultConnId } = await f.p.createConnection(
      f.actor,
      {
        name: "Muse 历史默认单并发连接",
        pluginId: "muse",
        version: "2.0.0",
        concurrency: 1,
        config: { baseUrl: "https://1.1.1.1", apiKey: "muse-key" },
      },
      true,
    );
    const { id: customLimitConnId } = await f.p.createConnection(
      f.actor,
      {
        name: "Muse 自定义并发连接",
        pluginId: "muse",
        version: "2.0.0",
        concurrency: 4,
        config: { baseUrl: "https://1.1.1.1", apiKey: "muse-key" },
      },
      false,
    );
    const catalog = new StudioCatalog(f.db),
      prices = await catalog.prices();
    await f.db.transaction((sql) =>
      catalog.savePrices(
        sql,
        Object.fromEntries(prices.items.map((i) => [i.key, 5])),
        prices.revision,
      ),
    );
    await f.packages.change(f.actor, "muse", 1, "enable");
    await f.db.query(
      "UPDATE studio_packages SET update_url=NULL, update_info=$1::jsonb, checked_at=now() WHERE id='muse'",
      [JSON.stringify({ id: "muse", version: "2.1.0", package: "muse.fmplugin.json", sha256: "0".repeat(64), notes: "pending" })],
    );
    const team = await one(
      f.db,
      "SELECT * FROM workspaces WHERE kind='team'",
    );
    await f.db.transaction((sql) =>
      f.p.credit(sql, team.id, 100, randomUUID(), "adjust"),
    );

    const poller = new QueueHealthPoller(f.p);
    await poller.refreshEnabled();
    assert.equal(
      (
        await one(f.db, "SELECT queue_health FROM connections WHERE id=$1", [
          legacyDefaultConnId,
        ])
      ).queue_health.capacity,
      1,
      "pre-migration Muse 2.0.0 locks capacity to 1 when /v1/queue returns 404",
    );

    const g = new OriginalGeneration(f.p);
    const executor = new Executor(f.p);
    const submitVideo = async (prompt: string) => {
      const res = await g.submit(
        f.actor,
        await g.parse("video", {
          uid: randomUUID(),
          model: "muse-video",
          prompt,
          ratio: "16:9",
          seconds: 5,
        }),
        String(team.public_id),
      );
      return one(f.db, "SELECT * FROM jobs WHERE public_id=$1", [res.id]);
    };

    const job20Running = await submitVideo("升级前生成中任务");
    const job20Queued = await submitVideo("升级前排队任务");
    await Promise.all([
      executor.execute(job20Running.id),
      executor.execute(job20Queued.id),
    ]);
    assert.equal(
      (await one(f.db, "SELECT state FROM jobs WHERE id=$1", [job20Running.id]))
        .state,
      "running",
    );
    assert.equal(
      (await one(f.db, "SELECT state FROM jobs WHERE id=$1", [job20Queued.id]))
        .state,
      "queued",
    );

    // Simulate worker outbox backoff on queued job before migration
    await f.db.query(
      "UPDATE outbox SET available_at=now()+interval '30 seconds' WHERE job_id=$1",
      [job20Queued.id],
    );

    // Run database migrations 066 + 067 (and run twice to verify idempotency)
    await migrate(f.db);
    await migrate(f.db);

    const pkgRow = await one(
      f.db,
      "SELECT version,previous_version,update_url,update_info,checked_at FROM studio_packages WHERE id='muse'",
    );
    assert.equal(pkgRow.version, "2.2.0");
    assert.equal(pkgRow.previous_version, "2.1.0");
    assert.equal(pkgRow.update_url, null, "admin-disabled update_url=NULL is preserved");
    assert.equal(pkgRow.update_info, null);
    assert.equal(pkgRow.checked_at, null);

    const connsAfter = await f.p.studioConnections(f.actor);
    const defaultConn = connsAfter.find((c) => c.id === legacyDefaultConnId)!;
    const customConn = connsAfter.find((c) => c.id === customLimitConnId)!;
    assert.equal(defaultConn.plugin_version, "2.2.0");
    assert.equal(defaultConn.concurrency, 16);
    assert.equal(customConn.plugin_version, "2.2.0");
    assert.equal(customConn.concurrency, 4);

    // Without manual SQL manipulation or package reinstall, refreshEnabled immediately probes SQL-migrated 2.2.0 and wakes outbox
    assert.equal(await poller.refreshEnabled(), true);
    const readyIds = (await executor.queueReady()).map((r) => r.id);
    assert.ok(readyIds.includes(job20Queued.id), "outbox backoff is cleared on ready health probe");
    const healthAfter = await one(
      f.db,
      "SELECT revision,queue_health_revision,queue_health FROM connections WHERE id=$1",
      [legacyDefaultConnId],
    );
    assert.equal(healthAfter.queue_health_revision, healthAfter.revision);
    assert.equal(healthAfter.queue_health.capacity, 3);

    // Submit 2 new 2.2.0 jobs directly against SQL-migrated state while job20Running is STILL active -> all 3 accounts run concurrently!
    const job22A = await submitVideo("升级后并发删盘任务 A");
    const job22B = await submitVideo("升级后并发删盘任务 B");
    assert.equal(job22A.plugin_version, "2.2.0");
    assert.equal(job22B.plugin_version, "2.2.0");
    await Promise.all([
      executor.execute(job22A.id),
      executor.execute(job22B.id),
    ]);
    assert.equal(
      (await one(f.db, "SELECT state FROM jobs WHERE id=$1", [job22A.id]))
        .state,
      "running",
    );
    assert.equal(
      (await one(f.db, "SELECT state FROM jobs WHERE id=$1", [job22B.id]))
        .state,
      "running",
    );
    assert.equal(createdTasks, 3, "3 accounts execute 3 video jobs in parallel");

    // Canonical equality check: re-installing v22 is a clean no-op, and rollback to 2.1.0 + re-upgrade to 2.2.0 succeeds
    const listedAfterMigrate = (await f.packages.list(f.actor)).find(
      (p) => p.id === "muse",
    )!;
    assert.equal(listedAfterMigrate.version, "2.2.0");
    assert.equal(listedAfterMigrate.previousVersion, "2.1.0");
    assert.deepEqual(
      await f.packages.install(f.actor, v22, listedAfterMigrate.revision),
      { id: "muse", version: "2.2.0" },
    );
    await f.packages.install(f.actor, v21, listedAfterMigrate.revision, true);
    const listedAfterRollback = (await f.packages.list(f.actor)).find(
      (p) => p.id === "muse",
    )!;
    assert.equal(listedAfterRollback.version, "2.1.0");
    await f.packages.install(f.actor, v22, listedAfterRollback.revision);
    await poller.refreshEnabled();

    // Connection updates also clear queue_refresh_until so refreshEnabled probes immediately
    const latestConn = (await f.p.studioConnections(f.actor)).find(
      (c) => c.id === legacyDefaultConnId,
    )!;
    await f.p.updateConnection(f.actor, legacyDefaultConnId, {
      revision: latestConn.revision,
      enabled: true,
      concurrency: 8,
    });
    await poller.refreshEnabled();
    const refreshedAfterEdit = await one(
      f.db,
      "SELECT revision,queue_health_revision,concurrency FROM connections WHERE id=$1",
      [legacyDefaultConnId],
    );
    assert.equal(
      refreshedAfterEdit.queue_health_revision,
      refreshedAfterEdit.revision,
    );
    assert.equal(refreshedAfterEdit.concurrency, 8);

    // Drain frozen 2.0.0 running job -> zero DELETE calls
    const r20 = await one(f.db, "SELECT remote_id FROM jobs WHERE id=$1", [
      job20Running.id,
    ]);
    completedTaskIds.add(r20.remote_id);
    await executor.execute(job20Running.id);
    assert.deepEqual(
      migratedDeletes,
      [],
      "frozen 2.0.0 jobs do not delete staged media",
    );

    // Drain SQL-migrated 2.2.0 jobs -> staged media is deleted after settlement
    for (const id of [job22A.id, job22B.id]) {
      const r = await one(f.db, "SELECT remote_id FROM jobs WHERE id=$1", [id]);
      completedTaskIds.add(r.remote_id);
      await executor.execute(id);
    }
    assert.deepEqual(migratedDeletes, [
      "/v1/media/migrated.mp4",
      "/v1/media/migrated.mp4",
    ]);

    // Now that active jobs drained below 2.0.0's 1-lane cap, drain job20Queued -> still no extra DELETE
    await executor.execute(job20Queued.id);
    const q20Remote = (
      await one(f.db, "SELECT remote_id FROM jobs WHERE id=$1", [
        job20Queued.id,
      ])
    ).remote_id;
    completedTaskIds.add(q20Remote);
    await executor.execute(job20Queued.id);
    assert.equal(migratedDeletes.length, 2);

    for (const id of [job20Running.id, job20Queued.id, job22A.id, job22B.id]) {
      const done = await one(f.db, "SELECT * FROM jobs WHERE id=$1", [id]);
      assert.equal(done.state, "completed", done.error);
    }
    assert.equal(
      Number((await f.p.wallet(f.actor, team.id)).balance),
      80,
    );

    // Also verify standalone 067 migration from an already-2.1.0 installation preserves explicit 1-slot concurrency
    f21 = await setup("066_upgrade_muse_multi_account_concurrency.sql");
    f21.p.registry = new PluginRegistry(undefined, [], sandboxSend);
    await f21.packages.install(f21.actor, v21);
    const { id: explicitSingleSlotId } = await f21.p.createConnection(
      f21.actor,
      {
        name: "Muse 2.1 显式单并发连接",
        pluginId: "muse",
        version: "2.1.0",
        concurrency: 1,
        config: { baseUrl: "https://1.1.1.1", apiKey: "muse-key" },
      },
      true,
    );
    await migrate(f21.db);
    const conn21After = (await f21.p.studioConnections(f21.actor)).find(
      (c) => c.id === explicitSingleSlotId,
    )!;
    assert.equal(conn21After.plugin_version, "2.2.0");
    assert.equal(
      conn21After.concurrency,
      1,
      "067 preserves explicit concurrency set on 2.1.0",
    );
  } finally {
    fixture.closeAllConnections();
    await new Promise<void>((done) => fixture.close(() => done()));
    await f21?.cleanup();
    await f.cleanup();
  }
});
