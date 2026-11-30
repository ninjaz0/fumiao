import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renderCanvasMedia } from "@fumiao/platform/canvas-media-edit.js";
import { DomainError } from "@fumiao/platform/security.js";
import { DiskStorage } from "@fumiao/platform/storage.js";
import { mediaCommand, normalizeReference } from "@fumiao/plugin-gpu/reference-media.js";

type Stream = { codec_type: string; width?: number; height?: number; sample_aspect_ratio?: string; sample_rate?: string; channels?: number; channel_layout?: string };

test("video import, trim and reverse use the moving stream when the cover comes first", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "canvas-cover-first-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const authored = join(dir, "authored.mp4");
  execFileSync("ffmpeg", [
    "-v", "error", "-nostdin", "-f", "lavfi", "-i", "color=red:size=48x32:rate=10:duration=0.1",
    "-f", "lavfi", "-i", "testsrc2=size=96x64:rate=12:duration=2.5",
    "-map", "0:v", "-map", "1:v", "-c:v:0", "mjpeg", "-c:v:1", "libx264",
    "-disposition:v:0", "attached_pic", "-disposition:v:1", "default", "-threads", "1",
    "-movflags", "+faststart", authored,
  ]);
  const mp4 = await readFile(authored);
  function box(type: string, start: number, end: number) {
    for (let offset = start; offset + 8 <= end;) {
      const size = mp4.readUInt32BE(offset);
      assert.ok(size >= 8 && offset + size <= end);
      if (mp4.toString("ascii", offset + 4, offset + 8) === type)
        return { start: offset, end: offset + size };
      offset += size;
    }
    assert.fail("Missing MP4 box " + type);
  }
  // Put the cover metadata before the first track without shifting media data.
  const moov = box("moov", 0, mp4.length);
  const track = box("trak", moov.start + 8, moov.end);
  const cover = box("udta", moov.start + 8, moov.end);
  assert.ok(track.start < cover.start);
  const key = "cover-first", input = join(dir, key);
  await writeFile(input, Buffer.concat([
    mp4.subarray(0, track.start), mp4.subarray(cover.start, cover.end),
    mp4.subarray(track.start, cover.start), mp4.subarray(cover.end),
  ]));
  const probe = (path: string) => JSON.parse(execFileSync("ffprobe", [
    "-v", "error", "-count_frames", "-show_entries",
    "stream=index,width,height,nb_read_frames:stream_disposition=attached_pic",
    "-of", "json", path,
  ], { encoding: "utf8" }));
  assert.deepEqual(probe(input).streams.map(({ index, disposition }: { index: number; disposition: { attached_pic: number } }) =>
    [index, disposition.attached_pic]), [[0, 1], [1, 0]]);
  const assertMotion = (path: string) => {
    const [video] = probe(path).streams;
    assert.deepEqual([video.width, video.height, video.disposition.attached_pic], [96, 64, 0]);
    assert.ok(Number(video.nb_read_frames) >= 12);
  };
  const signal = new AbortController().signal;
  for (const profile of ["canvas", "reference"] as const) {
    await t.test(profile + " import", async () => {
      const file = join(dir, profile + ".mp4");
      await normalizeReference(input, file, "video", signal, mediaCommand, profile);
      assertMotion(file);
    });
  }
  const storage = new DiskStorage(dir);
  const asset = { object_key: key, size: (await stat(input)).size };
  for (const options of [{ preserveResolution: true }, { reverse: true }]) {
    await t.test(options.reverse ? "multi-segment reverse" : "native trim", async () => {
      await renderCanvasMedia(storage, asset, { output: "video", start: 0.1, end: 2.4, ...options }, signal,
        async (file, mime) => { assert.equal(mime, "video/mp4"); assertMotion(file); });
    });
  }
});

