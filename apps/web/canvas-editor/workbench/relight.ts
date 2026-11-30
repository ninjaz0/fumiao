export type LightSettings = { azimuth: number; elevation: number; color: string; brightness: number; soft: boolean };
export const defaultLight: LightSettings = { azimuth: 0, elevation: 0, color: "#FFFFFF", brightness: 50, soft: true };
const positions: [name: string, azimuth: number, elevation: number][] = [
  ["顺光", 0, 0], ["左前侧光", -45, 0], ["右前侧光", 45, 0], ["左正侧光", -90, 0], ["右正侧光", 90, 0],
  ["正逆光", 180, 0], ["左侧逆光", -135, 0], ["右侧逆光", 135, 0],
  ["前顶光", 0, 45], ["左高位侧顺光", -45, 45], ["右高位侧顺光", 45, 45], ["顶光", 0, 90],
  ["左高侧光", -90, 45], ["右高侧光", 90, 45], ["顶逆光", 180, 45], ["左高位侧逆光", -135, 45], ["右高位侧逆光", 135, 45],
  ["前底光", 0, -45], ["左前底光", -45, -45], ["右前底光", 45, -45], ["正底光", 0, -90],
  ["左低侧光", -90, -45], ["右低侧光", 90, -45], ["底逆光", 180, -45], ["左低位侧逆光", -135, -45], ["右低位侧逆光", 135, -45],
];
export const lightDirections = positions.map(([name, azimuth, elevation]) => ({ name, azimuth, elevation }));
function preset(name: string, azimuth: number, elevation: number, color: string, brightness: number, soft: boolean) {
  return { name, settings: { azimuth, elevation, color: "#" + color, brightness, soft } };
}
export const lightingPresets = [
  preset("落日余晖", -45, 0, "E2662F", 60, true), preset("伦勃朗光", -45, 45, "FFFFFF", 50, false),
  preset("暗调侧影", -90, 45, "FFFFFF", 30, false), preset("花样年华", 45, 0, "B27813", 30, false),
  preset("赛博朋克", -45, 45, "BF00FF", 30, false), preset("轮廓光", -135, 0, "FFFFFF", 40, false),
  preset("蓝调逆光", -135, 45, "3D74B8", 40, false), preset("逆光绿影", 180, 0, "2E9E6B", 60, false),
  preset("过曝胶片", 0, 45, "FFFFFF", 100, true), preset("诺兰冷灰", 0, 45, "A8BBCE", 56, false),
];
export const recommendedColors = ["#FFA758", "#FFB87B", "#FFCEA6", "#FFE4CE", "#FFFEFA", "#DDE6FF", "#CADAFF", "#BFD4FF"];
const rad = Math.PI / 180;
export const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));
export function aimLamp(azimuth: number, elevation: number) {
  return { azimuth: Math.round(((azimuth % 360) + 540) % 360 - 180), elevation: clamp(Math.round(elevation), -90, 90) };
}
export function lampVector(azimuth: number, elevation: number) {
  const latitude = elevation * rad, longitude = azimuth * rad;
  return { x: Math.sin(longitude) * Math.cos(latitude), y: -Math.sin(latitude), z: Math.cos(longitude) * Math.cos(latitude) };
}
export function directionName(light: Pick<LightSettings, "azimuth" | "elevation">) {
  const {x, y, z} = lampVector(light.azimuth, light.elevation);
  let name = lightDirections[0].name, closest = -2;
  for (const dir of lightDirections) {
    const v = lampVector(dir.azimuth, dir.elevation);
    const dot = x * v.x + y * v.y + z * v.z;
    if (dot > closest) { name = dir.name; closest = dot; }
  }
  return name;
}
export function relightPrompt(light: LightSettings, selected: string) {
  return "依据原图重新布光。" + (selected ? "使用「" + selected + "」预设。" : "使用自定义光源。") +
    "光位为「" + directionName(light) + "」，方位角 " + light.azimuth + "°，仰角 " + light.elevation + "°。" +
    "光源颜色 " + light.color + "，亮度 " + light.brightness + "/100，漫反射选择" + (light.soft ? "柔光，过渡平缓。" : "硬光，阴影轮廓清晰。") +
    "让主体受光面、投影与环境反光与灯位一致，保留主体、材质、背景和原始构图。";
}
export function colorChannels(hex: string) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function colorHSV(hex: string) {
  const [r, g, b] = colorChannels(hex).map(v => v / 255);
  const v = Math.max(r, g, b), d = v - Math.min(r, g, b);
  const hue = d === 0 ? 0 : v === r ? (g - b) / d : v === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (hue * 60 + 360) % 360, s: v === 0 ? 0 : d / v, v };
}
export function hsvColor(h: number, s: number, v: number) {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * v * (1 - s * clamp(Math.min(k, 4 - k), 0, 1))).toString(16).padStart(2, "0");
  };
  return ("#" + channel(5) + channel(3) + channel(1)).toUpperCase();
}

