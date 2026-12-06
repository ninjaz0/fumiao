export const colorControls = [
  ["vibrance", "自然饱和度", "温和增强较弱的色彩"],
  ["saturation", "饱和度", "调整整体色彩强弱"],
  ["temperature", "色温", "调整画面冷暖"],
  ["tint", "色调", "负值偏绿，正值偏洋红"],
  ["hue", "色相", "调整整体色相方向"],
  ["brightness", "亮度", "调整画面整体明暗"],
] as const;
type Manual = Record<(typeof colorControls)[number][0], number>;
type RGB = [number, number, number];
export type ColorLook = {
  size: number;
  dimension: 1 | 3;
  data: Float32Array;
  min: RGB;
  max: RGB;
};
export const colorPresets = [
  "无滤镜",
  "星云",
  "富士蓝",
  "爱乐之城",
  "自然",
  "原生",
  "布朗",
  "海盐",
  "清透",
  "气色",
  "料理",
  "春漫",
  "逸",
  "古早",
  "冬日",
  "克莱因",
  "奶绿",
] as const;

// Each 17-row band contains a 17³ RGB chart measured at full filter strength.
// Red changes along each strip, then green, then blue, like a .cube table.
export function decodePresetCharts(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): ColorLook[] {
  const size = 17,
    points = size ** 3,
    count = colorPresets.length - 1;
  if (
    width !== size * size ||
    height !== size * count ||
    rgba.length !== width * height * 4
  )
    throw new Error("滤镜色卡尺寸有误");
  return Array.from({ length: count }, (_, index) => {
    const data = new Float32Array(points * 3);
    for (let i = 0; i < points; i++) {
      const offset = (index * points + i) * 4;
      for (let c = 0; c < 3; c++) data[i * 3 + c] = rgba[offset + c] / 255;
    }
    return { size, dimension: 3, data, min: [0, 0, 0], max: [1, 1, 1] };
  });
}
const neutral: Manual = {
  vibrance: 0,
  saturation: 0,
  temperature: 0,
  tint: 0,
  hue: 0,
  brightness: 0,
};
export type ColorGrade = {
  manual: Manual;
  preset: number;
  filter?: ColorLook;
  presetStrength: number;
  match?: ColorLook;
  matchStrength: number;
  lut?: ColorLook;
  lutStrength: number;
};
export const defaultGrade: ColorGrade = {
  manual: neutral,
  preset: 0,
  presetStrength: 80,
  matchStrength: 100,
  lutStrength: 100,
};
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export function parseCube(input: string): ColorLook {
  let size = 0,
    dimension: 1 | 3 = 3,
    cursor = 0;
  let data: Float32Array | undefined;
  let min: RGB = [0, 0, 0],
    max: RGB = [1, 1, 1];
  function triplet(parts: string[]): RGB {
    if (parts.length !== 3) throw new Error("LUT 的颜色数据须为三列");
    const values = parts.map(Number);
    if (!values.every(Number.isFinite)) throw new Error("LUT 中有无效数值");
    return [values[0], values[1], values[2]];
  }
  for (const raw of input.split(/\r?\n/)) {
    const line = raw.split("#", 1)[0].trim();
    if (!line) continue;
    const [tag, ...rest] = line.split(/\s+/);
    if (tag === "TITLE") continue;
    if (tag === "DOMAIN_MIN") {
      min = triplet(rest);
      continue;
    }
    if (tag === "DOMAIN_MAX") {
      max = triplet(rest);
      continue;
    }
    if (tag === "LUT_1D_SIZE" || tag === "LUT_3D_SIZE") {
      if (data) throw new Error("请选择单个 1D 或 3D LUT 文件");
      dimension = tag === "LUT_1D_SIZE" ? 1 : 3;
      size = Number(rest[0]);
      if (
        rest.length !== 1 ||
        !Number.isInteger(size) ||
        size < 2 ||
        size > (dimension === 1 ? 65536 : 128)
      )
        throw new Error("LUT 尺寸无效");
      data = new Float32Array(3 * size ** dimension);
      continue;
    }
    if (!data || cursor + 3 > data.length)
      throw new Error("LUT 文件格式或数据长度有误");
    data.set(triplet([tag, ...rest]), cursor);
    cursor += 3;
  }
  if (!data || cursor !== data.length || min.some((v, i) => v >= max[i]))
    throw new Error("LUT 数据不完整或颜色范围无效");
  return { size, dimension, data, min, max };
}

// .cube stores red as the fastest-changing axis. Interpolate in its input domain.
function applyLook(rgb: RGB, look: ColorLook, strength: number) {
  const { size, dimension, data, min, max } = look,
    end = size - 1;
  const r = clamp((rgb[0] - min[0]) / (max[0] - min[0])) * end,
    g = clamp((rgb[1] - min[1]) / (max[1] - min[1])) * end,
    b = clamp((rgb[2] - min[2]) / (max[2] - min[2])) * end;
  if (dimension === 1) {
    for (let c = 0; c < 3; c++) {
      const x = c === 0 ? r : c === 1 ? g : b,
        lo = Math.min(end - 1, Math.floor(x));
      rgb[c] = mix(
        rgb[c],
        mix(data[lo * 3 + c], data[(lo + 1) * 3 + c], x - lo),
        strength,
      );
    }
    return;
  }
  const x = Math.min(end - 1, Math.floor(r)),
    y = Math.min(end - 1, Math.floor(g)),
    z = Math.min(end - 1, Math.floor(b));
  const base = 3 * (x + size * (y + size * z)),
    row = 3 * size,
    plane = row * size;
  for (let c = 0; c < 3; c++) {
    const i = base + c,
      j = i + plane;
    const floor = mix(
      mix(data[i], data[i + 3], r - x),
      mix(data[i + row], data[i + row + 3], r - x),
      g - y,
    );
    const ceil = mix(
      mix(data[j], data[j + 3], r - x),
      mix(data[j + row], data[j + row + 3], r - x),
      g - y,
    );
    rgb[c] = mix(rgb[c], mix(floor, ceil, b - z), strength);
  }
}

