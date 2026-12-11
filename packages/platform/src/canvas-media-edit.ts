import { createWriteStream } from "node:fs";
import { mkdtemp, open, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { clipSchema, type PosterClip } from "@fumiao/plugin-sdk/canvas-clip.js";
import { maxPosterSeconds } from "@fumiao/plugin-sdk/canvas-poster.js";
import { canvasFrameRate, mediaCommand, squarePixelVideoScale } from "@fumiao/media-runtime/references.js";
import { DomainError, requireValue } from "./security.js";
import type { Storage } from "./storage.js";

const inputFlags = [
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,matroska,webm,wav,mp3,flac,ogg,aac",
];
const maxBytes = 64 << 20;
const maxVideoPixels = 16_777_216;
const aacSampleRates = new Set([7350, 8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000, 64000, 88200, 96000]);
const posterFps = 10;
const posterSide = 1920;
const posterPixels = 1920 * 1080;
const posterDurationError = "动态海报 GIF 时长需在 0.2 到 15 秒之间";
const noVideoFrames = "所选区间没有视频画面，请调整剪辑范围";
let processing = 0;

function tempo(speed: number) {
  const stages: string[] = [];
  while (speed < 0.5) {
    stages.push("atempo=0.5");
    speed *= 2;
  }
  while (speed > 2) {
    stages.push("atempo=2");
    speed /= 2;
  }
  stages.push("atempo=" + speed);
  return stages;
}
type TimestampedStream = { start_time?: string; duration?: string; tags?: { DURATION?: string } };

function trackTiming(stream: TimestampedStream | undefined, fileStart: number) {
  const start = Number(stream?.start_time) - fileStart;
  if (!Number.isFinite(start)) return {};
  const duration = Number(stream?.duration);
  if (Number.isFinite(duration) && duration > 0) return { start, end: start + duration };
  // Matroska and WebM may store the track's end timestamp in a stream tag.
  const match = /^(\d+):([0-5]\d):([0-5]\d(?:\.\d+)?)$/.exec(stream?.tags?.DURATION ?? "");
  if (!match) return { start };
  const end = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) - fileStart;
  return { start, end: Number.isFinite(end) && end > start ? end : undefined };
}

