import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { Worker } from "node:worker_threads";
import sharp from "sharp";
import type { Page } from "tesseract.js";
import {
  referenceImageByteLimit,
  referenceImagePixelLimit,
} from "@fumiao/image-import/limits.js";
import { DomainError, requireValue } from "@fumiao/platform/security.js";
import type { Actor } from "@fumiao/platform/platform.js";
import { OriginalIdentity } from "./identity.js";
import type { OriginalMedia } from "./media.js";

export const studioOcrMaxBytes = referenceImageByteLimit;

export type StudioImageTextLine = {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

const languages = ["chi_sim", "eng"] as const;
const require = createRequire(import.meta.url);
let active = 0;

async function prepare(bytes: Buffer, signal: AbortSignal) {
  const image = sharp(bytes, {
    limitInputPixels: referenceImagePixelLimit,
  }).timeout({ seconds: 8 });
  try {
    const {
      autoOrient: { width, height },
    } = await image.metadata();
    signal.throwIfAborted();
    requireValue(width > 0 && height > 0, 422, "图片尺寸无效");
    const scale = Math.min(
      2,
      2560 / Math.max(width, height),
      Math.sqrt(3_200_000 / (width * height)),
    );
    const size = {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
    };
    const sample = await image
      .clone()
      .resize(48, 48, { fit: "fill" })
      .toColourspace("srgb")
      .ensureAlpha()
      .raw()
      .toBuffer();
    let alpha = 0;
    let luminance = 0;
    for (let i = 0; i < sample.length; i += 4) {
      alpha += sample[i + 3];
      luminance +=
        (sample[i] * 0.299 + sample[i + 1] * 0.587 + sample[i + 2] * 0.114) *
        sample[i + 3];
    }
    signal.throwIfAborted();
    const raster = await image
      .autoOrient()
      .resize({ ...size, fit: "fill" })
      .flatten({ background: luminance > 128 * alpha ? "#000" : "#fff" })
      .png()
      .toBuffer();
    return { raster, ...size };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DomainError) throw error;
    throw new DomainError(422, "无法解码待识别图片");
  }
}

function workerJob<T = unknown>(
  worker: Worker,
  signal: AbortSignal,
  action: string,
  payload: object,
): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    function cleanup() {
      signal.removeEventListener("abort", onAbort);
      worker.off("error", onError);
      worker.off("exit", onExit);
      worker.off("message", onMessage);
    }
    function onError(error: unknown) {
      cleanup();
      reject(error);
    }
    function onAbort() {
      onError(signal.reason);
    }
    function onExit() {
      onError(new Error("OCR worker exited before replying"));
    }
    function onMessage(message: { jobId?: string; status?: string; data: T }) {
      if (message.jobId !== action || message.status === "progress") return;
      cleanup();
      if (message.status === "resolve") resolve(message.data);
      else reject(new Error("OCR worker rejected its job"));
    }
    signal.addEventListener("abort", onAbort, { once: true });
    worker.once("error", onError);
    worker.once("exit", onExit);
    worker.on("message", onMessage);
    try {
      worker.postMessage({
        workerId: "studio-ocr",
        jobId: action,
        action,
        payload,
      });
    } catch (error) {
      onError(error);
    }
  });
}

function editableLines(
  page: Page,
  width: number,
  height: number,
): StudioImageTextLine[] {
  const lines: StudioImageTextLine[] = [];
  for (const block of page.blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        const text = line.text
          .trim()
          .replace(/(\p{Script=Han}) +(?=\p{Script=Han})/gu, "$1");
        const x = Math.max(0, line.bbox.x0);
        const y = Math.max(0, line.bbox.y0);
        const right = Math.min(width, line.bbox.x1);
        const bottom = Math.min(height, line.bbox.y1);
        if (text && right > x && bottom > y)
          lines.push({
            text,
            x: x / width,
            y: y / height,
            width: (right - x) / width,
            height: (bottom - y) / height,
          });
      }
    }
  }
  return lines;
}

