import { createWriteStream } from "node:fs";
import { mkdtemp, open, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { maxPosterSeconds } from "@fumiao/plugin-sdk/canvas-poster.js";
import { canvasFrameRate, mediaCommand } from "@fumiao/media-runtime/references.js";
import { DomainError, requireValue } from "./security.js";
import type { Storage } from "./storage.js";

const fraction = z.number().finite().min(0).max(1);
const editSchema = z
  .object({
    output: z.enum(["video", "audio"]),
    start: z.number().min(0).max(3600).default(0),
    end: z.number().positive().max(3600).optional(),
    speed: z.number().min(0.25).max(4).default(1),
    rotation: z
      .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
      .default(0),
    reverse: z.boolean().default(false),
    upscale: z.union([z.literal(2),z.literal(3)]).optional(),
    interpolate: z.union([z.literal(30),z.literal(48),z.literal(60)]).optional(),
    audioStem: z.enum(["voice","background"]).optional(),
    lighting: z
      .object({
        brightness: z.number().finite().min(-0.5).max(0.5),
        contrast: z.number().finite().min(0.5).max(2),
        saturation: z.number().finite().min(0).max(2),
      })
      .strict()
      .optional(),
    sharpness: z.number().finite().min(0).max(1.5).default(0),
    crop: z
      .object({
        x: fraction,
        y: fraction,
        width: fraction.min(0.01),
        height: fraction.min(0.01),
      })
      .strict()
      .optional(),
  })
  .strict();
const posterSchema = editSchema.pick({ start: true, end: true }).extend({
  output: z.literal("gif"),
  posterRatio: z.number().finite().positive().optional(),
}).strict();
const clipSchema = z.union([editSchema, posterSchema]);
const inputFlags = [
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,matroska,webm,wav,mp3,flac,ogg,aac",
];
const maxBytes = 64 << 20;
const posterFps = 10;
const posterSide = 1920;
const posterPixels = 1920 * 1080;
let processing = 0;

function tempo(speed: number) {
  if (speed < 0.5) return ["atempo=0.5", "atempo=" + speed * 2];
  if (speed > 2) return ["atempo=2", "atempo=" + speed / 2];
  return ["atempo=" + speed];
}
async function metadata(path: string, signal: AbortSignal) {
  const result: {
    streams?: {
      codec_type: string;
      duration?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      disposition?: { attached_pic?: number };
    }[];
    format?: { duration: string };
  } = JSON.parse(
    await mediaCommand(
      "ffprobe",
      [
        "-v",
        "error",
        ...inputFlags,
        "-show_entries",
        "format=duration:stream=codec_type,width,height,duration,avg_frame_rate:stream_disposition=attached_pic",
        "-of",
        "json",
        path,
      ],
      12000,
      signal,
    ),
  );
  const video = result.streams?.find(
    (s) => s.codec_type === "video" && !s.disposition?.attached_pic,
  );
  return {
    duration: Number(result.format?.duration),
    videoDuration: Number(video?.duration) || Number(result.format?.duration),
    width: video?.width ?? 0,
    height: video?.height ?? 0,
    fps: canvasFrameRate(video?.avg_frame_rate),
    audio: result.streams?.some((s) => s.codec_type === "audio"),
  };
}

async function renderPosterGif(input: string, output: string, edit: z.infer<typeof posterSchema>, duration: number, signal: AbortSignal) {
  requireValue(duration >= 2 / posterFps && duration <= maxPosterSeconds, 400, "动态海报 GIF 时长需在 0.2 到 15 秒之间");
  const expectedFrames = Math.round(duration * posterFps);
  const ratio = edit.posterRatio;
  requireValue(ratio === undefined || (ratio >= 1 / posterSide && ratio <= posterSide), 400, "原图比例无法在 GIF 尺寸范围内呈现");
  // crop centers by default. Account for sample aspect ratio before rendering square GIF pixels.
  const crop = ratio === undefined ? "" :
    `crop=w='max(1,min(iw,round(ih*${ratio}/sar)))':h='max(1,min(ih,round(iw*sar/${ratio})))':exact=1,`;
  const factor = `min(1,min(${posterSide}/max(iw*sar,ih),sqrt(${posterPixels}/(iw*sar*ih))))`;
  const scale = `scale=w='max(1,floor(iw*sar*${factor}))':h='max(1,floor(ih*${factor}))':flags=lanczos`;
  const palette = `[0:V:0]fps=${posterFps},tpad=stop_mode=clone:stop_duration=${1 / posterFps},${crop}${scale},setsar=1,split[frames][colors];` +
    "[colors]palettegen=stats_mode=single[palette];[frames][palette]paletteuse=new=1:dither=bayer[gif]";
  await mediaCommand("ffmpeg", [
    "-v", "error", "-xerror", "-nostdin", "-filter_complex_threads", "1",
    ...inputFlags, "-threads", "2", "-ss", String(edit.start), "-t", String(duration), "-i", input,
    "-filter_complex", palette, "-map", "[gif]", "-an", "-map_metadata", "-1",
    "-loop", "0", "-threads", "1", "-frames:v", String(expectedFrames), "-fs", String(maxBytes), output,
  ], 90000, signal);
  const file = await open(output, "r");
  let size: number;
  try {
    size = (await file.stat()).size;
    requireValue(size > 0 && size < maxBytes, 413, "动态海报 GIF 超过容量限制");
    const trailer = await file.read({ buffer: Buffer.alloc(1), position: size - 1 });
    requireValue(trailer.buffer[0] === 0x3b, 413, "动态海报 GIF 不完整");
  } finally {
    await file.close();
  }
  const probe = JSON.parse(await mediaCommand("ffprobe", [
    "-v", "error", "-protocol_whitelist", "file", "-format_whitelist", "gif", "-ignore_loop", "1", "-count_frames",
    "-show_entries", "stream=nb_read_frames:format=duration", "-of", "json", output,
  ], 30000, signal, true));
  const frames = Number(probe.streams?.[0]?.nb_read_frames);
  requireValue(frames === expectedFrames && Math.abs(Number(probe.format?.duration) - frames / posterFps) < 0.011,
    413, "动态海报 GIF 帧数或时长不完整");
  return size;
}

/** A clip edit produces a private download. The caller can import it through the usual workspace asset flow. */
export async function renderCanvasMedia(
  storage: Storage,
  asset: { object_key: string; size: number },
  request: unknown,
  signal: AbortSignal,
  deliver: (path: string, mime: string, size: number) => Promise<void>,
) {
  const parsed = clipSchema.safeParse(request);
  requireValue(parsed.success, 400, "剪辑参数无效");
  const edit = parsed.data;
  const r = edit.output === "gif" ? undefined : edit.crop;
  requireValue(
    !r || (r.x + r.width <= 1.000001 && r.y + r.height <= 1.000001),
    400,
    "裁剪区域超出画面",
  );
  requireValue(
    asset.size > 0 && asset.size <= maxBytes,
    413,
    "源素材超过画布的 64 MB 限制",
  );
  requireValue(processing < 2, 429, "已有素材正在处理，请稍后重试");
  processing++;
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), "fumiao-clip-"));
    const input = join(directory, "source");
    let bytes = 0;
    await pipeline(
      await storage.stream(asset.object_key, undefined, undefined, signal),
      new Transform({
        transform(chunk, _enc, done) {
          bytes += chunk.length;
          done(
            bytes > maxBytes ? new DomainError(413, "素材超过 64 MB") : null,
            chunk,
          );
        },
      }),
      createWriteStream(input, { mode: 0o600 }),
      { signal },
    );
    const meta = await metadata(input, signal).catch((error: unknown) => {
      signal.throwIfAborted();
      if (error instanceof Error && error.message === "Media process failed")
        throw new DomainError(400, "素材格式不受支持或媒体文件已损坏");
      throw error;
    });
    const video = edit.output !== "audio";
    const duration = edit.output === "gif" ? meta.videoDuration : meta.duration;
    requireValue(
      Number.isFinite(duration) && duration > 0,
      400,
      "无法读取素材时长",
    );
    requireValue(
      video ? meta.width >= 2 && meta.height >= 2 : meta.audio,
      400,
      video ? "素材没有视频画面" : "素材没有音轨",
    );
    requireValue(
      meta.width * meta.height <= 16777216,
      413,
      "视频尺寸超过画布上限",
    );
    const span = Math.min(edit.end ?? duration, duration) - edit.start;
    if (edit.output === "gif") {
      requireValue(Math.max(meta.width, meta.height) <= 8192, 413, "视频尺寸超过动态海报上限");
      const output = join(directory, "poster.gif");
      const size = await renderPosterGif(input, output, edit, span, signal);
      await deliver(output, "image/gif", size);
      return;
    }
    requireValue(
      span >= 0.08 && span <= 300.05 && span / edit.speed <= 300.05,
      400,
      "剪辑后的素材时长需在 0.08 秒到 5 分钟之间",
    );
    const common = [
      "-v",
      "error",
      "-xerror",
      "-nostdin",
      "-filter_threads",
      "1",
    ];
    const filters = [];
    if (r)
      filters.push(
        `crop=w='max(2,trunc(iw*${r.width}/2)*2)':h='max(2,trunc(ih*${r.height}/2)*2)':x='iw*${r.x}':y='ih*${r.y}'`,
      );
    if (edit.rotation === 90) filters.push("transpose=clock");
    if (edit.rotation === 180) filters.push("hflip", "vflip");
    if (edit.rotation === 270) filters.push("transpose=cclock");
    const light = edit.lighting;
    if (
      light &&
      (light.brightness !== 0 || light.contrast !== 1 || light.saturation !== 1)
    )
      filters.push(
        `eq=brightness=${light.brightness}:contrast=${light.contrast}:saturation=${light.saturation}`,
      );
    if (edit.sharpness) filters.push(`unsharp=5:5:${edit.sharpness}:5:5:0`);
    filters.push(
      edit.upscale
        ? `scale=w='min(3840,iw*${edit.upscale})':h='min(3840,ih*${edit.upscale})':flags=lanczos:force_original_aspect_ratio=decrease:force_divisible_by=2`
        : "scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      "setsar=1",
      "fps="+meta.fps,
    );
    const output = join(directory, video ? "edit.mp4" : "edit.wav");
    const makeInput = (start: number, seconds: number) => [
      ...inputFlags,
      "-threads",
      "2",
      "-ss",
      String(start),
      "-t",
      String(seconds),
      "-i",
      input,
    ];
    const audioFilters=tempo(edit.speed);
    if(edit.audioStem){
      requireValue(!video && meta.audio,400,"请选择包含声音的视频或音频");
      audioFilters.unshift("aresample=48000", "arnndn=m=rnnoise-voice.rnnn:mix="+(edit.audioStem==="voice"?1:-1));
      audioFilters.push("apad","atrim=duration="+span/edit.speed);
    }
    const audioArgs = meta.audio
      ? [
          "-map",
          "0:a:0",
          "-af",
          audioFilters.join(","),
          "-c:a",
          video ? "aac" : "pcm_s16le",
          "-ac",
          "2",
          "-ar",
          "32000",
        ]
      : [];
    let args: string[];
    if (edit.reverse) {
      // Reverse independent short segments before joining in reverse order. FFmpeg's reverse filter buffers only one segment.
      const parts: string[] = [];
      const chunkSeconds = video ? 2 : 30;
      for (let i = 0; i * chunkSeconds < span - 0.00001; i++) {
        const file = "part-" + i + ".mkv";
        const duration = Math.min(chunkSeconds, span - i * chunkSeconds);
        const chunk = makeInput(edit.start + i * chunkSeconds, duration);
        if (video)
          chunk.push(
            "-map",
            "0:v:0",
            "-vf",
            [...filters, "reverse", "setpts=PTS-STARTPTS"].join(","),
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-crf",
            "16",
            "-pix_fmt",
            "yuv420p",
          );
        if (meta.audio)
          chunk.push(
            "-map",
            "0:a:0",
            "-af",
            "areverse,asetpts=PTS-STARTPTS",
            "-c:a",
            "pcm_s16le",
            "-ar",
            "32000",
            "-ac",
            "2",
          );
        await mediaCommand(
          "ffmpeg",
          [
            ...common,
            ...chunk,
            "-map_metadata",
            "-1",
            "-threads",
            "2",
            join(directory, file),
          ],
          20000,
          signal,
        );
        parts.unshift("file '" + file + "'");
      }
      const manifest = join(directory, "parts.txt");
      await writeFile(manifest, parts.join("\n") + "\n");
      args = [
        "-protocol_whitelist",
        "file",
        "-f",
        "concat",
        "-safe",
        "1",
        "-i",
        manifest,
      ];
    } else args = makeInput(edit.start, span);
    if (video)
      args.push(
        "-map",
        "0:v:0",
        "-vf",
        [
          ...(edit.reverse ? [] : filters),
          "setpts=(PTS-STARTPTS)/" + edit.speed,
          ...(edit.interpolate?["tpad=stop_mode=clone:stop_duration=0.2",`minterpolate=fps=${edit.interpolate}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir`,`trim=duration=${span/edit.speed}`]:["fps="+meta.fps]),
        ].join(","),
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "21",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
      );
    args.push(
      ...audioArgs,
      "-map_metadata",
      "-1",
      "-map_chapters",
      "-1",
      "-threads",
      "2",
      "-fs",
      String(maxBytes),
      output,
    );
    const modelDirectory = edit.audioStem ? fileURLToPath(new URL("../models/",import.meta.url)) : undefined;
    await mediaCommand("ffmpeg", [...common, ...args], 120000, signal, false, modelDirectory);
    const size = (await stat(output)).size;
    const finished = await metadata(output, signal);
    requireValue(
      size > 0 &&
        size < maxBytes &&
        Math.abs(finished.duration - span / edit.speed) < 0.25,
      413,
      "剪辑结果超过容量限制或素材不完整",
    );
    await deliver(output, video ? "video/mp4" : "audio/wav", size);
  } finally {
    processing--;
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}
