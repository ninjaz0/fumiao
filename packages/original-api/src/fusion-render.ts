import { readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { referenceImagePixelLimit } from "@fumiao/image-import/limits.js";
import type { Actor } from "@fumiao/platform/platform.js";
import { DomainError, requireValue } from "@fumiao/platform/security.js";
import { validWorkbench } from "@fumiao/web-compat/canvas-workbench.js";
import type * as Fusion from "@fumiao/web-compat/fusion-render.js";
import { build } from "esbuild";
import sharp from "sharp";
import { z } from "zod";
import { OriginalIdentity } from "./identity.js";
import { withStudioMediaBrowser } from "./media-browser.js";
import type { OriginalMedia } from "./media.js";

const schema = z.strictObject({
  workbench: z.unknown(),
  layer: z
    .string()
    .regex(/^[\w-]{1,80}$/)
    .optional(),
});
const origin = "https://fusion.fumiao.invalid";
const maxSourceBytes = 128 << 20;
const maxOutputBytes = 256 << 20;
const rasterFormats = new Set(["png", "jpeg", "webp", "gif", "heif", "avif"]);
const pngMarker = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
let bundle: Promise<string> | undefined;

function fusionScript() {
  bundle ??= build({
    entryPoints: [
      createRequire(import.meta.url).resolve(
        "@fumiao/web-compat/fusion-render.js",
      ),
    ],
    globalName: "studioFusion",
    format: "iife",
    platform: "browser",
    bundle: true,
    write: false,
  })
    .then((result) => result.outputFiles[0].text)
    .catch((error: unknown) => {
      bundle = undefined;
      throw error;
    });
  return bundle;
}

export async function renderWorkspaceFusion(
  media: OriginalMedia,
  actor: Actor,
  selected: string | undefined,
  body: unknown,
  signal: AbortSignal,
): Promise<Buffer> {
  const parsed = schema.safeParse(body);
  requireValue(parsed.success, 400, "融合画布导出参数无效");
  const { workbench, layer } = parsed.data;
  requireValue(
    validWorkbench(workbench, "image") && workbench.kind === "layers",
    400,
    "融合画布工作台无效",
  );
  const items = workbench.items ?? [];
  const item = items.find(({ id }) => id === layer);
  requireValue(layer === undefined || item, 404, "图层不存在");
  const ids = new Set(
    item
      ? [item.media]
      : items.filter(({ hidden }) => !hidden).map(({ media }) => media),
  );
  const recipe = {
    kind: workbench.kind,
    items,
    fusion: workbench.fusion,
    ratio: workbench.ratio,
  };
  const { db, storage } = media.p;
  const identity = new OriginalIdentity(media.p);
  const workspace = await identity.activeWorkspace(db, actor, selected);
  requireValue(workspace, 403, "无法访问这个工作区");
  const deadline = AbortSignal.timeout(45_000);
  const request = AbortSignal.any([signal, deadline]);
  try {
    return await withStudioMediaBrowser(request, async (context) => {
      const sources = new Map<
        string,
        { objectKey: string; bytes: Buffer; mime: string }
      >();
      let aggregateBytes = 0;
      let aggregatePixels = 0;
      for (const id of ids) {
        const asset = await media.resource(db, actor, id, workspace.id);
        requireValue(
          asset.workspace_id === workspace.id,
          404,
          "内容不存在或无权访问",
        );
        requireValue(
          String(asset.mime).startsWith("image/"),
          400,
          "融合图层需要图片素材",
        );
        const expected = Number(asset.size);
        requireValue(
          Number.isSafeInteger(expected) &&
            expected > 0 &&
            aggregateBytes + expected <= maxSourceBytes,
          413,
          "融合图层素材总大小超出限制",
        );
        const chunks: Buffer[] = [];
        let length = 0;
        for await (const part of await storage.stream(
          asset.object_key,
          undefined,
          undefined,
          request,
        )) {
          const bytes = Buffer.from(part as Uint8Array);
          length += bytes.length;
          requireValue(length <= expected, 422, "图片大小与素材记录不符");
          chunks.push(bytes);
        }
        requireValue(length === expected, 422, "图片大小与素材记录不符");
        const bytes = Buffer.concat(chunks, length);
        const image = sharp(bytes, {
          limitInputPixels: referenceImagePixelLimit,
        });
        const { format, width, height } = await image.metadata().catch(() => {
          request.throwIfAborted();
          throw new DomainError(422, "无法读取融合图层图片");
        });
        requireValue(rasterFormats.has(format), 422, "融合图层图片格式无效");
        aggregatePixels += width * height;
        requireValue(
          aggregatePixels <= referenceImagePixelLimit * 2,
          413,
          "融合图层总像素超出限制",
        );
        aggregateBytes += length;
        request.throwIfAborted();
        sources.set(id, {
          objectKey: asset.object_key,
          bytes,
          mime:
            format === "heif" && asset.mime === "image/avif"
              ? "image/avif"
              : `image/${format}`,
        });
      }

      const page = await context.newPage();
      await page.route(`${origin}/**`, (route) => {
        const url = new URL(route.request().url());
        if (route.request().method() !== "GET" || url.search || url.hash)
          return route.abort();
        if (url.pathname === "/") {
          return route.fulfill({
            contentType: "text/html; charset=utf-8",
            body: "<!doctype html><html><body></body></html>",
          });
        }
        const source = url.pathname.startsWith("/media/")
          ? sources.get(url.pathname.slice("/media/".length))
          : undefined;
        return source
          ? route.fulfill({ contentType: source.mime, body: source.bytes })
          : route.abort();
      });
      await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
      await page.addScriptTag({ content: await fusionScript() });
      const download = page.waitForEvent("download", { timeout: 0 });
      const [file] = await Promise.all([
        download,
        page.evaluate(
          async ({ recipe, layer }) => {
            const { studioFusion } = globalThis as typeof globalThis & {
              studioFusion: typeof Fusion;
            };
            const asset =
              layer === undefined
                ? await studioFusion.renderFusionFile(recipe)
                : await studioFusion.renderLayerFile(recipe, layer);
            const a = document.createElement("a");
            a.href = URL.createObjectURL(asset);
            a.download = "fusion.png";
            a.click();
          },
          { recipe, layer },
        ),
      ]);
      const path = await file.path();
      requireValue(path, 500, "融合图层编码失败");
      const { size } = await stat(path);
      requireValue(
        size > 0 && size <= maxOutputBytes,
        413,
        "融合图片大小超出限制",
      );
      const current = await identity.activeWorkspace(db, actor, selected);
      requireValue(current?.id === workspace.id, 404, "内容不存在或无权访问");
      for (const [id, source] of sources) {
        const verified = await media.resource(db, actor, id, workspace.id);
        requireValue(
          verified.workspace_id === workspace.id &&
            verified.object_key === source.objectKey,
          404,
          "内容不存在或无权访问",
        );
      }
      request.throwIfAborted();
      const png = await readFile(path, { signal: request });
      requireValue(
        png.subarray(0, pngMarker.length).equals(pngMarker),
        500,
        "融合图层编码失败",
      );
      return png;
    });
  } catch (error) {
    signal.throwIfAborted();
    if (deadline.aborted)
      throw new DomainError(504, "融合画布导出超时，请重试");
    if (error instanceof DomainError) throw error;
    throw new DomainError(422, "无法导出融合画布，请检查图层尺寸和图片素材");
  }
}
