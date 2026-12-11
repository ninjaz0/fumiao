import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import type { Route } from "@playwright/test";
import sharp from "sharp";
import { z } from "zod";
import { referenceImagePixelLimit } from "@fumiao/image-import/limits.js";
import { mediaCommand } from "@fumiao/media-runtime/references.js";
import type { Actor } from "@fumiao/platform/platform.js";
import { DomainError, requireValue } from "@fumiao/platform/security.js";
import { composeFilmReshoot, prepareFilmReshoot } from "./film-reshoot.js";
import { parseRanges } from "./files.js";
import { OriginalIdentity } from "./identity.js";
import type { OriginalMedia } from "./media.js";
import { withStudioMediaBrowser } from "./media-browser.js";

const publicKey = z.string().regex(/^[0-9a-f]{32}$/);
const point = z.number().min(0).max(1).default(0.5);
const timestamp = z.number().min(0).max(300);
const schema = z.strictObject({
  tool: z.enum([
    "video-generate",
    "video-edit",
    "smart-edit",
    "video-remake",
    "reframe",
    "reshoot",
    "extend",
    "avatar",
  ]),
  film: z.strictObject({
    seconds: timestamp.min(0.25),
    start: timestamp.default(0),
    end: timestamp.default(0),
    ratio: z
      .enum(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"])
      .default("16:9"),
    x: point,
    y: point,
  }),
  grid: publicKey,
  gridSide: z.union([z.literal(2), z.literal(4)]).default(2),
  resolution: z
    .union([z.literal(480), z.literal(720), z.literal(1080)])
    .default(720),
  video: publicKey.optional(),
  audio: publicKey.optional(),
  portrait: publicKey.optional(),
});

const maxBytes = 128 << 20;
const origin = "https://studio-film.invalid";
const formats = new Set(["png", "jpeg", "webp", "gif", "heif", "avif"]);
const mediaTypes = {
  video: new Set(["video/mp4", "video/webm", "video/quicktime"]),
  audio: new Set([
    "audio/wav",
    "audio/x-wav",
    "audio/mpeg",
    "audio/mp4",
    "audio/webm",
    "audio/ogg",
    "audio/aac",
    "audio/flac",
  ]),
};
type AssetKind = "image" | keyof typeof mediaTypes;
type Asset = { objectKey: string; size: number; mime: string; kind: AssetKind };
type Staged = { body: Buffer; contentType: string };

const require = createRequire(import.meta.url);
let renderer: Promise<string> | undefined;
let filmBusy = false;

function filmScript() {
  renderer ??= build({
    entryPoints: [require.resolve("@fumiao/original-api/browser-film-export.js")],
    globalName: "studioFilm",
    platform: "browser",
    format: "iife",
    bundle: true,
    write: false,
  })
    .then((result) => result.outputFiles[0].text)
    .catch((error: unknown) => {
      renderer = undefined;
      throw error;
    });
  return renderer;
}

async function serveSource(route: Route, source: Staged) {
  const { body, contentType } = source;
  const range = route.request().headers().range;
  const headers = {
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (range && !range.includes(",")) {
    let start: number, end: number;
    try {
      [[start, end]] = parseRanges(range, body.length);
    } catch {
      await route.fulfill({
        status: 416,
        headers: { ...headers, "Content-Range": `bytes */${body.length}` },
      });
      return;
    }
    await route.fulfill({
      status: 206,
      contentType,
      headers: {
        ...headers,
        "Content-Range": `bytes ${start}-${end - 1}/${body.length}`,
      },
      body: body.subarray(start, end),
    });
    return;
  }
  await route.fulfill({ contentType, headers, body });
}

async function stage(
  media: OriginalMedia,
  source: Asset,
  signal: AbortSignal,
): Promise<Staged> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const part of await media.p.storage.stream(
    source.objectKey,
    undefined,
    undefined,
    signal,
  )) {
    const chunk = Buffer.from(part as Uint8Array);
    size += chunk.length;
    requireValue(size <= source.size, 422, "素材大小与记录不符");
    chunks.push(chunk);
  }
  requireValue(size === source.size, 422, "素材大小与记录不符");
  const bytes = Buffer.concat(chunks, size);
  if (source.kind !== "image") return { body: bytes, contentType: source.mime };

  try {
    const image = sharp(bytes, {
      limitInputPixels: referenceImagePixelLimit,
    }).timeout({ seconds: 15 });
    const {
      format,
      autoOrient: { width, height },
    } = await image.metadata();
    requireValue(
      formats.has(format) &&
        width >= 4 &&
        height >= 4 &&
        width * height <= referenceImagePixelLimit,
      422,
      "影片参考图片格式或尺寸无效",
    );
    const body = await image.autoOrient().png().toBuffer();
    signal.throwIfAborted();
    requireValue(body.length <= maxBytes, 413, "影片参考图片转换后过大");
    return { body, contentType: "image/png" };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DomainError) throw error;
    throw new DomainError(422, "无法解码影片参考图片");
  }
}