test("video trim requires a video frame when the audio track sets the container duration", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "canvas-trim-streams-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const storage = new DiskStorage(dir);
  const signal = new AbortController().signal;
  async function fixture(key: string, format: string, {
    videoDelay = 0, audioDelay = 0, videoLength = 1, audioLength = 4 - audioDelay,
  }: { videoDelay?: number; audioDelay?: number; videoLength?: number; audioLength?: number } = {}) {
    const path = join(dir, key);
    execFileSync("ffmpeg", [
      "-v", "error", "-nostdin", "-itsoffset", String(videoDelay),
      "-f", "lavfi", "-i", "testsrc2=size=96x64:rate=12:duration=" + videoLength,
      "-itsoffset", String(audioDelay), "-f", "lavfi", "-i", "sine=duration=" + audioLength,
      "-map", "0:v", "-map", "1:a", "-c:v", format === "webm" ? "libvpx-vp9" : "libx264",
      // Keep the authored track offset even on FFmpeg versions that default to constant frame rate.
      "-fps_mode:v", "passthrough",
      "-threads", "1", "-c:a", format === "webm" ? "libopus" : "aac",
      "-f", format, path,
    ]);
    return { object_key: key, size: (await stat(path)).size };
  }
  const mp4 = await fixture("audio-tail-mp4", "mp4");
  const mkv = await fixture("audio-tail-mkv", "matroska");
  const probe = (path: string) => JSON.parse(execFileSync("ffprobe", [
    "-v", "error", "-show_entries", "stream=codec_type,start_time,duration,nb_frames,sample_rate,channels:format=duration",
    "-of", "json", path,
  ], { encoding: "utf8" }));
  assert.equal(probe(join(dir, mkv.object_key)).streams[0].duration, undefined);

  for (const asset of [mp4, mkv]) {
    await t.test(asset.object_key + " rejects an audio-only selection", async () => {
      await assert.rejects(renderCanvasMedia(
        storage, asset, { output: "video", start: 2, end: 3, preserveResolution: true }, signal,
        async () => { assert.fail("audio-only clip must not be delivered as video"); },
      ), { status: 400, message: /所选区间没有视频画面/ });
    });
  }
  await renderCanvasMedia(storage, mp4, { output: "audio", start: 2, end: 3 }, signal, async (path, mime) => {
    assert.equal(mime, "audio/wav");
    assert.ok(Math.abs(Number(probe(path).format.duration) - 1) < 1024 / 44100);
  });
  await t.test("separates an embedded audio track shorter than the video", async () => {
    const shortSound = await fixture("short-audio-with-gaps", "mp4", {
      videoLength: 3, audioDelay: 0.75, audioLength: 1,
    });
    for (const range of [{}, { start: 0.5, end: 2.5 }]) {
      const start = range.start ?? 0;
      const end = range.end ?? 3;
      await renderCanvasMedia(storage, shortSound, { output: "audio", preserveAudio: true, ...range }, signal, async (path, mime) => {
        const { streams, format } = probe(path);
        assert.equal(mime, "audio/wav");
        assert.equal(streams.length, 1);
        assert.deepEqual([streams[0].codec_type, streams[0].sample_rate, streams[0].channels], ["audio", "44100", 1]);
        assert.equal(Number(format.duration), end - start);
        const samples = execFileSync("ffmpeg", ["-v", "error", "-i", path, "-c:a", "pcm_s16le", "-f", "s16le", "-"]);
        const section = (from: number, to: number) => samples.subarray(
          Math.round((from - start) * 44100) * 2, Math.round((to - start) * 44100) * 2,
        );
        assert.ok(section(0.55, 0.65).every(byte => byte === 0), "preserve silence before the audio track");
        assert.ok(section(1, 1.25).some(byte => byte !== 0), "retain the sound at its original time");
        assert.ok(section(2, 2.25).every(byte => byte === 0), "pad silence after the audio track");
      });
    }
    const subHundredMsGap = await fixture("short-audio-60ms-gap", "mp4", {
      videoLength: 1.5, audioDelay: 0.08, audioLength: 0.5,
    });
    const gapStart = Number(probe(join(dir, subHundredMsGap.object_key)).streams[1].start_time);
    assert.ok(gapStart > 0.05 && gapStart < 0.09, `expected sub-100ms audio start_time, got ${gapStart}`);
    await renderCanvasMedia(storage, subHundredMsGap, { output: "audio", preserveAudio: true }, signal, async (path) => {
      const samples = execFileSync("ffmpeg", ["-v", "error", "-i", path, "-c:a", "pcm_s16le", "-f", "s16le", "-"]);
      const leading = samples.subarray(0, Math.round(0.05 * 44100) * 2);
      const active = samples.subarray(Math.round(0.1 * 44100) * 2, Math.round(0.25 * 44100) * 2);
      assert.ok(leading.every(byte => byte === 0), "preserve sub-100ms leading silence gap");
      assert.ok(active.some(byte => byte !== 0), "retain audio samples after sub-100ms gap");
    });
    const faststart = join(dir, "faststart-src");
    execFileSync("ffmpeg", [
      "-v", "error", "-nostdin", "-f", "lavfi", "-i", "testsrc2=size=96x64:rate=12:duration=2",
      "-c:v", "libx264", "-threads", "1", "-movflags", "+faststart", "-f", "mp4", faststart,
    ]);
    const validBytes = await readFile(faststart);
    const truncated = join(dir, "truncated-body");
    await writeFile(truncated, Buffer.concat([validBytes.subarray(0, Math.floor(validBytes.length * 0.6)), Buffer.alloc(4096, 0xff)]));
    await assert.rejects(
      renderCanvasMedia(storage, { object_key: "truncated-body", size: (await stat(truncated)).size }, { output: "video", start: 0, end: 1.8 }, signal, async () => {
        assert.fail("corrupted stream must fail with DomainError");
      }),
      (err: unknown) => err instanceof DomainError && (err.status === 400 || err.status === 413),
    );
  });
  const delayed = await fixture("delayed-video", "mp4", { videoDelay: 2 });
  const [lateVideo, earlyAudio] = probe(join(dir, delayed.object_key)).streams;
  assert.deepEqual([Number(lateVideo.start_time), Number(earlyAudio.start_time)], [2, 0]);
  await t.test("canvas video import keeps audio before the first picture", async () => {
    const imported = join(dir, "imported-delayed.mp4");
    await normalizeReference(join(dir, delayed.object_key), imported, "video", signal, mediaCommand, "canvas");
    const [video, audio] = probe(imported).streams;
    assert.ok(Math.abs(Number(video.start_time) - Number(audio.start_time) - 2) < 0.08);
  });
  for (const [asset, start, end] of [[mp4, 0.5, 1.3], [delayed, 2.25, 2.75]] as const) {
    await renderCanvasMedia(storage, asset, { output: "video", start, end, preserveResolution: true }, signal, async (path, mime) => {
      assert.equal(mime, "video/mp4");
      const [video, audio] = probe(path).streams;
      assert.equal(video.codec_type, "video");
      assert.ok(Number(video.nb_frames) > 0);
      assert.equal(audio.codec_type, "audio");
    });
  }

  await t.test("poster reads the selected interval of a delayed picture track", async () => {
    for (const [range, frames] of [[{}, 10], [{ start: 2, end: 3 }, 10], [{ start: 1.6, end: 2.6 }, 6]] as const) {
      await renderCanvasMedia(storage, delayed, { output: "gif", ...range }, signal, async (path, mime) => {
        assert.equal(mime, "image/gif");
        assert.ok(Math.abs(Number(probe(path).format.duration) - frames / 10) < 0.01);
      });
    }
    await assert.rejects(renderCanvasMedia(storage, delayed, { output: "gif", start: 0.5, end: 1.5 }, signal,
      async () => { assert.fail("no pictures in the requested poster interval"); }), { status: 400 });
  });

  for (const speed of [1, 2]) {
    await t.test("leading audio keeps its offset with delayed video at " + speed + "×", async () => {
      await renderCanvasMedia(storage, delayed, {
        output: "video", start: 1.5, end: 3, speed, ...(speed === 1 && { preserveResolution: true }),
      }, signal, async (path, mime) => {
        assert.equal(mime, "video/mp4");
        const result = probe(path), [video, audio] = result.streams;
        const expectedGap = (Number(lateVideo.start_time) - 1.5) / speed;
        assert.ok(Math.abs(Number(video.start_time) - Number(audio.start_time) - expectedGap) < 0.08);
        assert.ok(Math.abs(Number(result.format.duration) - 1.5 / speed) < 0.1);
      });
    });
  }
  await t.test("speed changes scale delayed audio on the same timeline", async () => {
    const asset = await fixture("delayed-audio", "mp4", { audioDelay: 1.5, videoLength: 4 });
    const input = probe(join(dir, asset.object_key)).streams;
    assert.ok(Number(input[1].start_time) > 1.4);
    await renderCanvasMedia(storage, asset, { output: "video", start: 0.5, end: 3.5, speed: 2 }, signal, async path => {
      const [video, audio] = probe(path).streams;
      const expectedGap = (Number(input[1].start_time) - 0.5) / 2;
      assert.ok(Math.abs(Number(audio.start_time) - Number(video.start_time) - expectedGap) < 0.08);
    });
  });
  await t.test("poster duration comes from the picture track in Matroska and WebM", async () => {
    for (const format of ["matroska", "webm"]) {
      const asset = await fixture("poster-" + format, format, { videoDelay: 2 });
      assert.equal(probe(join(dir, asset.object_key)).streams[0].duration, undefined);
      await renderCanvasMedia(storage, asset, { output: "gif" }, signal, async (path, mime) => {
        assert.equal(mime, "image/gif");
        const result = probe(path);
        assert.equal(Number(result.streams[0].nb_frames), 10);
        assert.equal(Number(result.format.duration), 1);
      });
    }
  });
  await t.test("posters with no stream timing tags use the observed frames and still enforce the duration limit", async () => {
    const withoutTimingTags = async (key: string, seconds: number) => {
      const asset = await fixture(key, "matroska", { videoDelay: 2, videoLength: seconds });
      const path = join(dir, key);
      const bytes = await readFile(path);
      let tag = bytes.indexOf("DURATION");
      assert.ok(tag >= 0);
      while (tag >= 0) {
        bytes.write("UNLISTED", tag, "ascii");
        tag = bytes.indexOf("DURATION", tag + 8);
      }
      await writeFile(path, bytes);
      return asset;
    };
    const short = await withoutTimingTags("tagless-short", 1);
    await renderCanvasMedia(storage, short, { output: "gif" }, signal, async path => {
      assert.equal(Number(probe(path).streams[0].nb_frames), 10);
    });
    await renderCanvasMedia(storage, short, { output: "video", reverse: true, end: 4 }, signal, async path => {
      const result = probe(path), [video, audio] = result.streams;
      assert.ok(Math.abs(Number(video.start_time) - Number(audio.start_time) - 1) < 0.1);
      assert.ok(Math.abs(Number(result.format.duration) - 4) < 0.1);
    });
    const long = await withoutTimingTags("tagless-long", 16);
    await assert.rejects(renderCanvasMedia(storage, long, { output: "gif" }, signal,
      async () => { assert.fail("an overlong GIF must not be truncated and delivered"); }),
    { status: 400, message: /时长需在/ });
  });
  await t.test("reverse keeps front and tail gaps on the original shared interval", async () => {
    for (const [start, end, speed, pictureStart] of [[1.5, 3, 1, 0], [1.5, 3.5, 1, 0.5], [0, 4, 2, 0.5]]) {
      await renderCanvasMedia(storage, delayed, { output: "video", start, end, speed, reverse: true }, signal, async (path, mime) => {
        assert.equal(mime, "video/mp4");
        const result = probe(path), [video, audio] = result.streams;
        assert.equal(video.codec_type, "video");
        assert.equal(audio.codec_type, "audio");
        assert.ok(Math.abs(Number(video.start_time) - Number(audio.start_time) - pictureStart) < 0.09);
        assert.ok(Math.abs(Number(result.format.duration) - (end - start) / speed) < 0.1);
      });
    }
  });
});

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
  assert.deepEqual(await renderSize("pal", { lighting: { brightness: 0.1, contrast: 1, saturation: 1 } }), [768, 576]);
  assert.deepEqual(await renderSize("pal", { upscale: 2 }), [1536, 1152]);
  assert.deepEqual(await renderSize("pal", { rotation: 90, interpolate: 48 }), [576, 768]);
  const pal = join(dir, "pal"), rotated = join(dir, "rotated");
  const withMatrix = spawnSync("ffmpeg", ["-v", "error", "-display_rotation", "90", "-i", pal, "-map", "0", "-c", "copy", "-f", "mp4", rotated]);
  if (withMatrix.status !== 0) {
    // FFmpeg 5 writes the display matrix through track metadata.
    execFileSync("ffmpeg", ["-y", "-v", "error", "-i", pal, "-map", "0", "-c", "copy", "-metadata:s:v:0", "rotate=90", "-f", "mp4", rotated]);
  }
  assert.deepEqual(await renderSize("rotated", { preserveResolution: true }), [576, 768]);
  assert.deepEqual(await renderSize("rotated", { upscale: 2 }), [1152, 1536]);
});

