import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import sharp from "sharp";
import type { chatHttp } from "@fumiao/plugin-sdk/chat-transport.js";
import { OriginalAgentPolicies } from "@fumiao/original-api/proposals.js";
import { OriginalApiTokens } from "@fumiao/original-api/tokens.js";
import { Executor } from "@fumiao/platform/executor.js";
import { Operations } from "@fumiao/platform/operations.js";
import { PluginRegistry } from "@fumiao/platform/plugins.js";
import { StudioPackages } from "@fumiao/platform/studio-packages.js";
import { quoteLegacyModel } from "../../apps/web/studio/state.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { canvasRunsFixture } from "../helpers/canvas-runs.js";

const image = "jimeng-seedream",
  video = "jimeng-seedance";
const task = "/api/v3/contents/generations/tasks";
const cdn = "https://fixture.volces.com/";
test("Ark Studio package through token REST, frozen sandbox, worker, private assets and ledger", async (t) => {
  const f = await canvasRunsFixture();
  t.after(() => f.cleanup());
  const { p, db, workspace, admin } = f;
  const ws = String(workspace.public_id);
  const png = await sharp({
    create: { width: 512, height: 512, channels: 3, background: "navy" },
  })
    .png()
    .toBuffer();
  const other = await sharp({
    create: { width: 512, height: 512, channels: 3, background: "orange" },
  })
    .png()
    .toBuffer();
  const out = join(f.directory, "movie.mp4");
  await promisify(execFile)("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=navy:s=320x320:r=24:d=4",
    "-c:v",
    "libx264",
    "-threads",
    "1",
    "-movflags",
    "+faststart",
    out,
  ]);
  const movie = await readFile(out);
  const calls: {
    path: string;
    method: string;
    body: any;
    authenticated: boolean;
  }[] = [];
  let reply: unknown = {};
  let status = 200,
    interruptDownload = false;
  const transport: typeof chatHttp = async (url, opts) => {
    calls.push({
      path: url.pathname,
      method: opts.method,
      body: opts.body,
      authenticated: !!opts.key,
    });
    if (url.origin === new URL(cdn).origin && interruptDownload) {
      interruptDownload = false;
      throw Error("synthetic download interruption");
    }
    const bytes =
      url.origin === new URL(cdn).origin
        ? url.pathname.endsWith(".mp4")
          ? movie
          : url.pathname.endsWith("/bad.png")
            ? Buffer.from("invalid")
            : png
        : Buffer.from(JSON.stringify(reply));
    return {
      status,
      headers: {},
      body: (async function* () {
        yield bytes;
      })(),
      close() {},
    };
  };
  p.registry = new PluginRegistry(undefined, [], transport);
  const packages = new StudioPackages(p);
  const file = JSON.parse(
    await readFile("plugins/volcengine/volcengine.fmplugin.json", "utf8"),
  );
  await packages.install(admin, file);
  const config = {
    baseUrl: "https://1.1.1.1/api/v3",
    apiKey: randomUUID(),
    ["modelId_" + image]: "synthetic-image",
    ["modelId_" + video]: "synthetic-video",
  };
  const conn = await p.createConnection(
    admin,
    { name: "Mock", pluginId: file.id, version: file.adapterVersion, config },
    true,
  );
  const {
    rows: [installed],
  } = await db.query(
    "SELECT revision FROM studio_packages WHERE id='volcengine'",
  );
  await packages.change(admin, file.id, installed.revision, "enable");
  await db.query("UPDATE studio_policy SET flags=flags||$1::jsonb", [
    JSON.stringify({ [image]: true, [video]: true }),
  ]);
  await new OriginalAgentPolicies(p).set(
    admin,
    { execution_policy: "auto_unlimited" },
    ws,
  );
  const mint = await new OriginalApiTokens(p).create(
    admin,
    {
      name: "integration",
      scopes: ["job:submit", "job:read", "canvas:read", "asset:read"],
      rate_limit_rpm: 120,
    },
    ws,
  );
  const app = await createOriginalApp(p);
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const base = await app.getUrl();
  const headers = {
    Authorization: "Bearer " + mint.token,
    "Content-Type": "application/json",
  };
  async function api(path: string, body?: object, expected = 200) {
    const res = await fetch(base + "/api/" + path, {
      headers,
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
    const data = await res.json();
    assert.equal(res.status, expected, JSON.stringify(data).slice(0, 300));
    return data;
  }
  const wallet = () => api("v1/creative/wallet");
  const job = async (id: number) =>
    (await db.query("SELECT * FROM jobs WHERE public_id=$1", [id])).rows[0];
  const executor = new Executor(p);
  const run = async (id: number) => {
    await executor.execute((await job(id)).id);
    return job(id);
  };
  const submit = (
    model: string,
    params: object = {},
    more: object = {},
    expected = 200,
  ) =>
    api(
      model === image ? "image-jobs" : "jobs",
      { uid: randomUUID(), model, prompt: "ice", params, ...more },
      expected,
    );
  await submit(image, {}, {}, 409);
  assert.equal((await wallet()).held, "0");
  await db.query(
    "UPDATE studio_prices SET amount=3 WHERE model_id=$1 AND tier='2K'",
    [image],
  );
  await db.query(
    "UPDATE studio_prices SET amount=2 WHERE model_id=$1 AND tier='720p'",
    [video],
  );
  const caps = await api("v1/creative/capabilities");
  const state = await api("state");
  for (const data of [state, caps]) {
    assert.ok(!JSON.stringify(data).includes(config.apiKey));
    assert.ok(!JSON.stringify(data).includes("synthetic-video"));
  }
  assert.equal(state.model_forms[image].references.max, 14);
  assert.deepEqual(state.model_forms[video].frameRoles, {
    first: true,
    last: true,
  });
  const model = (id: string) =>
    caps.models.find((m: { id: string }) => m.id === id);
  assert.deepEqual(model(video).frames, { first: true, last: true });
  assert.equal(model(image).pricing_hint.multiplier, "n");
  assert.equal(model(video).pricing_hint.multiplier, "seconds");
  assert.equal(model(image).refs.max, 14);
  const groupSettings = { resolution: "2K", n: 3 };
  const videoSettings = { resolution: "720p", seconds: 6 };
  for (const [model, settings, expected] of [
    [image, groupSettings, 9],
    [video, videoSettings, 12],
  ] as const) {
    assert.equal(quoteLegacyModel(state, model, settings).amount, expected);
    const estimate = await f.catalog.quoteReadOnly(
      db,
      model,
      workspace.id,
      {},
      { nativeParams: settings },
    );
    assert.equal(estimate.amount, expected);
  }
  await submit(image, { resolution: "4K" }, {}, 409);
  await submit(video, { seconds: 16 }, {}, 400);
  await submit(video, {}, { last_frame: "a".repeat(32) }, 400);
  const asset = async (bytes: Buffer) => {
    const id = randomUUID();
    await p.storage.put(id, bytes, "image/png");
    const {
      rows: [row],
    } = await db.query(
      "INSERT INTO assets(id,workspace_id,owner_id,object_key,mime,size,state,metadata,original_kind) VALUES($1,$2,$3,$1::uuid::text,'image/png',$4,'ready',$5,'ref') RETURNING public_id",
      [
        id,
        workspace.id,
        admin.id,
        bytes.length,
        JSON.stringify({ width: 512, height: 512 }),
      ],
    );
    return row.public_id;
  };
  const first = await asset(png),
    last = await asset(other);
  const refs = [first, last];
  for (let i = 2; i < 14; i++) refs.push(await asset(png));
  await submit(image, { n: 2 }, { refs }, 400);
  await submit(video, {}, { refs: [last], first_frame: first }, 400);
  const { id: many } = await submit(image, { n: 1 }, { refs });
  status = 400;
  assert.equal((await run(many)).state, "failed");
  assert.equal(calls.at(-1)?.body.image.length, 14);
  assert.equal((await wallet()).held, "0");
  status = 200;
  const { id: id1 } = await submit(
    image,
    { n: 3, ratio: "16:9", seed: 12 },
    { refs: [first, last], price_revision: caps.price_revision },
  );
  assert.equal((await wallet()).held, "9");
  reply = {
    data: [
      { url: cdn + "1.png" },
      { url: cdn + "bad.png" },
      { url: cdn + "2.png" },
    ],
  };
  interruptDownload = true;
  const pending = await run(id1);
  assert.equal(pending.state, "finalizing", pending.error);
  assert.ok(pending.receipt);
  const complete = await run(id1);
  assert.equal(complete.state, "completed", complete.error);
  const requests = calls.filter((c) => c.path.endsWith("/images/generations"));
  assert.equal(requests.length, 2);
  const request = requests.at(-1)!;
  assert.equal(request.body.size, "2848x1600");
  assert.equal(request.body.model, "synthetic-image");
  assert.equal(request.body.seed, 12);
  assert.deepEqual(request.body.sequential_image_generation_options, {
    max_images: 3,
  });
  assert.ok(request.authenticated);
  assert.equal(complete.result.media_bill.charged, "6");
  const delivered = await api("jobs/" + id1);
  assert.equal(delivered.results.length, 2);
  assert.equal(delivered.results[0], delivered.result);
  assert.equal(delivered.phase, "completed");
  assert.equal(delivered.status, "done");
  assert.equal((await wallet()).available, "994");
  const uid = randomUUID();
  const fields = {
    first_frame: first,
    last_frame: last,
    uid,
    price_revision: caps.price_revision,
  };
  const params = { seconds: 6, resolution: "720p", ratio: "1:1", seed: 23 };
  const { id } = await submit(video, params, fields);
  assert.equal((await submit(video, params, fields)).id, id);
  assert.equal((await wallet()).held, "12");
  await db.query("UPDATE studio_prices SET amount=30 WHERE model_id=$1", [
    video,
  ]);
  await db.query("UPDATE connections SET config=$2 WHERE id=$1", [
    conn.id,
    p.vault.seal({ ...config, ["modelId_" + video]: "changed" }),
  ]);
  reply = { id: "task-1" };
  assert.equal((await run(id)).remote_id, "task-1");
  const body = calls.at(-1)!.body;
  assert.deepEqual(body, {
    model: "synthetic-video",
    duration: 6,
    resolution: "720p",
    seed: 23,
    ratio: "1:1",
    content: [
      { type: "text", text: "ice" },
      {
        type: "image_url",
        role: "first_frame",
        image_url: { url: "data:image/png;base64," + png.toString("base64") },
      },
      {
        type: "image_url",
        role: "last_frame",
        image_url: { url: "data:image/png;base64," + other.toString("base64") },
      },
    ],
  });
  reply = { id: "task-1", status: "running" };
  assert.equal((await run(id)).state, "running");
  assert.equal(calls.at(-1)?.method, "GET");
  assert.equal(calls.at(-1)?.path, task + "/task-1");
  reply = {
    id: "task-1",
    status: "succeeded",
    content: { video_url: cdn + "movie.mp4" },
  };
  const finished = await run(id);
  assert.equal(finished.state, "completed", finished.error);
  assert.equal(finished.result.media_bill.milliseconds, 4000);
  assert.equal(finished.result.media_bill.charged, "8");
  assert.ok(
    calls
      .filter((c) => c.path.endsWith(".mp4") || c.path.endsWith(".png"))
      .every((c) => !c.authenticated),
  );
  assert.equal(
    (await api("jobs/by-uid/" + uid)).result,
    (await api("jobs/" + id)).result,
  );
  assert.equal((await wallet()).available, "986");
  const { id: lost } = await submit(video);
  status = 503;
  assert.equal((await run(lost)).state, "uncertain");
  assert.equal((await wallet()).held, "150");
  const unresolved = await job(lost);
  await assert.rejects(
    new Operations(p).resolve(admin, unresolved.id, {
      action: "resume",
      remoteId: "task-1",
      reason: "cannot claim another order",
    }),
    { status: 409 },
  );
  assert.equal((await job(lost)).state, "uncertain");
  await new Operations(p).resolve(admin, unresolved.id, {
    action: "resume",
    remoteId: "task-2",
    reason: "synthetic recovery",
  });
  status = 200;
  reply = { id: "task-2", status: "failed" };
  assert.equal((await run(lost)).state, "failed");
  assert.equal((await wallet()).held, "0");
  assert.equal((await wallet()).available, "986");
  assert.equal(calls.filter((c) => c.path === task).length, 2);
  assert.deepEqual(calls.filter((c) => c.path === task).at(-1)?.body.content, [
    { type: "text", text: "ice" },
  ]);

  const { id: single } = await submit(video, {}, { first_frame: first });
  status = 400;
  assert.equal((await run(single)).state, "failed");
  assert.equal(calls.at(-1)?.body.content.length, 2);
  assert.equal(calls.at(-1)?.body.content[1].role, "first_frame");
  const project = await f.project([
    {
      id: "scene",
      type: "image",
      x: 0,
      y: 0,
      prompt: "fog",
      params: { model: image },
      extra_params: { ...groupSettings, seed: -1, ratio: "4:3" },
    },
  ]);
  const canvas = await f.runs.generate(admin, project, "scene", f.body());
  assert.equal((await wallet()).held, "9");
  assert.equal((await run(canvas.id)).state, "failed");
  assert.equal(calls.at(-1)?.body.size, "2304x1728");
  assert.equal(calls.at(-1)?.body.seed, undefined);
  assert.equal(calls.at(-1)?.body.image, undefined);

  const { id: stale } = await submit(image);
  const internal = (await job(stale)).id;
  await db.query(
    "UPDATE jobs SET state='dispatching',lease_token=$1,lease_until=now()-interval '1 second' WHERE id=$2",
    [randomUUID(), internal],
  );
  await executor.recover();
  assert.equal((await job(stale)).state, "uncertain");
  assert.equal((await wallet()).held, "3");
  const ops = new Operations(p);
  await assert.rejects(
    ops.resolve(admin, internal, {
      action: "resume",
      remoteId: "unsupported",
      reason: "no task id",
    }),
    { status: 400 },
  );
  await ops.resolve(admin, internal, {
    action: "refund",
    reason: "confirmed failed",
  });
  assert.equal((await wallet()).held, "0");
  assert.equal((await wallet()).available, "986");

  await t.test("metered videos preserve NULs and enforce unique remote IDs during dispatch and recovery", async () => {
    const prompt = "ice\u0000雪\\u0000";
    const project = await f.project([
      { id: "clip", type: "video", x: 0, y: 0, prompt, params: { model: video } },
    ]);
    const clip = await f.runs.generate(admin, project, "clip", f.body());
    status = 200;
    reply = { id: "task-nul" };
    const running = await run(clip.id);
    assert.equal(running.remote_id, "task-nul");
    assert.equal(running.input.prompt, prompt);
    assert.partialDeepStrictEqual((await f.runs.list(admin, project)).runs[0], {
      id: clip.id,
      prompt,
    });
    reply = { id: running.remote_id, status: "failed" };
    assert.equal((await run(clip.id)).state, "failed");

    const retry = await submit(video, {}, { prompt });
    status = 503;
    const pending = await run(retry.id);
    assert.equal(pending.state, "uncertain");
    await assert.rejects(
      db.query("UPDATE jobs SET remote_id=$2 WHERE id=$1", [pending.id, running.remote_id]),
      { code: "23505", constraint: "jobs_metered_video_remote" },
    );
    await ops.resolve(admin, pending.id, {
      action: "resume",
      remoteId: "task-recovered",
      reason: "synthetic recovery",
    });
    const recovered = await job(retry.id);
    assert.equal(recovered.state, "running");
    assert.equal(recovered.remote_id, "task-recovered");
    assert.equal(recovered.input.prompt, prompt);
  });
});
