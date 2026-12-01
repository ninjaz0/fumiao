import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import {
  ensureFastStartMp4,
  needsMp4FastStart,
} from "@fumiao/platform/media.js";
import { S3Storage } from "@fumiao/platform/storage.js";
import { directMediaURL } from "@fumiao/web-compat/media-url.js";
import { studioMediaOrigins } from "@fumiao/web-compat/ui.js";
import { one } from "@fumiao/platform/db.js";
import { faststartStoredVideos } from "../../scripts/faststart-media.js";
import { chatsFixture } from "../helpers/chats.js";

function topLevelMp4Boxes(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boxes: string[] = [];
  let offset = 0;
  while (offset + 8 <= bytes.byteLength) {
    const size32 = view.getUint32(offset);
    const type = Buffer.from(
      bytes.buffer,
      bytes.byteOffset + offset + 4,
      4,
    ).toString("ascii");
    let boxSize: number;
    if (size32 === 1) {
      if (offset + 16 > bytes.byteLength) break;
      boxSize = Number(view.getBigUint64(offset + 8));
      if (boxSize < 16) break;
    } else if (size32 === 0) {
      boxSize = bytes.byteLength - offset;
    } else {
      if (size32 < 8) break;
      boxSize = size32;
    }
    boxes.push(type);
    if (offset + boxSize > bytes.byteLength) break;
    offset += boxSize;
  }
  return boxes;
}

async function generateMp4(t: test.TestContext, faststart: boolean) {
  const dir = await mkdtemp(join(tmpdir(), "cos-faststart-fixture-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const out = join(dir, faststart ? "fast.mp4" : "tail-moov.mp4");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=160x96:rate=24",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=32000",
    "-t",
    "1.5",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    ...(faststart ? ["-movflags", "+faststart"] : []),
    out,
  ]);
  return readFile(out);
}