type Pixels = { width: number; height: number; pixels: Uint8ClampedArray; normals: Int8Array };
export function prepareRelight(width: number, height: number, pixels: Uint8ClampedArray): Pixels {
  // Average luminance on either side of each pixel to estimate broad surface relief without amplifying texture noise.
  const stride = width + 1;
  const sums = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      row += (.2126 * pixels[i] + .7152 * pixels[i + 1] + .0722 * pixels[i + 2]) * pixels[i + 3] / 65025;
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + row;
    }
  }
  function mean(x0: number, y0: number, x1: number, y1: number) {
    return (sums[y1 * stride + x1] - sums[y1 * stride + x0] - sums[y0 * stride + x1] + sums[y0 * stride + x0]) /
      ((x1 - x0) * (y1 - y0));
  }
  const radius = Math.max(1, Math.round(Math.min(width, height) * .025));
  const normals = new Int8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - radius), bottom = Math.min(height, y + radius + 1);
    const cy = ((y + .5) / height - .5) * 1.7;
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - radius), right = Math.min(width, x + radius + 1);
      const dx = mean(left, top, x + 1, bottom) - mean(x, top, right, bottom);
      const dy = mean(left, top, right, y + 1) - mean(left, y, right, bottom);
      const nx = ((x + .5) / width - .5) * 1.7 + dx * 1.6;
      const ny = cy + dy * 1.6;
      const nz = Math.sqrt(Math.max(.035, 1 - nx * nx - ny * ny));
      const scale = 127 / Math.hypot(nx, ny, nz);
      const j = (y * width + x) * 3;
      normals[j] = Math.round(nx * scale);
      normals[j + 1] = Math.round(ny * scale);
      normals[j + 2] = Math.round(nz * scale);
    }
  }
  return { width, height, pixels, normals };
}

export function relightPixels(source: Pixels, settings: LightSettings, result = new Uint8ClampedArray(source.pixels.length)) {
  const { pixels, normals } = source;
  result.set(pixels);
  if (settings.brightness === 0) return result;
  const { x, y, z } = lampVector(settings.azimuth, settings.elevation);
  const soft = settings.soft ? .85 : .08, power = settings.brightness / 100;
  const channels = colorChannels(settings.color).map(c => c / 255), peak = Math.max(...channels);
  for (let i = 0, j = 0; i < pixels.length; i += 4, j += 3) {
    if (!pixels[i + 3]) continue;
    const dot = (normals[j] * x + normals[j + 1] * y + normals[j + 2] * z) / 127;
    const transition = clamp((dot + soft * .82 - .08) / (.48 + soft * 1.14), 0, 1);
    const lit = transition * transition * (3 - 2 * transition);
    const exposure = power * ((1.22 - soft * .28) * lit * peak - .48 + soft * .27);
    for (let c = 0; c < 3; c++) {
      const value = pixels[i + c];
      const adjustment = exposure + power * (.12 + .78 * lit) * (channels[c] - peak);
      // Protect the highlights and preserve the original alpha and black level.
      result[i + c] = value + adjustment * (adjustment < 0 ? value : (255 - value) * (value / (value + 35)));
    }
  }
  return result;
}
