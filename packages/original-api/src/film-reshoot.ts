import { mediaCommand } from "@fumiao/media-runtime/references.js";
import { requireValue } from "@fumiao/platform/security.js";
import {
  filmFramesPerSecond,
  filmRenderSize,
} from "@fumiao/web-compat/film-render.js";

const sourceInput = [
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,matroska,webm",
];
const maxSourceSeconds = 300.05;
const maxSourcePixels = 16_777_216;
const ticksPerSecond = 1_000_000;

type Stream = {
  codec_type: string;
  codec_name?: string;
  width?: number;
  height?: number;
  sample_aspect_ratio?: string;
  start_time?: string;
  duration?: string;
  side_data_list?: { rotation?: number }[];
  disposition?: { attached_pic?: number };
  tags?: { DURATION?: string };
};

function trackEnd(stream: Stream, fileStart: number, fallback: number) {
  const start = Number(stream.start_time) || 0;
  const duration = Number(stream.duration);
  if (duration > 0) return start - fileStart + duration;
  // Some WebM muxers record the end timestamp only in the track tags.
  const parts = /^(\d+):([0-5]\d):([0-5]\d(?:\.\d+)?)$/.exec(
    stream.tags?.DURATION ?? "",
  );
  if (!parts) return fallback;
  return (
    Number(parts[1]) * 3600 +
    Number(parts[2]) * 60 +
    Number(parts[3]) -
    fileStart
  );
}

export async function prepareFilmReshoot({
  source,
  start,
  end,
  resolution,
  signal,
}: {
  source: string;
  start: number;
  end: number;
  resolution: number;
  signal: AbortSignal;
}) {
  const probe: {
    streams?: Stream[];
    format?: { start_time?: string; duration?: string };
  } = JSON.parse(
    await mediaCommand(
      "ffprobe",
      [
        "-v",
        "error",
        ...sourceInput,
        "-max_pixels",
        String(maxSourcePixels),
        "-show_entries",
        "format=start_time,duration:stream=codec_type,codec_name,width,height,sample_aspect_ratio,start_time,duration:stream_disposition=attached_pic:stream_side_data=rotation:stream_tags=DURATION",
        "-of",
        "json",
        source,
      ],
      10_000,
      signal,
      true,
    ),
  );
  const video = probe.streams?.find(
    (track) => track.codec_type === "video" && !track.disposition?.attached_pic,
  );
  const audio = probe.streams?.find((track) => track.codec_type === "audio");
  const { width = 0, height = 0 } = video ?? {};
  requireValue(
    video &&
      width >= 2 &&
      height >= 2 &&
      width <= 8192 &&
      height <= 8192 &&
      width * height <= maxSourcePixels,
    422,
    "原片画面尺寸无效或超出限制",
  );
  const fileStart = Number(probe.format?.start_time) || 0;
  const fileDuration = Number(probe.format?.duration);
  const pictureEnd = trackEnd(video, fileStart, fileDuration);
  const sourceEnd = Math.max(
    pictureEnd,
    audio ? trackEnd(audio, fileStart, fileDuration) : 0,
  );
  requireValue(
    pictureEnd > 0 && sourceEnd <= maxSourceSeconds,
    422,
    "成片时长需要在 5 分钟以内",
  );
  const startTick = Math.round(Math.min(start, sourceEnd) * ticksPerSecond);
  const endTick = Math.round(Math.min(end, sourceEnd) * ticksPerSecond);
  requireValue(startTick < endTick, 422, "重拍区间与当前原片不匹配");

  const [numerator, denominator] = (video.sample_aspect_ratio ?? "")
    .split(":")
    .map(Number);
  const sar = numerator > 0 && denominator > 0 ? numerator / denominator : 1;
  const rotation =
    Math.abs(
      video.side_data_list?.find((data) => data.rotation !== undefined)
        ?.rotation ?? 0,
    ) % 180;
  const ratio = (width * sar) / height;
  const dimensions = filmRenderSize(
    Math.abs(rotation - 90) < 1 ? 1 / ratio : ratio,
    resolution,
  );
  const longEdge = Math.round((resolution * 8) / 9) * 2;
  const pictureStart = Math.round(
    ((Number(video.start_time) || 0) - fileStart) * ticksPerSecond,
  );
  const lastPictureTick = Math.max(Math.round(pictureEnd * ticksPerSecond), endTick);
  const firstPictureTick = startTick < pictureStart ? 0 : pictureStart;

  return {
    source,
    size: {
      width: dimensions.width,
      height: Math.min(dimensions.height, longEdge),
    },
    startTick,
    endTick,
    pictureStart,
    pictureEnd: Math.round(pictureEnd * ticksPerSecond),
    expectedPictureSeconds: (lastPictureTick - firstPictureTick) / ticksPerSecond,
    seconds: (endTick - startTick) / ticksPerSecond,
    audioCodec: audio?.codec_name === "aac" ? "copy" : "aac",
  };
}

