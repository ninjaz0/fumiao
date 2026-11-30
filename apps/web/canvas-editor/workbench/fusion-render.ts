import {
  fusionLimits,
  type FusionBoard,
  type FusionMark,
  type TrackItem,
  type Workbench,
} from "@fumiao/web-compat/canvas-workbench";
import { loadRaster, png } from "./raster-edit";
import { paintFrame } from "./sequence";
import { drawSubtitles } from "./subtitles";

export type BoardSize = { width: number; height: number };
export type BoardPoint = [number, number];
export type LayerBox = BoardSize & { x: number; y: number; angle: number };
export type HandleDirection = readonly [-1 | 0 | 1, -1 | 0 | 1];
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function boardOf(data: Workbench): FusionBoard {
  if (data.fusion) return data.fusion;
  const [w, h] = (data.ratio ?? "16:9").split(":").map(Number);
  const width = w >= h ? 1280 : Math.round((1280 * w) / h);
  return { width, height: Math.round((width * h) / w) };
}

export function layerBox(frame: BoardSize, item: TrackItem, image: HTMLImageElement): LayerBox {
  // paintFrame crops equally on both axes before fitting, which preserves the aspect ratio.
  const factor = Math.min(frame.width / image.naturalWidth, frame.height / image.naturalHeight) * item.scale;
  return {
    x: (0.5 + item.x) * frame.width,
    y: (0.5 + item.y) * frame.height,
    width: image.naturalWidth * factor,
    height: image.naturalHeight * factor,
    angle: ((item.rotation ?? 0) * Math.PI) / 180,
  };
}

export function rotatedSize(box: LayerBox): BoardSize {
  const c = Math.abs(Math.cos(box.angle)),
    s = Math.abs(Math.sin(box.angle));
  return { width: c * box.width + s * box.height, height: s * box.width + c * box.height };
}

function rotate([x, y]: BoardPoint, angle: number): BoardPoint {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return [x * c - y * s, x * s + y * c];
}

export function resizeLayer(
  frame: BoardSize,
  item: TrackItem,
  box: LayerBox,
  handle: HandleDirection,
  delta: BoardPoint,
) {
  const [dx, dy] = rotate(delta, -box.angle);
  const [sx, sy] = handle;
  const dw = sx * box.width,
    dh = sy * box.height;
  const ratio = 1 + (dx * dw + dy * dh) / (dw * dw + dh * dh);
  const scale = clamp(item.scale * ratio, 0.05, 10);
  const growth = (scale / item.scale - 1) / 2;
  const [mx, my] = rotate([dw * growth, dh * growth], box.angle);
  return { scale, x: clamp(item.x + mx / frame.width, -2, 2), y: clamp(item.y + my / frame.height, -2, 2) };
}

export function imageContains(
  frame: BoardSize,
  item: TrackItem,
  image: HTMLImageElement,
  p: BoardPoint,
  sample: CanvasRenderingContext2D,
) {
  const box = layerBox(frame, item, image);
  const [x, y] = rotate([p[0] - box.x, p[1] - box.y], -box.angle);
  const u = 0.5 + (item.flipX ? -x : x) / box.width,
    v = 0.5 + (item.flipY ? -y : y) / box.height;
  if (u < 0 || v < 0 || u >= 1 || v >= 1 || item.opacity <= 0) return false;
  const crop = item.crop ?? 0;
  const ix = Math.floor((crop + u * (1 - 2 * crop)) * image.naturalWidth);
  const iy = Math.floor((crop + v * (1 - 2 * crop)) * image.naturalHeight);
  sample.clearRect(0, 0, 1, 1);
  sample.drawImage(image, ix, iy, 1, 1, 0, 0, 1, 1);
  return sample.getImageData(0, 0, 1, 1).data[3] > 0;
}

export function resizedBoard(frame: BoardSize, direction: HandleDirection, delta: BoardPoint): BoardSize {
  const length = (n: number) => clamp(Math.round(n), fusionLimits.minSize, fusionLimits.maxSize);
  const width = length(frame.width + direction[0] * delta[0]);
  const height = length(frame.height + direction[1] * delta[1]);
  if (width * height <= fusionLimits.pixels) return { width, height };
  if (!direction[0]) return { width, height: Math.floor(fusionLimits.pixels / width) };
  if (!direction[1]) return { width: Math.floor(fusionLimits.pixels / height), height };
  const factor = Math.sqrt(fusionLimits.pixels / (width * height));
  return { width: Math.floor(width * factor), height: Math.floor(height * factor) };
}

