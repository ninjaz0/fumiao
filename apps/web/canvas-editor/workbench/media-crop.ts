import type { CropRect } from "./raster-edit";

export type CropSize = { width: number; height: number };
export type CropHandle = "move" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export type ImageTransform = "left" | "right" | "horizontal" | "vertical";
export type Orientation = [a: number, b: number, c: number, d: number];
export const upright: Orientation = [1, 0, 0, 1];
export const cropRatios = ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"].map(label => {
  const [width, height] = label.split(":").map(Number);
  return { label, ratio: width / height };
});
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const pixel = { width: 1, height: 1 };

export function fullCrop(frame: CropSize): CropRect {
  return { x: 0, y: 0, width: frame.width, height: frame.height };
}

export function minimumCrop(frame: CropSize, kind: "image" | "video"): CropSize {
  if (kind === "image") return pixel;
  // The video endpoint requires one percent on each axis and encodes even YUV dimensions.
  return { width: 2 * Math.ceil(frame.width / 200), height: 2 * Math.ceil(frame.height / 200) };
}

export function centeredRatio(rect: CropRect, frame: CropSize, ratio: number, min = pixel): CropRect {
  const minWidth = Math.max(min.width, ratio * min.height);
  const minHeight = minWidth / ratio;
  const cx = clamp(rect.x + rect.width / 2, minWidth / 2, frame.width - minWidth / 2);
  const cy = clamp(rect.y + rect.height / 2, minHeight / 2, frame.height - minHeight / 2);
  const width = 2 * Math.min(cx, frame.width - cx, cy * ratio, (frame.height - cy) * ratio);
  const height = width / ratio;
  return { x: cx - width / 2, y: cy - height / 2, width, height };
}

export function moveHandle(rect: CropRect, frame: CropSize, handle: CropHandle, dx: number, dy: number, ratio: number, min = pixel): CropRect {
  if (dx === 0 && dy === 0) return rect;
  if (handle === "move") return { ...rect,
    x: clamp(rect.x + dx, 0, frame.width - rect.width), y: clamp(rect.y + dy, 0, frame.height - rect.height),
  };
  const sx = handle.includes("e") ? 1 : handle.includes("w") ? -1 : 0;
  const sy = handle.includes("s") ? 1 : handle.includes("n") ? -1 : 0;
  const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2;
  const maxWidth = sx < 0 ? rect.x + rect.width : sx > 0 ? frame.width - rect.x : 2 * Math.min(cx, frame.width - cx);
  const maxHeight = sy < 0 ? rect.y + rect.height : sy > 0 ? frame.height - rect.y : 2 * Math.min(cy, frame.height - cy);
  let width = clamp(rect.width + sx * dx, min.width, maxWidth);
  let height = clamp(rect.height + sy * dy, min.height, maxHeight);
  if (ratio) {
    const changeWidth = sx * dx, changeFromHeight = sy * dy * ratio;
    const delta = Math.abs(changeWidth) > Math.abs(changeFromHeight) ? changeWidth : changeFromHeight;
    width = clamp(rect.width + delta, Math.max(min.width, min.height * ratio), Math.min(maxWidth, maxHeight * ratio));
    height = width / ratio;
  }
  const x = sx < 0 ? rect.x + rect.width - width : sx > 0 ? rect.x : cx - width / 2;
  const y = sy < 0 ? rect.y + rect.height - height : sy > 0 ? rect.y : cy - height / 2;
  return { x, y, width, height };
}

export function outputCrop(rect: CropRect, frame: CropSize, kind: "image" | "video"): CropRect {
  const min = minimumCrop(frame, kind);
  const snapped = kind === "video" ? (n: number) => Math.floor(n / 2 + 1e-9) * 2 : Math.round;
  const width = clamp(snapped(rect.width), min.width, snapped(frame.width));
  const height = clamp(snapped(rect.height), min.height, snapped(frame.height));
  const x = clamp(snapped(rect.x), 0, snapped(frame.width - width));
  const y = clamp(snapped(rect.y), 0, snapped(frame.height - height));
  return { x, y, width, height };
}

export function normalizedVideoCrop(rect: CropRect, frame: CropSize): CropRect {
  // FFmpeg truncates the crop to even pixels again. Keep an exact integer from rounding just below itself.
  const fraction = (n: number, extent: number) => n / extent * extent < n ? Math.min(1, (n + 1e-8) / extent) : n / extent;
  return { x: fraction(rect.x, frame.width), y: fraction(rect.y, frame.height),
    width: fraction(rect.width, frame.width), height: fraction(rect.height, frame.height) };
}

export function transformImage([a, b, c, d]: Orientation, operation: ImageTransform): Orientation {
  const neg = (n: number) => n ? -n : 0;
  switch (operation) {
    case "right": return [neg(b), a, neg(d), c];
    case "left": return [b, neg(a), d, neg(c)];
    case "horizontal": return [neg(a), b, neg(c), d];
    case "vertical": return [a, neg(b), c, neg(d)];
  }
}

export function orientedFrame(frame: CropSize, [a, b, c, d]: Orientation): CropSize {
  return { width: Math.abs(a) * frame.width + Math.abs(c) * frame.height,
    height: Math.abs(b) * frame.width + Math.abs(d) * frame.height };
}

export function transformCrop(rect: CropRect, frame: CropSize, operation: ImageTransform): CropRect {
  // Carry the same source pixels through the transform, even when a centered edge falls halfway between pixels.
  const { x, y, width, height } = outputCrop(rect, frame, "image");
  switch (operation) {
    case "right": return { x: frame.height - y - height, y: x, width: height, height: width };
    case "left": return { x: y, y: frame.width - x - width, width: height, height: width };
    case "horizontal": return { x: frame.width - x - width, y, width, height };
    case "vertical": return { x, y: frame.height - y - height, width, height };
  }
}

export function drawImageCrop(image: HTMLImageElement, [a, b, c, d]: Orientation, rect: CropRect) {
  const canvas = document.createElement("canvas");
  canvas.width = rect.width;
  canvas.height = rect.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法导出裁剪图片");
  const tx = -Math.min(0, a * image.naturalWidth) - Math.min(0, c * image.naturalHeight);
  const ty = -Math.min(0, b * image.naturalWidth) - Math.min(0, d * image.naturalHeight);
  ctx.setTransform(a, b, c, d, tx - rect.x, ty - rect.y);
  ctx.drawImage(image, 0, 0);
  return canvas;
}
