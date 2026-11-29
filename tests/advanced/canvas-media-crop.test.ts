import test from "node:test";
import assert from "node:assert/strict";
import {
  centeredRatio, fullCrop, moveHandle, normalizedVideoCrop, orientedFrame, outputCrop,
  transformCrop, transformImage, type Orientation, type CropHandle,
} from "../../apps/web/canvas-editor/workbench/media-crop.js";

test("a square crop of full HD is maximally inscribed about the current composition center", () => {
  const frame = { width: 1920, height: 1080 };
  const square = centeredRatio(fullCrop(frame), frame, 1);
  assert.deepEqual(square, { x: 420, y: 0, width: 1080, height: 1080 });
  assert.deepEqual(normalizedVideoCrop(square, frame), { x: 0.21875, y: 0, width: 0.5625, height: 1 });
  const moved = { x: 0, y: 240, width: 240, height: 240 };
  assert.deepEqual(centeredRatio(moved, frame, 2), { x: 0, y: 300, width: 240, height: 120 });
});

test("all eight handles keep the opposite edge fixed, respect the media limits and optionally lock the ratio", () => {
  const frame = { width: 100, height: 60 };
  const start = { x: 30, y: 15, width: 40, height: 30 };
  for (const handle of ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as CropHandle[]) {
    const r = moveHandle(start, frame, handle, handle.includes("w") ? -8 : 8, handle.includes("n") ? -6 : 6, 4 / 3);
    assert.deepEqual([r.width, r.height], [48, 36]);
    assert.equal(r.width / r.height, 4 / 3);
    if (handle.includes("w")) assert.equal(r.x + r.width, start.x + start.width);
    if (handle.includes("e")) assert.equal(r.x, start.x);
    if (handle.includes("n")) assert.equal(r.y + r.height, start.y + start.height);
    if (handle.includes("s")) assert.equal(r.y, start.y);
    for (const dx of [-100, 100]) for (const dy of [-100, 100]) {
      const bounded = moveHandle(start, frame, handle, dx, dy, 0);
      assert.ok(bounded.width >= 1 && bounded.height >= 1 && bounded.x >= 0 && bounded.y >= 0);
      assert.ok(bounded.x + bounded.width <= frame.width && bounded.y + bounded.height <= frame.height);
    }
  }
  assert.deepEqual(moveHandle(start, frame, "move", -100, 100, 0), { ...start, x: 0, y: 30 });
  assert.deepEqual(moveHandle(start, frame, "w", 8, 0, 0), { x: 38, y: 15, width: 32, height: 30 });
});

test("rotations and flips compose in screen order and preserve precisely the selected source pixels", () => {
  const frame = { width: 17, height: 11 };
  const r = { x: 2, y: 3, width: 8, height: 5 };
  const identity: Orientation = [1, 0, 0, 1];
  const rotated = transformImage(identity, "right");
  const rotatedRect = transformCrop(r, frame, "right");
  const rotatedFrame = orientedFrame(frame, rotated);
  assert.deepEqual(rotatedFrame, { width: 11, height: 17 });
  assert.deepEqual(rotatedRect, { x: 3, y: 2, width: 5, height: 8 });
  assert.deepEqual(transformCrop(rotatedRect, rotatedFrame, "left"), r);
  const flipAfter = transformImage(rotated, "horizontal");
  const flipBefore = transformImage(transformImage(identity, "horizontal"), "right");
  assert.notDeepEqual(flipBefore, flipAfter);
  assert.deepEqual(transformCrop(rotatedRect, rotatedFrame, "horizontal"), { x: 3, y: 2, width: 5, height: 8 });
  let spin = identity;
  for (let i = 0; i < 4; i++) spin = transformImage(spin, "right");
  assert.deepEqual(spin, identity);
  const odd = { width: 1080, height: 719 };
  const square = centeredRatio(fullCrop(odd), odd, 1);
  assert.equal(outputCrop(square, odd, "image").x, 181);
  assert.equal(transformCrop(square, odd, "horizontal").x, 180);
});

test("video fractions survive FFmpeg even-pixel truncation, including at the border and at its minimum span", () => {
  const frame = { width: 1258, height: 814 };
  const r = outputCrop({ x: 1103, y: 753, width: 155, height: 61 }, frame, "video");
  assert.equal(r.width, 154);
  assert.equal(r.height, 60);
  const f = normalizedVideoCrop(r, frame);
  assert.equal(2 * Math.trunc(frame.width * f.width / 2), r.width);
  assert.equal(2 * Math.trunc(frame.height * f.height / 2), r.height);
  assert.ok(f.x + f.width <= 1.000001 && f.y + f.height <= 1.000001);
  const tiny = outputCrop({ x: 23, y: 19, width: 1, height: 1 }, frame, "video");
  assert.ok(normalizedVideoCrop(tiny, frame).width >= 0.01 && normalizedVideoCrop(tiny, frame).height >= 0.01);
});
