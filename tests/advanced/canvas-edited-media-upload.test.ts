import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { imageSettingsFixture } from "../helpers/image-settings.js";

test("edited WAV upload retains private PCM and the ordinary audio importer remains compatible", async t => {
  const f = await imageSettingsFixture();
  t.after(f.cleanup);
  const wav = join(f.directory, "test-source.wav");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=0.4",
    "-ac", "6", "-c:a", "pcm_s16le", wav]);
  const source = await readFile(wav);
  const upload = (kind: string, bytes: Buffer) => fetch(f.url + "/api/assets?kind=" + kind, {
    method: "POST", headers: { Cookie: "fm_session=" + f.tokens[0], "Content-Type": "application/octet-stream" },
    body: new Uint8Array(bytes),
  });
  for (const kind of ["edited-audio", "audio"]) {
    const response = await upload(kind, source);
    assert.equal(response.status, 200);
    const asset = await response.json();
    assert.equal(asset.mime, "audio/wav");
    assert.equal(asset.kind, "ref_audio");
    const path = "/media/" + asset.id;
    assert.equal((await f.request("GET", path, undefined, 1)).status, 404);
    const original = await fetch(f.url + path, { headers: { Cookie: "fm_session=" + f.tokens[0] } });
    assert.equal(original.status, 200);
    const result = join(f.directory, kind + ".wav");
    await writeFile(result, Buffer.from(await original.arrayBuffer()));
    const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries",
      "stream=channels,sample_rate,channel_layout", "-of", "json", result], { encoding: "utf8" }));
    assert.equal(probe.streams.length, 1);
    const track = probe.streams[0];
    assert.deepEqual([track.channels, track.sample_rate], kind === "audio" ? [2, "32000"] : [6, "48000"]);
    if (kind === "edited-audio") {
      assert.equal(track.channel_layout, "5.1");
      const pcm = (path: string) => execFileSync("ffmpeg", ["-v", "error", "-i", path, "-f", "s16le", "-"]);
      assert.deepEqual(pcm(result), pcm(wav));
    }
  }
  assert.equal((await upload("edited-audio", Buffer.from("invalid"))).status, 400);
});

test("private native video survives clip, canvas import and download with both audio tracks", async t => {
  const f = await imageSettingsFixture();
  t.after(f.cleanup);
  const headers = { Cookie: "fm_session=" + f.tokens[0] };
  const path = join(f.directory, "test-source.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=blue:size=4096x2160:rate=12:duration=0.5",
    "-f", "lavfi", "-i", "anullsrc=channel_layout=5.1:sample_rate=48000:duration=0.5",
    "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=192000:duration=0.5", "-map", "0:v", "-map", "1:a", "-map", "2:a",
    "-c:v", "libx264", "-threads", "2", "-preset", "ultrafast", "-c:a:0", "aac", "-c:a:1", "alac", path]);
  const upload = (kind: string, bytes: Uint8Array<ArrayBuffer>) => fetch(f.url + "/api/assets?kind=" + kind,
    { method: "POST", headers, body: bytes });
  const source = await upload("edited-video", new Uint8Array(await readFile(path)));
  assert.equal(source.status, 200);
  const { id } = await source.json();
  const clip = await fetch(f.url + "/api/assets/" + id + "/clip", {
    method: "POST", headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ output: "video", preserveResolution: true, start: 0.1, end: 0.4 }),
  });
  assert.equal(clip.status, 200);
  const blob = new Uint8Array(await clip.arrayBuffer());
  const saved = await upload("edited-video", blob);
  assert.equal(saved.status, 200);
  const asset = await saved.json();
  assert.deepEqual([asset.kind, asset.w, asset.h, asset.has_audio], ["ref_video", 4096, 2160, true]);
  const media = "/media/" + asset.id;
  assert.equal((await f.request("GET", media, undefined, 1)).status, 404);
  const download = await fetch(f.url + media, { headers });
  assert.equal(download.status, 200);
  const file = join(f.directory, "result.mp4");
  await writeFile(file, Buffer.from(await download.arrayBuffer()));
  const streams = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries",
    "stream=codec_name,channels,sample_rate,channel_layout,width,height", "-of", "json", file], { encoding: "utf8" })).streams;
  assert.deepEqual(streams, [{ codec_name: "h264", width: 4096, height: 2160 },
    { codec_name: "aac", channels: 6, sample_rate: "48000", channel_layout: "5.1" },
    { codec_name: "alac", channels: 1, sample_rate: "192000", channel_layout: "mono" }]);
  assert.equal((await upload("edited-audio", blob)).status, 400);
  assert.equal((await upload("edited-video", blob.subarray(0, Math.floor(blob.length / 2)))).status, 400);
  await f.db.query("UPDATE storage_capacity SET quota=used+reserved WHERE singleton");
  assert.equal((await upload("edited-video", blob)).status, 507);
});
