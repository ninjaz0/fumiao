import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";
import { verifyFilmVideoDuration } from "@fumiao/original-api/film-render.js";
import { OriginalApiTokens } from "@fumiao/original-api/tokens.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { canvasesFixture } from "../helpers/canvases.js";

function probeMovie(path: string) {
  const json = execFileSync("ffprobe", [
    "-v", "error", "-show_entries",
    "stream=codec_type,codec_name,width,height,start_time,duration,nb_frames:format=duration",
    "-of", "json", path,
  ], { encoding: "utf8" });
  return JSON.parse(json) as {
    format: { duration: string };
    streams: {
      codec_type: string;
      codec_name: string;
      width?: number;
      height?: number;
      start_time: string;
      duration: string;
      nb_frames: string;
    }[];
  };
}

test("film export rejects a video track that ends before the audio or requested animation", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "studio-film-duration-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "short-picture.mp4");
  execFileSync("ffmpeg", [
    "-v", "error", "-f", "lavfi", "-i", "color=s=32x32:r=24:d=0.75",
    "-f", "lavfi", "-i", "sine=duration=2", "-c:v", "libx264", "-threads", "1", "-c:a", "aac", path,
  ]);
  const signal = AbortSignal.timeout(10_000);
  await assert.rejects(verifyFilmVideoDuration(path, signal), /影片录制不完整/);
  await assert.rejects(verifyFilmVideoDuration(path, signal, 3), /影片录制不完整/);
});

