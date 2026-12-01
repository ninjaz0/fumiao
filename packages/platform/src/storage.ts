import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { once } from "node:events";
import { constants, createReadStream, createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import {
  mkdir,
  readFile,
  writeFile,
  open,
  stat,
  statfs,
  unlink,
} from "node:fs/promises";
import { join } from "node:path";
import { DomainError } from "./security.js";
import {
  contentDisposition,
  normalizeMediaMime,
  type ContentDispositionType,
} from "@fumiao/plugin-sdk/media-filename.js";
/** Convert seconds and nanoseconds separately, preserving source FileResponse validators. */
export function modifiedSeconds(nanoseconds: bigint) {
  return (
    Number(nanoseconds / 1000000000n) + Number(nanoseconds % 1000000000n) * 1e-9
  );
}
export interface Storage {
  put(key: string, data: Uint8Array, mime: string): Promise<void>;
  putFile?(
    key: string,
    path: string,
    mime: string,
    signal?: AbortSignal,
  ): Promise<void>;
  read(key: string): Promise<Uint8Array>;
  stat(
    key: string,
  ): Promise<{ size: number; mime?: string; modified?: number }>;
  remove(key: string, signal?: AbortSignal): Promise<void>;
  stream(
    key: string,
    start?: number,
    end?: number,
    signal?: AbortSignal,
  ): Promise<Readable>;
  availableBytes?(): Promise<number>;
  acceleratedPlayback?: boolean;
  downloadUrl?(
    key: string,
    response?: {
      mime: string;
      filename?: string;
      disposition?: ContentDispositionType;
    },
    nowMs?: number,
  ): Promise<string>;
}
export class DiskStorage implements Storage {
  private readonly directory: string;
  private createDefault: boolean;
  constructor(directory?: string) {
    this.directory = directory || ".runtime-advanced/objects";
    this.createDefault = !directory;
  }
  private async initializeDefault() {
    // Studio requires an explicitly configured private volume to exist at startup.
    if (this.createDefault) {
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      this.createDefault = false;
    }
  }
  private path(key: string) {
    if (!/^[a-zA-Z0-9-]+$/.test(key)) throw new Error("Invalid object key");
    return join(this.directory, key);
  }
  async put(key: string, data: Uint8Array) {
    await this.initializeDefault();
    await writeFile(this.path(key), data, { mode: 0o600 });
  }
  async availableBytes() {
    await this.initializeDefault();
    const disk = await statfs(this.directory).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT")
          throw new DomainError(503, "本地媒体存储目录暂不可用");
        throw error;
      },
    );
    return Number(disk.bavail) * Number(disk.bsize);
  }
  async putFile(
    key: string,
    path: string,
    _mime: string,
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted();
    await this.initializeDefault();
    await pipeline(
      createReadStream(path),
      createWriteStream(this.path(key), { mode: 0o600 }),
      { signal },
    );
    signal?.throwIfAborted();
  }
  async read(key: string) {
    return readFile(this.path(key));
  }
  async stream(
    key: string,
    start?: number,
    end?: number,
    signal?: AbortSignal,
  ) {
    const stream = createReadStream(this.path(key), { start, end, signal });
    try {
      await once(stream, "open");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        try {
          await stat(this.directory);
        } catch (cause) {
          throw new Error("本地媒体存储目录暂不可用", { cause });
        }
      }
      throw error;
    }
    return stream;
  }
  async stat(key: string) {
    const info = await stat(this.path(key), { bigint: true });
    return { size: Number(info.size), modified: modifiedSeconds(info.mtimeNs) };
  }
  async remove(key: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    try {
      await unlink(this.path(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}
const MAX_STAT_CACHE_ENTRIES = 4096;
const INLINE_SIGN_WINDOW_SECONDS = 7200;
const INLINE_EXPIRES_SECONDS = 14400;
const ATTACHMENT_EXPIRES_SECONDS = 300;

export class S3Storage implements Storage {
  client: S3Client;
  private readonly downloadClient?: S3Client;
  private readonly cosEndpoint: boolean;
  private readonly statCache = new Map<
    string,
    { size: number; mime?: string; modified?: number }
  >();
  constructor(private bucket: string) {
    const endpoint = process.env.S3_ENDPOINT || undefined;
    this.cosEndpoint =
      !!endpoint &&
      /^cos\.[a-z0-9-]+\.myqcloud\.com$/.test(new URL(endpoint).hostname);
    const config = {
      region: process.env.S3_REGION || "us-east-1",
      forcePathStyle: process.env.S3_PATH_STYLE === "true",
    };
    this.client = new S3Client({ ...config, endpoint });
    if (process.env.S3_DOWNLOAD_ENDPOINT) {
      this.downloadClient = new S3Client({
        ...config,
        endpoint: process.env.S3_DOWNLOAD_ENDPOINT,
      });
    }
  }
  get acceleratedPlayback() {
    return this.downloadClient !== undefined;
  }
  async put(key: string, data: Uint8Array, mime: string) {
    this.statCache.delete(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: data,
        ContentType: mime,
      }),
    );
    this.statCache.delete(key);
  }
  async putFile(key: string, path: string, mime: string, signal?: AbortSignal) {
    await this.uploadFile(key, path, mime, false, signal);
  }
  async putFileIfMissing(key: string, path: string, mime: string) {
    await this.uploadFile(key, path, mime, true);
  }
  private async uploadFile(
    key: string,
    path: string,
    mime: string,
    createOnly: boolean,
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted();
    const file = await open(
      path,
      constants.O_RDONLY | (createOnly ? constants.O_NOFOLLOW : 0),
    );
    const body = file.createReadStream();
    try {
      const command = new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentLength: (await file.stat()).size,
        ContentType: mime,
        IfNoneMatch: createOnly && !this.cosEndpoint ? "*" : undefined,
      });
      if (createOnly && this.cosEndpoint) {
        // COS accepts the S3 precondition header without enforcing it.
        command.middlewareStack.add(
          (next) => async (args) => {
            const request = args.request as { headers: Record<string, string> };
            request.headers["x-cos-forbid-overwrite"] = "true";
            return next(args);
          },
          { step: "build" },
        );
      }
      this.statCache.delete(key);
      await this.client.send(command, { abortSignal: signal });
      this.statCache.delete(key);
    } finally {
      body.destroy();
      await file.close();
    }
  }
  async read(key: string) {
    const result = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    return (await result.Body?.transformToByteArray())!;
  }
  async stat(key: string) {
    const cached = this.statCache.get(key);
    if (cached) {
      this.statCache.delete(key);
      this.statCache.set(key, cached);
      return cached;
    }
    const result = await this.client.send(
      new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    const entry = {
      size: result.ContentLength!,
      mime: result.ContentType,
      modified: result.LastModified
        ? result.LastModified.getTime() / 1000
        : undefined,
    };
    this.statCache.set(key, entry);
    if (this.statCache.size > MAX_STAT_CACHE_ENTRIES) {
      const oldest = this.statCache.keys().next().value;
      if (oldest !== undefined) this.statCache.delete(oldest);
    }
    return entry;
  }
  async remove(key: string, signal?: AbortSignal) {
    this.statCache.delete(key);
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
      { abortSignal: signal },
    );
    this.statCache.delete(key);
  }
  async stream(
    key: string,
    start?: number,
    end?: number,
    signal?: AbortSignal,
  ) {
    const result = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Range: start === undefined ? undefined : `bytes=${start}-${end ?? ""}`,
      }),
      { abortSignal: signal },
    );
    return result.Body as Readable;
  }
  async downloadUrl(
    key: string,
    response?: {
      mime: string;
      filename?: string;
      disposition?: ContentDispositionType;
    },
    nowMs = Date.now(),
  ) {
    const inline = response?.disposition === "inline";
    const accelerated = normalizeMediaMime(response?.mime).startsWith("video/")
      ? this.downloadClient
      : undefined;
    const windowMs = INLINE_SIGN_WINDOW_SECONDS * 1000;
    return getSignedUrl(
      accelerated ?? this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ...(inline
          ? {
              ResponseCacheControl: `private, max-age=${INLINE_EXPIRES_SECONDS}, immutable`,
            }
          : accelerated
            ? { ResponseCacheControl: "private, no-store" }
            : {}),
        ...(response ? { ResponseContentType: response.mime } : {}),
        ...(response?.filename
          ? {
              ResponseContentDisposition: contentDisposition(
                response.filename,
                response.disposition ?? "attachment",
              ),
            }
          : {}),
      }),
      inline
        ? {
            expiresIn: INLINE_EXPIRES_SECONDS,
            signingDate: new Date(Math.floor(nowMs / windowMs) * windowMs),
          }
        : { expiresIn: ATTACHMENT_EXPIRES_SECONDS },
    );
  }
}