test("ensureFastStartMp4 losslessly moves trailing moov ahead of mdat while leaving faststart MP4 and non-MP4 untouched", async (t) => {
  const tailMoov = await generateMp4(t, false);
  const tailBoxes = topLevelMp4Boxes(tailMoov);
  assert.ok(
    tailBoxes.indexOf("mdat") >= 0 &&
      tailBoxes.indexOf("mdat") < tailBoxes.indexOf("moov"),
    `expected mdat before moov, got ${tailBoxes.join(",")}`,
  );
  assert.equal(needsMp4FastStart(tailMoov, "video/mp4"), true);

  const remuxed = await ensureFastStartMp4(tailMoov, "video/mp4");
  const fastBoxes = topLevelMp4Boxes(remuxed);
  assert.ok(
    fastBoxes.indexOf("moov") > 0 &&
      fastBoxes.indexOf("moov") < fastBoxes.indexOf("mdat"),
    `expected moov before mdat after remux, got ${fastBoxes.join(",")}`,
  );
  assert.equal(needsMp4FastStart(remuxed, "video/mp4"), false);

  const dir = await mkdtemp(join(tmpdir(), "cos-faststart-probe-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const probePath = join(dir, "remuxed.mp4");
  await writeFile(probePath, remuxed);
  const info = JSON.parse(
    execFileSync(
      "ffprobe",
      ["-v", "error", "-show_streams", "-show_format", "-of", "json", probePath],
      { encoding: "utf8" },
    ),
  );
  const videoStream = info.streams.find(
    (s: { codec_type: string }) => s.codec_type === "video",
  );
  const audioStream = info.streams.find(
    (s: { codec_type: string }) => s.codec_type === "audio",
  );
  assert.equal(videoStream.width, 160);
  assert.equal(videoStream.height, 96);
  assert.ok(audioStream, "audio stream preserved");

  const alreadyFast = await generateMp4(t, true);
  assert.equal(needsMp4FastStart(alreadyFast, "video/mp4"), false);
  const untouched = await ensureFastStartMp4(alreadyFast, "video/mp4");
  assert.equal(untouched, alreadyFast);

  const fakeWebm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
  assert.equal(needsMp4FastStart(fakeWebm, "video/webm"), false);
  assert.equal(await ensureFastStartMp4(fakeWebm, "video/webm"), fakeWebm);
});

test("S3Storage aligns inline video and audio signed URLs to 2-hour windows with 4-hour immutable private Range caching", async (t) => {
  const original = process.env;
  process.env = {
    ...original,
    AWS_ACCESS_KEY_ID: "synthetic-key",
    AWS_SECRET_ACCESS_KEY: "synthetic-secret",
    S3_REGION: "ap-seoul",
    S3_ENDPOINT: "https://cos.ap-seoul.myqcloud.com",
    S3_DOWNLOAD_ENDPOINT: "https://cos.accelerate.myqcloud.com",
    S3_PATH_STYLE: "false",
  };
  delete process.env.AWS_PROFILE;
  const storage = new S3Storage("streaming-fixture-1250000000");
  t.after(() => {
    storage.client.destroy();
    process.env = original;
  });

  const windowMs = 7_200_000;
  const bucketStart = Math.floor(1_760_000_000_000 / windowMs) * windowMs;
  const t0 = bucketStart + 5_123;
  const t1 = bucketStart + windowMs - 1_001;
  const t2 = bucketStart + windowMs + 5;

  const videoA = await storage.downloadUrl(
    "video-key",
    { mime: "video/mp4", filename: "demo.mp4", disposition: "inline" },
    t0,
  );
  const videoB = await storage.downloadUrl(
    "video-key",
    { mime: "video/mp4", filename: "demo.mp4", disposition: "inline" },
    t1,
  );
  const videoNextWindow = await storage.downloadUrl(
    "video-key",
    { mime: "video/mp4", filename: "demo.mp4", disposition: "inline" },
    t2,
  );

  assert.equal(
    videoA,
    videoB,
    "same 2-hour window produces identical presigned URL for browser Range cache hits",
  );
  assert.notEqual(videoA, videoNextWindow, "next 2-hour window rotates signature");

  const parsedVideo = new URL(videoA);
  assert.equal(
    parsedVideo.hostname,
    "streaming-fixture-1250000000.cos.accelerate.myqcloud.com",
  );
  assert.equal(parsedVideo.searchParams.get("X-Amz-Expires"), "14400");
  assert.equal(
    parsedVideo.searchParams.get("response-cache-control"),
    "private, max-age=14400, immutable",
  );

  const audioA = await storage.downloadUrl(
    "audio-key",
    { mime: "audio/wav", filename: "voice.wav", disposition: "inline" },
    t0,
  );
  const audioB = await storage.downloadUrl(
    "audio-key",
    { mime: "audio/wav", filename: "voice.wav", disposition: "inline" },
    t1,
  );
  assert.equal(audioA, audioB);
  const parsedAudio = new URL(audioA);
  assert.equal(
    parsedAudio.hostname,
    "streaming-fixture-1250000000.cos.ap-seoul.myqcloud.com",
  );
  assert.equal(parsedAudio.searchParams.get("X-Amz-Expires"), "14400");
  assert.equal(
    parsedAudio.searchParams.get("response-cache-control"),
    "private, max-age=14400, immutable",
  );
});

test("S3Storage caches stat metadata across repeated Range reads and invalidates on remove or put", async (t) => {
  const storage = new S3Storage("stat-cache-fixture");
  storage.client.destroy();
  let headCalls = 0;
  const modified = new Date("2026-11-30T10:00:00.000Z");
  storage.client = {
    destroy() {},
    async send(command: unknown) {
      if (command instanceof HeadObjectCommand) {
        headCalls++;
        return {
          ContentLength: 4_194_304,
          ContentType: "video/mp4",
          LastModified: modified,
        };
      }
      return {};
    },
  } as unknown as S3Client;
  t.after(() => storage.client.destroy());

  const first = await storage.stat("immutable-video-1");
  const second = await storage.stat("immutable-video-1");
  assert.equal(headCalls, 1, "second Range stat reuses cached HeadObject metadata");
  assert.deepEqual(second, first);
  assert.equal(second.size, 4_194_304);

  await storage.remove("immutable-video-1");
  await storage.stat("immutable-video-1");
  assert.equal(headCalls, 2, "remove invalidates cached HeadObject metadata");
});

test("studioMediaOrigins deduplicates configured COS origins and DirectVideo/DirectAudio append delivery=direct cleanly", async () => {
  (globalThis as Record<string, unknown>).React = React;
  assert.deepEqual(studioMediaOrigins(""), []);
  assert.deepEqual(
    studioMediaOrigins(
      "  https://bkt.cos.ap-seoul.myqcloud.com/path https://bkt.cos.accelerate.myqcloud.com https://bkt.cos.ap-seoul.myqcloud.com ",
    ),
    [
      "https://bkt.cos.ap-seoul.myqcloud.com",
      "https://bkt.cos.accelerate.myqcloud.com",
    ],
  );
  assert.equal(directMediaURL("/media/abc123"), "/media/abc123?delivery=direct");
  assert.equal(
    directMediaURL("/media/abc123?variant=poster"),
    "/media/abc123?variant=poster&delivery=direct",
  );

  const mediaPlaybackModule = "../../apps/web/app/media-playback.tsx";
  const playback = (await import(mediaPlaybackModule)) as {
    DirectVideo: (props: Record<string, unknown>) => ReturnType<typeof createElement>;
    DirectAudio: (props: Record<string, unknown>) => ReturnType<typeof createElement>;
  };
  const videoHtml = renderToStaticMarkup(
    createElement(playback.DirectVideo, {
      source: "/media/vid123",
      fragment: "#t=0.05",
      controls: true,
      preload: "metadata",
    }),
  );
  assert.match(videoHtml, /src="\/media\/vid123\?delivery=direct#t=0\.05"/);
  const audioHtml = renderToStaticMarkup(
    createElement(playback.DirectAudio, {
      source: "/media/aud123?workspace=1",
      controls: true,
      preload: "metadata",
    }),
  );
  assert.match(
    audioHtml,
    /src="\/media\/aud123\?workspace=1&amp;delivery=direct"/,
  );
});

test("Platform video persistence stores faststart MP4 and records exact remuxed size", async (t) => {
  const f = await chatsFixture();
  t.after(f.cleanup);
  const tailMoov = await generateMp4(t, false);
  assert.equal(needsMp4FastStart(tailMoov, "video/mp4"), true);

  const uploaded = await f.p.upload(
    f.admin,
    f.workspace.id,
    tailMoov,
    "video/mp4",
  );
  const row = await one(
    f.db,
    "SELECT object_key, size FROM assets WHERE id=$1",
    [uploaded.id],
  );
  const storedBytes = await f.p.storage.read(row.object_key);
  assert.equal(needsMp4FastStart(storedBytes, "video/mp4"), false);
  const boxes = topLevelMp4Boxes(storedBytes);
  assert.ok(boxes.indexOf("moov") < boxes.indexOf("mdat"));
  assert.equal(Number(row.size), storedBytes.byteLength);
});

test("Studio detail player preloads active video and canvas playback surfaces opt into direct COS delivery with preconnect", async () => {
  const root = process.cwd();
  const [
    resultPlayer,
    layout,
    directorEditor,
    audioNodePreview,
    canvasVideoAction,
    videoVersions,
    scriptWorkspace,
    h3Inputs,
    pluginNode,
    dockerfile,
  ] = await Promise.all([
    readFile(join(root, "apps/web/studio/ResultPlayer.tsx"), "utf8"),
    readFile(join(root, "apps/web/app/layout.tsx"), "utf8"),
    readFile(
      join(root, "apps/web/canvas-editor/workbench/DirectorEditor.tsx"),
      "utf8",
    ),
    readFile(
      join(root, "apps/web/canvas-editor/workbench/AudioNodePreview.tsx"),
      "utf8",
    ),
    readFile(
      join(root, "apps/web/canvas-editor/chat/CanvasVideoAction.tsx"),
      "utf8",
    ),
    readFile(join(root, "apps/web/canvas-editor/VideoVersions.tsx"), "utf8"),
    readFile(join(root, "apps/web/canvas-editor/ScriptWorkspace.tsx"), "utf8"),
    readFile(join(root, "apps/web/canvas-editor/H3Inputs.tsx"), "utf8"),
    readFile(join(root, "apps/web/canvas-editor/PluginNode.tsx"), "utf8"),
    readFile(join(root, "Dockerfile"), "utf8"),
  ]);

  assert.match(resultPlayer, /preload="auto"/);
  assert.match(layout, /studioMediaOrigins/);
  assert.match(layout, /rel="preconnect"/);
  assert.match(directorEditor, /DirectVideo/);
  assert.match(audioNodePreview, /useMediaPlayback/);
  assert.match(canvasVideoAction, /DirectVideo/);
  assert.match(videoVersions, /DirectVideo/);
  assert.match(scriptWorkspace, /DirectVideo/);
  assert.match(h3Inputs, /DirectVideo/);
  assert.match(h3Inputs, /DirectAudio/);
  assert.match(pluginNode, /DirectVideo/);
  assert.match(pluginNode, /DirectAudio/);
  assert.match(dockerfile, /scripts\/faststart-media\.ts/);
});

test("faststartStoredVideos checks 4 KB prefix, skips already-faststart videos without full download, and idempotently remuxes historical tail-moov MP4s", async (t) => {
  const f = await chatsFixture();
  t.after(f.cleanup);
  const tailMoov = await generateMp4(t, false);
  const alreadyFast = await generateMp4(t, true);

  const tailId = randomUUID();
  const tailKey = "legacy-tail-" + randomUUID().replaceAll("-", "");
  const fastId = randomUUID();
  const fastKey = "legacy-fast-" + randomUUID().replaceAll("-", "");

  await f.p.storage.put(tailKey, tailMoov, "video/mp4");
  await f.p.storage.put(fastKey, alreadyFast, "video/mp4");
  await f.db.query(
    `INSERT INTO assets(id, public_id, workspace_id, owner_id, object_key, mime, size, state, original_kind, metadata)
     VALUES ($1, $2, $3, $4, $5, 'video/mp4', $6, 'ready', 'video', '{}'),
            ($7, $8, $3, $4, $9, 'video/mp4', $10, 'ready', 'video', '{}')`,
    [
      tailId,
      tailId.replaceAll("-", ""),
      f.workspace.id,
      f.admin.id,
      tailKey,
      tailMoov.byteLength,
      fastId,
      fastId.replaceAll("-", ""),
      fastKey,
      alreadyFast.byteLength,
    ],
  );

  const fullReads: string[] = [];
  const origRead = f.p.storage.read.bind(f.p.storage);
  f.p.storage.read = async (key: string) => {
    fullReads.push(key);
    return origRead(key);
  };

  const dry = await faststartStoredVideos(f.db, f.p.storage, "dry-run");
  assert.deepEqual(dry, {
    checked: 2,
    skippedFastStart: 1,
    pendingRemux: 1,
    remuxed: 0,
  });
  assert.deepEqual(fullReads, []);

  const applied = await faststartStoredVideos(f.db, f.p.storage, "apply");
  assert.deepEqual(applied, {
    checked: 2,
    skippedFastStart: 1,
    pendingRemux: 0,
    remuxed: 1,
  });
  assert.deepEqual(fullReads, [tailKey]);

  const updatedTail = await one(
    f.db,
    "SELECT object_key, size FROM assets WHERE id=$1",
    [tailId],
  );
  assert.notEqual(updatedTail.object_key, tailKey);
  assert.equal(
    (await f.p.storage.stat(tailKey)).size,
    tailMoov.byteLength,
    "online apply keeps replaced key intact for active 4-hour presigned URLs",
  );
  const remuxedBytes = await origRead(updatedTail.object_key);
  assert.equal(needsMp4FastStart(remuxedBytes, "video/mp4"), false);
  assert.equal(Number(updatedTail.size), remuxedBytes.byteLength);

  fullReads.length = 0;
  const secondPass = await faststartStoredVideos(f.db, f.p.storage, "apply");
  assert.deepEqual(secondPass, {
    checked: 2,
    skippedFastStart: 2,
    pendingRemux: 0,
    remuxed: 0,
  });
  assert.deepEqual(fullReads, []);

  // Maintenance-window deleteReplaced removes unreferenced old object keys
  const pruneTailId = randomUUID();
  const pruneTailKey = "legacy-prune-tail-" + randomUUID().replaceAll("-", "");
  await f.p.storage.put(pruneTailKey, tailMoov, "video/mp4");
  await f.db.query(
    `INSERT INTO assets(id, public_id, workspace_id, owner_id, object_key, mime, size, state, original_kind, metadata)
     VALUES ($1, $2, $3, $4, $5, 'video/mp4', $6, 'ready', 'video', '{}')`,
    [
      pruneTailId,
      pruneTailId.replaceAll("-", ""),
      f.workspace.id,
      f.admin.id,
      pruneTailKey,
      tailMoov.byteLength,
    ],
  );
  const pruned = await faststartStoredVideos(f.db, f.p.storage, "apply", {
    deleteReplaced: true,
  });
  assert.equal(pruned.remuxed, 1);
  await assert.rejects(() => f.p.storage.stat(pruneTailKey));
});
