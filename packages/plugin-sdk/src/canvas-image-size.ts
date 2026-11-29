export type CanvasImageSize = { width: number; height: number };
export const canvasSizeMin = 972;
export const canvasSizeMax = 3024;
export const canvasSizePixels = 2048 * 2048;

export function validCanvasImageSize(value: unknown): value is CanvasImageSize {
  if (!value || typeof value !== "object") return false;
  const { width, height } = value as Partial<CanvasImageSize>;
  return (
    typeof width === "number" &&
    typeof height === "number" &&
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width >= canvasSizeMin &&
    height >= canvasSizeMin &&
    width <= canvasSizeMax &&
    height <= canvasSizeMax &&
    width * height <= canvasSizePixels
  );
}
