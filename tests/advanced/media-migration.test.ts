import { S3Client } from "@aws-sdk/client-s3";
import { PGlite } from "@electric-sql/pglite";
import { S3Storage } from "@fumiao/platform/storage.js";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import test, { type TestContext } from "node:test";
import { migrateMediaObjects } from "../../scripts/migrate-media-to-s3.js";

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "fumiao-migrate-media-"));
  const db = new PGlite();
  const objects = new Map<string, { bytes: Buffer; mime: string }>();
  const writes: string[] = [];
  await db.exec(`
    CREATE TABLE assets(object_key text, mime text, size bigint, state text);
    CREATE TABLE avatar_objects(object_key text, size bigint);
    CREATE TABLE asset_derivatives(object_key text, mime text, size bigint, state text);
    CREATE TABLE jobs(id integer, state text);
    CREATE TABLE model_access_staging(object_key text, metadata jsonb, size bigint, job_id integer);
    INSERT INTO assets VALUES ('old-video', 'video/mp4', 5, 'ready');
    INSERT INTO avatar_objects VALUES ('avatar', 3);
    INSERT INTO asset_derivatives VALUES ('poster', 'image/webp', 4, 'ready');
    INSERT INTO jobs VALUES (1, 'running');
    INSERT INTO model_access_staging VALUES ('pending', null, null, 1);
  `);
  for (const [key, data] of [
    ["old-video", "video"],
    ["avatar", "avt"],
    ["poster", "post"],
    ["unreferenced", "local-only"],
  ]) {
    await writeFile(join(directory, key), data);
  }

  const server = createServer((req, res) => {
    const key = new URL(req.url!, "http://localhost").pathname.slice(9);
    const object = objects.get(key);
    if (req.method === "PUT") {
      writes.push(key);
      void buffer(req)
        .then((bytes) => {
          if (req.headers["if-none-match"] !== "*") {
            res.writeHead(400).end();
          } else if (objects.has(key)) {
            res.writeHead(412).end();
          } else {
            objects.set(key, { bytes, mime: req.headers["content-type"]! });
            res.end();
          }
        })
        .catch(() => res.destroy());
    } else if (!object) {
      res.writeHead(404).end();
    } else {
      res.setHeader("Content-Type", object.mime);
      res.setHeader("Content-Length", object.bytes.length);
      res.end(req.method === "HEAD" ? undefined : object.bytes);
    }
  });
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const storage = new S3Storage("private");
  storage.client.destroy();
  storage.client = new S3Client({
    region: "us-east-1",
    forcePathStyle: true,
    endpoint: `http://127.0.0.1:${address.port}`,
    credentials: { accessKeyId: "synthetic", secretAccessKey: "synthetic" },
    requestChecksumCalculation: "WHEN_REQUIRED",
  });
  t.after(async () => {
    storage.client.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.close();
    await rm(directory, { recursive: true, force: true });
  });
  return { db, directory, objects, storage, writes };
}

test("migration copies referenced media by original key and idempotently verifies bytes", async (t) => {
  const f = await fixture(t);
  const verify = () =>
    migrateMediaObjects(f.db, f.storage, f.directory, "verify");
  await assert.rejects(verify(), /missing from target/);
  assert.deepEqual(f.writes, []);

  const copy = () => migrateMediaObjects(f.db, f.storage, f.directory, "copy");
  const first = await copy();
  assert.deepEqual(
    {
      objects: first.objects,
      bytes: first.bytes,
      videos: first.videos,
      videoBytes: first.videoBytes,
      uploaded: first.uploaded,
    },
    { objects: 3, bytes: 12, videos: 1, videoBytes: 5, uploaded: 3 },
  );
  assert.deepEqual([...f.objects.keys()].sort(), [
    "avatar",
    "old-video",
    "poster",
  ]);
  assert.deepEqual(f.objects.get("old-video"), {
    bytes: Buffer.from("video"),
    mime: "video/mp4",
  });
  assert.equal(await readFile(join(f.directory, "old-video"), "utf8"), "video");
  assert.deepEqual(await verify(), { ...first, uploaded: 0 });
  assert.deepEqual(await copy(), { ...first, uploaded: 0 });
  assert.equal(f.writes.length, 3);
});

test("a target with the same key and length but different bytes is preserved and blocks cutover", async (t) => {
  const f = await fixture(t);
  const wrong = Buffer.from("other");
  f.objects.set("old-video", { bytes: wrong, mime: "video/mp4" });
  await assert.rejects(
    migrateMediaObjects(f.db, f.storage, f.directory, "copy"),
    /old-video.*SHA-256/,
  );
  assert.equal(f.writes.includes("old-video"), false);
  assert.deepEqual(f.objects.get("old-video")?.bytes, wrong);
});

test("a missing ready file or a size mismatch blocks cutover", async (t) => {
  const f = await fixture(t);
  await rm(join(f.directory, "old-video"));
  const copy = () => migrateMediaObjects(f.db, f.storage, f.directory, "copy");
  await assert.rejects(copy(), /old-video.*missing from source/);
  await writeFile(join(f.directory, "old-video"), "shorter-or-longer");
  await assert.rejects(copy(), /old-video.*size differs from PostgreSQL/);
  assert.equal(f.writes.includes("old-video"), false);
});

