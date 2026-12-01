import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { referenceImporter } from "@fumiao/media-runtime/references.js";
import {
  ReferenceImportBusyError,
  ReferenceImportError,
  referenceResultSchema,
} from "@fumiao/plugin-sdk/references.js";
import { capacity } from "./capacity.js";
import { one, type Sql } from "./db.js";
import type { Platform } from "./platform.js";
import { DomainError, requireValue } from "./security.js";

export interface H3DerivedMediaAsset {
  id: string;
  public_id: string;
  role: "ref_video" | "ref_audio";
  mime: string;
  size: number;
  width: number;
  height: number;
  seconds: number;
  fps: number | null;
  has_audio: boolean;
  name: string;
}

export type H3DerivedVideoAsset = H3DerivedMediaAsset & {
  role: "ref_video";
  fps: number;
};

export type H3DerivedAudioAsset = H3DerivedMediaAsset & {
  role: "ref_audio";
};

export function needsH3VideoDerivative(video: {
  fps: number;
  width: number;
  height: number;
}) {
  return video.fps !== 24 || Math.max(video.width, video.height) > 1280;
}

export async function findCachedH3ReferenceMedia(
  sql: Sql,
  workspaceId: string,
  sourcePublicId: string,
  kind: "video" | "audio",
): Promise<H3DerivedMediaAsset | undefined> {
  const role = kind === "video" ? "ref_video" : "ref_audio";
  const derivation = kind === "video" ? "h3_ref_video" : "h3_ref_audio";
  const row = await one(
    sql,
    `SELECT a.id, a.public_id, a.mime, a.size, a.metadata, r.seconds, r.fps, r.has_audio, COALESCE(r.name, '') AS name
     FROM assets a
     JOIN asset_reference_media r ON r.asset_id = a.id
     WHERE a.workspace_id = $1
       AND a.state = 'ready'
       AND a.original_kind = $3
       AND a.metadata->>'derivation' = $4
       AND a.metadata->>'derived_from' = $2
       ${kind === "video" ? "AND r.fps = 24" : ""}
     ORDER BY a.created_at DESC, a.id DESC
     LIMIT 1`,
    [workspaceId, sourcePublicId, role, derivation],
  );
  if (!row) return undefined;
  return {
    id: String(row.id),
    public_id: String(row.public_id),
    role,
    mime: String(row.mime),
    size: Number(row.size),
    width: Number(row.metadata?.width || 0),
    height: Number(row.metadata?.height || 0),
    seconds: Number(row.seconds),
    fps: row.fps === null ? null : Number(row.fps),
    has_audio: Boolean(row.has_audio),
    name: String(row.name || ""),
  };
}

export async function findCachedH3ReferenceVideo(
  sql: Sql,
  workspaceId: string,
  sourcePublicId: string,
): Promise<H3DerivedVideoAsset | undefined> {
  return (await findCachedH3ReferenceMedia(
    sql,
    workspaceId,
    sourcePublicId,
    "video",
  )) as H3DerivedVideoAsset | undefined;
}

