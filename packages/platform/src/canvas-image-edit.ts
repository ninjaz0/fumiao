import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setImmediate } from "node:timers/promises";
import sharp, { type Sharp } from "sharp";
import { z } from "zod";
import { referenceImagePixelLimit } from "@fumiao/image-import/limits.js";
import {
  colorControls,
  colorPresets,
  decodePresetCharts,
  defaultGrade,
  gradePixels,
  parseCube,
  referenceLook,
  sampleColors,
  type ColorGrade,
} from "@fumiao/plugin-sdk/canvas-color-grade.js";
import {
  canvasAttentionCrop,
  canvasAttentionSize,
  canvasCropAttention,
  validCanvasImageSize,
} from "@fumiao/plugin-sdk/canvas-image-size.js";
import { DomainError, requireValue } from "./security.js";
import type { Storage } from "./storage.js";

const gradeSchema = z.strictObject({
  manual: z
    .partialRecord(
      z.enum(colorControls.map(([key]) => key)),
      z.int().min(-100).max(100),
    )
    .default({}),
  lut: z
    .strictObject({
      cube: z.string().min(1),
      strength: z.int().min(0).max(100).default(defaultGrade.lutStrength),
    })
    .optional(),
  preset: z
    .strictObject({
      index: z
        .int()
        .min(1)
        .max(colorPresets.length - 1),
      strength: z.int().min(0).max(100).default(defaultGrade.presetStrength),
    })
    .optional(),
  reference: z
    .strictObject({
      asset: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
      strength: z.int().min(0).max(100).default(defaultGrade.matchStrength),
    })
    .optional(),
});
const cropSchema = z.strictObject({
  x: z.int().nonnegative(),
  y: z.int().nonnegative(),
  width: z.int().positive(),
  height: z.int().positive(),
});
const outputDimensions = {
  width: z.int().positive().max(8192),
  height: z.int().positive().max(8192),
};
const withinPixelLimit = ({
  width,
  height,
}: {
  width: number;
  height: number;
}) => width * height <= referenceImagePixelLimit;
const resizeSchema = z
  .strictObject({
    ...outputDimensions,
    fit: z.enum(["attention", "contain", "fill"]).default("attention"),
  })
  .refine(withinPixelLimit)
  .refine((size) => size.fit !== "attention" || validCanvasImageSize(size));
const canvasSchema = z
  .strictObject({
    ...outputDimensions,
    x: z.int().nonnegative().optional(),
    y: z.int().nonnegative().optional(),
  })
  .refine(withinPixelLimit);
const normalized = z.number().min(0).max(1);
const strokeSchema = z.strictObject({
  color: z.string().regex(/^#[\da-fA-F]{6}$/),
  weight: z.number().positive().max(0.1),
  path: z
    .array(z.strictObject({ x: normalized, y: normalized }))
    .min(1)
    .max(1024),
});
const imageEditSchema = z.strictObject({
  rotation: z
    .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
    .default(0),
  flipHorizontal: z.boolean().default(false),
  flipVertical: z.boolean().default(false),
  crop: cropSchema.optional(),
  grade: gradeSchema.optional(),
  resize: resizeSchema.optional(),
  canvas: canvasSchema.optional(),
  strokes: z
    .array(strokeSchema)
    .max(128)
    .refine(
      (strokes) =>
        strokes.reduce((points, stroke) => points + stroke.path.length, 0) <=
        8192,
    )
    .default([]),
});

const rasterFormats = new Set(["png", "jpeg", "webp", "gif", "heif", "avif"]);
// Match the generated canvas PNG allowance for encoded RGBA and framing.
const maxBytes = referenceImagePixelLimit * 4 + (1 << 20);
const maxLutBytes = 2 << 20;
let processing = false;

type ImageEditAsset = { object_key: string; size: number };

export function parseCanvasImageEdit(body: unknown) {
  const parsed = imageEditSchema.safeParse(body);
  requireValue(parsed.success, 400, "图片编辑参数无效");
  return parsed.data;
}

async function stageImage(
  storage: Storage,
  asset: ImageEditAsset,
  path: string,
  signal: AbortSignal,
) {
  requireValue(
    Number.isSafeInteger(asset.size) &&
      asset.size > 0 &&
      asset.size <= maxBytes,
    413,
    "图片素材超过容量限制或为空",
  );
  let bytes = 0;
  await pipeline(
    await storage.stream(asset.object_key, undefined, undefined, signal),
    new Transform({
      transform(chunk, _, done) {
        bytes += chunk.length;
        done(
          bytes > asset.size
            ? new DomainError(422, "图片大小与素材记录不符")
            : null,
          chunk,
        );
      },
    }),
    createWriteStream(path, { mode: 0o600 }),
    { signal },
  );
  requireValue(bytes === asset.size, 422, "图片大小与素材记录不符");
}

function raster(path: string) {
  return sharp(path, {
    limitInputPixels: referenceImagePixelLimit,
    failOn: "warning",
  });
}

async function rasterMetadata(image: Sharp, signal: AbortSignal) {
  const metadata = await image.metadata().catch(() => {
    signal.throwIfAborted();
    throw new DomainError(400, "图片素材格式无效或超出像素限制");
  });
  requireValue(
    rasterFormats.has(metadata.format),
    400,
    "请选择受支持的栅格图片格式",
  );
  return metadata;
}

function rgbaView(bytes: Buffer) {
  return new Uint8ClampedArray(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  );
}

async function thumbnailColors(path: string, signal: AbortSignal) {
  const image = raster(path);
  await rasterMetadata(image, signal);
  signal.throwIfAborted();
  try {
    const bytes = await image
      .autoOrient()
      .resize({
        width: 180,
        height: 180,
        fit: "inside",
        withoutEnlargement: true,
      })
      .toColourspace("srgb")
      .ensureAlpha()
      .raw()
      .timeout({ seconds: 30 })
      .toBuffer();
    signal.throwIfAborted();
    return sampleColors(rgbaView(bytes));
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error && /timeout/i.test(error.message))
      throw new DomainError(504, "提取图片色彩超时，请稍后重试");
    throw new DomainError(400, "无法提取图片色彩，请选择可见的栅格图片");
  }
}

