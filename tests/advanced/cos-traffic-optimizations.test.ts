import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { databaseFixture } from "../helpers/database.js";
import { one } from "@fumiao/platform/db.js";
import { OriginalIdentity } from "@fumiao/original-api/identity.js";
import { GpuGateway } from "@fumiao/platform/gpu.js";
import {
  ensureDerivativeQueued,
  listPendingDerivatives,
} from "@fumiao/platform/derivatives.js";
import { PluginRegistry } from "@fumiao/platform/plugins.js";
import type { ProviderPlugin } from "@fumiao/plugin-sdk/index.js";
import { createOriginalApp } from "../../apps/api/src/original.js";

const execFileAsync = promisify(execFile);
const password = "cos-opt-password";

async function tinyMp4(): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "fumiao-cos-opt-mp4-"));
  try {
    const out = join(dir, "sample.mp4");
    await execFileAsync("ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=64x64:d=0.4:r=10",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      out,
    ]);
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("same-origin media reads and 304 revalidations skip storage.stat and enqueue missing image thumb derivatives", async () => {
  const f = await databaseFixture();
  const identity = new OriginalIdentity(f.p);
  await identity.bootstrap({ name: "admin", nickname: "管理员", password });
  const token = await identity.login({ name: "admin", password }, "fixture");
  const admin = await identity.actor(token);
  const team = (await one(f.db, "SELECT id FROM workspaces WHERE kind='team'"))
    .id as string;
  const app = await createOriginalApp(f.p);

  try {
    const png = await sharp({
      create: { width: 640, height: 480, channels: 3, background: "#2266aa" },
    })
      .png()
      .toBuffer();
    const uploaded = await f.p.upload(admin, team, png, "image/png");
    const asset = await one(f.db, "SELECT * FROM assets WHERE id=$1", [
      uploaded.id,
    ]);

    let statCalls = 0;
    let streamCalls = 0;
    const origStat = f.p.storage.stat.bind(f.p.storage);
    const origStream = f.p.storage.stream.bind(f.p.storage);
    f.p.storage.stat = async (key: string) => {
      statCalls++;
      return origStat(key);
    };
    f.p.storage.stream = async (key, start, end, signal) => {
      streamCalls++;
      return origStream(key, start, end, signal);
    };

    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();
    const cookie = { cookie: "fm_session=" + token };

    const first = await fetch(`${base}/media/${asset.public_id}`, {
      headers: cookie,
    });
    assert.equal(first.status, 200);
    assert.deepEqual(Buffer.from(await first.arrayBuffer()), png);
    assert.equal(statCalls, 0, "200 read uses PostgreSQL size without HeadObject");
    assert.equal(streamCalls, 1);

    const etag = first.headers.get("etag");
    assert.ok(etag);
    const revalidated = await fetch(`${base}/media/${asset.public_id}`, {
      headers: { ...cookie, "If-None-Match": etag },
    });
    assert.equal(revalidated.status, 304);
    assert.equal(statCalls, 0, "304 revalidation makes zero HeadObject calls");
    assert.equal(streamCalls, 1, "304 revalidation makes zero GetObject calls");

    const ranged = await fetch(`${base}/media/${asset.public_id}`, {
      headers: { ...cookie, Range: "bytes=0-15" },
    });
    assert.equal(ranged.status, 206);
    assert.deepEqual(
      Buffer.from(await ranged.arrayBuffer()),
      png.subarray(0, 16),
    );
    assert.equal(statCalls, 0, "Range read skips HeadObject");
    assert.equal(streamCalls, 2);

    // Legacy asset without derivative row queues thumb on first ?variant=thumb request while falling back cleanly
    assert.equal(
      await one(
        f.db,
        "SELECT state FROM asset_derivatives WHERE asset_id=$1 AND variant='thumb'",
        [asset.id],
      ),
      undefined,
    );
    const fallbackThumb = await fetch(
      `${base}/media/${asset.public_id}?variant=thumb`,
      { headers: cookie },
    );
    assert.equal(fallbackThumb.status, 200);
    assert.deepEqual(Buffer.from(await fallbackThumb.arrayBuffer()), png);
    const queued = await one(
      f.db,
      "SELECT state FROM asset_derivatives WHERE asset_id=$1 AND variant='thumb'",
      [asset.id],
    );
    assert.equal(queued?.state, "pending");
    assert.deepEqual(await listPendingDerivatives(f.db, 16), [
      { asset_id: asset.id, variant: "thumb" },
    ]);

    // Inline-materializing claims are shielded from DerivativeQueue sweeps while fresh
    const inlineAsset = await f.p.upload(admin, team, png, "image/png");
    await ensureDerivativeQueued(f.db, inlineAsset.id, "image/png", {
      inlineMaterialize: true,
    });
    assert.deepEqual(
      await listPendingDerivatives(f.db, 16),
      [{ asset_id: asset.id, variant: "thumb" }],
      "fresh inline derivative claim is hidden from background DerivativeQueue sweep",
    );
  } finally {
    await app.close();
    await f.cleanup();
  }
});

