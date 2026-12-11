import { createRequire } from "node:module";
import {
  referenceImageByteLimit,
  referenceImagePixelLimit,
} from "@fumiao/image-import/limits.js";
import type { Actor } from "@fumiao/platform/platform.js";
import { DomainError, requireValue } from "@fumiao/platform/security.js";
import {
  stageRatios,
  validWorkbench,
  type Stage,
} from "@fumiao/web-compat/canvas-workbench.js";
import type { createStageView } from "@fumiao/web-compat/stage-renderer.js";
import { build } from "esbuild";
import sharp from "sharp";
import { z } from "zod";
import { OriginalIdentity } from "./identity.js";
import { withStudioMediaBrowser } from "./media-browser.js";
import type { OriginalMedia } from "./media.js";

const photo = z.strictObject({
  scene: z.unknown(),
  ratio: z.enum(stageRatios).optional(),
  camera: z
    .string()
    .regex(/^[\w-]{1,80}$/)
    .optional(),
});
const origin = "https://director.fumiao.invalid";
const rasterFormats = new Set(["png", "jpeg", "webp", "gif", "heif", "avif"]);
const pngMarker = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
let renderer: Promise<string> | undefined;

function stageScript() {
  renderer ??= build({
    entryPoints: [
      createRequire(import.meta.url).resolve(
        "@fumiao/web-compat/stage-renderer.js",
      ),
    ],
    globalName: "studioStage",
    format: "iife",
    platform: "browser",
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

async function panoramaPng(
  media: OriginalMedia,
  objectKey: string,
  size: number,
  signal: AbortSignal,
) {
  requireValue(
    Number.isSafeInteger(size) && size > 0 && size <= referenceImageByteLimit,
    413,
    "全景背景超出容量限制",
  );
  const stream = await media.p.storage.stream(
    objectKey,
    undefined,
    undefined,
    signal,
  );
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const value of stream) {
    const chunk = Buffer.from(value as Uint8Array);
    bytes += chunk.byteLength;
    requireValue(bytes <= size, 422, "全景背景大小与素材记录不符");
    chunks.push(chunk);
  }
  requireValue(bytes === size, 422, "全景背景大小与素材记录不符");
  try {
    const raster = sharp(Buffer.concat(chunks, size), {
      limitInputPixels: referenceImagePixelLimit,
    }).timeout({ seconds: 10 });
    const { format } = await raster.metadata();
    requireValue(rasterFormats.has(format), 422, "全景背景格式无效");
    signal.throwIfAborted();
    return await raster.autoOrient().png().toBuffer();
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DomainError) throw error;
    throw new DomainError(422, "无法读取全景背景");
  }
}

export async function renderWorkspaceStageStill(
  media: OriginalMedia,
  actor: Actor,
  selected: string | undefined,
  body: unknown,
  signal: AbortSignal,
): Promise<Buffer> {
  const parsed = photo.safeParse(body);
  requireValue(parsed.success, 400, "导演台取景参数无效");
  const workbench = { kind: "director", scene: parsed.data.scene };
  requireValue(
    validWorkbench(workbench, "image") && workbench.scene,
    400,
    "导演台场景无效",
  );
  const stage: Stage = workbench.scene;
  const camera =
    parsed.data.camera === undefined
      ? undefined
      : stage.cameras?.find(({ id }) => id === parsed.data.camera);
  requireValue(
    parsed.data.camera === undefined || camera,
    404,
    "导演台机位不存在",
  );
  const scene = camera
    ? { ...stage, eye: camera.eye, target: camera.target, lens: camera.lens }
    : stage;
  const ratio = parsed.data.ratio ?? stage.ratio;
  const { db } = media.p;
  const identity = new OriginalIdentity(media.p);
  const workspace = await identity.activeWorkspace(db, actor, selected);
  requireValue(workspace, 403, "无法访问这个工作区");
  const panorama = scene.panorama;
  const source = panorama
    ? await media.resource(db, actor, panorama, workspace.id)
    : undefined;
  if (source) {
    requireValue(
      source.workspace_id === workspace.id,
      404,
      "内容不存在或无权访问",
    );
    requireValue(
      String(source.mime).startsWith("image/"),
      422,
      "全景背景需要图片素材",
    );
  }
  const deadline = AbortSignal.timeout(45_000);
  const request = AbortSignal.any([signal, deadline]);
  try {
    return await withStudioMediaBrowser(request, async (context) => {
      if (source) {
        const png = await panoramaPng(
          media,
          source.object_key,
          Number(source.size),
          request,
        );
        await context.route(`${origin}/media/${panorama}`, (route) =>
          route.fulfill({ contentType: "image/png", body: png }),
        );
      }
      await context.route(`${origin}/`, (route) =>
        route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: '<!doctype html><div id="viewport" style="width:1280px;height:720px"></div>',
        }),
      );
      const page = await context.newPage();
      await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
      await page.addScriptTag({ content: await stageScript() });
      const base64 = await page.evaluate(
        async ({ scene, ratio }) => {
          const { studioStage } = globalThis as typeof globalThis & {
            studioStage: { createStageView: typeof createStageView };
          };
          const view = studioStage.createStageView(
            document.querySelector<HTMLDivElement>("#viewport")!,
            {
              select() {},
              move() {},
              camera() {},
            },
          );
          try {
            view.update(scene, null, "select");
            const blob = await view.capture(ratio, scene, true);
            return await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onerror = () => reject(reader.error);
              reader.onload = () =>
                resolve(
                  String(reader.result).slice("data:image/png;base64,".length),
                );
              reader.readAsDataURL(blob);
            });
          } finally {
            view.dispose();
          }
        },
        { scene, ratio },
      );
      request.throwIfAborted();
      const current = await identity.activeWorkspace(db, actor, selected);
      requireValue(current?.id === workspace.id, 404, "内容不存在或无权访问");
      if (panorama && source) {
        const verified = await media.resource(
          db,
          actor,
          panorama,
          workspace.id,
        );
        requireValue(
          verified.workspace_id === workspace.id &&
            verified.object_key === source.object_key,
          404,
          "内容不存在或无权访问",
        );
      }
      const png = Buffer.from(base64, "base64");
      requireValue(
        png.subarray(0, pngMarker.length).equals(pngMarker),
        500,
        "取景图编码失败",
      );
      return png;
    });
  } catch (error) {
    signal.throwIfAborted();
    if (deadline.aborted) throw new DomainError(504, "导演台取景超时，请重试");
    if (error instanceof DomainError) throw error;
    throw new DomainError(500, "导演台取景失败，请检查场景和全景背景");
  }
}