async function colorGrade(
  request: z.infer<typeof gradeSchema>,
  sources: { input: string; presetChart?: string; reference?: string },
  signal: AbortSignal,
): Promise<ColorGrade> {
  const { lut, manual, preset, reference } = request;
  let look: ColorGrade["lut"];
  if (lut) {
    requireValue(
      Buffer.byteLength(lut.cube) <= maxLutBytes,
      413,
      "LUT 文件超过 2 MiB 限制",
    );
    try {
      look = parseCube(lut.cube);
    } catch (error) {
      throw new DomainError(
        400,
        error instanceof Error ? error.message : "LUT 文件无效",
      );
    }
  }
  let filter: ColorGrade["filter"], match: ColorGrade["match"];
  if (preset) {
    requireValue(sources.presetChart, 503, "内置调色滤镜暂不可用");
    try {
      const chart = await sharp(sources.presetChart, {
        limitInputPixels: 100_000,
      })
        .toColourspace("srgb")
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      filter = decodePresetCharts(
        rgbaView(chart.data),
        chart.info.width,
        chart.info.height,
      )[preset.index - 1];
    } catch {
      signal.throwIfAborted();
      throw new DomainError(503, "内置调色滤镜暂不可用");
    }
  }
  if (reference) {
    requireValue(sources.reference, 404, "参考图不存在或无权访问");
    const sourceColors = await thumbnailColors(sources.input, signal);
    const referenceColors = await thumbnailColors(sources.reference, signal);
    match = referenceLook(sourceColors, referenceColors);
  }
  return {
    ...defaultGrade,
    manual: { ...defaultGrade.manual, ...manual },
    preset: preset?.index ?? defaultGrade.preset,
    presetStrength: preset?.strength ?? defaultGrade.presetStrength,
    filter,
    match,
    matchStrength: reference?.strength ?? defaultGrade.matchStrength,
    lut: look,
    lutStrength: lut?.strength ?? defaultGrade.lutStrength,
  };
}

async function gradedImage(
  image: Sharp,
  grade: ColorGrade,
  signal: AbortSignal,
) {
  const { data, info } = await image
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .timeout({ seconds: 30 })
    .toBuffer({ resolveWithObject: true });
  const rgba = rgbaView(data);
  const chunk = 400_000 * 4;
  for (let offset = 0; offset < rgba.length; offset += chunk) {
    signal.throwIfAborted();
    const pixels = rgba.subarray(offset, offset + chunk);
    pixels.set(gradePixels(pixels, grade));
    if (offset + chunk < rgba.length) await setImmediate(undefined, { signal });
  }
  return sharp(data, {
    raw: { width: info.width, height: info.height, channels: 4 },
    limitInputPixels: referenceImagePixelLimit,
  });
}