async function metadata(path: string, signal: AbortSignal) {
  const result: {
    streams?: (TimestampedStream & {
      codec_type: string;
      nb_frames?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      sample_rate?: string;
      sample_aspect_ratio?: string;
      side_data_list?: { rotation?: number }[];
      disposition?: { attached_pic?: number };
    })[];
    format?: { duration: string; start_time?: string };
  } = JSON.parse(
    await mediaCommand(
      "ffprobe",
      [
        "-v",
        "error",
        ...inputFlags,
        "-show_entries",
        "format=start_time,duration:stream=codec_type,width,height,start_time,duration,nb_frames,avg_frame_rate,sample_aspect_ratio,sample_rate:stream_side_data=rotation:stream_disposition=attached_pic:stream_tags=DURATION",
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
  const audioStreams = result.streams?.filter(s => s.codec_type === "audio") ?? [];
  // FFmpeg input seeking uses the container's start as its time origin.
  const fileStart = Number(result.format?.start_time);
  const [numerator, denominator] = (video?.sample_aspect_ratio ?? "").split(":").map(Number);
  const pixelRatio = numerator > 0 && denominator > 0 ? numerator / denominator : 1;
  const rotation = video?.side_data_list?.find((side) => side.rotation !== undefined)?.rotation ?? 0;
  const sideways = Math.abs(Math.round(rotation / 90)) % 2 === 1;
  const squareWidth = Math.max(2, Math.round((video?.width ?? 0) * pixelRatio / 2) * 2);
  const squareHeight = Math.max(2, Math.round((video?.height ?? 0) / 2) * 2);
  return {
    duration: Number(result.format?.duration),
    picture: trackTiming(video, fileStart),
    sound: trackTiming(audioStreams[0], fileStart),
    videoFrames: Number(video?.nb_frames) || 0,
    width: video?.width ?? 0,
    height: video?.height ?? 0,
    pixelRatio,
    sideways,
    displayWidth: sideways ? squareHeight : squareWidth,
    displayHeight: sideways ? squareWidth : squareHeight,
    fps: canvasFrameRate(video?.avg_frame_rate),
    audio: audioStreams.length > 0,
    audioRates: audioStreams.map(s => Number(s.sample_rate)),
  };
}

async function renderPosterGif(input: string, output: string, edit: PosterClip, duration: number, knownEnd: boolean, signal: AbortSignal) {
  requireValue(duration >= 2 / posterFps && (!knownEnd || duration <= maxPosterSeconds), 400, posterDurationError);
  const maxFrames = maxPosterSeconds * posterFps;
  // When the track's end is unknown, allow natural EOF and read one extra frame to detect an overlong GIF.
  const readSpan = Math.min(duration, (maxFrames + 1) / posterFps);
  const frameLimit = Math.round(readSpan * posterFps);
  const ratio = edit.posterRatio;
  requireValue(ratio === undefined || (ratio >= 1 / posterSide && ratio <= posterSide), 400, "原图比例无法在 GIF 尺寸范围内呈现");
  // crop centers by default. Account for sample aspect ratio before rendering square GIF pixels.
  const crop = ratio === undefined ? "" :
    `crop=w='max(1,min(iw,round(ih*${ratio}/sar)))':h='max(1,min(ih,round(iw*sar/${ratio})))':exact=1,`;
  const factor = `min(1,min(${posterSide}/max(iw*sar,ih),sqrt(${posterPixels}/(iw*sar*ih))))`;
  const scale = `scale=w='max(1,floor(iw*sar*${factor}))':h='max(1,floor(ih*${factor}))':flags=lanczos`;
  const pad = knownEnd ? `tpad=stop_mode=clone:stop_duration=${1 / posterFps},` : "";
  const palette = `[0:V:0]fps=${posterFps},${pad}${crop}${scale},setsar=1,split[frames][colors];` +
    "[colors]palettegen=stats_mode=single[palette];[frames][palette]paletteuse=new=1:dither=bayer[gif]";
  await mediaCommand("ffmpeg", [
    "-v", "error", "-xerror", "-nostdin", "-filter_complex_threads", "1",
    ...inputFlags, "-threads", "2", "-ss", String(edit.start), "-t", String(readSpan), "-i", input,
    "-filter_complex", palette, "-map", "[gif]", "-an", "-map_metadata", "-1",
    "-loop", "0", "-threads", "1", "-frames:v", String(frameLimit), "-fs", String(maxBytes), output,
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
  requireValue(frames >= 2 && frames <= maxFrames, 400, posterDurationError);
  requireValue((!knownEnd || frames === frameLimit) && Math.abs(Number(probe.format?.duration) - frames / posterFps) < 0.011,
    413, "动态海报 GIF 帧数或时长不完整");
  return size;
}

async function renderFramePng(input: string, output: string, time: number, meta: Awaited<ReturnType<typeof metadata>>, signal: AbortSignal) {
  requireValue(
    time >= (meta.picture.start ?? 0) && time < Math.min(meta.duration, meta.picture.end ?? meta.duration),
    400, "所选时间没有视频画面",
  );
  const squareWidth = Math.max(1, Math.round(meta.width * meta.pixelRatio));
  const width = meta.sideways ? meta.height : squareWidth;
  const height = meta.sideways ? squareWidth : meta.height;
  requireValue(Math.max(width, height) <= 8192 && width * height <= maxVideoPixels, 413, "视频显示尺寸超过画布上限");

  const microseconds = Math.floor(time * 1_000_000);
  // Retain the preceding keyframe and sample the frame displayed at the requested time.
  const filters = [
    "settb=AVTB",
    `setpts=PTS-${microseconds}`,
    "fps=1:start_time=0:round=up:eof_action=pass",
    `scale=${width}:${height}`,
    "setsar=1",
  ];
  await mediaCommand("ffmpeg", [
    "-v", "error", "-xerror", "-nostdin", "-filter_threads", "1",
    "-copyts", "-start_at_zero", ...inputFlags, "-threads", "2", "-max_pixels", String(maxVideoPixels),
    "-ss", (microseconds / 1_000_000).toFixed(6), "-noaccurate_seek", "-i", input,
    "-map", "0:V:0", "-vf", filters.join(","), "-frames:v", "1", "-map_metadata", "-1",
    "-c:v", "png", "-pix_fmt", "rgba", "-threads", "1", "-f", "image2pipe", output,
  ], 30000, signal);
  const { size } = await stat(output);
  requireValue(size > 0, 400, "所选时间没有视频画面");
  requireValue(size <= maxBytes, 413, "取帧图片超过容量限制");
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
  if ((edit.output === "audio" || edit.output === "video") && edit.preserveAudio) {
    requireValue(edit.output === "audio" && !edit.audioStem && !edit.preserveResolution && !edit.crop &&
      !edit.rotation && !edit.reverse && !edit.upscale && !edit.interpolate && !edit.lighting && !edit.sharpness,
      400, "原音格式仅适用于音频提取、修剪和变速");
  }
  const r = "crop" in edit ? edit.crop : undefined;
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
  let delivering = false;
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
    const duration = meta.duration;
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
      meta.width * meta.height <= maxVideoPixels,
      413,
      "视频尺寸超过画布上限",
    );
    if (edit.output === "png") {
      const output = join(directory, "frame.png");
      const size = await renderFramePng(input, output, edit.time, meta, signal);
      delivering = true;
      await deliver(output, "image/png", size);
      return;
    }
    const end = Math.min(edit.end ?? duration, duration);
    const pictureStart = Math.max(edit.start, meta.picture.start ?? 0);
    const pictureEnd = Math.min(end, meta.picture.end ?? end);
    if (edit.output === "gif") {
      requireValue(Math.max(meta.width, meta.height) <= 8192, 413, "视频尺寸超过动态海报上限");
      requireValue(pictureEnd > pictureStart, 400, noVideoFrames);
      const output = join(directory, "poster.gif");
      const size = await renderPosterGif(input, output, { ...edit, start: pictureStart }, pictureEnd - pictureStart,
        meta.picture.end !== undefined, signal);
      delivering = true;
      await deliver(output, "image/gif", size);
      return;
    }
    // FFmpeg uses microseconds. Decimal endpoints such as 0.21–0.29 must retain their full 80 ms.
    const span = end - edit.start;
    const outputDuration = span / edit.speed;
    requireValue(
      Math.round(span * 1_000_000) >= 80_000 && span <= 300.05 && outputDuration <= 300.05 &&
        (!edit.preserveAudio || Math.round(outputDuration * 1_000_000) >= 80_000),
      400,
      "剪辑后的素材时长需在 0.08 秒到 5 分钟之间",
    );
    if (video) requireValue(pictureEnd > pictureStart, 400, noVideoFrames);
    const common = [
      "-v",
      "error",
      "-xerror",
      "-nostdin",
      "-filter_threads",
      "1",
    ];
    const filters = [];
    const fps = edit.frameRate ?? meta.fps;
    requireValue(edit.frameRate === undefined || (video && edit.preserveResolution), 400, "指定帧率适用于原分辨率视频剪辑");
    if (edit.preserveResolution) {
      requireValue(video && edit.speed === 1 && !edit.rotation && !edit.reverse && !edit.upscale &&
        !edit.interpolate && !edit.audioStem && !edit.lighting && !edit.sharpness, 400, "原始分辨率适用于视频裁剪和修剪");
      requireValue(Math.max(meta.displayWidth, meta.displayHeight) <= 8192 && meta.displayWidth * meta.displayHeight <= 16777216,
        413, "视频显示尺寸超过画布上限");
      // FFmpeg applies the display rotation before these filters. Crop in the same square-pixel space as the browser.
      filters.push(`scale=${meta.displayWidth}:${meta.displayHeight}`, "setsar=1");
    }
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
    if (!edit.preserveResolution) {
      const sideways = meta.sideways !== (edit.rotation % 180 !== 0);
      const scale = squarePixelVideoScale(edit.upscale ? 3840 : 1280, edit.upscale, sideways);
      filters.push(edit.upscale ? `${scale}:flags=lanczos` : scale);
    }
    filters.push("setsar=1", "fps=" + fps);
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
    const alignAudioToVideo = !video && meta.width >= 2 && edit.preserveAudio;
    const audioFilters = edit.preserveAudio && edit.speed === 1 ? [] : tempo(edit.speed);
    if (video && edit.speed !== 1) {
      // atempo changes the cadence and retains the first audio timestamp.
      audioFilters.push("asetpts=PTS-STARTPTS+STARTPTS/" + edit.speed);
    }
    if (edit.preserveAudio && edit.speed !== 1) {
      // Flush each atempo stage's overlap window, then cut to the duration the user confirmed.
      audioFilters.unshift("apad=pad_dur=" + Math.max(0.5, 0.5 * edit.speed));
    }
    if (alignAudioToVideo) {
      // Keep the track on the selected video interval. WAV needs actual samples for the gaps.
      audioFilters.unshift(`atrim=start=${edit.start}:end=${end}`, `asetpts=PTS-${edit.start}/TB`,
        "aresample=async=1:min_hard_comp=0.001:first_pts=0");
      audioFilters.push("apad");
    }
    if (alignAudioToVideo || (edit.preserveAudio && edit.speed !== 1)) {
      audioFilters.push("atrim=duration=" + outputDuration);
    }
    if(edit.audioStem){
      requireValue(!video && meta.audio,400,"请选择包含声音的视频或音频");
      audioFilters.unshift("aresample=48000", "arnndn=m=rnnoise-voice.rnnn:mix="+(edit.audioStem==="voice"?1:-1));
      audioFilters.push("apad","atrim=duration="+outputDuration);
    }
    let audioMap = meta.audio ? "0:a:0" : undefined;
    let args: string[];
    if (edit.reverse) {
      // Reverse the picture separately so audio-only intervals don't change the concat stream layout.
      const parts: { file: string; end: number }[] = [];
      const from = video ? pictureStart : edit.start;
      const to = video ? pictureEnd : end;
      const chunkSeconds = video ? 2 : 30;
      for (let i = 0; from + i * chunkSeconds < to - 0.00001; i++) {
        const file = "part-" + i + (video ? ".mp4" : ".mkv");
        const path = join(directory, file);
        const start = from + i * chunkSeconds;
        const duration = Math.min(chunkSeconds, to - start);
        const chunk = makeInput(start, duration);
        if (video) {
          chunk.push(
            "-map",
            "0:V:0",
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
        } else {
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
        }
        await mediaCommand(
          "ffmpeg",
          [
            ...common,
            ...chunk,
            "-map_metadata",
            "-1",
            "-threads",
            "2",
            path,
          ],
          20000,
          signal,
        );
        let renderedDuration = duration;
        if (video && meta.picture.end === undefined) {
          const track = await metadata(path, signal);
          if (!track.videoFrames) continue;
          renderedDuration = Math.min(duration, track.duration);
        }
        parts.unshift({ file, end: start + renderedDuration });
      }
      requireValue(parts.length > 0, 400, noVideoFrames);
      const manifest = join(directory, "parts.txt");
      const files = parts.flatMap((part, index) => {
        const next = video ? parts[index + 1] : undefined;
        return ["file '" + part.file + "'", ...(next ? ["duration " + (part.end - next.end)] : [])];
      });
      await writeFile(manifest, files.join("\n") + "\n");
      args = [
        "-protocol_whitelist",
        "file",
        "-f",
        "concat",
        "-safe",
        "1",
        ...(video ? ["-itsoffset", String(end - parts[0].end)] : []),
        "-i",
        manifest,
      ];
      if (video && audioMap) {
        audioMap = undefined;
        const start = Math.max(edit.start, meta.sound.start ?? 0);
        const stop = Math.min(end, meta.sound.end ?? end);
        if (stop > start) {
          const sound = join(directory, "reversed-sound.wav");
          // Select audio before reversing it and keep the buffered clip at 32 kHz stereo PCM.
          await mediaCommand("ffmpeg", [
            ...common, ...inputFlags, "-threads", "2", "-t", String(stop), "-i", input,
            "-map", "0:a:0",
            "-af", `atrim=start=${start}:end=${stop},aformat=sample_fmts=s16:sample_rates=32000:channel_layouts=stereo,areverse,asetpts=PTS-STARTPTS`,
            "-c:a", "pcm_s16le", sound,
          ], 120000, signal);
          const soundDuration = (await metadata(sound, signal)).duration;
          if (soundDuration > 0) {
            const soundEnd = Math.min(stop, start + soundDuration);
            args.push("-protocol_whitelist", "file", "-itsoffset", String(end - soundEnd), "-i", sound);
            audioMap = "1:a:0";
          }
        }
      }
    } else if (alignAudioToVideo) {
      // Input seeking may skip audio before the first video keyframe.
      args = [...inputFlags, "-threads", "2", "-t", String(end), "-i", input];
    } else if (video && meta.picture.start !== undefined && edit.start < meta.picture.start) {
      // Seeking on input can skip audio before the first video keyframe.
      args = [
        ...inputFlags, "-threads", "2", "-i", input,
        "-ss", String(edit.start / edit.speed), "-t", String(outputDuration),
      ];
    } else args = makeInput(edit.start, span);
    if (video)
      args.push(
        "-map",
        "0:V:0",
        "-vf",
        [
          ...(edit.reverse ? [] : filters),
          "setpts=PTS/" + edit.speed,
          ...(edit.interpolate?["tpad=stop_mode=clone:stop_duration=0.2",`minterpolate=fps=${edit.interpolate}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir`,`trim=duration=${outputDuration}`]:["fps="+fps]),
        ].join(","),
        // The filters set the cadence. Keep their timestamps, including any gap before the first frame.
        "-fps_mode:v",
        "passthrough",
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
    let audioArgs: string[] = [];
    if (edit.preserveResolution) {
      // Each track keeps its own layout and rate. Use ALAC when the source rate exceeds AAC's supported set.
      audioArgs = ["-map", "0:a?", ...meta.audioRates.flatMap((rate, index) => [
        "-c:a:" + index, aacSampleRates.has(rate) ? "aac" : "alac",
      ])];
    } else if (audioMap) {
      audioArgs = ["-map", audioMap, "-c:a", video ? "aac" : "pcm_s16le"];
      if (audioFilters.length) audioArgs.push("-af", audioFilters.join(","));
      if (!edit.preserveAudio) audioArgs.push("-ac", "2", "-ar", "32000");
    }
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
    requireValue(!video || finished.videoFrames > 0, 400, noVideoFrames);
    requireValue(
      size > 0 &&
        size < maxBytes &&
        Math.abs(finished.duration - outputDuration) < 0.25,
      413,
      "剪辑结果超过容量限制或素材不完整",
    );
    delivering = true;
    await deliver(output, video ? "video/mp4" : "audio/wav", size);
  } catch (error) {
    if (delivering || error instanceof DomainError || signal.aborted) throw error;
    if (
      error instanceof Error &&
      (error.message === "Media conversion timed out" || error.name === "TimeoutError")
    )
      throw new DomainError(504, "媒体处理超时，请缩短片段或稍后重试");
    if (
      error instanceof Error &&
      (error.message === "Media process failed" ||
        error.message === "Media decoder reported an error" ||
        error.message === "Media inspection output exceeded limit" ||
        error.message === "Media probe output exceeds limit" ||
        error.message === "Media process output exceeds limit")
    )
      throw new DomainError(400, "素材格式不受支持或媒体文件已损坏");
    throw error;
  } finally {
    processing--;
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}
