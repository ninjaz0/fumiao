import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  referenceImageByteLimit,
  referenceImagePixelLimit,
} from "@fumiao/image-import/limits.js";
import type { Actor } from "@fumiao/platform/platform.js";
import { DomainError, requireValue } from "@fumiao/platform/security.js";
import type * as Vision from "@mediapipe/tasks-vision";
import type { BrowserContext } from "@playwright/test";
import sharp from "sharp";
import { z } from "zod";
import { OriginalIdentity } from "./identity.js";
import { withStudioMediaBrowser } from "./media-browser.js";
import type { OriginalMedia } from "./media.js";

const coordinate = z.number().min(0).max(1);
const stroke = z.strictObject({
  mode: z.enum(["paint", "erase"]),
  radius: z.number().min(1).max(24),
  points: z
    .array(z.tuple([coordinate, coordinate]))
    .min(1)
    .max(512),
});
const cutout = z
  .strictObject({
    x: coordinate.optional(),
    y: coordinate.optional(),
    matte: z
      .string()
      .regex(/^[0-9a-f]{32}$/)
      .optional(),
    output: z.enum(["subject", "background", "mask"]).default("subject"),
    strokes: z.array(stroke).max(64).default([]),
  })
  .refine(({ x, y, matte, strokes }) => {
    const point = x !== undefined && y !== undefined && matte === undefined;
    return (
      (point ||
        (x === undefined &&
          y === undefined &&
          (matte !== undefined || strokes.length > 0))) &&
      strokes.reduce((total, brush) => total + brush.points.length, 0) <= 2048
    );
  });
const formats = new Set(["jpeg", "png", "webp", "gif", "heif", "avif"]);
const require = createRequire(import.meta.url);
const model = fileURLToPath(
  new URL(
    "../../../apps/web/public/canvas-vision/magic-touch-v1.tflite",
    import.meta.url,
  ),
);
const origin = "https://studio-cutout.invalid";

