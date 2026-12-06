import { createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { mediaCommand } from "@fumiao/media-runtime/references.js";
import type { Actor } from "@fumiao/platform/platform.js";
import { DomainError, requireValue } from "@fumiao/platform/security.js";
import { z } from "zod";
import { OriginalIdentity } from "./identity.js";
import type { OriginalMedia } from "./media.js";

const time = z.number().min(0).max(3600);
const edge = z
  .int()
  .min(2)
  .max(1920)
  .refine((value) => value % 2 === 0);
const recipe = z.strictObject({
  width: edge,
  height: edge,
  fps: z.int().min(12).max(30).default(24),
  clips: z
    .array(
      z.strictObject({
        asset: z.string().regex(/^[0-9a-f]{32}$/),
        kind: z.enum(["image", "video", "audio"]),
        at: time.max(300).default(0),
        start: time.default(0),
        duration: time.min(0.1).max(300),
        track: z.int().min(0).max(63).default(0),
        x: z.number().min(-2).max(2).default(0),
        y: z.number().min(-2).max(2).default(0),
        scale: z.number().min(0.05).max(2).default(1),
        opacity: z.number().min(0).max(1).default(1),
        volume: z.number().min(0).max(1).default(1),
        speed: z.number().min(0.5).max(2).default(1),
      }),
    )
    .min(1)
    .max(16),
});
const maxBytes = 128 << 20;
const inputFlags = [
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,matroska,webm,wav,mp3,flac,ogg,aac,png_pipe,jpeg_pipe,webp_pipe",
];
let busy = false;

export async function renderWorkspaceTimeline(
  media: OriginalMedia,
  actor: Actor,
  selected: string | undefined,
  body: unknown,
  signal: AbortSignal,
  deliver: (path: string, size: number) => Promise<void>,
) {
  const parsed = recipe.safeParse(body);
  requireValue(parsed.success, 400, "时间线参数无效");
  const { width, height, fps, clips } = parsed.data;
  const duration = Math.max(...clips.map(({ at, duration }) => at + duration));
  requireValue(
    duration <= 300 && width * height <= 1920 * 1080,
    400,
    "时间线尺寸或时长超出限制",
  );
  signal.throwIfAborted();
  requireValue(!busy, 429, "已有时间线正在导出");
  busy = true;
  let reserved = true;
  let directory: string | undefined;
  try {
    const { db, storage } = media.p;
    const identity = new OriginalIdentity(media.p);
    const workspace = await identity.activeWorkspace(db, actor, selected);
    requireValue(workspace, 403, "无法访问这个工作区");
    directory = await mkdtemp(join(tmpdir(), "fumiao-timeline-"));
    const inputs: string[] = [];
    const filters = ["[0:v]format=yuv420p[v0]"];
    const sounds = ["[1:a]"];
    const sources = new Map<string, string>();
    let bytes = 0;
    let picture = 0;
    for (const [index, clip] of [...clips]
      .sort((a, b) => a.track - b.track)
      .entries()) {
      signal.throwIfAborted();
      const asset = await media.resource(db, actor, clip.asset, workspace.id);
      requireValue(
        asset.workspace_id === workspace.id,
        404,
        "内容不存在或无权访问",
      );
      requireValue(
        String(asset.mime).startsWith(clip.kind + "/"),
        400,
        "素材类型不匹配",
      );
      const expected = Number(asset.size);
      requireValue(
        Number.isSafeInteger(expected) &&
          expected > 0 &&
          (bytes += expected) <= maxBytes,
        413,
        "时间线素材超过大小限制",
      );
      const file = join(directory, String(index));
      let actual = 0;
      await pipeline(
        await storage.stream(asset.object_key, undefined, undefined, signal),
        new Transform({
          transform(chunk, _, done) {
            actual += chunk.length;
            done(
              actual > expected
                ? new DomainError(422, "素材大小与记录不符")
                : null,
              chunk,
            );
          },
        }),
        createWriteStream(file, { mode: 0o600 }),
        { signal },
      );
      requireValue(actual === expected, 422, "素材大小与记录不符");
      sources.set(clip.asset, asset.object_key);
      const info = JSON.parse(
        await mediaCommand(
          "ffprobe",
          [
            "-v",
            "error",
            ...inputFlags,
            "-show_entries",
            "stream=codec_type,width,height,disposition",
            "-of",
            "json",
            file,
          ],
          10000,
          signal,
        ),
      ) as {
        streams?: Array<{
          codec_type: string;
          width?: number;
          height?: number;
        }>;
      };
      const video = info.streams?.find(
        (stream) => stream.codec_type === "video",
      );
      const audio = info.streams?.some(
        (stream) => stream.codec_type === "audio",
      );
      const input = index + 2;
      if (clip.kind === "image") {
        requireValue(clip.start === 0, 400, "静态图的入点必须是 0");
      }
      inputs.push(...inputFlags, "-i", file);
      if (clip.kind !== "audio") {
        requireValue(
          video?.width &&
            video.height &&
            video.width * video.height <= 16_777_216,
          400,
          "素材视频轨无效或尺寸超出限制",
        );
        const w = Math.max(2, Math.round((width * clip.scale) / 2) * 2);
        const h = Math.max(2, Math.round((height * clip.scale) / 2) * 2);
        filters.push(
          `[${input}:v:0]${clip.kind === "image" ? `loop=loop=-1:size=1:start=0,setpts=N/(${fps}*TB),` : ""}trim=start=${clip.start}:duration=${clip.duration * clip.speed},setpts=(PTS-STARTPTS)/${clip.speed}+${clip.at}/TB,scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,format=yuva420p,colorchannelmixer=aa=${clip.opacity}[clip${index}]`,
          `[v${picture}][clip${index}]overlay=x=W*${0.5 + clip.x}-w/2:y=H*${0.5 + clip.y}-h/2:eof_action=pass:repeatlast=0:enable='gte(t,${clip.at})*lt(t,${clip.at + clip.duration})'[v${picture + 1}]`,
        );
        picture++;
      } else requireValue(audio, 400, "素材没有音轨");
      if (audio && clip.volume > 0) {
        filters.push(
          `[${input}:a:0]atrim=start=${clip.start}:duration=${clip.duration * clip.speed},asetpts=PTS-STARTPTS,atempo=${clip.speed},volume=${clip.volume},adelay=${Math.round(clip.at * 1000)}:all=1[a${index}]`,
        );
        sounds.push(`[a${index}]`);
      }
    }
    filters.push(
      `${sounds.join("")}amix=inputs=${sounds.length}:duration=first:normalize=0[aout]`,
    );
    const output = join(directory, "timeline.mp4");
    await mediaCommand(
      "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        "-filter_complex_threads",
        "1",
        "-f",
        "lavfi",
        "-i",
        `color=c=0x17191d:s=${width}x${height}:r=${fps}:d=${duration}`,
        "-f",
        "lavfi",
        "-i",
        `anullsrc=r=48000:cl=stereo:d=${duration}`,
        ...inputs,
        "-filter_complex",
        filters.join(";"),
        "-map",
        `[v${picture}]`,
        "-map",
        "[aout]",
        "-t",
        String(duration),
        "-c:v",
        "libx264",
        "-threads",
        "2",
        "-preset",
        "veryfast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-movflags",
        "+faststart",
        "-fs",
        String(maxBytes),
        output,
      ],
      150000,
      signal,
    );
    const result = await stat(output);
    requireValue(
      result.size > 0 && result.size < maxBytes,
      413,
      "导出文件超过大小限制或为空",
    );
    const current = await identity.activeWorkspace(db, actor, selected);
    requireValue(current?.id === workspace.id, 404, "内容不存在或无权访问");
    for (const [id, objectKey] of sources) {
      const asset = await media.resource(db, actor, id, workspace.id);
      requireValue(
        asset.workspace_id === workspace.id && asset.object_key === objectKey,
        404,
        "内容不存在或无权访问",
      );
    }
    signal.throwIfAborted();
    busy = false;
    reserved = false;
    await deliver(output, result.size);
  } finally {
    try {
      if (directory) await rm(directory, { recursive: true, force: true });
    } finally {
      if (reserved) busy = false;
    }
  }
}
