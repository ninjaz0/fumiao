import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renderCanvasMedia } from "@fumiao/platform/canvas-media-edit.js";
import { DiskStorage } from "@fumiao/platform/storage.js";

type Stream = { codec_type: string; width?: number; height?: number; sample_aspect_ratio?: string; sample_rate?: string; channels?: number; channel_layout?: string };

test("native trim and crop preserve private video display geometry and audio, including non-square pixels", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "native-clip-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const storage = new DiskStorage(dir);

  function makeSource(size: string, key: string, sar: string) {
    execFileSync("ffmpeg", [
      "-v", "error", "-f", "lavfi", "-i", "color=green:size=" + size + ":rate=12:duration=0.5",
      "-f", "lavfi", "-i", "anullsrc=channel_layout=5.1:sample_rate=48000:duration=0.5",
      "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=192000:duration=0.5",
      "-map", "0:v", "-map", "1:a", "-map", "2:a", "-vf", "setsar=" + sar,
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a:0", "aac", "-c:a:1", "alac", "-threads", "1",
      "-f", "mp4", join(dir, key),
    ]);
  }

  async function renderSize(key: string, options: Record<string, unknown>) {
    const asset = { object_key: key, size: (await stat(join(dir, key))).size };
    let dimensions: number[] = [];
    await renderCanvasMedia(storage, asset, { output: "video", ...options }, new AbortController().signal, async (path, mime) => {
      assert.equal(mime, "video/mp4");
      const probe: { streams: Stream[] } = JSON.parse(execFileSync("ffprobe", [
        "-v", "error", "-show_entries", "stream=codec_type,width,height,sample_aspect_ratio,sample_rate,channels,channel_layout", "-of", "json", path,
      ], { encoding: "utf8" }));
      const video = probe.streams.find(s => s.codec_type === "video");
      assert.ok(video?.width && video.height);
      const audio = probe.streams.filter(s => s.codec_type === "audio");
      assert.deepEqual(audio.map(s => [s.sample_rate, s.channels, s.channel_layout]),
        options.preserveResolution ? [["48000", 6, "5.1"], ["192000", 1, "mono"]] : [["32000", 2, "stereo"]]);
      assert.equal(video.sample_aspect_ratio, "1:1");
      dimensions = [video.width, video.height];
    });
    return dimensions;
  }

  makeSource("1920x1080", "wide", "1");
  assert.deepEqual(await renderSize("wide", { start: 0.1, end: 0.4, preserveResolution: true }), [1920, 1080]);
  assert.deepEqual(await renderSize("wide", { start: 0.21, end: 0.29, preserveResolution: true }), [1920, 1080]);
  const wideAsset = { object_key: "wide", size: (await stat(join(dir, "wide"))).size };
  for (const speed of [1, 2]) {
    await renderCanvasMedia(storage, wideAsset, { output: "audio", preserveAudio: true, speed },
      new AbortController().signal, async (path, mime) => {
        assert.equal(mime, "audio/wav");
        const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries",
          "stream=codec_type,channels,channel_layout,sample_rate:format=duration", "-of", "json", path], { encoding: "utf8" }));
        assert.deepEqual(probe.streams, [{ codec_type: "audio", channels: 6, channel_layout: "5.1", sample_rate: "48000" }]);
        assert.ok(Math.abs(Number(probe.format.duration) - 0.5 / speed) < 0.08);
      });
  }
  for (const options of [{ output: "video" }, { output: "audio", audioStem: "voice" }]) {
    await assert.rejects(renderCanvasMedia(storage, wideAsset, { ...options, preserveAudio: true },
      new AbortController().signal, async () => { assert.fail("unexpected output"); }), /原音格式/);
  }
  const crop = { x: 0.125, y: 0, width: 0.75, height: 1 };
  assert.deepEqual(await renderSize("wide", { preserveResolution: true, crop }), [1440, 1080]);
  assert.deepEqual(await renderSize("wide", {}), [1280, 720]);
  await assert.rejects(renderSize("wide", { preserveResolution: true, reverse: true }), /原始分辨率/);

  makeSource("720x576", "pal", "16/15");
  assert.deepEqual(await renderSize("pal", { preserveResolution: true }), [768, 576]);
  const pal = join(dir, "pal"), rotated = join(dir, "rotated");
  const withMatrix = spawnSync("ffmpeg", ["-v", "error", "-display_rotation", "90", "-i", pal, "-map", "0", "-c", "copy", "-f", "mp4", rotated]);
  if (withMatrix.status !== 0) {
    // FFmpeg 5 writes the display matrix through track metadata.
    execFileSync("ffmpeg", ["-y", "-v", "error", "-i", pal, "-map", "0", "-c", "copy", "-metadata:s:v:0", "rotate=90", "-f", "mp4", rotated]);
  }
  assert.deepEqual(await renderSize("rotated", { preserveResolution: true }), [576, 768]);
});