export async function ensureH3ReferenceMediaAsset(
  p: Platform,
  ownerId: string,
  workspaceId: string,
  source: {
    id: string;
    public_id: string;
    object_key: string;
    name?: string;
  },
  kind: "video" | "audio",
  signal: AbortSignal,
  tx?: Sql,
): Promise<H3DerivedMediaAsset> {
  const existing = await findCachedH3ReferenceMedia(
    tx ?? p.db,
    workspaceId,
    source.public_id,
    kind,
  );
  if (existing) return existing;

  const role = kind === "video" ? "ref_video" : "ref_audio";
  const derivation = kind === "video" ? "h3_ref_video" : "h3_ref_audio";
  const ext = kind === "video" ? "mp4" : "wav";
  const expectedMime = kind === "video" ? "video/mp4" : "audio/wav";
  const failMessage =
    kind === "video"
      ? "参考视频无法转换为 H3 所需的 24fps 格式，请重新上传或剪辑"
      : "参考音频无法转换为 H3 所需的 WAV 参考格式，请重新上传或剪辑";

  const dir = await mkdtemp(join(tmpdir(), `fumiao-h3-ref-${kind}-`));
  const inputPath = join(dir, `source.${ext}`);
  const outputPath = join(dir, `reference.${ext}`);
  let uploadedKey: string | undefined;
  try {
    let stream;
    try {
      stream = await p.storage.stream(source.object_key, undefined, undefined, signal);
    } catch {
      signal.throwIfAborted();
      throw new DomainError(400, failMessage);
    }
    await pipeline(
      stream,
      createWriteStream(inputPath, { mode: 0o600 }),
      { signal },
    ).catch(() => {
      signal.throwIfAborted();
      throw new DomainError(400, failMessage);
    });

    let info;
    try {
      info = referenceResultSchema.parse(
        await referenceImporter.import(inputPath, outputPath, kind, signal),
      );
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof ReferenceImportBusyError)
        throw new DomainError(503, "请求处理失败");
      if (error instanceof ReferenceImportError)
        throw new DomainError(
          400,
          kind === "video"
            ? `参考视频无法转换为 24fps 参考格式（${error.message}）`
            : `参考音频无法转换为 WAV 参考格式（${error.message}）`,
        );
      throw new DomainError(400, failMessage);
    }
    requireValue(
      (await stat(outputPath)).size === info.size &&
        info.mime === expectedMime &&
        (kind !== "video" || info.fps === 24),
      500,
      "参考素材转换结果无效",
    );
    signal.throwIfAborted();
    await capacity(tx ?? p.db, p.storage, info.size);

    const id = randomUUID();
    const publicId = id.replaceAll("-", "");
    const objectKey = kind === "video" ? `h3-ref-${id}` : `h3-ref-audio-${id}`;
    if (p.storage.putFile)
      await p.storage.putFile(objectKey, outputPath, info.mime, signal);
    else await p.storage.put(objectKey, await readFile(outputPath), info.mime);
    uploadedKey = objectKey;
    const stored = await p.storage.stat(objectKey);
    const name = source.name ?? "";

    const persist = async (sql: Sql): Promise<H3DerivedMediaAsset> => {
      await sql.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        [`h3-ref-${kind}:${workspaceId}:${source.public_id}`],
      );
      const raceWinner = await findCachedH3ReferenceMedia(
        sql,
        workspaceId,
        source.public_id,
        kind,
      );
      if (raceWinner) return raceWinner;
      await sql.query(
        `INSERT INTO assets(id,public_id,workspace_id,owner_id,object_key,mime,size,state,metadata,original_kind,object_modified)
         VALUES($1,$2,$3,$4,$10,$5,$6,'ready',$7,$8,$9)`,
        [
          id,
          publicId,
          workspaceId,
          ownerId,
          info.mime,
          info.size,
          JSON.stringify({
            width: info.w,
            height: info.h,
            derived_from: source.public_id,
            derivation,
          }),
          role,
          stored.modified ?? Date.now() / 1000,
          objectKey,
        ],
      );
      await sql.query(
        `INSERT INTO asset_reference_media(asset_id,plugin_id,plugin_version,seconds,fps,has_audio,name)
         VALUES($1,NULL,NULL,$2,$3,$4,$5)`,
        [id, info.seconds, info.fps, info.has_audio, name],
      );
      uploadedKey = undefined;
      return {
        id,
        public_id: publicId,
        role,
        mime: info.mime,
        size: info.size,
        width: info.w,
        height: info.h,
        seconds: info.seconds,
        fps: info.fps,
        has_audio: info.has_audio,
        name,
      };
    };

    const saved = tx ? await persist(tx) : await p.db.transaction(persist);
    if (uploadedKey) {
      await p.storage.remove(uploadedKey).catch(() => {});
      uploadedKey = undefined;
    }
    return saved;
  } catch (error) {
    if (uploadedKey) await p.storage.remove(uploadedKey).catch(() => {});
    if (["P1001", "P1002"].includes((error as { code?: string }).code ?? ""))
      throw new DomainError(507, "空间不足，请先清理素材或作品");
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function ensureH3ReferenceVideoAsset(
  p: Platform,
  ownerId: string,
  workspaceId: string,
  source: {
    id: string;
    public_id: string;
    object_key: string;
    name?: string;
  },
  signal: AbortSignal,
  tx?: Sql,
): Promise<H3DerivedVideoAsset> {
  return (await ensureH3ReferenceMediaAsset(
    p,
    ownerId,
    workspaceId,
    source,
    "video",
    signal,
    tx,
  )) as H3DerivedVideoAsset;
}

export async function ensureH3ReferenceAudioAsset(
  p: Platform,
  ownerId: string,
  workspaceId: string,
  source: {
    id: string;
    public_id: string;
    object_key: string;
    name?: string;
  },
  signal: AbortSignal,
  tx?: Sql,
): Promise<H3DerivedAudioAsset> {
  return (await ensureH3ReferenceMediaAsset(
    p,
    ownerId,
    workspaceId,
    source,
    "audio",
    signal,
    tx,
  )) as H3DerivedAudioAsset;
}