export function reframe(
  data: Workbench,
  next: BoardSize,
  direction: HandleDirection,
  images: ReadonlyMap<string, HTMLImageElement>,
): Workbench {
  const old = boardOf(data);
  const place = ([x, y]: BoardPoint, target: BoardSize): BoardPoint => {
    const offsetX = direction[0] < 0 ? target.width - old.width : 0;
    const offsetY = direction[1] < 0 ? target.height - old.height : 0;
    return [(x * old.width + offsetX) / target.width, (y * old.height + offsetY) / target.height];
  };
  const layers = (data.items ?? []).map((item) => {
    const image = images.get(item.media);
    return { item, image, box: image && layerBox(old, item, image) };
  });
  const project = (target: BoardSize) =>
    layers.map(({ item, image, box }) => {
      if (!image || !box) return item;
      const fittedWidth = Math.min(target.width, (target.height * image.naturalWidth) / image.naturalHeight);
      const [x, y] = place([item.x + 0.5, item.y + 0.5], target);
      return { ...item, x: x - 0.5, y: y - 0.5, scale: box.width / fittedWidth };
    });
  const fits = (layers: TrackItem[]) =>
    layers.every(
      (item) =>
        Math.abs(item.x) <= 2 + 1e-9 &&
        Math.abs(item.y) <= 2 + 1e-9 &&
        item.scale >= 0.05 - 1e-9 &&
        item.scale <= 10 + 1e-9,
    );
  let projected = project(next);
  if (!fits(projected)) {
    // Stop the moving edge at the nearest integer size representable by all saved TrackItems.
    const requested = next;
    let low = 0,
      high = 1;
    next = old;
    for (let i = 0; i < 16; i++) {
      const t = (low + high) / 2;
      const candidate = {
        width: Math.round(old.width + (requested.width - old.width) * t),
        height: Math.round(old.height + (requested.height - old.height) * t),
      };
      const trial = project(candidate);
      if (candidate.width * candidate.height <= fusionLimits.pixels && fits(trial)) {
        low = t;
        next = candidate;
        projected = trial;
      } else high = t;
    }
  }
  if (next.width === old.width && next.height === old.height) return data;
  const items = projected.map((item) => ({
    ...item,
    x: clamp(item.x, -2, 2),
    y: clamp(item.y, -2, 2),
    scale: clamp(item.scale, 0.05, 10),
  }));
  const marks = old.marks?.map((mark) => ({
    ...mark,
    width: clamp(
      (mark.width * Math.min(old.width, old.height)) / Math.min(next.width, next.height),
      0.001,
      0.2,
    ),
    points: mark.points.map((point) => {
      const [x, y] = place(point, next);
      return [clamp(x, 0, 1), clamp(y, 0, 1)] as BoardPoint;
    }),
  }));
  return { ...data, items, fusion: { ...old, ...next, ...(marks ? { marks } : {}) } };
}

function pixels(p: BoardPoint, size: BoardSize): BoardPoint {
  return [p[0] * size.width, p[1] * size.height];
}

export function markFontSize(mark: FusionMark, size: BoardSize) {
  return Math.min(size.width, size.height) * Math.max(0.035, 4 * mark.width);
}

const font = (size: number) => `500 ${size}px system-ui,sans-serif`;

function markGeometry(mark: FusionMark, size: BoardSize): BoardPoint[][] {
  const points = mark.points.map((p) => pixels(p, size));
  if (mark.kind !== "arrow" || points.length < 2) return [points];
  const a = points[0],
    b = points[points.length - 1];
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    angle = Math.atan2(dy, dx);
  const head = Math.min(
    Math.hypot(dx, dy) * 0.45,
    Math.min(size.width, size.height) * Math.max(0.032, mark.width * 4),
  );
  const tip = (offset: number): BoardPoint => [
    b[0] - head * Math.cos(angle + offset),
    b[1] - head * Math.sin(angle + offset),
  ];
  return [
    [a, b],
    [tip(0.53), b, tip(-0.53)],
  ];
}

export function markBounds(mark: FusionMark, size: BoardSize, measure: CanvasRenderingContext2D): LayerBox {
  const [x, y] = pixels(mark.points[0], size);
  if (mark.kind === "text") {
    const fontSize = markFontSize(mark, size),
      lines = (mark.text ?? "").split("\n");
    measure.save();
    measure.font = font(fontSize);
    const width = Math.max(1, ...lines.map((line) => measure.measureText(line).width));
    measure.restore();
    const height = fontSize * (1 + 1.2 * (lines.length - 1));
    return { x: x + width / 2, y: y + height / 2, width, height, angle: 0 };
  }
  const points = markGeometry(mark, size).flat();
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...ys),
    bottom = Math.max(...ys);
  const line = mark.width * Math.min(size.width, size.height);
  return {
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    width: right - left + line,
    height: bottom - top + line,
    angle: 0,
  };
}

