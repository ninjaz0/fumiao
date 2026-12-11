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
  index: number;
  codec_type: string;
  codec_name?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  color_space?: string;
  color_transfer?: string;
  color_primaries?: string;
  sample_aspect_ratio?: string;
  start_time?: string;
  duration?: string;
  side_data_list?: { rotation?: number }[];
  disposition?: { default?: number; attached_pic?: number };
  tags?: { DURATION?: string };
};

type LastPacket = { pts: number; duration: number; position: string };

function trackEnd(stream: Stream, last: LastPacket | undefined, fileStart: number, fallback: number) {
  // A B-frame's packet duration follows decode order. Only the *last
  // presented* sample can define the end, including on older remuxed MP4s.
  if (last && last.duration > 0) return last.pts + last.duration - fileStart;
  const start = Number(stream.start_time) || 0;
  const duration = Number(stream.duration);
  if (duration > 0) {
    const end = start - fileStart + duration;
    return fallback > 0 ? Math.min(end, fallback) : end;
  }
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

async function aacPresentationEnd(source: string, audio: Stream, last: LastPacket | undefined,
  fileStart: number, packetEnd: number, signal: AbortSignal) {
  const duration = Number(audio.duration);
  const editedEnd = (Number(audio.start_time) || 0) + duration - fileStart;
  const end = duration > 0 ? Math.min(packetEnd, editedEnd) : packetEnd;
  if (!last || !/^\d+$/.test(last.position)) return end;

  // An edit may start or end inside an AAC packet. Read the underlying media
  // clock without edits and match the last presented packet by its byte offset.
  // This also captures the short last sample of a fragment when the demuxer
  // reports a full AAC frame for that packet on the presentation clock.
  let mediaPts = NaN;
  let mediaDuration = NaN;
  let secondsPerTick = NaN;
  await mediaCommand("ffprobe", [
    "-v", "error", ...sourceInput, "-ignore_editlist", "1", "-max_pixels", String(maxSourcePixels),
    "-select_streams", String(audio.index), "-show_entries", "packet=pts,pos:stream=time_base,duration_ts",
    "-of", "csv=p=1", source,
  ], 15_000, signal, true, {
    onLine(line) {
      const [section, value, field] = line.split(",");
      if (section === "packet" && field === last.position) mediaPts = Number(value);
      if (section === "stream") {
        const [numerator, denominator] = value.split("/").map(Number);
        secondsPerTick = numerator / denominator;
        mediaDuration = Number(field);
      }
    },
  });
  const mediaRemaining = (mediaDuration - mediaPts) * secondsPerTick;
  return mediaRemaining > 0 ? Math.min(end, last.pts - fileStart + mediaRemaining) : end;
}

function playbackTrack(streams: Stream[], kind: "audio" | "video", isMp4: boolean) {
  const tracks = streams.filter((s) => s.codec_type === kind && !s.disposition?.attached_pic);
  return (isMp4 && tracks.find((s) => s.disposition?.default)) || tracks[0];
}

function reshootColor(video: Stream) {
  const transfer = video.color_transfer === "smpte2084" || video.color_transfer === "arib-std-b67"
    ? video.color_transfer
    : "bt709";
  const wide = transfer !== "bt709" || video.color_primaries === "bt2020";
  const matrix = wide ? "bt2020nc" : "bt709";
  const primaries = wide ? "bt2020" : video.color_primaries === "smpte432" ? "smpte432" : "bt709";
  const target = `matrix=${matrix}:primaries=${primaries}:transfer=${transfer}:range=limited`;
  const known = (value?: string) => value && value !== "unknown" && value !== "unspecified";
  const rgb = /^(gbr|rgb|bgr|argb|abgr)/.test(video.pix_fmt ?? "");
  const fallbackMatrix = rgb ? "gbr" : wide ? matrix : (video.height ?? 0) > 576 ? "bt709" : "smpte170m";
  const sourceDefaults = [
    !known(video.color_space) && `matrixin=${fallbackMatrix}`,
    !known(video.color_primaries) && `primariesin=${primaries}`,
    !known(video.color_transfer) && `transferin=${transfer}`,
  ].filter(Boolean);
  return {
    original: [...sourceDefaults, target].join(":"),
    // The browser encodes the sRGB canvas as limited-range BT.601 VP8 in IVF,
    // which carries no container color tags.
    storyboard: `matrixin=smpte170m:primariesin=bt709:transferin=iec61966-2-1:rangein=limited:${target}`,
    frameTags: `setparams=colorspace=${matrix}:color_primaries=${primaries}:color_trc=${transfer}:range=limited`,
    encoder: ["-colorspace", matrix, "-color_primaries", primaries, "-color_trc", transfer, "-color_range", "tv"],
  };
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
    format?: { format_name?: string; start_time?: string; duration?: string };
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
        "format=format_name,start_time,duration:stream=index,codec_type,codec_name,width,height,pix_fmt,color_space,color_primaries,color_transfer,sample_aspect_ratio,start_time,duration:stream_disposition=default,attached_pic:stream_side_data=rotation:stream_tags=DURATION",
        "-of",
        "json",
        source,
      ],
      10_000,
      signal,
      true,
    ),
  );
  const isMp4 = probe.format?.format_name?.split(",").includes("mov") ?? false;
  const video = playbackTrack(probe.streams ?? [], "video", isMp4);
  const audio = playbackTrack(probe.streams ?? [], "audio", isMp4);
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
  // Older MOV demuxers count AAC encoder priming before the movie's zero.
  // Shifting the picture by that negative packet delays every visible frame.
  const demuxStart = Number(probe.format?.start_time) || 0;
  const fileStart = isMp4 ? Math.max(0, demuxStart) : demuxStart;
  const fileDuration = Number(probe.format?.duration);
  const lastPackets = new Map<number, LastPacket>();
  await mediaCommand("ffprobe", [
    "-v", "error", ...sourceInput, "-max_pixels", String(maxSourcePixels),
    "-show_entries", "packet=stream_index,pts_time,duration_time,pos,flags", "-of", "csv=p=0", source,
  ], 15_000, signal, true, {
    onLine(line) {
      const [track, timestamp, span, position, flags] = line.split(",");
      const index = Number(track);
      const pts = Number(timestamp);
      if ((index !== video.index && index !== audio?.index) || flags?.includes("D") || !Number.isFinite(pts)) return;
      if (pts > (lastPackets.get(index)?.pts ?? -Infinity)) {
        lastPackets.set(index, { pts, duration: Number(span), position });
      }
    },
  });
  const pictureEnd = trackEnd(video, lastPackets.get(video.index), fileStart, fileDuration);
  const packetAudioEnd = audio ? trackEnd(audio, lastPackets.get(audio.index), fileStart, fileDuration) : 0;
  const audioEnd = isMp4 && audio?.codec_name === "aac"
    ? await aacPresentationEnd(source, audio, lastPackets.get(audio.index), fileStart, packetAudioEnd, signal)
    : packetAudioEnd;
  const audioEndTick = Math.round(audioEnd * ticksPerSecond);
  const sourceEnd = Math.max(pictureEnd, audioEnd);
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
  const pictureStart = Math.max(0, Math.round(
    ((Number(video.start_time) || 0) - fileStart) * ticksPerSecond,
  ));
  const lastPictureTick = Math.max(Math.round(pictureEnd * ticksPerSecond), endTick);
  const firstPictureTick = startTick < pictureStart ? 0 : pictureStart;

  return {
    source,
    fileStart,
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
    videoIndex: video.index,
    audioIndex: audio?.index,
    audioCodec: audio?.codec_name === "aac" ? "copy" : "aac",
    lastAudioTick: audioEndTick > 0 && audioEndTick < Math.round(packetAudioEnd * ticksPerSecond) ? audioEndTick : undefined,
    color: reshootColor(video),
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
    fileStart,
    size: { width, height },
    startTick,
    endTick,
    pictureStart,
    pictureEnd,
    seconds,
    videoIndex,
    audioIndex,
    audioCodec,
    lastAudioTick,
    color,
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
    `setpts='${patchPts}',setsar=1,zscale=${color.storyboard},format=yuv420p`,
  ].join(",");
  const videoEnd = Math.max(pictureEnd, endTick);
  const picture = `[0:${videoIndex}]settb=AVTB,trim=start_pts=0:end_pts=${pictureEnd},zscale=w=${width}:h=${height}:${color.original},setsar=1,format=yuv420p`;
  const needsInitialFrame = startTick < pictureStart;
  const original = needsInitialFrame
    ? `${picture}[picture];color=c=black:s=${width}x${height},trim=end_frame=1,settb=AVTB[blank];[picture][blank]interleave`
    : picture;
  const tick = `round(t*${ticksPerSecond})`;
  const inPatch = `gte(${tick},${startTick})*lt(${tick},${endTick})`;
  const onPatchFrame = `eq(${tick},${startTick}+round(round((${tick}-${startTick})*${filmFramesPerSecond}/${ticksPerSecond})*${ticksPerSecond}/${filmFramesPerSecond}))`;
  // hstack emits at either input's timestamps, including cuts between source
  // frames. The two marker frames make the replacement available at both cuts.
  const composite = fullPicture
    ? patch
    : `${original}[original];${patch}[patch];[original][patch]hstack,` +
      `select='not(${inPatch})+${onPatchFrame}',crop=${width}:${height}:x='${width}*(${inPatch})':y=0`;
  await mediaCommand(
    "ffmpeg",
    [
      "-v",
      "error",
      "-nostdin",
      "-xerror",
      "-copyts",
      "-filter_complex_threads",
      "1",
      ...sourceInput,
      "-threads",
      "2",
      "-max_pixels",
      String(maxSourcePixels),
      ...(fileStart ? ["-itsoffset", String(-fileStart)] : []),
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
      `${composite},${color.frameTags}[vout]`,
      "-map",
      "[vout]",
      ...(audioIndex === undefined ? [] : ["-map", `0:${audioIndex}`]),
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
      ...color.encoder,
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
      ...(lastAudioTick === undefined ? [] : [
        "-bsf:a",
        `setts=duration='if(eq(NEXT_PTS,NOPTS),max(1,round(${lastAudioTick}/(${ticksPerSecond}*TB))-PTS),DURATION)'`,
      ]),
      "-use_editlist",
      "1",
      "-movie_timescale",
      String(ticksPerSecond),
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
