import assert from "node:assert/strict";
import test from "node:test";
import {
  aimLamp, colorHSV, defaultLight, directionName, hsvColor, lampVector, lightDirections,
  lightingPresets, prepareRelight, recommendedColors, relightPixels, relightPrompt,
} from "../../apps/web/canvas-editor/workbench/relight.js";

test("every preset restores its measured direction, color, brightness and diffusion", () => {
  assert.deepEqual(lightingPresets.map(({ name, settings }) =>
    [name, directionName(settings), settings.color, settings.brightness, settings.soft]), [
    ["落日余晖", "左前侧光", "#E2662F", 60, true], ["伦勃朗光", "左高位侧顺光", "#FFFFFF", 50, false],
    ["暗调侧影", "左高侧光", "#FFFFFF", 30, false], ["花样年华", "右前侧光", "#B27813", 30, false],
    ["赛博朋克", "左高位侧顺光", "#BF00FF", 30, false], ["轮廓光", "左侧逆光", "#FFFFFF", 40, false],
    ["蓝调逆光", "左高位侧逆光", "#3D74B8", 40, false], ["逆光绿影", "正逆光", "#2E9E6B", 60, false],
    ["过曝胶片", "前顶光", "#FFFFFF", 100, true], ["诺兰冷灰", "前顶光", "#A8BBCE", 56, false],
  ]);
  assert.equal(new Set(lightDirections.map(directionName)).size, 26);
  for (const position of lightDirections) {
    assert.equal(directionName(position), position.name);
    const { x, y, z } = lampVector(position.azimuth, position.elevation);
    assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 1e-6);
  }
  assert.deepEqual(aimLamp(175 + 10, 95), { azimuth: -175, elevation: 90 });
  assert.deepEqual(aimLamp(-175 - 10, -95), { azimuth: 175, elevation: -90 });
  const prompt = relightPrompt(lightingPresets[9].settings, lightingPresets[9].name);
  for (const detail of ["诺兰冷灰", "前顶光", "0°", "45°", "#A8BBCE", "56/100", "硬光"]) assert.ok(prompt.includes(detail));
});

test("color controls preserve preset and recommended colors through an HSV round trip", () => {
  const palette = [...recommendedColors, ...lightingPresets.map(p => p.settings.color), "#008731", "#000000", "#123456"];
  for (const hex of palette) {
    const { h, s, v } = colorHSV(hex);
    assert.equal(hsvColor(h, s, v), hex);
  }
});

test("opposing light angles illuminate opposite sides and preserve the input pixels and alpha", () => {
  const width = 41, height = 25;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(120);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = i % 3 ? 255 : 73;
  pixels.set([21, 45, 60, 0]);
  const original = pixels.slice();
  const source = prepareRelight(width, height, pixels);
  const base = { ...defaultLight, brightness: 85, soft: false };
  const left = relightPixels(source, { ...base, azimuth: -70 });
  const right = relightPixels(source, { ...base, azimuth: 70 });
  const sample = (x: number) => (12 * width + x) * 4;
  assert.ok(left[sample(3)] > right[sample(3)] + 16);
  assert.ok(right[sample(37)] > left[sample(37)] + 16);
  assert.deepEqual(left.subarray(0, 4), original.subarray(0, 4));
  for (let i = 3; i < pixels.length; i += 4) assert.equal(left[i], pixels[i]);
  assert.deepEqual(pixels, original);
  assert.deepEqual(relightPixels(source, { ...base, brightness: 0 }), original);
});

test("tint, brightness, diffusion and backlight each change actual preview pixels", () => {
  const rgba = Uint8ClampedArray.from({ length: 48 * 32 * 4 }, (_, i) => i % 4 === 3 ? 255 : 100 + Math.floor(i / 4) % 48);
  const source = prepareRelight(48, 32, rgba);
  const key = { ...defaultLight, azimuth: 45, elevation: 15, brightness: 75 };
  const render = (overrides: Partial<typeof key>) => relightPixels(source, { ...key, ...overrides });
  const warm = render({ color: "#FFA758" }), cool = render({ color: "#7290FF" });
  const index = (9 * 48 + 29) * 4;
  assert.ok(warm[index] > cool[index] && warm[index + 2] < cool[index + 2]);
  assert.notDeepEqual(render({ soft: true }), render({ soft: false }));
  assert.notDeepEqual(render({ brightness: 80 }), render({ brightness: 40 }));
  assert.notDeepEqual(render({ azimuth: 180 }), render({ azimuth: 0 }));
});