function strokeOverlay(
  strokes: z.infer<typeof strokeSchema>[],
  width: number,
  height: number,
) {
  const shapes = strokes.map(({ color, weight, path }) => {
    const line = Math.max(1, Math.min(width, height) * weight);
    if (path.length === 1) {
      const [{ x, y }] = path;
      return `<circle cx="${x * width}" cy="${y * height}" r="${line / 2}" fill="${color}"/>`;
    }
    const points = path
      .map(({ x, y }) => `${x * width},${y * height}`)
      .join(" ");
    return `<polyline points="${points}" fill="none" stroke="${color}" stroke-width="${line}" stroke-linecap="round" stroke-linejoin="round"/>`;
  });
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes.join("")}</svg>`,
  );
}

async function renderImageLayout(
  image: Sharp,
  { resize, canvas, strokes }: ReturnType<typeof parseCanvasImageEdit>,
  signal: AbortSignal,
) {
  const { data, info } = await image
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .timeout({ seconds: 30 })
    .toBuffer({ resolveWithObject: true });
  signal.throwIfAborted();
  let { width, height } = info;
  const output = sharp(data, { raw: { width, height, channels: 4 } });
  if (resize) {
    const { fit } = resize;
    if (
      fit === "attention" &&
      width * resize.height !== height * resize.width
    ) {
      const sample = await output
        .clone()
        .resize(canvasAttentionSize, canvasAttentionSize, { fit: "fill" })
        .raw()
        .timeout({ seconds: 30 })
        .toBuffer();
      signal.throwIfAborted();
      const crop = canvasAttentionCrop(
        { width, height },
        resize,
        canvasCropAttention(sample),
      );
      const croppedWidth = Math.max(1, Math.round(crop.width));
      const croppedHeight = Math.max(1, Math.round(crop.height));
      output.extract({
        left: Math.max(0, Math.min(width - croppedWidth, Math.round(crop.x))),
        top: Math.max(0, Math.min(height - croppedHeight, Math.round(crop.y))),
        width: croppedWidth,
        height: croppedHeight,
      });
    }
    output.resize(resize.width, resize.height, {
      fit: fit === "contain" ? "contain" : "fill",
      background: "transparent",
    });
    ({ width, height } = resize);
  }
  if (canvas) {
    const availableX = canvas.width - width,
      availableY = canvas.height - height;
    const x = canvas.x ?? Math.floor(availableX / 2);
    const y = canvas.y ?? Math.floor(availableY / 2);
    requireValue(
      x >= 0 && y >= 0 && x <= availableX && y <= availableY,
      400,
      "原图位置超出扩展后的画布",
    );
    if (availableX || availableY) {
      output.extend({
        left: x,
        right: availableX - x,
        top: y,
        bottom: availableY - y,
        background: "transparent",
      });
    }
    ({ width, height } = canvas);
  }
  if (strokes.length)
    output.composite([
      { input: strokeOverlay(strokes, width, height), left: 0, top: 0 },
    ]);
  return output;
}

export async function renderCanvasImage(
  storage: Storage,
  asset: ImageEditAsset,
  request: ReturnType<typeof parseCanvasImageEdit>,
  signal: AbortSignal,
  deliver: (path: string, mime: string, size: number) => Promise<void>,
  resources: { presetChart?: string; reference?: ImageEditAsset },
) {
  requireValue(!processing, 429, "已有图片正在处理，请稍后重试");
  const { rotation, flipHorizontal, flipVertical, crop, grade } = request;
  processing = true;
  let reserved = true;
  let directory: string | undefined;
  try {
    signal.throwIfAborted();
    directory = await mkdtemp(join(tmpdir(), "fumiao-image-edit-"));
    const input = join(directory, "source"),
      output = join(directory, "result.png");
    await stageImage(storage, asset, input, signal);
    let reference: string | undefined;
    if (resources.reference) {
      reference = join(directory, "reference");
      await stageImage(storage, resources.reference, reference, signal);
    }
    const image = raster(input);
    const metadata = await rasterMetadata(image, signal);
    const grading =
      grade &&
      (await colorGrade(
        grade,
        { input, reference, presetChart: resources.presetChart },
        signal,
      ));
    const { width, height } = metadata.autoOrient;
    const sideways = rotation === 90 || rotation === 270;
    const frame = sideways
      ? { width: height, height: width }
      : { width, height };
    // libvips applies flips before the explicit rotation; a quarter turn swaps their axes.
    image
      .autoOrient()
      .rotate(rotation)
      .flip(sideways ? flipHorizontal : flipVertical)
      .flop(sideways ? flipVertical : flipHorizontal);
    if (crop) {
      requireValue(
        crop.x <= frame.width - crop.width &&
          crop.y <= frame.height - crop.height,
        400,
        "裁剪区域超出画面",
      );
      image.extract({
        left: crop.x,
        top: crop.y,
        width: crop.width,
        height: crop.height,
      });
    }
    signal.throwIfAborted();
    let result;
    try {
      let rendered = grading
        ? await gradedImage(image, grading, signal)
        : image;
      if (request.resize || request.canvas || request.strokes.length) {
        rendered = await renderImageLayout(rendered, request, signal);
      }
      result = await rendered.png().timeout({ seconds: 30 }).toFile(output);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Error && /timeout/i.test(error.message))
        throw new DomainError(504, "图片处理超时，请稍后重试");
      if (error instanceof Error && "code" in error) throw error;
      throw new DomainError(400, "无法解码源图片");
    }
    signal.throwIfAborted();
    requireValue(
      result.size > 0 && result.size <= maxBytes,
      413,
      "图片输出超过容量限制或为空",
    );
    processing = false;
    reserved = false;
    await deliver(output, "image/png", result.size);
  } finally {
    if (reserved) processing = false;
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}