test("uploads and GPU deliveries materialize derivatives in-place without reading parent media back from storage", async () => {
  const f = await databaseFixture();
  const identity = new OriginalIdentity(f.p);
  await identity.bootstrap({ name: "admin", nickname: "管理员", password });
  const token = await identity.login({ name: "admin", password }, "fixture");
  const admin = await identity.actor(token);
  const team = (await one(f.db, "SELECT id FROM workspaces WHERE kind='team'"))
    .id as string;
  const app = await createOriginalApp(f.p);

  try {
    const plugin: ProviderPlugin = {
      manifest: {
        id: "gpu-deriv-fixture",
        version: "1.0.0",
        contractVersion: 1,
        label: "GPU Video Fixture",
        mode: "pull",
        configSchema: { type: "object" },
        models: [
          {
            id: "gpu-vid",
            label: "GPU Video",
            kind: "video",
            inputSchema: { type: "object" },
          },
        ],
      },
      health: async () => true,
      submit: async () => {
        throw new Error("Pull mode must not call submit");
      },
    };
    f.p.registry = new PluginRegistry([plugin]);
    await f.p.registry.installBuiltins(f.db);
    const conn = await f.p.createConnection(admin, {
      name: "gpu-conn",
      pluginId: plugin.manifest.id,
      version: "1.0.0",
      config: {},
    });
    await f.p.updateConnection(admin, conn.id, {
      revision: 1,
      enabled: true,
      concurrency: 1,
    });
    const model = await one(
      f.db,
      "SELECT id FROM models WHERE connection_id=$1",
      [conn.id],
    );
    await f.p.setModel(admin, model.id, { enabled: true, price: 1 });
    await f.db.transaction((sql) =>
      f.p.credit(sql, team, 20, randomUUID(), "adjust"),
    );

    const readBackKeys: string[] = [];
    const origRead = f.p.storage.read.bind(f.p.storage);
    const origStream = f.p.storage.stream.bind(f.p.storage);
    f.p.storage.read = async (key: string) => {
      readBackKeys.push(key);
      return origRead(key);
    };
    f.p.storage.stream = async (key, start, end, signal) => {
      readBackKeys.push(key);
      return origStream(key, start, end, signal);
    };

    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();

    // 1. Reference image upload creates ready WebP thumb without reading parent image back from storage
    const largePng = await sharp({
      create: { width: 1200, height: 900, channels: 3, background: "#cc5533" },
    })
      .png()
      .toBuffer();
    const uploadRes = await fetch(`${base}/api/assets`, {
      method: "POST",
      headers: {
        Cookie: "fm_session=" + token,
        "X-Workspace-Id": "1",
        "Content-Type": "application/octet-stream",
      },
      body: new Uint8Array(largePng).buffer,
    });
    assert.equal(uploadRes.status, 200);
    const uploadedPayload = (await uploadRes.json()) as { id: string };
    const uploadedAsset = await one(
      f.db,
      "SELECT * FROM assets WHERE public_id=$1",
      [uploadedPayload.id],
    );
    const imageDeriv = await one(
      f.db,
      "SELECT * FROM asset_derivatives WHERE asset_id=$1 AND variant='thumb'",
      [uploadedAsset.id],
    );
    assert.equal(imageDeriv?.state, "ready");
    assert.equal(imageDeriv?.mime, "image/webp");
    assert.ok(Number(imageDeriv?.width) <= 400);
    assert.equal(
      readBackKeys.includes(uploadedAsset.object_key),
      false,
      "Image upload must not download original back from storage to build thumb",
    );

    // 2. GPU node video completion creates ready JPEG poster without reading video back from storage
    const gateway = new GpuGateway(f.p);
    const pair = await gateway.pair(admin, { connectionId: conn.id });
    const node = await gateway.enroll({
      code: pair.code,
      name: "gpu-1",
      models: ["gpu-vid"],
    });
    const job = await f.p.submit(admin, team, {
      key: randomUUID(),
      modelId: model.id,
      prompt: "test video",
    });
    const claimed = await gateway.claim(node.token);
    assert.equal(claimed.job.id, job.id);
    const mp4 = await tinyMp4();
    const completed = await gateway.complete(
      node.token,
      job.id,
      claimed.job.lease,
      mp4,
    );
    const videoAssetId = completed.assets[0] as string;
    const videoAsset = await one(f.db, "SELECT * FROM assets WHERE id=$1", [
      videoAssetId,
    ]);
    const videoDeriv = await one(
      f.db,
      "SELECT * FROM asset_derivatives WHERE asset_id=$1 AND variant='poster'",
      [videoAssetId],
    );
    assert.equal(videoDeriv?.state, "ready");
    assert.equal(videoDeriv?.mime, "image/jpeg");
    assert.equal(
      readBackKeys.includes(videoAsset.object_key),
      false,
      "GPU video completion must not download video back from storage to build poster",
    );
  } finally {
    await app.close();
    await f.cleanup();
  }
});