test("creative-film API preserves original frames and audio around a private reshoot", async (t) => {
  const f = await canvasesFixture();
  t.after(() => f.cleanup());
  const app = await createOriginalApp(f.p);
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");

  const dir = await mkdtemp(join(tmpdir(), "studio-film-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const original = join(dir, "source.mp4");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=red:s=160x90:r=24:d=2",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=2",
    "-vf",
    "drawbox=x=0:y=0:w=iw:h=ih:color=lime:t=fill:enable='gte(t,1.5)'",
    "-af",
    "volume=0:enable='between(t,0.85,1.2)'",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    original,
  ]);
  const sheet = await sharp({
    create: { width: 320, height: 180, channels: 3, background: "blue" },
  })
    .png()
    .toBuffer();
  async function upload(data: Buffer, mime: string) {
    const stored = await f.p.upload(f.admin, f.workspace.id, data, mime);
    const {
      rows: [row],
    } = await f.db.query("SELECT public_id FROM assets WHERE id=$1", [
      stored.id,
    ]);
    return String(row.public_id);
  }
  const video = await upload(await readFile(original), "video/mp4");
  const grid = await upload(sheet, "image/png");
  const tokens = new OriginalApiTokens(f.p);
  const reader = await tokens.create(
    f.admin,
    { name: "Film read", scopes: ["asset:read"] },
    String(f.workspace.public_id),
  );
  const writer = await tokens.create(
    f.admin,
    { name: "Film write", scopes: ["asset:write"] },
    String(f.workspace.public_id),
  );
  const request = {
    tool: "reshoot",
    film: { seconds: 2, start: 0.51, end: 1.49, ratio: "9:16", x: 0.5, y: 0.5 },
    grid,
    video,
    resolution: 480,
  };
  const origin = await app.getUrl();
  const send = (token: string | null, body: unknown = request) =>
    fetch(`${origin}/api/assets/film/render`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  assert.equal((await send(null)).status, 401);
  assert.equal((await send(writer.token)).status, 403);
  assert.equal(
    (
      await send(reader.token, {
        ...request,
        video: "https://example.test/video.mp4",
      })
    ).status,
    400,
  );
  assert.equal(
    (await send(reader.token, { ...request, video: "f".repeat(32) })).status,
    404,
  );

  const result = await send(reader.token);
  assert.equal(result.status, 200, result.ok ? undefined : await result.text());
  assert.equal(result.headers.get("content-type"), "video/mp4");
  const output = join(dir, "film.mp4");
  await writeFile(output, Buffer.from(await result.arrayBuffer()));
  const probe = probeMovie(output);
  const picture = probe.streams.find((s) => s.codec_type === "video");
  const audio = probe.streams.find((s) => s.codec_type === "audio");
  assert.ok(picture?.width && picture.height && audio);
  assert.equal(picture.codec_name, "h264");
  assert.equal(audio.codec_name, "aac");
  assert.equal(picture.height, 480);
  assert.ok(Math.abs(picture.width / picture.height - 16 / 9) < 0.01);
  for (const track of [picture, audio]) {
    assert.ok(Math.abs(Number(track.start_time)) < 1 / 24);
    assert.ok(Math.abs(Number(track.duration) - 2) <= 1 / 24);
  }
  assert.ok(Math.abs(Number(probe.format.duration) - 2) <= 1 / 24);
  function colorAt(path: string, at: number) {
    const rgb = execFileSync("ffmpeg", [
      "-v",
      "error",
      "-ss",
      String(at),
      "-i",
      path,
      "-frames:v",
      "1",
      "-vf",
      "scale=1:1",
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "pipe:1",
    ]);
    assert.equal(rgb.length, 3);
    return rgb;
  }
  for (const [at, expected] of [
    [0.2, 0],
    [0.5, 0],
    [1, 2],
    [1.75, 1],
  ] as const) {
    const rgb = colorAt(output, at);
    assert.ok(
      rgb.every((level, channel) => channel === expected ? level > 160 : level < 80),
      `frame at ${at}: ${[...rgb]}`,
    );
  }
  function allColors(path: string) {
    return execFileSync("ffmpeg", [
      "-v",
      "error",
      "-i",
      path,
      "-map",
      "0:v:0",
      "-vf",
      "scale=1:1",
      "-fps_mode",
      "passthrough",
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "pipe:1",
    ]);
  }
  const replacement = allColors(output);
  const lastReshootFrame = replacement.subarray(-3);
  assert.ok(lastReshootFrame[1] > 160 && lastReshootFrame[0] < 80);
  for (const [at, audible] of [[0.2, true], [1, false], [1.7, true]] as const) {
    const pcm = execFileSync("ffmpeg", [
      "-v",
      "error",
      "-ss",
      String(at),
      "-i",
      output,
      "-map",
      "0:a:0",
      "-t",
      "0.08",
      "-ac",
      "1",
      "-ar",
      "8000",
      "-f",
      "s16le",
      "pipe:1",
    ]);
    let peak = 0;
    for (let i = 0; i + 1 < pcm.length; i += 2)
      peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)));
    assert.ok(audible ? peak > 500 : peak < 50, `audio peak at ${at}: ${peak}`);
  }

  const variableRate = join(dir, "silent-vfr.mp4");
  execFileSync("ffmpeg", [
    "-v", "error", "-i", original, "-an", "-vf", "select='lt(n,2)+eq(n,17)+gte(n,36)'",
    "-fps_mode", "vfr", "-c:v", "libx264", "-threads", "1", variableRate,
  ]);
  const silentVideo = await upload(await readFile(variableRate), "video/mp4");
  const fullReshoot = await send(reader.token, {
    ...request, video: silentVideo, film: { ...request.film, start: 0, end: 3 },
  });
  assert.equal(fullReshoot.status, 200, fullReshoot.ok ? undefined : await fullReshoot.text());
  const silentOutput = join(dir, "full-reshoot.mp4");
  await writeFile(silentOutput, Buffer.from(await fullReshoot.arrayBuffer()));
  const silentTracks = probeMovie(silentOutput).streams;
  assert.deepEqual(silentTracks.map((s) => s.codec_type), ["video"]);
  const originalDuration = Number(probeMovie(variableRate).format.duration);
  assert.ok(Math.abs(Number(silentTracks[0].duration) - originalDuration) <= 1 / 24);
  for (const at of [0, 1.9]) assert.ok(colorAt(silentOutput, at)[2] > 160);

  // Every top-row keyframe is red and every other keyframe is blue. The
  // transition from the fourth to the fifth keyframe mixes both colors.
  const columns = Buffer.alloc(320 * 180 * 3);
  for (let i = 0; i < columns.length; i += 3) {
    columns[i + (i < 320 * 45 * 3 ? 0 : 2)] = 255;
  }
  const sixteen = await upload(
    await sharp(columns, {
      raw: { width: 320, height: 180, channels: 3 },
    })
      .png()
      .toBuffer(),
    "image/png",
  );
  const generated = await send(reader.token, {
    tool: "video-generate",
    film: { seconds: 5 },
    grid: sixteen,
    gridSide: 4,
    resolution: 480,
  });
  assert.equal(
    generated.status,
    200,
    generated.ok ? undefined : await generated.text(),
  );
  const animated = join(dir, "interpolated.mp4");
  await writeFile(animated, Buffer.from(await generated.arrayBuffer()));
  const animation = probeMovie(animated).streams;
  assert.equal(animation.length, 1);
  assert.equal(animation[0].codec_type, "video");
  assert.equal(Number(animation[0].nb_frames), 5 * 24);
  assert.ok(Math.abs(Number(animation[0].duration) - 5) < 1 / 24);
  const finalSecond = colorAt(animated, 4.9);
  assert.ok(finalSecond[2] > 160 && finalSecond[0] < 80);
  const frames = allColors(animated);
  const first = frames.subarray(0, 3);
  const last = frames.subarray(-3);
  assert.ok(first[0] > 160 && first[2] < 80);
  assert.ok(last[2] > 160 && last[0] < 80);
  let blended = false;
  for (let offset = 0; offset + 2 < frames.length; offset += 3) {
    if (frames[offset] > 35 && frames[offset + 2] > 35) {
      blended = true;
      break;
    }
  }
  assert.ok(
    blended,
    "the decoded output includes a frame blending red and blue",
  );
});
