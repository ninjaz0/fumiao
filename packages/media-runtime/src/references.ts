import { spawn } from "node:child_process";
import { stat, rm } from "node:fs/promises";
import { createInterface } from "node:readline";
import {
  ReferenceImportError,
  ReferenceImportBusyError,
  type ReferenceKind,
  type ReferenceResult,
} from "@fumiao/plugin-sdk/references.js";
import { roundDecimal } from "@fumiao/plugin-sdk/decimal.js";

const formats = "mov,matroska,webm,wav,mp3,flac,ogg,aac";
type Command = (
  command: string,
  args: string[],
  timeout: number,
  signal: AbortSignal,
  failOnStderr?: boolean,
  options?: string | { onLine(line: string): void },
) => Promise<string>;
/** A killed process is reaped before its slot and staging files are released. */
export const mediaCommand: Command = (
  command,
  args,
  timeout,
  signal,
  failOnStderr,
  options,
) =>
  new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const cwd = typeof options === "string" ? options : undefined;
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], cwd });
    const chunks: Buffer[] = [];
    let size = 0,
      error: Error | undefined;
    const stop = (reason: Error) => {
      error ??= reason;
      child.kill("SIGKILL");
    };
    const abort = () =>
      stop(
        signal.reason instanceof Error
          ? signal.reason
          : new Error("Media conversion aborted"),
      );
    const timer = setTimeout(
      () => stop(new Error("Media conversion timed out")),
      timeout,
    );
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    if (typeof options === "object") {
      // Numeric ffprobe packet rows can span a whole movie. Consume each row
      // immediately so the size of the source does not set the memory budget.
      createInterface({ input: child.stdout }).on("line", (line) => {
        try {
          options.onLine(line);
        } catch (cause) {
          stop(cause instanceof Error ? cause : new Error("Invalid media probe output"));
        }
      });
    } else {
      child.stdout.on("data", (chunk) => {
        size += chunk.length;
        if (size > 1 << 20) stop(new Error("Media probe output exceeds limit"));
        else chunks.push(chunk);
      });
    }
    child.stderr.on("data", (chunk) => {
      if (failOnStderr) stop(new Error("Media decoder reported an error"));
      size += chunk.length;
      if (size > 1 << 20) stop(new Error("Media process output exceeds limit"));
    });
    child.once("error", (e) => {
      error ??= e;
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (error || code !== 0)
        reject(error ?? new Error("Media process failed"));
      else resolve(Buffer.concat(chunks).toString("utf8"));
    });
  });