test("Studio list cards use thumb derivatives while detail views keep full-res originals, and hover video debounces fleeting pointer passes", async (t) => {
  (globalThis as Record<string, unknown>).React = React;
  const key = "0123456789abcdef0123456789abcdef";
  const assetMediaModule = "../../apps/web/studio/AssetMedia.tsx";
  const historyModule = "../../apps/web/studio/History.tsx";
  const assetMedia = (await import(assetMediaModule)) as {
    MediaImage: (props: {
      id: string;
      variant?: "poster" | "thumb";
      alt?: string;
    }) => ReturnType<typeof createElement>;
    ReferenceMedia: (props: {
      id: string;
      kind?: "ref" | "ref_video" | "ref_audio";
      controls?: boolean;
    }) => ReturnType<typeof createElement>;
    HOVER_VIDEO_DELAY_MS?: number;
    createHoverDelayController?: (
      onActivate: () => void,
      delayMs?: number,
    ) => { enter: () => void; leave: () => void; cancel: () => void };
  };
  const { JobCard } = (await import(historyModule)) as {
    JobCard: (props: Record<string, unknown>) => ReturnType<typeof createElement>;
  };

  // 1. MediaImage supports variant="thumb" with direct delivery
  const thumbImgHtml = renderToStaticMarkup(
    createElement(assetMedia.MediaImage, { id: key, variant: "thumb", alt: "" }),
  );
  assert.match(
    thumbImgHtml,
    new RegExp(`src="/media/${key}\\?variant=thumb&amp;delivery=direct"`),
  );

  // 2. ReferenceMedia uses thumb in compact card/chip mode, full-res in detail controls mode
  const compactRefHtml = renderToStaticMarkup(
    createElement(assetMedia.ReferenceMedia, {
      id: key,
      kind: "ref",
      controls: false,
    }),
  );
  assert.match(
    compactRefHtml,
    new RegExp(`src="/media/${key}\\?variant=thumb&amp;delivery=direct"`),
  );
  const detailRefHtml = renderToStaticMarkup(
    createElement(assetMedia.ReferenceMedia, {
      id: key,
      kind: "ref",
      controls: true,
    }),
  );
  assert.match(
    detailRefHtml,
    new RegExp(`src="/media/${key}\\?delivery=direct"`),
  );

  // 3. History JobCard renders completed image jobs with variant=thumb
  const jobCardHtml = renderToStaticMarkup(
    createElement(JobCard, {
      job: {
        id: 42,
        kind: "image",
        model: "muse-image",
        prompt: "cat",
        status: "done",
        result: key,
        refs: [],
        owner: 1,
      },
      state: {
        me: { id: 1, role: "admin" },
        favorites: [],
        images: { models: {} },
        video_models: {},
        audio_models: {},
      },
      delta: 0,
      favorite: () => {},
      detail: () => {},
      edit: () => {},
    }),
  );
  assert.match(
    jobCardHtml,
    new RegExp(`src="/media/${key}\\?variant=thumb&amp;delivery=direct"`),
  );

  // 4. Hover video delay controller suppresses quick brush-past pointer passes and activates after sustained hover
  assert.equal(typeof assetMedia.createHoverDelayController, "function");
  assert.ok((assetMedia.HOVER_VIDEO_DELAY_MS ?? 0) >= 250);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let activations = 0;
  const controller = assetMedia.createHoverDelayController!(() => {
    activations++;
  });
  controller.enter();
  t.mock.timers.tick(150);
  controller.leave();
  t.mock.timers.tick(500);
  assert.equal(activations, 0, "Fleeting pointer pass must not mount HoverVideo");

  controller.enter();
  t.mock.timers.tick(assetMedia.HOVER_VIDEO_DELAY_MS!);
  assert.equal(activations, 1, "Sustained hover activates HoverVideo");
  controller.cancel();
});
