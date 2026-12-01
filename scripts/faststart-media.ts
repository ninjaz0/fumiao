import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import { Postgres, type Database, one } from "@fumiao/platform/db.js";
import {
  ensureFastStartMp4,
  needsMp4FastStart,
} from "@fumiao/platform/media.js";
import { DiskStorage, S3Storage, type Storage } from "@fumiao/platform/storage.js";
import { normalizeMediaMime } from "@fumiao/plugin-sdk/media-filename.js";

const PREFIX_INSPECT_BYTES = 65_536;

async function readStreamBytes(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function faststartStoredVideos(
  db: Database,
  storage: Storage,
  mode: "dry-run" | "apply" = "dry-run",
  { deleteReplaced = false }: { deleteReplaced?: boolean } = {},
) {
  const { rows } = await db.query<{
    id: string;
    object_key: string;
    mime: string;
    size: string | number;
  }>(
    `SELECT id, object_key, mime, size
       FROM assets
      WHERE state = 'ready'
      ORDER BY created_at ASC, id ASC`,
  );

  let checked = 0;
  let skippedFastStart = 0;
  let pendingRemux = 0;
  let remuxed = 0;

  for (const row of rows) {
    if (normalizeMediaMime(row.mime) !== "video/mp4") continue;
    const size = Number(row.size);
    if (!Number.isFinite(size) || size < 16) continue;
    checked++;

    const end = Math.min(size - 1, PREFIX_INSPECT_BYTES - 1);
    const prefix = await readStreamBytes(
      await storage.stream(row.object_key, 0, end),
    );
    if (!needsMp4FastStart(prefix, row.mime)) {
      skippedFastStart++;
      continue;
    }

    if (mode === "dry-run") {
      pendingRemux++;
      continue;
    }

    const original = Buffer.from(await storage.read(row.object_key));
    const fast = Buffer.from(await ensureFastStartMp4(original, row.mime));
    if (fast === original || needsMp4FastStart(fast, row.mime)) {
      skippedFastStart++;
      continue;
    }

    const nextKey = `faststart-${randomUUID().replaceAll("-", "")}`;
    await storage.put(nextKey, fast, row.mime);
    let replaced = false;
    try {
      replaced = await db.transaction(async (sql) => {
        const updated = await one(
          sql,
          `UPDATE assets
              SET object_key = $2,
                  size = $3,
                  object_modified = extract(epoch FROM clock_timestamp())
            WHERE id = $1
              AND object_key = $4
              AND state = 'ready'
            RETURNING id`,
          [row.id, nextKey, fast.byteLength, row.object_key],
        );
        return Boolean(updated);
      });
    } catch (error) {
      await storage.remove(nextKey).catch(() => {});
      throw error;
    }

    if (!replaced) {
      await storage.remove(nextKey).catch(() => {});
      continue;
    }

    if (deleteReplaced) {
      const stillReferenced = await one(
        db,
        "SELECT 1 FROM assets WHERE object_key = $1 LIMIT 1",
        [row.object_key],
      );
      if (!stillReferenced) {
        await storage.remove(row.object_key).catch(() => {});
      }
    }
    remuxed++;
  }

  return { checked, skippedFastStart, pendingRemux, remuxed };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const flag = args[0] ?? "--dry-run";
  const deleteReplaced = args.slice(1).includes("--delete-replaced");
  const validArgs =
    (flag === "--dry-run" && args.length <= 1) ||
    (flag === "--apply" &&
      args.slice(1).every((arg) => arg === "--delete-replaced"));
  const { DATABASE_URL, MEDIA_DIRECTORY, S3_BUCKET } = process.env;
  if (!validArgs || !DATABASE_URL) {
    throw new Error(
      "Set DATABASE_URL (and S3_BUCKET or MEDIA_DIRECTORY), then use --dry-run or --apply [--delete-replaced]",
    );
  }
  const db = new Postgres(DATABASE_URL);
  const s3 = S3_BUCKET ? new S3Storage(S3_BUCKET) : undefined;
  const storage: Storage = s3 ?? new DiskStorage(MEDIA_DIRECTORY);
  try {
    const summary = await faststartStoredVideos(
      db,
      storage,
      flag === "--apply" ? "apply" : "dry-run",
      { deleteReplaced },
    );
    console.log(JSON.stringify(summary));
  } finally {
    s3?.client.destroy();
    await db.close();
  }
}