type Reshoot = Awaited<ReturnType<typeof prepareFilmReshoot>>;

export async function composeFilmReshoot({
  reshoot,
  recording,
  output,
  maxBytes,
  signal,
}: {
  reshoot: Reshoot;
  recording: string;
  output: string;
  maxBytes: number;
  signal: AbortSignal;
}) {
  const {
    source,
    size: { width, height },
    startTick,
    endTick,
    pictureStart,
    pictureEnd,
    seconds,
    audioCodec,
  } = reshoot;
  const fullPicture = startTick === 0 && endTick >= pictureEnd;
  const leadingMarker = Number(!fullPicture && startTick > 0);
  const trailingMarker = Number(endTick < pictureEnd);
  const frames = Math.max(1, Math.round(seconds * filmFramesPerSecond));
  const frameTick = `${startTick}+round((N-${leadingMarker})*${ticksPerSecond}/${filmFramesPerSecond})`;
  const endPts = trailingMarker
    ? `if(eq(N,${frames + leadingMarker}),${endTick},${frameTick})`
    : frameTick;
  const patchPts = leadingMarker ? `if(eq(N,0),0,${endPts})` : endPts;
  const patch = [
    `[1:v:0]tpad=start=${leadingMarker}:stop=${trailingMarker}:start_mode=clone:stop_mode=clone`,
    "settb=AVTB",
    `setpts='${patchPts}',setsar=1,format=yuv420p`,
  ].join(",");
  const videoEnd = Math.max(pictureEnd, endTick);
  const picture = `[0:V:0]settb=AVTB,trim=end_pts=${pictureEnd},scale=${width}:${height},setsar=1,format=yuv420p`;
  const needsInitialFrame = startTick < pictureStart;
  const original = needsInitialFrame
    ? `${picture}[picture];color=c=black:s=${width}x${height},trim=end_frame=1,settb=AVTB[blank];[picture][blank]interleave`
    : picture;
  const tick = `round(t*${ticksPerSecond})`;
  const inPatch = `gte(${tick},${startTick})*lt(${tick},${endTick})`;
  const onPatchFrame = `eq(${tick},${startTick}+round(round((${tick}-${startTick})*${filmFramesPerSecond}/${ticksPerSecond})*${ticksPerSecond}/${filmFramesPerSecond}))`;
  // hstack emits at either input's timestamps, including cuts between source
  // frames. The two marker frames make the replacement available at both cuts.
  const filters = fullPicture
    ? `${patch}[vout]`
    : `${original}[original];${patch}[patch];[original][patch]hstack,` +
      `select='not(${inPatch})+${onPatchFrame}',crop=${width}:${height}:x='${width}*(${inPatch})':y=0[vout]`;
  await mediaCommand(
    "ffmpeg",
    [
      "-v",
      "error",
      "-nostdin",
      "-xerror",
      "-copyts",
      "-start_at_zero",
      "-filter_complex_threads",
      "1",
      ...sourceInput,
      "-threads",
      "2",
      "-max_pixels",
      String(maxSourcePixels),
      "-i",
      source,
      "-protocol_whitelist",
      "file",
      "-f",
      "ivf",
      "-threads",
      "2",
      "-i",
      recording,
      "-filter_complex",
      filters,
      "-map",
      "[vout]",
      "-map",
      "0:a:0?",
      "-map_metadata",
      "-1",
      "-map_chapters",
      "-1",
      "-c:v",
      "libx264",
      "-threads:v",
      "2",
      "-preset",
      "veryfast",
      "-bf",
      "0",
      "-pix_fmt",
      "yuv420p",
      "-fps_mode:v",
      "passthrough",
      "-enc_time_base:v",
      "1/1000000",
      // The final packet has no following timestamp. Use the source picture end
      // (or the end of the authored replacement) to retain its presentation span.
      "-bsf:v",
      `setts=duration='if(eq(NEXT_PTS,NOPTS),max(1,round(${videoEnd}/(${ticksPerSecond}*TB))-PTS),NEXT_PTS-PTS)'`,
      "-c:a",
      audioCodec,
      "-use_editlist",
      "1",
      "-avoid_negative_ts",
      "disabled",
      "-movflags",
      "+faststart",
      "-t",
      String(maxSourceSeconds),
      "-fs",
      String(maxBytes),
      output,
    ],
    100_000,
    signal,
    true,
  );
}
