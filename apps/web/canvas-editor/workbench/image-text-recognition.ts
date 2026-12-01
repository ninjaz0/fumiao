import type { Page } from "tesseract.js";
import { png } from "./raster-edit";

export type ImageTextLine = {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

const assets = "/canvas-ocr/7.0.0";
const languages = "chi_sim+eng";

function textBackdrop(image: HTMLImageElement) {
  const sample = document.createElement("canvas");
  sample.width = sample.height = 48;
  const ctx = sample.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("无法读取图片像素");
  ctx.drawImage(image, 0, 0, sample.width, sample.height);
  const { data } = ctx.getImageData(0, 0, sample.width, sample.height);
  let alpha = 0, luminance = 0;
  for (let i = 0; i < data.length; i += 4) {
    alpha += data[i + 3];
    luminance += (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) * data[i + 3];
  }
  return luminance > 128 * alpha ? "#000" : "#fff";
}

async function prepareImage(image: HTMLImageElement, signal: AbortSignal) {
  await image.decode();
  signal.throwIfAborted();
  const w = image.naturalWidth,
    h = image.naturalHeight;
  if (!w || !h) throw new Error("图片尺寸无效");
  // Upsample small lettering, and bound the buffers required by the WASM recognizer.
  const scale = Math.min(2, 2560 / Math.max(w, h), Math.sqrt(3_200_000 / (w * h)));
  const width = Math.max(1, Math.round(w * scale)),
    height = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("无法读取图片像素");
    ctx.fillStyle = textBackdrop(image);
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, 0, 0, width, height);
    const bytes = new Uint8Array(await (await png(canvas)).arrayBuffer());
    return { width, height, bytes };
  } finally {
    canvas.width = canvas.height = 0;
  }
}

function editableLines(page: Page, width: number, height: number): ImageTextLine[] {
  const lines: ImageTextLine[] = [];
  for (const block of page.blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        const text = line.text.trim().replace(/(\p{Script=Han}) +(?=\p{Script=Han})/gu, "$1");
        const x = Math.max(0, line.bbox.x0),
          y = Math.max(0, line.bbox.y0);
        const right = Math.min(width, line.bbox.x1),
          bottom = Math.min(height, line.bbox.y1);
        if (text && right > x && bottom > y) {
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
  }
  return lines;
}

// Tesseract's createWorker() resolves after loading both models. Keep the native
// v7 worker handle from the first request, so closing the editor also cancels startup.
function workerJob<T>(
  worker: Worker,
  action: string,
  payload: object,
  transfer: Transferable[] = [],
) {
  return new Promise<T>((resolve, reject) => {
    const failed = () => reject(new Error("无法完成本地文字识别，请重试"));
    worker.onerror = failed;
    worker.onmessageerror = failed;
    worker.onmessage = ({ data }) => {
      if (data.jobId !== action) return;
      if (data.status === "resolve") resolve(data.data as T);
      if (data.status === "reject") failed();
    };
    worker.postMessage({ workerId: "image-text", jobId: action, action, payload }, transfer);
  });
}

async function recognizePixels(worker: Worker, image: Awaited<ReturnType<typeof prepareImage>>) {
  const directory = new URL(assets, window.location.origin).href;
  await workerJob(worker, "load", { options: { corePath: directory, lstmOnly: true } });
  await workerJob(worker, "loadLanguage", {
    langs: languages,
    options: { langPath: directory, cachePath: assets, gzip: true, lstmOnly: true },
  });
  await workerJob(worker, "initialize", { langs: languages, oem: 1 });
  const page = await workerJob<Page>(
    worker,
    "recognize",
    {
      image: image.bytes,
      options: { tessedit_pageseg_mode: "11" },
      output: { blocks: true, text: false },
    },
    [image.bytes.buffer],
  );
  return editableLines(page, image.width, image.height);
}

export async function recognizeImageText(
  image: HTMLImageElement,
  signal: AbortSignal,
): Promise<ImageTextLine[]> {
  signal.throwIfAborted();
  // WASM startup can fail without the upstream worker settling its load job.
  const deadline = new AbortController();
  const request = AbortSignal.any([signal, deadline.signal]);
  const timer = window.setTimeout(() => {
    deadline.abort(new DOMException("本地文字识别超时，请重试", "TimeoutError"));
  }, 45_000);
  let worker: Worker | undefined,
    abort = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(request.reason);
    request.addEventListener("abort", abort, { once: true });
  });
  try {
    const raster = await Promise.race([prepareImage(image, request), cancelled]);
    request.throwIfAborted();
    worker = new Worker(assets + "/worker.min.js", { name: "图片文字识别" });
    return await Promise.race([recognizePixels(worker, raster), cancelled]);
  } finally {
    window.clearTimeout(timer);
    request.removeEventListener("abort", abort);
    worker?.terminate();
  }
}
