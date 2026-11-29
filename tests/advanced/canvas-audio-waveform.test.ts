import test from "node:test";
import assert from "node:assert/strict";
import { decodedEnvelope, pcm16Envelope } from "../../apps/web/canvas-editor/workbench/audio-waveform.js";

function wave(left: number[], right: number[]) {
  const bytes = Buffer.alloc(54 + 4 * left.length);
  bytes.write("RIFF", 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write("WAVE", 8);
  bytes.write("JUNK", 12); bytes.writeUInt32LE(1, 16);
  bytes.write("fmt ", 22); bytes.writeUInt32LE(16, 26); bytes.writeUInt16LE(1, 30); bytes.writeUInt16LE(2, 32);
  bytes.writeUInt32LE(32000, 34); bytes.writeUInt32LE(128000, 38); bytes.writeUInt16LE(4, 42); bytes.writeUInt16LE(16, 44);
  bytes.write("data", 46); bytes.writeUInt32LE(4 * left.length, 50);
  for (let i = 0; i < left.length; i++) { bytes.writeInt16LE(left[i], 54 + 4 * i); bytes.writeInt16LE(right[i], 56 + 4 * i); }
  return Uint8Array.from(bytes).buffer;
}

test("private stereo WAV and decoded samples have identical signed peaks, including silence and opposite-phase channels", () => {
  const left = [0, 0, 3000, 0, -16384, 8192, 0, 0], right = [0, 0, -3000, 0, 16384, -8192, 0, -32768];
  const bytes = wave(left, right);
  const envelope = pcm16Envelope(bytes, 4);
  const channels = [left, right].map(values => Float32Array.from(values, v => v / 32768));
  assert.deepEqual(envelope, Float32Array.from([0, 0, -3000/32768, 3000/32768, -.5, .5, -1, 0]));
  assert.deepEqual(decodedEnvelope(channels, 4), envelope);
  assert.deepEqual(decodedEnvelope([Float32Array.of(.5)], 3), Float32Array.of(0,.5,0,.5,0,.5));
});

test("truncated WAV chunks and other encodings use the browser media decoder", () => {
  const bytes = wave([11, 22], [33, 44]);
  assert.equal(pcm16Envelope(bytes.slice(0, 53), 4), undefined);
  new DataView(bytes).setUint16(30, 3, true);
  assert.equal(pcm16Envelope(bytes, 4), undefined);
  assert.equal(pcm16Envelope(new ArrayBuffer(7), 4), undefined);
});