export async function verifyFilmVideoDuration(
  path: string,
  signal: AbortSignal,
  expectedSeconds?: number,
) {
  const metadata = await mediaCommand("ffprobe", [
    "-v", "error", "-protocol_whitelist", "file", "-f", "mov",
    "-select_streams", "v:0", "-show_entries", "stream=duration:format=duration",
    "-of", "json", path,
  ], 10_000, signal, true);
  const probe: { streams?: { duration?: string }[]; format?: { duration?: string } } = JSON.parse(metadata);
  const videoSeconds = Number(probe.streams?.[0]?.duration);
  const expected = expectedSeconds ?? Number(probe.format?.duration);
  requireValue(
    videoSeconds > 0 && expected > 0 &&
      Math.abs(videoSeconds - expected) <= Math.min(0.25, expected / 4),
    503,
    "影片录制不完整，请稍后重试",
  );
}

export async function renderWorkspaceFilm(
  media: OriginalMedia,
  actor: Actor,
  selected: string | undefined,
  body: unknown,
  signal: AbortSignal,
  deliver: (path: string, size: number) => Promise<void>,
) {
  const parsed = schema.safeParse(body);
  requireValue(parsed.success, 400, "影片导出参数无效");
  const { tool, film, grid, gridSide, resolution, video, audio, portrait } =
    parsed.data;
  if (tool === "avatar") {
    requireValue(
      !video && audio && portrait && gridSide === 2,
      400,
      "数字人需要音频、肖像及四格关键帧",
    );
  } else if (tool === "video-generate") {
    requireValue(!video && !audio && !portrait, 400, "关键帧生成只需要分镜图");
  } else {
    requireValue(video && !audio && !portrait, 400, "影片编辑需要原始视频");
  }
  if (tool === "reshoot")
    requireValue(film.end > film.start, 400, "请选择有效的重拍区间");
  const { db } = media.p;
  const identity = new OriginalIdentity(media.p);
  const workspace = await identity.activeWorkspace(db, actor, selected);
  requireValue(workspace, 403, "无法访问这个工作区");
  const assets = new Map<string, Asset>();
  let inputBytes = 0;
  for (const [kind, key] of [
    ["image", grid],
    ["video", video],
    ["audio", audio],
    ["image", portrait],
  ] as const) {
    if (!key || assets.get(key)?.kind === kind) continue;
    signal.throwIfAborted();
    const asset = await media.resource(db, actor, key, workspace.id);
    requireValue(
      asset.workspace_id === workspace.id,
      404,
      "内容不存在或无权访问",
    );
    const mime = String(asset.mime).split(";")[0].toLowerCase();
    requireValue(
      kind === "image" ? mime.startsWith("image/") : mediaTypes[kind].has(mime),
      400,
      "影片素材类型不匹配",
    );
    const size = Number(asset.size);
    requireValue(
      Number.isSafeInteger(size) && size > 0 && inputBytes + size <= maxBytes,
      413,
      "影片素材总大小超出限制或为空",
    );
    inputBytes += size;
    assets.set(key, { objectKey: asset.object_key, size, mime, kind });
  }

  requireValue(!filmBusy, 429, "已有影片正在导出，请稍后重试");
  filmBusy = true;
  let reserved = true;
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), "fumiao-film-"));
    const recording = join(directory, "recording");
    const output = join(directory, "creative.mp4");
    const stagedByKey = new Map<string, Staged>();
    let stagedBytes = 0;
    for (const [key, asset] of assets) {
      const staged = await stage(media, asset, signal);
      stagedBytes += staged.body.length;
      requireValue(
        stagedBytes <= maxBytes,
        413,
        "影片素材转换后总大小超出限制",
      );
      stagedByKey.set(key, staged);
    }
    let reshoot: Awaited<ReturnType<typeof prepareFilmReshoot>> | undefined;
    if (tool === "reshoot" && video) {
      const original = stagedByKey.get(video);
      requireValue(original, 422, "影片编辑需要原始视频");
      const source = join(directory, "original");
      await writeFile(source, original.body, { mode: 0o600, signal });
      stagedByKey.delete(video);
      try {
        reshoot = await prepareFilmReshoot({
          source, start: film.start, end: film.end, resolution, signal,
        });
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof DomainError) throw error;
        throw new DomainError(422, "无法读取原始影片");
      }
    }
    await withStudioMediaBrowser(signal, async (context) => {
      const page = await context.newPage();
      await page.route(`${origin}/**`, async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/" && !url.search) {
          await route.fulfill({
            contentType: "text/html",
            body: "<!doctype html><button type='button'>导出</button>",
            headers: { "Referrer-Policy": "no-referrer" },
          });
          return;
        }
        const key = /^\/media\/([0-9a-f]{32})$/.exec(url.pathname)?.[1];
        const source = key && !url.search ? stagedByKey.get(key) : undefined;
        if (!source) {
          await route.abort("blockedbyclient");
          return;
        }
        await serveSource(route, source);
      });
      await page.goto(origin);
      await page.addScriptTag({ content: await filmScript() });
      type BrowserModule = typeof import("./browser-film-export.js");
      await page.evaluate(
        ({ tool, film, grid, sources, resolution, gridSide, maxBytes, storyboardSize }) => {
          const browser = window as unknown as {
            studioFilm: BrowserModule;
            filmRender?: Promise<string>;
          };
          const button = document.querySelector("button")!;
          button.onclick = () => {
            browser.filmRender = browser.studioFilm
              .renderToolFilm(
                tool,
                film,
                grid,
                sources,
                new AbortController().signal,
                () => {},
                resolution,
                gridSide,
                browser.studioFilm.encodeStoryboard,
                storyboardSize,
              )
              .then(
                (file) => {
                  if (file.size > maxBytes) return "影片录制文件过大";
                  const link = document.createElement("a");
                  const url = URL.createObjectURL(file);
                  link.href = url;
                  link.download = "recording";
                  link.click();
                  return "";
                },
                (error: unknown) =>
                  error instanceof Error ? error.message : "影片录制失败",
              );
          };
        },
        {
          tool: reshoot ? "video-generate" : tool,
          film: reshoot ? { ...film, seconds: reshoot.seconds } : film,
          grid,
          sources: reshoot ? {} : { video, audio, portrait },
          resolution,
          gridSide,
          maxBytes,
          storyboardSize: reshoot?.size,
        },
      );

      const download = page.waitForEvent("download", { timeout: 0 });
      void download.catch(() => {});
      await page.getByRole("button").click();
      const error = await page.evaluate(
        () => (window as unknown as { filmRender: Promise<string> }).filmRender,
      );
      requireValue(!error, 422, error);
      await (await download).saveAs(recording);
    });
    signal.throwIfAborted();
    const recordedSize = (await stat(recording)).size;
    requireValue(
      recordedSize > 0 && recordedSize <= maxBytes,
      413,
      "影片录制文件过大或为空",
    );
    try {
      if (reshoot) {
        await composeFilmReshoot({ reshoot, recording, output, maxBytes, signal });
      } else {
        const input = [
          "-protocol_whitelist",
          "file",
          "-format_whitelist",
          tool === "video-generate" ? "ivf" : "mov,matroska,webm",
        ];
        const clip = JSON.parse(
          await mediaCommand(
            "ffprobe",
            [
              "-v",
              "error",
              ...input,
              "-show_entries",
              "stream=codec_type,codec_name,pix_fmt",
              "-of",
              "json",
              recording,
            ],
            10_000,
            signal,
            true,
          ),
        ) as {
          streams: Array<{
            codec_type: string;
            codec_name: string;
            pix_fmt?: string;
          }>;
        };
        const picture = clip.streams.find(
          (stream) => stream.codec_type === "video",
        );
        const sound = clip.streams.find(
          (stream) => stream.codec_type === "audio",
        );
        requireValue(picture, 422, "录制影片没有视频轨");
        const videoCodec =
          picture.codec_name === "h264" && picture.pix_fmt === "yuv420p"
            ? ["-c:v", "copy"]
            : [
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-threads",
                "2",
                "-pix_fmt",
                "yuv420p",
              ];
        await mediaCommand(
          "ffmpeg",
          [
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            ...input,
            "-i",
            recording,
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            ...videoCodec,
            "-c:a",
            sound?.codec_name === "aac" ? "copy" : "aac",
            "-movflags",
            "+faststart",
            "-fs",
            String(maxBytes),
            output,
          ],
          100_000,
          signal,
          true,
        );
      }
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof DomainError) throw error;
      throw new DomainError(422, "无法生成 MP4 影片");
    }
    const size = (await stat(output)).size;
    requireValue(size > 0 && size < maxBytes, 413, "导出影片过大或为空");
    await verifyFilmVideoDuration(
      output, signal, tool === "video-generate" ? film.seconds : reshoot?.expectedPictureSeconds,
    );
    const current = await identity.activeWorkspace(db, actor, selected);
    requireValue(current?.id === workspace.id, 404, "内容不存在或无权访问");
    for (const [key, source] of assets) {
      signal.throwIfAborted();
      const asset = await media.resource(db, actor, key, workspace.id);
      requireValue(
        asset.workspace_id === workspace.id &&
          asset.object_key === source.objectKey,
        404,
        "内容不存在或无权访问",
      );
    }
    signal.throwIfAborted();
    filmBusy = false;
    reserved = false;
    await deliver(output, size);
  } finally {
    try {
      if (directory) await rm(directory, { recursive: true, force: true });
    } finally {
      if (reserved) filmBusy = false;
    }
  }
}
