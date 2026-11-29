import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { fileURLToPath } from "node:url";
import {
  colorControls,
  colorPresets,
  decodePresetCharts,
  defaultGrade,
  gradePixels,
  parseCube,
  referenceLook,
  sampleColors,
} from "../../apps/web/canvas-editor/workbench/color-grade.js";

const source = new Uint8ClampedArray([
  80, 120, 180, 151, 13, 57, 96, 255, 41, 17, 29, 0,
]);
const swap =
  'TITLE "Swap red and blue"\nLUT_3D_SIZE 2\n0 0 0\n0 0 1\n0 1 0\n0 1 1\n1 0 0\n1 0 1\n1 1 0\n1 1 1';

test("grade controls, preset and strength work in the image pixels while preserving transparency", async () => {
  assert.deepEqual(gradePixels(source, defaultGrade), source);
  for (const [key] of colorControls) {
    const changed = gradePixels(source, {
      ...defaultGrade,
      manual: { ...defaultGrade.manual, [key]: 70 },
    });
    assert.notDeepEqual(changed.slice(0, 3), source.slice(0, 3), key);
    assert.equal(changed[3], 151);
    assert.deepEqual(changed.slice(8), source.slice(8));
  }
  assert.equal(colorPresets.length, 17);
  const { info, data } = await sharp(
    fileURLToPath(
      new URL(
        "../../apps/web/public/canvas-grade/presets-v1.png",
        import.meta.url,
      ),
    ),
  )
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const looks = decodePresetCharts(
    new Uint8ClampedArray(data),
    info.width,
    info.height,
  );
  const outputs = colorPresets.map((_, i) =>
    Array.from(
      gradePixels(source, { ...defaultGrade, preset: i, filter: looks[i - 1] }),
    ).join(","),
  );
  assert.equal(new Set(outputs).size, 17);
  assert.deepEqual(
    gradePixels(source, { ...defaultGrade, preset: 5, presetStrength: 0 }),
    source,
  );
});

test("cube lookups interpolate red-fastest 3D tables, honor domains and support 1D curves", () => {
  const lut = parseCube(swap);
  assert.deepEqual(
    gradePixels(source, { ...defaultGrade, lut }).slice(0, 4),
    new Uint8ClampedArray([180, 120, 80, 151]),
  );
  const curve = parseCube(
    "LUT_1D_SIZE 2\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 0.5 0.5 0.5\n1 1 1\n0 0 0",
  );
  assert.deepEqual(
    gradePixels(new Uint8ClampedArray([0, 64, 255, 255]), {
      ...defaultGrade,
      lut: curve,
    }),
    new Uint8ClampedArray([255, 127, 0, 255]),
  );
  for (const text of [
    swap.replace("0 0 1", "NaN 0 0"),
    swap.slice(0, -6),
    swap.replace("SIZE 2", "SIZE 900"),
    "LUT_1D_SIZE 2\nDOMAIN_MIN 1 1 1\n0 0 0\n1 1 1",
  ]) {
    assert.throws(() => parseCube(text));
  }
});

test("reference matching transfers reference colors and ignores fully transparent pixels", () => {
  const orig = new Uint8ClampedArray([
    70, 95, 120, 255, 90, 105, 125, 255, 10, 250, 40, 0,
  ]);
  const warm = new Uint8ClampedArray([
    120, 92, 65, 255, 145, 110, 70, 255, 255, 0, 0, 0,
  ]);
  assert.deepEqual(sampleColors(orig), sampleColors(orig.slice(0, 8)));
  const match = referenceLook(sampleColors(orig), sampleColors(warm));
  const output = gradePixels(orig, { ...defaultGrade, match });
  assert.ok(output[0] > 100 && output[2] < 85, Array.from(output).join(","));
  assert.deepEqual(
    gradePixels(orig, { ...defaultGrade, match, matchStrength: 0 }),
    orig,
  );
});