function segmentDistance(p: BoardPoint, a: BoardPoint, b: BoardPoint) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    len = dx * dx + dy * dy;
  const t = len ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len, 0, 1) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

export function markContains(
  mark: FusionMark,
  size: BoardSize,
  p: BoardPoint,
  tolerance: number,
  measure: CanvasRenderingContext2D,
) {
  if (mark.kind === "text") {
    const box = markBounds(mark, size, measure);
    return (
      Math.abs(box.x - p[0]) <= box.width / 2 + tolerance &&
      Math.abs(box.y - p[1]) <= box.height / 2 + tolerance
    );
  }
  const radius = tolerance + (mark.width * Math.min(size.width, size.height)) / 2;
  return markGeometry(mark, size).some((path) =>
    path.some((end, index) => segmentDistance(p, path[Math.max(0, index - 1)], end) <= radius),
  );
}

function drawMark(ctx: CanvasRenderingContext2D, mark: FusionMark) {
  const size = ctx.canvas;
  const [x, y] = pixels(mark.points[0], size);
  ctx.save();
  ctx.fillStyle = ctx.strokeStyle = mark.color;
  if (mark.kind === "text") {
    const fontSize = markFontSize(mark, size);
    ctx.font = font(fontSize);
    ctx.textBaseline = "top";
    (mark.text ?? "").split("\n").forEach((line, i) => ctx.fillText(line, x, y + i * fontSize * 1.2));
  } else {
    ctx.lineWidth = mark.width * Math.min(size.width, size.height);
    ctx.lineCap = ctx.lineJoin = "round";
    for (const path of markGeometry(mark, size)) {
      ctx.beginPath();
      if (path.length === 1) {
        ctx.arc(x, y, ctx.lineWidth / 2, 0, 2 * Math.PI);
        ctx.fill();
      } else {
        ctx.moveTo(...path[0]);
        for (const point of path.slice(1)) ctx.lineTo(...point);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

export function paintFusion(
  ctx: CanvasRenderingContext2D,
  data: Workbench,
  images: ReadonlyMap<string, HTMLImageElement>,
) {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  for (const item of data.items ?? []) {
    const image = images.get(item.media);
    if (item.hidden || !image) continue;
    paintFrame(ctx, image, item);
    if (item.caption) drawSubtitles(ctx, [item.caption]);
  }
  for (const mark of data.fusion?.marks ?? []) drawMark(ctx, mark);
}

function canvasContext({ width, height }: BoardSize) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建图片画布");
  return ctx;
}

type LoadImage = (id: string) => Promise<HTMLImageElement>;
async function asFile(canvas: HTMLCanvasElement, name: string) {
  try {
    const title = name.replace(/(?:\.(?:png|jpe?g|webp|gif|avif|heif|heic|bmp|tiff?))+$/i, "") || "图层";
    return new File([await png(canvas)], title + ".png", { type: "image/png" });
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export async function renderFusionFile(data: Workbench, load: LoadImage = loadRaster): Promise<File> {
  const ids = new Set((data.items ?? []).filter((item) => !item.hidden).map((item) => item.media));
  const images = new Map(await Promise.all(Array.from(ids, async (id) => [id, await load(id)] as const)));
  const ctx = canvasContext(boardOf(data));
  paintFusion(ctx, data, images);
  return asFile(ctx.canvas, "融合画布");
}

export async function renderLayerFile(
  data: Workbench,
  id: string,
  load: LoadImage = loadRaster,
): Promise<File> {
  const item = data.items?.find((layer) => layer.id === id);
  if (!item) throw new Error("图层已移除");
  const image = await load(item.media);
  const box = layerBox(boardOf(data), item, image);
  const rotated = rotatedSize(box);
  const width = Math.max(1, Math.ceil(rotated.width - 1e-8)),
    height = Math.max(1, Math.ceil(rotated.height - 1e-8));
  if (width * height > 64_000_000) throw new Error("图层超过 6400 万像素，请缩小图层后导出");
  const ctx = canvasContext({ width, height });
  const fitted = layerBox(ctx.canvas, { ...item, scale: 1 }, image);
  paintFrame(ctx, image, { ...item, x: 0, y: 0, scale: box.width / fitted.width });
  if (item.caption) drawSubtitles(ctx, [item.caption]);
  return asFile(ctx.canvas, item.name || "图层");
}