const numeric = (v: unknown) => {
  const value = Number(v);
  return Number.isFinite(value) ? value : 0;
};
export function canvasFrameRate(rational: unknown) {
  const [numerator, denominator = 1] = String(rational ?? "").split("/").map(Number);
  const fps = numerator / denominator;
  return Number.isFinite(fps) && fps > 0 ? Math.min(60, roundDecimal(fps, 6)) : 24;
}
export function squarePixelVideoScale(sideLimit: number, multiplier = 1, sideways = false) {
  const pixelRatio = "if(gt(sar,0),sar,1)";
  // A quarter turn inverts SAR and moves the source's horizontal sampling to the vertical axis.
  const displayWidth = sideways ? "iw" : `iw*${pixelRatio}`;
  const displayHeight = sideways ? `ih/${pixelRatio}` : "ih";
  const fit = `min(${multiplier},${sideLimit}/max(${displayWidth},${displayHeight}))`;
  return `scale=w='max(2,trunc(${displayWidth}*${fit}/2)*2)':h='max(2,trunc(${displayHeight}*${fit}/2)*2)'`;
}
async function probe(path: string, signal: AbortSignal, command: Command) {
  try {
    const value = JSON.parse(
      await command(
        "ffprobe",
        [
          "-v",
          "error",
          "-protocol_whitelist",
          "file,pipe",
          "-format_whitelist",
          formats,
          "-show_entries",
          "format=format_name,duration:stream=codec_type,codec_name,width,height,duration,avg_frame_rate:stream_disposition=attached_pic",
          "-of",
          "json",
          path,
        ],
        20000,
        signal,
      ),
    );
    const streams: any[] = value.streams || [];
    return {
      format: String(value.format?.format_name ?? ""),
      streams,
      seconds: Math.max(
        numeric(value.format?.duration),
        ...streams.map((s) => numeric(s.duration)),
      ),
      video: streams.find(
        (s) => s.codec_type === "video" && !s.disposition?.attached_pic,
      ),
      audio: streams.find((s) => s.codec_type === "audio"),
    };
  } catch (e) {
    signal.throwIfAborted();
    throw new ReferenceImportError("无法读取这个视频或音频文件");
  }
}
export async function normalizeReference(
  input: string,
  output: string,
  kind: ReferenceKind,
  signal: AbortSignal,
  command: Command = mediaCommand,
  profile: "reference" | "canvas" | "edited" = "reference",
): Promise<ReferenceResult> {
  const meta = await probe(input, signal, command);
  const reference=profile==="reference", min=reference?1.99:.08, max=reference?15.05:300.05;
  const sideLimit = reference ? 1280 : 3840;
  const fps = reference ? 24 : canvasFrameRate(meta.video?.avg_frame_rate);
  // Browser recordings can omit the duration header. Verify the transcoded output before storage.
  if ((profile !== "canvas" || meta.seconds > 0) && (meta.seconds < min || meta.seconds > max))
    throw new ReferenceImportError(reference?"参考视频和音频的时长需为 2–15 秒":"画布素材的时长需在 5 分钟以内");
  if (kind === "video" && !meta.video)
    throw new ReferenceImportError("请选择包含画面的视频文件");
  if (kind === "audio" && !meta.audio)
    throw new ReferenceImportError("请选择包含声音的音频文件");
  if (
    meta.video &&
    numeric(meta.video.width) * numeric(meta.video.height) > 33177600
  )
    throw new ReferenceImportError("参考视频画面过大，请先缩小后上传");
  const args = [
    "-v",
    "error",
    "-nostdin",
    ...(profile === "edited" ? ["-xerror"] : []),
    "-y",
    "-protocol_whitelist",
    "file,pipe",
    "-format_whitelist",
    formats,
    "-i",
    input,
    "-t",
    String(max+.5),
    "-map_metadata",
    "-1",
    "-map_chapters",
    "-1",
  ];
  if (profile === "edited") {
    if (kind === "audio") {
      if (meta.format !== "wav" || meta.streams.length !== 1 || meta.audio?.codec_name !== "pcm_s16le")
        throw new ReferenceImportError("请选择画布剪辑生成的 PCM WAV 音频");
      args.push("-map", "0:a:0", "-c:a", "copy");
    } else {
      const video = meta.video;
      const validStreams = meta.streams.every(stream => stream === video ||
        (stream.codec_type === "audio" && ["aac", "alac"].includes(stream.codec_name)));
      if (!meta.format.split(",").includes("mp4") || video?.codec_name !== "h264" || !validStreams ||
          !(video.width >= 2 && video.height >= 2 && Math.max(video.width, video.height) <= 8192 &&
            video.width * video.height <= 16_777_216))
        throw new ReferenceImportError("请选择画布剪辑生成的 MP4 视频");
      // Stream copy does not detect damaged frames. Decode the mapped streams before retaining their native bytes.
      try {
        await command("ffmpeg", ["-v", "error", "-nostdin", "-xerror", "-err_detect", "explode",
          "-protocol_whitelist", "file", "-format_whitelist", "mov", "-threads", "2", "-i", input,
          "-t", String(max + .5), "-map", "0:v:0", "-map", "0:a?", "-f", "null", "-"], 180000, signal, true);
      } catch {
        signal.throwIfAborted();
        throw new ReferenceImportError("无法解码画布剪辑视频");
      }
      args.push("-map", "0:v:0", "-map", "0:a?", "-c", "copy", "-movflags", "+faststart");
    }
  } else if (kind === "video") {
    // Use the display geometry of the decoded frame before normalizing to square pixels.
    const scale = reference
      ? `scale=w='min(${sideLimit},iw)':h='min(${sideLimit},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`
      : squarePixelVideoScale(sideLimit);
    args.push(
      "-map",
      "0:V:0",
      "-map",
      "0:a:0?",
      "-vf",
      `${scale},fps=${fps},setsar=1`,
      "-fps_mode:v",
      "passthrough",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "22",
      "-pix_fmt",
      "yuv420p",
      "-threads",
      "2",
      "-c:a",
      "aac",
      "-ar",
      "32000",
      "-ac",
      "2",
      "-movflags",
      "+faststart",
    );
  } else
    args.push(
      "-map",
      "0:a:0",
      "-vn",
      "-c:a",
      "pcm_s16le",
      "-ar",
      "32000",
      "-ac",
      "2",
    );
  try {
    try {
      await command("ffmpeg", [...args, output], reference ? 90000 : 180000, signal);
    } catch (e) {
      signal.throwIfAborted();
      throw new ReferenceImportError("素材转换失败，请更换文件后重试");
    }
    const result = await probe(output, signal, command),
      size = (await stat(output)).size;
    if (result.seconds < min || result.seconds > max || size > 64 << 20 ||
        (profile === "edited" && Math.abs(result.seconds - meta.seconds) > 0.25))
      throw new ReferenceImportError(
        "参考素材超过时长或大小限制，请先裁短后上传",
      );
    return {
      seconds: roundDecimal(result.seconds, 4),
      fps: kind === "video" ? canvasFrameRate(result.video?.avg_frame_rate ?? fps) : 0,
      has_audio: !!result.audio,
      w: result.video?.width || 0,
      h: result.video?.height || 0,
      mime: kind === "video" ? "video/mp4" : "audio/wav",
      size,
    };
  } catch (e) {
    await rm(output, { force: true });
    signal.throwIfAborted();
    if (e instanceof ReferenceImportError) throw e;
    throw new ReferenceImportError("素材转换失败，请更换文件后重试");
  }
}

