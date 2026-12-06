import sharp from "sharp";
import { z } from "zod";
import { referenceImagePixelLimit } from "@fumiao/image-import/limits.js";
import type { Actor } from "@fumiao/platform/platform.js";
import { DomainError, requireValue } from "@fumiao/platform/security.js";
import { OriginalIdentity } from "./identity.js";
import type { OriginalMedia } from "./media.js";

const layerSchema = z.strictObject({
  asset: z.string().regex(/^[0-9a-f]{32}$/),
  x: z.number().min(-2).max(2).default(0),
  y: z.number().min(-2).max(2).default(0),
  scale: z.number().min(0.05).max(10).default(1),
  opacity: z.number().min(0).max(1).default(1),
  rotation: z.number().min(-180).max(180).default(0),
  flipX: z.boolean().default(false),
  flipY: z.boolean().default(false),
  crop: z.number().min(0).max(0.44).default(0),
  hidden: z.boolean().default(false),
  caption: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .regex(/^[^\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]+$/u)
    .optional(),
});
const size = z.int().positive().max(16_384);
const compositionSchema = z.strictObject({
  width: size,
  height: size,
  layers: z.array(layerSchema).max(64),
});

type Layer = z.output<typeof layerSchema>;
type Raster = { width: number; height: number; png: Buffer };

const rasterFormats = new Set(["png", "jpeg", "webp", "gif", "heif", "avif"]);
const maxBytes = referenceImagePixelLimit * 4 + (1 << 20);
let rendering = false;

async function decodeRaster(
  bytes: Buffer,
  remainingPixels: number,
  signal: AbortSignal,
): Promise<Raster> {
  const image = sharp(bytes, {
    limitInputPixels: referenceImagePixelLimit,
    failOn: "warning",
  }).timeout({ seconds: 15 });
  try {
    const {
      format,
      autoOrient: { width, height },
    } = await image.metadata();
    signal.throwIfAborted();
    requireValue(rasterFormats.has(format), 400, "请选择受支持的栅格图片格式");
    requireValue(
      width > 0 && height > 0 && width * height <= remainingPixels,
      413,
      "图层素材总像素超出限制",
    );
    const png = await image.autoOrient().toColourspace("srgb").png().toBuffer();
    signal.throwIfAborted();
    return { width, height, png };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DomainError) throw error;
    if (error instanceof Error && /timeout/i.test(error.message)) {
      throw new DomainError(504, "图层图片处理超时");
    }
    throw new DomainError(400, "无法解码图层图片");
  }
}

function paintLayer(
  layer: Layer,
  raster: Raster,
  index: number,
  width: number,
  height: number,
) {
  const cropWidth = raster.width * (1 - 2 * layer.crop);
  const cropHeight = raster.height * (1 - 2 * layer.crop);
  const factor = Math.min(width / cropWidth, height / cropHeight) * layer.scale;
  const boxWidth = cropWidth * factor;
  const boxHeight = cropHeight * factor;
  const x = (0.5 + layer.x) * width;
  const y = (0.5 + layer.y) * height;
  const flipX = layer.flipX ? -1 : 1;
  const flipY = layer.flipY ? -1 : 1;
  return `<g opacity="${layer.opacity}" transform="translate(${x} ${y}) rotate(${layer.rotation}) scale(${flipX} ${flipY})"><svg x="${-boxWidth / 2}" y="${-boxHeight / 2}" width="${boxWidth}" height="${boxHeight}" viewBox="${raster.width * layer.crop} ${raster.height * layer.crop} ${cropWidth} ${cropHeight}" preserveAspectRatio="none" overflow="hidden"><use xlink:href="#source${index}"/></svg></g>`;
}

function paintCaption(text: string, width: number, height: number) {
  const size = Math.max(1, Math.round(height * 0.052));
  const lines = text.split(/\r\n?|\n/);
  const escaped = (line: string) =>
    line
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  return lines
    .map((line, index) => {
      const y = height * 0.9 - (lines.length - 1 - index) * size * 1.18;
      const content = escaped(line);
      const text = `x="${width / 2}" y="${y}" text-anchor="middle" font-family="Noto Sans CJK SC, sans-serif" font-size="${size}" font-weight="600"`;
      return `<text ${text} stroke="#151515" stroke-width="${Math.max(2, height * 0.006)}" stroke-linejoin="round">${content}</text><text ${text} fill="white">${content}</text>`;
    })
    .join("");
}

