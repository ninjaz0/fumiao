import assert from "node:assert/strict";
import test from "node:test";
import { acceptsCanvasEdge, canvasSourceKind } from "@fumiao/plugin-sdk/canvas-ports.js";

test("a captured frame keeps a visible link to its video without becoming a generation input", () => {
  const video = { type: "video" }, image = { type: "image" };
  assert.equal(acceptsCanvasEdge(video, image, "capturedFrame"), true);
  assert.equal(canvasSourceKind(video, "capturedFrame"), undefined);
  assert.equal(acceptsCanvasEdge(video, image), false);
  assert.equal(acceptsCanvasEdge(image, image, "capturedFrame"), false);
  assert.equal(acceptsCanvasEdge(video, video, "capturedFrame"), false);
});

test("derived sound retains its source without feeding that source back into a generator", () => {
  const audio = { type: "audio" };
  for (const source of [audio, { type: "video" }]) {
    assert.equal(acceptsCanvasEdge(source, audio, "derivedAudio"), true);
    assert.equal(canvasSourceKind(source, "derivedAudio"), undefined);
    assert.equal(acceptsCanvasEdge(source, audio), false);
    assert.equal(acceptsCanvasEdge(source, audio, "derivedAudio", "motion"), false);
    assert.equal(acceptsCanvasEdge(source, { type: "video" }, "derivedAudio"), false);
  }
  assert.equal(acceptsCanvasEdge({ type: "image" }, audio, "derivedAudio"), false);
});