async function recognize(
  load: (signal: AbortSignal) => Promise<Buffer>,
  signal: AbortSignal,
): Promise<StudioImageTextLine[]> {
  signal.throwIfAborted();
  requireValue(active < 2, 503, "文字识别繁忙，请稍后重试");
  active++;
  const deadline = AbortSignal.timeout(45_000);
  const request = AbortSignal.any([signal, deadline]);
  let worker: Worker | undefined;
  try {
    const bytes = await load(request);
    requireValue(bytes.length > 0, 422, "待识别图片为空");
    requireValue(
      bytes.length <= studioOcrMaxBytes,
      413,
      "待识别图片最多 16 MB",
    );
    const { width, height, raster } = await prepare(bytes, request);
    const models = await Promise.all(
      languages.map(async (code) => ({
        code,
        data: await readFile(
          join(
            dirname(require.resolve(`@tesseract.js-data/${code}`)),
            "4.0.0_best_int",
            `${code}.traineddata.gz`,
          ),
          { signal: request },
        ),
      })),
    );
    request.throwIfAborted();
    // The public createWorker promise hides its handle during startup. Keep it here so a canceled request can stop WASM loading too.
    worker = new Worker(
      require.resolve("tesseract.js/src/worker-script/node/index.js"),
      { execArgv: [] },
    );
    await workerJob(worker, request, "load", { options: { lstmOnly: 1 } });
    await workerJob(worker, request, "loadLanguage", {
      langs: models,
      options: { cacheMethod: "none", lstmOnly: true },
    });
    await workerJob(worker, request, "initialize", {
      langs: languages.join("+"),
      oem: 1,
      config: {},
    });
    const page = await workerJob<Page>(worker, request, "recognize", {
      image: raster,
      options: { tessedit_pageseg_mode: "11" },
      output: { blocks: true, text: false },
    });
    return editableLines(page, width, height);
  } catch (error) {
    signal.throwIfAborted();
    if (deadline.aborted) throw new DomainError(504, "文字识别超时，请重试");
    if (error instanceof DomainError) throw error;
    throw new DomainError(500, "无法完成文字识别，请重试");
  } finally {
    await worker?.terminate().catch(() => {});
    active--;
  }
}

export function recognizeStudioImageText(bytes: Buffer, signal: AbortSignal) {
  return recognize(async () => bytes, signal);
}

export async function recognizeWorkspaceImageText(
  media: OriginalMedia,
  user: Actor,
  key: string,
  selected: string | undefined,
  signal: AbortSignal,
): Promise<{ lines: StudioImageTextLine[] }> {
  signal.throwIfAborted();
  const { db, storage } = media.p;
  const identity = new OriginalIdentity(media.p);
  const workspace = await identity.activeWorkspace(db, user, selected);
  const asset = await media.resource(db, user, key, workspace.id);
  requireValue(
    asset.workspace_id === workspace.id,
    404,
    "内容不存在或无权访问",
  );
  requireValue(String(asset.mime).startsWith("image/"), 422, "请选择图片素材");
  requireValue(
    Number(asset.size) <= studioOcrMaxBytes,
    413,
    "待识别图片最多 16 MB",
  );

  const lines = await recognize(async (request) => {
    const stream = await storage.stream(
      asset.object_key,
      undefined,
      undefined,
      request,
    );
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const part of stream) {
      const chunk = Buffer.from(part as Uint8Array);
      size += chunk.length;
      requireValue(size <= studioOcrMaxBytes, 413, "待识别图片最多 16 MB");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  }, signal);

  signal.throwIfAborted();
  const current = await identity.activeWorkspace(db, user, selected);
  requireValue(current.id === workspace.id, 404, "内容不存在或无权访问");
  const source = await media.resource(db, user, key, current.id);
  requireValue(
    source.workspace_id === current.id &&
      source.object_key === asset.object_key,
    404,
    "内容不存在或无权访问",
  );
  signal.throwIfAborted();
  return { lines };
}