type Waiting = {
  run: () => Promise<ReferenceResult>;
  signal: AbortSignal;
  resolve: (value: ReferenceResult) => void;
  reject: (reason: unknown) => void;
  abort: () => void;
};
export class ReferenceImporter {
  private active = 0;
  private queue: Waiting[] = [];
  constructor(
    readonly concurrency = 2,
    readonly maxQueued = 32,
    readonly convert = normalizeReference,
  ) {
    if (
      !Number.isInteger(concurrency) ||
      concurrency < 1 ||
      concurrency > 8 ||
      !Number.isInteger(maxQueued) ||
      maxQueued < 0
    )
      throw Error("Invalid reference conversion limits");
  }
  async import(
    input: string,
    output: string,
    kind: ReferenceKind,
    signal: AbortSignal,
    convert = this.convert,
  ) {
    signal.throwIfAborted();
    if (this.active >= this.concurrency && this.queue.length >= this.maxQueued)
      throw new ReferenceImportBusyError("Reference conversion queue is full");
    return new Promise<ReferenceResult>((resolve, reject) => {
      const job: Waiting = {
        run: () => convert(input, output, kind, signal),
        signal,
        resolve,
        reject,
        abort: () => {
          const i = this.queue.indexOf(job);
          if (i >= 0) {
            this.queue.splice(i, 1);
            reject(signal.reason);
          }
        },
      };
      signal.addEventListener("abort", job.abort, { once: true });
      this.queue.push(job);
      this.drain();
    });
  }
  private drain() {
    while (this.active < this.concurrency && this.queue.length) {
      const job = this.queue.shift()!;
      job.signal.removeEventListener("abort", job.abort);
      if (job.signal.aborted) {
        job.reject(job.signal.reason);
        continue;
      }
      this.active++;
      void Promise.resolve()
        .then(job.run)
        .finally(() => {
          this.active--;
          this.drain();
        })
        .then(job.resolve, job.reject);
    }
  }
}
export const referenceImporter = new ReferenceImporter();

export const canvasMediaImporter = new ReferenceImporter(2, 16, (input, output, kind, signal) => normalizeReference(input, output, kind, signal, mediaCommand, "canvas"));

export const importCanvasEdit = (input: string, output: string, kind: ReferenceKind, signal: AbortSignal) =>
  canvasMediaImporter.import(input, output, kind, signal, (src, dest, type, abort) => normalizeReference(src, dest, type, abort, mediaCommand, "edited"));
