export type CanvasImageSize = { width: number; height: number };
export const canvasSizeMin = 972;
export const canvasSizeMax = 3024;
export const canvasSizePixels = 2048 * 2048;
export const canvasAttentionSize = 80;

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

type Attention = { cols: Float64Array; rows: Float64Array };

// Score edge and color detail in the normalized preview shared by every size preset.
export function canvasCropAttention(data: ArrayLike<number>): Attention {
  const size = canvasAttentionSize;
  const cols = new Float64Array(size),
    rows = new Float64Array(size);
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const offset = (y * size + x) * 4;
      let edge = 0;
      for (let channel = 0; channel < 3; channel++) {
        const i = offset + channel;
        edge +=
          Math.abs(data[i + 4] - data[i - 4]) +
          Math.abs(data[i + size * 4] - data[i - size * 4]);
      }
      const contrast =
        Math.max(data[offset], data[offset + 1], data[offset + 2]) -
        Math.min(data[offset], data[offset + 1], data[offset + 2]);
      const weight = ((edge + contrast * 0.4 + 1) * data[offset + 3]) / 255;
      cols[x] += weight;
      rows[y] += weight;
    }
  }
  return { cols, rows };
}

function bestOffset(axis: Float64Array, fraction: number) {
  const n = Math.max(1, Math.round(axis.length * fraction));
  if (n >= axis.length) return 0;
  let score = 0;
  let bestScore = -1;
  let best = 0;
  const center = (axis.length - n) / 2;
  for (let i = 0; i < n; i++) score += axis[i];
  for (let start = 0; start <= axis.length - n; start++) {
    if (start) score += axis[start + n - 1] - axis[start - 1];
    const penalty = Math.abs(start - center) / (center + 1);
    const weighted = (1 + score) * (1 - 0.1 * penalty);
    if (weighted > bestScore) {
      bestScore = weighted;
      best = start;
    }
  }
  return best / (axis.length - n);
}

export function canvasAttentionCrop(
  source: CanvasImageSize,
  target: CanvasImageSize,
  attention: Attention,
) {
  const scale = Math.max(
    target.width / source.width,
    target.height / source.height,
  );
  const width = target.width / scale,
    height = target.height / scale;
  return {
    width,
    height,
    x:
      (source.width - width) * bestOffset(attention.cols, width / source.width),
    y:
      (source.height - height) *
      bestOffset(attention.rows, height / source.height),
  };
}