test("an online copy waits for committed staging size and MIME before claiming a key", async (t) => {
  const f = await fixture(t);
  const path = join(f.directory, "pending");
  await writeFile(path, "part");
  const copy = () => migrateMediaObjects(f.db, f.storage, f.directory, "copy");
  assert.equal((await copy()).objects, 3);
  assert.equal(f.objects.has("pending"), false);

  await writeFile(path, "complete");
  await f.db.query(
    "UPDATE model_access_staging SET size=8, metadata=$1::jsonb",
    [{ mime: "video/mp4" }],
  );
  assert.equal((await copy()).objects, 4);
  assert.deepEqual(f.objects.get("pending"), {
    bytes: Buffer.from("complete"),
    mime: "video/mp4",
  });
});

test("video URLs use the public signing endpoint without changing other media URLs", async (t) => {
  const original = process.env;
  process.env = {
    ...original,
    AWS_ACCESS_KEY_ID: "synthetic",
    AWS_SECRET_ACCESS_KEY: "synthetic",
    S3_REGION: "ap-seoul",
    S3_ENDPOINT: "https://cos.ap-seoul.myqcloud.com",
    S3_DOWNLOAD_ENDPOINT: "https://cos.accelerate.myqcloud.com",
    S3_PATH_STYLE: "false",
  };
  delete process.env.AWS_PROFILE;
  const storage = new S3Storage("production-fixture-1234567890");
  t.after(() => {
    storage.client.destroy();
    process.env = original;
  });
  assert.equal(storage.acceleratedPlayback, true);
  const video = new URL(
    await storage.downloadUrl("video", { mime: ' Video/MP4 ; codecs="avc1" ' }),
  );
  assert.equal(
    video.hostname,
    "production-fixture-1234567890.cos.accelerate.myqcloud.com",
  );
  assert.equal(video.searchParams.get("X-Amz-Expires"), "300");
  assert.equal(
    video.searchParams.get("response-cache-control"),
    "private, no-store",
  );
  const image = new URL(
    await storage.downloadUrl("image", { mime: "image/png" }),
  );
  assert.equal(
    image.hostname,
    "production-fixture-1234567890.cos.ap-seoul.myqcloud.com",
  );
});

test("inline display URLs align signatures to 2-hour windows with immutable private browser caching", async (t) => {
  const original = process.env;
  process.env = {
    ...original,
    AWS_ACCESS_KEY_ID: "synthetic",
    AWS_SECRET_ACCESS_KEY: "synthetic",
    S3_REGION: "ap-seoul",
    S3_ENDPOINT: "https://cos.ap-seoul.myqcloud.com",
    S3_DOWNLOAD_ENDPOINT: "https://cos.accelerate.myqcloud.com",
    S3_PATH_STYLE: "false",
  };
  delete process.env.AWS_PROFILE;
  const storage = new S3Storage("production-fixture-1234567890");
  let currentNow = Date.parse("2026-11-30T14:05:12.345Z");
  t.mock.method(Date, "now", () => currentNow);
  t.after(() => {
    storage.client.destroy();
    process.env = original;
  });

  const firstVideo = await storage.downloadUrl("video", {
    mime: "video/mp4",
    filename: "clip.mp4",
    disposition: "inline",
  });
  const firstImage = await storage.downloadUrl("image", {
    mime: "image/png",
    disposition: "inline",
  });
  const parsedVideo = new URL(firstVideo);
  assert.equal(parsedVideo.searchParams.get("X-Amz-Date"), "20261130T140000Z");
  assert.equal(parsedVideo.searchParams.get("X-Amz-Expires"), "14400");
  assert.equal(
    parsedVideo.searchParams.get("response-cache-control"),
    "private, max-age=14400, immutable",
  );
  const parsedImage = new URL(firstImage);
  assert.equal(parsedImage.searchParams.get("X-Amz-Date"), "20261130T140000Z");
  assert.equal(parsedImage.searchParams.get("X-Amz-Expires"), "14400");
  assert.equal(
    parsedImage.searchParams.get("response-cache-control"),
    "private, max-age=14400, immutable",
  );

  currentNow = Date.parse("2026-11-30T15:59:59.999Z");
  assert.equal(
    await storage.downloadUrl("video", {
      mime: "video/mp4",
      filename: "clip.mp4",
      disposition: "inline",
    }),
    firstVideo,
  );
  assert.equal(
    await storage.downloadUrl("image", {
      mime: "image/png",
      disposition: "inline",
    }),
    firstImage,
  );

  currentNow = Date.parse("2026-11-30T16:00:01.000Z");
  const rotatedVideo = new URL(
    await storage.downloadUrl("video", {
      mime: "video/mp4",
      filename: "clip.mp4",
      disposition: "inline",
    }),
  );
  assert.equal(rotatedVideo.searchParams.get("X-Amz-Date"), "20261130T160000Z");
});

test("legacy video MIME with casing and whitespace keeps its parameters", async (t) => {
  const f = await fixture(t);
  const legacy = ' Video/MP4 ; codecs="avc1.42E01E, mp4a.40.2" ';
  await f.db.query("UPDATE assets SET mime=$1", [legacy]);
  const result = await migrateMediaObjects(
    f.db,
    f.storage,
    f.directory,
    "copy",
  );
  assert.equal(result.videos, 1);
  assert.equal(f.objects.get("old-video")?.mime, legacy.trim());
});