export async function renderWorkspaceLayers(
  media: OriginalMedia,
  actor: Actor,
  selected: string | undefined,
  body: unknown,
  signal: AbortSignal,
): Promise<Buffer> {
  const result = compositionSchema.safeParse(body);
  requireValue(result.success, 400, "图层合成参数无效");
  const { width, height, layers } = result.data;
  requireValue(
    width * height <= referenceImagePixelLimit,
    413,
    "合成图片像素超出限制",
  );
  signal.throwIfAborted();
  requireValue(!rendering, 429, "已有图层正在合成，请稍后重试");
  rendering = true;

  const { db, storage } = media.p;
  const identity = new OriginalIdentity(media.p);
  const activeLayers = layers.filter((layer) => !layer.hidden);
  const rasters = new Map<
    string,
    Raster & { index: number; objectKey: string }
  >();
  let sourceBytes = 0;
  let pngBytes = 0;
  let pixels = 0;
  try {
    const workspace = await identity.activeWorkspace(db, actor, selected);
    requireValue(workspace, 403, "无法访问这个工作区");
    for (const key of new Set(activeLayers.map((layer) => layer.asset))) {
      signal.throwIfAborted();
      const asset = await media.resource(db, actor, key, workspace.id);
      requireValue(
        asset.workspace_id === workspace.id,
        404,
        "内容不存在或无权访问",
      );
      requireValue(
        String(asset.mime).startsWith("image/"),
        400,
        "请选择图片素材",
      );
      const expected = Number(asset.size);
      requireValue(
        Number.isSafeInteger(expected) &&
          expected > 0 &&
          sourceBytes + expected <= maxBytes,
        413,
        "图层源文件大小超出限制或为空",
      );

      const chunks: Buffer[] = [];
      let actual = 0;
      for await (const part of await storage.stream(
        asset.object_key,
        undefined,
        undefined,
        signal,
      )) {
        const chunk = Buffer.from(part as Uint8Array);
        actual += chunk.length;
        requireValue(actual <= expected, 422, "源图片大小与素材记录不符");
        chunks.push(chunk);
      }
      requireValue(actual === expected, 422, "源图片大小与素材记录不符");
      const raster = await decodeRaster(
        Buffer.concat(chunks, actual),
        referenceImagePixelLimit * 2 - pixels,
        signal,
      );
      sourceBytes += actual;
      pixels += raster.width * raster.height;
      pngBytes += raster.png.length;
      requireValue(pngBytes <= maxBytes, 413, "图层图片大小超出限制");
      rasters.set(key, {
        ...raster,
        index: rasters.size,
        objectKey: asset.object_key,
      });
    }

    const sources = [...rasters.values()].map(
      ({ index, width, height, png }) =>
        `<image id="source${index}" width="${width}" height="${height}" xlink:href="data:image/png;base64,${png.toString("base64")}"/>`,
    );
    const elements = activeLayers.map((layer) => {
      const raster = rasters.get(layer.asset)!;
      return (
        paintLayer(layer, raster, raster.index, width, height) +
        (layer.caption ? paintCaption(layer.caption, width, height) : "")
      );
    });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}"><defs>${sources.join("")}</defs>${elements.join("")}</svg>`;
    const image = await sharp(Buffer.from(svg), {
      limitInputPixels: referenceImagePixelLimit,
    })
      .timeout({ seconds: 15 })
      .png()
      .toBuffer();
    signal.throwIfAborted();
    const current = await identity.activeWorkspace(db, actor, selected);
    requireValue(current?.id === workspace.id, 404, "内容不存在或无权访问");
    for (const [key, raster] of rasters) {
      const asset = await media.resource(db, actor, key, workspace.id);
      requireValue(
        asset.workspace_id === workspace.id &&
          asset.object_key === raster.objectKey,
        404,
        "内容不存在或无权访问",
      );
      signal.throwIfAborted();
    }
    requireValue(
      image.length > 0 && image.length <= maxBytes,
      413,
      "合成图片大小超出限制",
    );
    return image;
  } finally {
    rendering = false;
  }
}