async function renderMask(
  context: BrowserContext,
  png: Buffer,
  matte: Buffer | undefined,
  { x, y, strokes }: z.output<typeof cutout>,
) {
  const kit = dirname(require.resolve("@mediapipe/tasks-vision"));
  const files = new Map([
    [
      "/vision.mjs",
      { path: join(kit, "vision_bundle.mjs"), contentType: "text/javascript" },
    ],
    [
      "/magic-touch.tflite",
      { path: model, contentType: "application/octet-stream" },
    ],
    ...["vision_wasm_internal", "vision_wasm_nosimd_internal"].flatMap((name) =>
      ["js", "wasm"].map((ext) => {
        const filename = `${name}.${ext}`;
        return [
          `/wasm/${filename}`,
          {
            path: join(kit, "wasm", filename),
            contentType: ext === "js" ? "text/javascript" : "application/wasm",
          },
        ] as const;
      }),
    ),
  ]);
  const page = await context.newPage();
  await page.route(`${origin}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() !== "GET" || url.search || url.hash)
      return route.abort();
    if (url.pathname === "/") {
      return route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><html><body></body></html>",
        headers: {
          "Content-Security-Policy":
            "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; img-src 'self'",
        },
      });
    }
    if (url.pathname === "/source.png")
      return route.fulfill({ body: png, contentType: "image/png" });
    if (url.pathname === "/matte.png" && matte)
      return route.fulfill({ body: matte, contentType: "image/png" });
    const file = files.get(url.pathname);
    return file ? route.fulfill(file) : route.abort();
  });
  await page.goto(origin, { timeout: 10_000 });
  return page.evaluate(
    async ({ moduleUrl, x, y, strokes, hasMatte }) => {
      const image = new Image();
      image.src = "/source.png";
      await image.decode();
      const input = document.createElement("canvas");
      input.width = image.naturalWidth;
      input.height = image.naturalHeight;
      input.getContext("2d")!.drawImage(image, 0, 0);
      const fitted = document.createElement("canvas");
      fitted.width = input.width;
      fitted.height = input.height;
      const maskContext = fitted.getContext("2d")!;
      if (hasMatte) {
        const seed = new Image();
        seed.src = "/matte.png";
        await seed.decode();
        maskContext.drawImage(seed, 0, 0, fitted.width, fitted.height);
        const pixels = maskContext.getImageData(
          0,
          0,
          fitted.width,
          fitted.height,
        );
        for (let i = 0; i < pixels.data.length; i += 4) {
          const luminance =
            pixels.data[i] * 0.2126 +
            pixels.data[i + 1] * 0.7152 +
            pixels.data[i + 2] * 0.0722;
          pixels.data[i + 3] = Math.round(
            (luminance * pixels.data[i + 3]) / 255,
          );
        }
        maskContext.putImageData(pixels, 0, 0);
      }
      if (x !== undefined && y !== undefined) {
        const { FilesetResolver, InteractiveSegmenter } = (await import(
          moduleUrl
        )) as typeof Vision;
        const fileset = await FilesetResolver.forVisionTasks("/wasm");
        const segmenter = await InteractiveSegmenter.createFromOptions(
          fileset,
          {
            baseOptions: {
              modelAssetPath: "/magic-touch.tflite",
              delegate: "CPU",
            },
            outputConfidenceMasks: true,
            outputCategoryMask: false,
          },
        );
        try {
          const result = segmenter.segment(input, { keypoint: { x, y } });
          try {
            const mask = result.confidenceMasks?.[0];
            if (!mask) return null;
            const sample = document.createElement("canvas");
            sample.width = mask.width;
            sample.height = mask.height;
            const ctx = sample.getContext("2d")!;
            const pixels = ctx.createImageData(mask.width, mask.height);
            const confidence = mask.getAsFloat32Array();
            for (let i = 0; i < confidence.length; i++) {
              pixels.data[i * 4 + 3] = Math.round(
                255 * Math.max(0, Math.min(1, (confidence[i] - 0.2) / 0.6)),
              );
            }
            ctx.putImageData(pixels, 0, 0);
            maskContext.drawImage(sample, 0, 0, fitted.width, fitted.height);
          } finally {
            result.close();
          }
        } finally {
          segmenter.close();
        }
      }
      for (const { mode, radius, points } of strokes) {
        const brush = Math.max(
          1,
          (Math.min(fitted.width, fitted.height) * radius) / 100,
        );
        maskContext.globalCompositeOperation =
          mode === "erase" ? "destination-out" : "source-over";
        maskContext.lineWidth = 2 * brush;
        maskContext.lineCap = "round";
        let last = points[0];
        for (const point of points) {
          const px = point[0] * fitted.width;
          const py = point[1] * fitted.height;
          maskContext.beginPath();
          maskContext.moveTo(last[0] * fitted.width, last[1] * fitted.height);
          maskContext.lineTo(px, py);
          maskContext.stroke();
          maskContext.beginPath();
          maskContext.arc(px, py, brush, 0, 2 * Math.PI);
          maskContext.fill();
          last = point;
        }
      }
      const pixels = maskContext.getImageData(
        0,
        0,
        fitted.width,
        fitted.height,
      );
      let found = false;
      for (let i = 0; i < pixels.data.length; i += 4) {
        const gray = pixels.data[i + 3];
        pixels.data.set([gray, gray, gray, 255], i);
        if (gray) found = true;
      }
      if (!found) return null;
      maskContext.putImageData(pixels, 0, 0);
      return fitted.toDataURL("image/png").split(",")[1];
    },
    {
      moduleUrl: `${origin}/vision.mjs`,
      x,
      y,
      strokes,
      hasMatte: Boolean(matte),
    },
  );
}

async function loadCutoutRaster(
  media: OriginalMedia,
  source: Awaited<ReturnType<OriginalMedia["resource"]>>,
  signal: AbortSignal,
) {
  requireValue(String(source.mime).startsWith("image/"), 422, "请选择图片素材");
  const size = Number(source.size);
  requireValue(
    Number.isSafeInteger(size) && size > 0 && size <= referenceImageByteLimit,
    413,
    "抠图原图最多 16 MB",
  );
  const stream = await media.p.storage.stream(
    source.object_key,
    undefined,
    undefined,
    signal,
  );
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const value of stream) {
    const part = Buffer.from(value as Uint8Array);
    bytes += part.length;
    requireValue(bytes <= size, 422, "原图大小与素材记录不符");
    chunks.push(part);
  }
  requireValue(bytes === size, 422, "原图大小与素材记录不符");
  const image = sharp(Buffer.concat(chunks, bytes), {
    limitInputPixels: referenceImagePixelLimit,
  }).timeout({ seconds: 8 });
  const metadata = await image.metadata().catch(() => {
    throw new DomainError(422, "无法读取抠图原图");
  });
  const { width, height } = metadata.autoOrient;
  requireValue(
    formats.has(metadata.format) &&
      width > 0 &&
      height > 0 &&
      width * height <= referenceImagePixelLimit,
    422,
    "抠图原图格式或尺寸无效",
  );
  const preview = await image
    .clone()
    .autoOrient()
    .resize({
      width: 960,
      height: 960,
      fit: "inside",
      withoutEnlargement: true,
    })
    .png()
    .toBuffer();
  signal.throwIfAborted();
  return { image, width, height, preview };
}

export async function renderWorkspaceCutout(
  media: OriginalMedia,
  actor: Actor,
  selected: string | undefined,
  assetKey: string,
  body: unknown,
  signal: AbortSignal,
): Promise<Buffer> {
  const parsed = cutout.safeParse(body);
  requireValue(parsed.success, 400, "请提供有效的主体坐标、蒙版素材或笔刷轨迹");
  const { output, matte } = parsed.data;
  const { db } = media.p;
  const identity = new OriginalIdentity(media.p);
  const workspace = await identity.activeWorkspace(db, actor, selected);
  const source = await media.resource(db, actor, assetKey, workspace.id);
  requireValue(
    source.workspace_id === workspace.id,
    404,
    "内容不存在或无权访问",
  );
  const seed = matte && (await media.resource(db, actor, matte, workspace.id));
  if (seed)
    requireValue(
      seed.workspace_id === workspace.id,
      404,
      "内容不存在或无权访问",
    );

  const deadline = AbortSignal.timeout(45_000);
  const request = AbortSignal.any([signal, deadline]);
  try {
    return await withStudioMediaBrowser(request, async (context) => {
      const { image, width, height, preview } = await loadCutoutRaster(
        media,
        source,
        request,
      );
      const seedPreview = seed
        ? (await loadCutoutRaster(media, seed, request)).preview
        : undefined;
      const fitted = await renderMask(
        context,
        preview,
        seedPreview,
        parsed.data,
      );
      requireValue(fitted, 422, "主体识别未返回选区");
      const mask = sharp(Buffer.from(fitted, "base64"), {
        limitInputPixels: 960 ** 2,
      })
        .resize(width, height, { fit: "fill", kernel: "linear" })
        .extractChannel(0);
      let rendered: Buffer;
      if (output === "mask") {
        rendered = await mask.png().toBuffer();
      } else {
        const alpha = await mask.raw().toBuffer();
        const rgba = await image
          .autoOrient()
          .toColourspace("srgb")
          .ensureAlpha()
          .raw()
          .toBuffer();
        for (let i = 0; i < alpha.length; i++) {
          const value = output === "background" ? 255 - alpha[i] : alpha[i];
          rgba[4 * i + 3] = Math.round((rgba[4 * i + 3] * value) / 255);
        }
        rendered = await sharp(rgba, { raw: { width, height, channels: 4 } })
          .png()
          .toBuffer();
      }
      request.throwIfAborted();
      const current = await identity.activeWorkspace(db, actor, selected);
      requireValue(current.id === workspace.id, 404, "内容不存在或无权访问");
      const verified = await media.resource(db, actor, assetKey, workspace.id);
      requireValue(
        verified.workspace_id === workspace.id &&
          verified.object_key === source.object_key,
        404,
        "内容不存在或无权访问",
      );
      if (matte && seed) {
        const verifiedSeed = await media.resource(
          db,
          actor,
          matte,
          workspace.id,
        );
        requireValue(
          verifiedSeed.workspace_id === workspace.id &&
            verifiedSeed.object_key === seed.object_key,
          404,
          "内容不存在或无权访问",
        );
      }
      return rendered;
    });
  } catch (error) {
    signal.throwIfAborted();
    if (deadline.aborted) throw new DomainError(504, "主体识别超时，请重试");
    if (error instanceof DomainError) throw error;
    throw new DomainError(500, "主体识别失败，请重试");
  }
}