const linear = (s: number) =>
  s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
const srgb = (v: number) =>
  clamp(v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const labF = (v: number) =>
  v > 216 / 24389 ? Math.cbrt(v) : ((24389 / 27) * v + 16) / 116;
const labInv = (v: number) =>
  v > 6 / 29 ? v ** 3 : 3 * (6 / 29) ** 2 * (v - 4 / 29);
function toLab(r: number, g: number, b: number): RGB {
  r = linear(r);
  g = linear(g);
  b = linear(b);
  const x = labF((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const y = labF(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const z = labF((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
function fromLab([l, a, b]: RGB): RGB {
  const fy = (l + 16) / 116,
    x = 0.95047 * labInv(fy + a / 500),
    y = labInv(fy),
    z = 1.08883 * labInv(fy - b / 200);
  return [
    srgb(3.2404542 * x - 1.5371385 * y - 0.4985314 * z),
    srgb(-0.969266 * x + 1.8760108 * y + 0.041556 * z),
    srgb(0.0556434 * x - 0.2040259 * y + 1.0572252 * z),
  ];
}
type ColorStats = { mean: RGB; deviation: RGB };
export function sampleColors(bytes: Uint8ClampedArray): ColorStats {
  const mean: RGB = [0, 0, 0],
    variance: RGB = [0, 0, 0];
  let weight = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    const alpha = bytes[i + 3] / 255;
    if (!alpha) continue;
    const lab = toLab(bytes[i] / 255, bytes[i + 1] / 255, bytes[i + 2] / 255);
    weight += alpha;
    for (let c = 0; c < 3; c++) {
      const delta = lab[c] - mean[c];
      mean[c] += (alpha * delta) / weight;
      variance[c] += alpha * delta * (lab[c] - mean[c]);
    }
  }
  if (!weight) throw new Error("图片完全透明，无法提取色彩");
  return { mean, deviation: variance.map((v) => Math.sqrt(v / weight)) as RGB };
}
export function referenceLook(
  source: ColorStats,
  reference: ColorStats,
): ColorLook {
  const size = 33,
    data = new Float32Array(3 * size ** 3);
  const scale = source.deviation.map((s, i) =>
    s < 0.01 ? 1 : Math.max(0.25, Math.min(4, reference.deviation[i] / s)),
  );
  let index = 0;
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        const lab = toLab(r / (size - 1), g / (size - 1), b / (size - 1));
        for (let i = 0; i < 3; i++)
          lab[i] = (lab[i] - source.mean[i]) * scale[i] + reference.mean[i];
        data.set(fromLab(lab), index);
        index += 3;
      }
  return { size, dimension: 3, data, min: [0, 0, 0], max: [1, 1, 1] };
}

function controls(manual: Manual) {
  const angle = (manual.hue * Math.PI) / 100,
    cos = Math.cos(angle),
    sin = Math.sin(angle);
  const saturation = 1 + manual.saturation / 100,
    vibrance = manual.vibrance / 100;
  const warmth = manual.temperature * 0.002,
    tint = manual.tint * 0.0015,
    light = manual.brightness / 100;
  return (rgb: RGB) => {
    const [r, g, b] = rgb;
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    const sat = saturation * (1 + vibrance * (1 - chroma));
    // Rotate the two chrominance axes about luminance, then restore RGB.
    let red = r,
      green = g,
      blue = b;
    if (manual.hue) {
      const u = (b - luma) * 0.493,
        v = (r - luma) * 0.877;
      red = luma + (v * cos + u * sin) / 0.877;
      blue = luma + (u * cos - v * sin) / 0.493;
      green = (luma - 0.299 * red - 0.114 * blue) / 0.587;
    }
    const finish = (value: number, shift: number) => {
      const adjusted = luma + (value - luma) * sat + shift;
      return clamp(
        light >= 0 ? mix(adjusted, 1, light) : adjusted * (1 + light),
      );
    };
    rgb[0] = finish(red, warmth + tint * 0.5);
    rgb[1] = finish(green, -tint);
    rgb[2] = finish(blue, -warmth + tint * 0.5);
  };
}
export function gradePixels(
  input: Uint8ClampedArray,
  grade: ColorGrade,
): Uint8ClampedArray<ArrayBuffer> {
  const output = new Uint8ClampedArray(input);
  const manual = Object.values(grade.manual).some(Boolean)
    ? controls(grade.manual)
    : undefined;
  const filter =
    grade.preset && grade.presetStrength ? grade.filter : undefined;
  if (!manual && !filter && !grade.match && !grade.lut) return output;
  const rgb: RGB = [0, 0, 0];
  for (let i = 0; i < input.length; i += 4) {
    if (!input[i + 3]) continue;
    rgb[0] = input[i] / 255;
    rgb[1] = input[i + 1] / 255;
    rgb[2] = input[i + 2] / 255;
    manual?.(rgb);
    if (filter) applyLook(rgb, filter, grade.presetStrength / 100);
    if (grade.match && grade.matchStrength)
      applyLook(rgb, grade.match, grade.matchStrength / 100);
    if (grade.lut && grade.lutStrength)
      applyLook(rgb, grade.lut, grade.lutStrength / 100);
    for (let c = 0; c < 3; c++) output[i + c] = rgb[c] * 255;
  }
  return output;
}