test("native audio at 0.10× and 10× preserves duration, stereo pitches and sample rate within the clip limits", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "native-audio-speed-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const key = "stereo";
  const sampleRate = 96000;
  execFileSync("ffmpeg", [
    "-v", "error", "-f", "lavfi", "-i",
    `aevalsrc=0.2*sin(2*PI*440*t)|0.2*sin(2*PI*660*t):s=${sampleRate}:d=31:c=stereo`,
    "-c:a", "pcm_s16le", "-f", "wav", join(dir, key),
  ]);
  const storage = new DiskStorage(dir);
  const asset = { object_key: key, size: (await stat(join(dir, key))).size };
  const signal = new AbortController().signal;
  for (const speed of [0.1, 10]) {
    await renderCanvasMedia(storage, asset, { output: "audio", preserveAudio: true, start: 1, end: 5, speed }, signal, async (path, mime) => {
      assert.equal(mime, "audio/wav");
      const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries",
        "stream=codec_type,sample_rate,channels:format=duration", "-of", "json", path], { encoding: "utf8" }));
      assert.deepEqual(probe.streams, [{ codec_type: "audio", sample_rate: String(sampleRate), channels: 2 }]);
      const expected = 4 / speed;
      assert.ok(Math.abs(Number(probe.format.duration) - expected) < 0.001, `expected ${expected}s at ${speed}×`);
      const audio = execFileSync("ffmpeg", ["-v", "error", "-ss", String(expected / 2 - 0.1), "-i", path,
        "-t", "0.2", "-c:a", "pcm_s16le", "-f", "s16le", "pipe:1"]);
      const crossings = [0, 0];
      for (let i = 0; i < 2; i++) {
        for (let offset = 4 + i * 2; offset < audio.length; offset += 4) {
          if (audio.readInt16LE(offset - 4) <= 0 && audio.readInt16LE(offset) > 0) crossings[i]++;
        }
      }
      for (const [channel, pitch] of [440, 660].entries()) {
        assert.ok(Math.abs(crossings[channel] / 0.2 - pitch) < 10, `channel ${channel} must retain ${pitch} Hz at ${speed}×`);
      }
    });
  }

  // The edited-audio importer accepts 80 ms and longer. Keep the boundary sample-accurate at 10×.
  await renderCanvasMedia(storage, asset, { output: "audio", preserveAudio: true, start: 1, end: 1.8, speed: 10 }, signal, async path => {
    const audio = execFileSync("ffmpeg", ["-v", "error", "-i", path, "-c:a", "pcm_s16le", "-f", "s16le", "pipe:1"]);
    assert.ok(Math.abs(audio.length / (sampleRate * 2 * 2) - 0.08) < 0.0001);
    assert.ok(audio.some(byte => byte !== 0));
  });

  const unexpectedOutput = async () => { assert.fail("invalid speed request must not produce output"); };
  for (const output of ["video", "audio"]) {
    for (const speed of [0.1, 0.24, 4.01, 10]) {
      await assert.rejects(renderCanvasMedia(storage, asset, { output, speed, end: 4 }, signal, unexpectedOutput), /剪辑参数无效/);
    }
  }
  for (const speed of [0.09, 10.01]) {
    await assert.rejects(renderCanvasMedia(storage, asset, { output: "audio", preserveAudio: true, speed }, signal, unexpectedOutput), /剪辑参数无效/);
  }
  await assert.rejects(renderCanvasMedia(storage, asset, { output: "audio", preserveAudio: true, start: 1, end: 1.79, speed: 10 }, signal, unexpectedOutput), /0.08 秒/);
  await assert.rejects(renderCanvasMedia(storage, asset, { output: "audio", preserveAudio: true, speed: 0.1 }, signal, unexpectedOutput), /5 分钟/);
  await assert.rejects(renderCanvasMedia(storage, asset, { output: "audio", preserveAudio: true, speed: 0.1, end: 20 }, signal, unexpectedOutput), /容量限制/);
});
