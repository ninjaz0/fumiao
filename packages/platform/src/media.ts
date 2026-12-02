import sharp from "sharp";
import { referenceImagePixelLimit } from "@fumiao/image-import/limits.js";
import { validCanvasImageSize, type CanvasImageSize } from "@fumiao/plugin-sdk/canvas-image-size.js";
import { normalizeMediaMime } from "@fumiao/plugin-sdk/media-filename.js";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { requireValue } from "./security.js";
const run = promisify(execFile);

/**
 * Returns true when `bytes` is an ISO-BMFF MP4 whose media payload (`mdat`)
 * appears before its index (`moov`), forcing HTML5 `<video>` players to make
 * extra tail-Range round-trips before playback can begin.
 */
export function needsMp4FastStart(bytes: Uint8Array, mime: string): boolean {
  if (normalizeMediaMime(mime) !== "video/mp4" || bytes.byteLength < 16) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  let sawFtyp = false;
  while (offset + 8 <= bytes.byteLength) {
    const size32 = view.getUint32(offset);
    const type = Buffer.from(
      bytes.buffer,
      bytes.byteOffset + offset + 4,
      4,
    ).toString("ascii");
    if (offset === 0) {
      if (type !== "ftyp") return false;
      sawFtyp = true;
    }
    let boxSize: number;
    if (size32 === 1) {
      if (offset + 16 > bytes.byteLength) return false;
      const large = view.getBigUint64(offset + 8);
      if (large < 16n) return false;
      boxSize = Number(large);
    } else if (size32 === 0) {
      boxSize = bytes.byteLength - offset;
    } else {
      if (size32 < 8) return false;
      boxSize = size32;
    }
    if (type === "moov") return false;
    if (sawFtyp && type === "mdat") return true;
    if (offset + boxSize > bytes.byteLength) return false;
    offset += boxSize;
  }
  return false;
}

/**
 * Losslessly relocates a trailing `moov` atom ahead of `mdat` (`+faststart`)
 * without re-encoding video or audio streams. Leaves already-faststart MP4s
 * and non-MP4 buffers byte-identical.
 */
export async function ensureFastStartMp4<T extends Uint8Array>(
  bytes: T,
  mime: string,
  signal?: AbortSignal,
): Promise<T | Buffer> {
  signal?.throwIfAborted();
  if (!needsMp4FastStart(bytes, mime)) return bytes;
  const directory = await mkdtemp(join(tmpdir(), "fumiao-faststart-"));
  try {
    const input = join(directory, "input.mp4");
    const output = join(directory, "output.mp4");
    await writeFile(input, bytes, { mode: 0o600, signal });
    await run(
      "ffmpeg",
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-f",
        "mov",
        "-i",
        input,
        "-map",
        "0:v:0",
        "-map",
        "0:a?",
        "-c",
        "copy",
        "-dn",
        "-sn",
        "-movflags",
        "+faststart",
        "-f",
        "mp4",
        output,
      ],
      { timeout: 30_000, maxBuffer: 1024 * 1024, signal },
    );
    const remuxed = await readFile(output);
    return remuxed.byteLength > 0 && !needsMp4FastStart(remuxed, mime)
      ? remuxed
      : bytes;
  } catch {
    signal?.throwIfAborted();
    return bytes;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export function isReferenceSize(size: Partial<CanvasImageSize> | null | undefined): size is CanvasImageSize {
  return typeof size?.width === "number" && typeof size.height === "number" &&
    Number.isInteger(size.width) && Number.isInteger(size.height) &&
    size.width > 0 && size.height > 0 && size.width * size.height <= referenceImagePixelLimit;
}

export async function sourceImageSize(bytes: Uint8Array) {
  const {autoOrient} = await sharp(bytes,{limitInputPixels:referenceImagePixelLimit}).metadata();
  return autoOrient;
}

/** Size an accepted canvas rendition after provider validation, before private storage and settlement. */
export async function fitCanvasImage(
  bytes: Buffer,
  metadata: Record<string, any> & { mime: string },
  size: CanvasImageSize,
  sourceLayout = false,
) {
  requireValue(sourceLayout ? isReferenceSize(size) : validCanvasImageSize(size), 422, "图片输出尺寸无效");
  const output = await sharp(bytes, { limitInputPixels: 64_000_000 })
    .autoOrient()
    .resize(size.width, size.height, { fit: sourceLayout ? "fill" : "cover", position: sharp.strategy.attention })
    .png()
    .toBuffer();
  return { bytes: output, metadata: { ...metadata, ...size, mime: "image/png" } };
}

export async function chatImagePreview(bytes: Buffer) {
  const preview = await sharp(bytes, { limitInputPixels: 64_000_000 }).autoOrient()
    .resize({width:768,height:768,fit:"inside",withoutEnlargement:true})
    .flatten({background:"#fff"}).jpeg({quality:78}).toBuffer();
  return "data:image/jpeg;base64," + preview.toString("base64");
}

export async function inspectMedia(
  bytes: Buffer,
  kind: string,
  detailed = false,
): Promise<Record<string, any> & { mime: string }> {
  if (kind === "image") {
    const image = sharp(bytes, { limitInputPixels: 64000000 });
    const info = await image.metadata();
    const mime: Record<string, string> = {
      png: "image/png",
      jpeg: "image/jpeg",
      webp: "image/webp",
      gif: "image/gif",
      avif: "image/avif",
      heif: "image/avif",
    };
    requireValue(info.format && mime[info.format], 400, "图片格式无效");
    await image.stats();
    return { mime: mime[info.format], width: info.width, height: info.height };
  }
  const directory = await mkdtemp(join(tmpdir(), "fumiao-media-"));
  try {
    const path = join(directory, "input");
    await writeFile(path, bytes);
    const { stdout } = await run(
      "ffprobe",
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-show_streams",
        "-show_format",
        "-of",
        "json",
        path,
      ],
      { timeout: 30000, maxBuffer: 1024 * 1024 },
    );
    const value = JSON.parse(stdout);
    const stream = value.streams?.find(
      (s: any) => s.codec_type === (kind === "video" ? "video" : "audio"),
    );
    requireValue(
      stream && Number(value.format.duration) > 0,
      400,
      "媒体内容无效",
    );
    const format = String(value.format.format_name);
    requireValue(
      kind === "video"
        ? format.includes("mp4")
        : format.includes("wav") ||
            format.includes("mp3") ||
            format.includes("flac") ||
            format.includes("ogg"),
      400,
      "媒体封装格式不支持",
    );
    return {
      mime:
        kind === "video"
          ? "video/mp4"
          : format.includes("wav")
            ? "audio/wav"
            : format.includes("flac")
              ? "audio/flac"
              : format.includes("ogg")
                ? "audio/ogg"
                : "audio/mpeg",
      duration: Number(value.format.duration),
      width: stream.width,
      height: stream.height,
      ...(detailed && kind === "video"
        ? { fps: stream.avg_frame_rate ?? null }
        : {}),
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export { canvasMediaImporter, importCanvasEdit } from "@fumiao/media-runtime/references.js";
