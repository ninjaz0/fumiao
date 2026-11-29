import { Postgres, type Sql } from "@fumiao/platform/db.js";
import { S3Storage } from "@fumiao/platform/storage.js";
import { normalizeMediaMime } from "@fumiao/plugin-sdk/media-filename.js";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { Readable } from "node:stream";

type Mode = "copy" | "verify";
type MediaObject = { key: string; mime: string; size: string | number };

async function mediaInventory(sql: Sql) {
  const {
    rows: [tables],
  } = await sql.query<{
    derivatives: string | null;
    staged: string | null;
  }>(`SELECT to_regclass('asset_derivatives') AS derivatives,
      to_regclass('model_access_staging') AS staged`);
  const queries = [
    "SELECT object_key AS key, mime, size, 1 AS priority FROM assets WHERE state='ready'",
    "SELECT object_key AS key, 'image/webp' AS mime, size, 2 AS priority FROM avatar_objects",
  ];
  if (tables.derivatives)
    queries.push(
      "SELECT object_key AS key, mime, size, 3 AS priority FROM asset_derivatives WHERE state='ready'",
    );
  // Reserved keys can contain a partial write. The worker can resume from the
  // staging receipt only after the bytes and their metadata both commit.
  if (tables.staged)
    queries.push(
      `SELECT s.object_key AS key, s.metadata->>'mime' AS mime, s.size, 4 AS priority
       FROM model_access_staging s JOIN jobs j ON j.id=s.job_id
       WHERE s.metadata IS NOT NULL AND s.size IS NOT NULL
         AND j.state NOT IN ('failed', 'cancelled', 'completed')`,
    );
  const { rows } = await sql.query<MediaObject>(
    `SELECT DISTINCT ON (key) key,mime,size FROM (${queries.join(" UNION ALL ")}) objects ORDER BY key,priority`,
  );
  return rows;
}

async function sha256(stream: Readable, expected: bigint, key: string) {
  const hash = createHash("sha256");
  let bytes = 0n;
  for await (const chunk of stream) {
    bytes += BigInt(chunk.length);
    hash.update(chunk);
  }
  if (bytes !== expected) throw new Error(`${key}: read byte count changed`);
  return hash.digest("hex");
}

async function copyObject(
  storage: S3Storage,
  directory: string,
  object: MediaObject,
  mode: Mode,
) {
  const { key, size } = object;
  const mime = object.mime?.trim();
  if (!/^[a-zA-Z0-9-]+$/.test(key)) throw new Error("Invalid disk object key");
  if (!mime) throw new Error(`${key}: missing MIME type in PostgreSQL`);
  const path = join(directory, key);
  const source = await lstat(path, { bigint: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    },
  );
  if (!source) throw new Error(`${key}: missing from source`);
  if (!source.isFile()) throw new Error(`${key}: source is not a regular file`);
  if (source.size !== BigInt(size))
    throw new Error(`${key}: source size differs from PostgreSQL`);

  let target = await storage
    .stat(key)
    .catch((error: { $metadata?: { httpStatusCode?: number } }) => {
      if (error.$metadata?.httpStatusCode === 404) return null;
      throw error;
    });
  const uploaded = target === null;
  if (uploaded) {
    if (mode === "verify") throw new Error(`${key}: missing from target`);
    await storage.putFileIfMissing(key, path, mime);
    target = await storage.stat(key);
  }
  if (target?.size !== Number(source.size) || target.mime?.trim() !== mime)
    throw new Error(`${key}: target size or MIME differs from source`);

  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  const digest = await sha256(
    file.createReadStream(),
    source.size,
    key,
  ).finally(() => file.close());
  if (digest !== (await sha256(await storage.stream(key), source.size, key)))
    throw new Error(`${key}: target SHA-256 differs from source`);
  const after = await lstat(path, { bigint: true });
  if (
    after.ino !== source.ino ||
    after.ctimeNs !== source.ctimeNs ||
    after.size !== source.size
  )
    throw new Error(`${key}: source changed during migration`);
  return { key, mime, bytes: Number(source.size), uploaded, digest };
}

export async function migrateMediaObjects(
  sql: Sql,
  storage: S3Storage,
  directory: string,
  mode: Mode,
) {
  if (!isAbsolute(directory) || !(await lstat(directory)).isDirectory())
    throw new Error(
      "MEDIA_DIRECTORY must be an existing absolute path to the disk volume",
    );
  const inventory = await mediaInventory(sql);
  const manifest = createHash("sha256");
  const summary = {
    objects: 0,
    bytes: 0,
    videos: 0,
    videoBytes: 0,
    uploaded: 0,
  };
  for (let i = 0; i < inventory.length; i += 4) {
    const results = await Promise.allSettled(
      inventory
        .slice(i, i + 4)
        .map((object) => copyObject(storage, directory, object, mode)),
    );
    for (const result of results) {
      if (result.status === "rejected") throw result.reason;
      const { key, mime, bytes, uploaded, digest } = result.value;
      manifest.update(JSON.stringify([key, mime, bytes, digest]) + "\n");
      summary.objects++;
      summary.bytes += bytes;
      if (uploaded) summary.uploaded++;
      if (normalizeMediaMime(mime).startsWith("video/")) {
        summary.videos++;
        summary.videoBytes += bytes;
      }
    }
  }
  return { ...summary, manifestSha256: manifest.digest("hex") };
}

if (import.meta.main) {
  const [flag, ...extra] = process.argv.slice(2);
  const { DATABASE_URL, MEDIA_DIRECTORY, S3_BUCKET } = process.env;
  if (
    extra.length ||
    (flag !== "--copy" && flag !== "--verify") ||
    !DATABASE_URL ||
    !MEDIA_DIRECTORY ||
    !S3_BUCKET
  )
    throw new Error(
      "Set DATABASE_URL, MEDIA_DIRECTORY and S3_BUCKET, then use --copy or --verify",
    );
  const db = new Postgres(DATABASE_URL);
  const storage = new S3Storage(S3_BUCKET);
  try {
    const summary = await db.transaction(async (sql) => {
      await sql.query(
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      return migrateMediaObjects(
        sql,
        storage,
        MEDIA_DIRECTORY,
        flag === "--copy" ? "copy" : "verify",
      );
    });
    console.log(JSON.stringify(summary));
  } finally {
    storage.client.destroy();
    await db.close();
  }
}
