import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";
import { verifyFilmVideoDuration } from "@fumiao/original-api/film-render.js";
import { prepareFilmReshoot } from "@fumiao/original-api/film-reshoot.js";
import { OriginalApiTokens } from "@fumiao/original-api/tokens.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { canvasesFixture } from "../helpers/canvases.js";

function probeMovie(path: string) {
  const json = execFileSync("ffprobe", [
    "-v", "error", "-show_entries",
    "stream=codec_type,codec_name,width,height,start_time,duration,nb_frames,color_range,color_space,color_transfer,color_primaries:format=duration",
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
      color_range?: string;
      color_space?: string;
      color_transfer?: string;
      color_primaries?: string;
    }[];
  };
}

function moviePackets(path: string, stream: string) {
  const raw = execFileSync("ffprobe", [
    "-v", "error", "-select_streams", stream, "-show_data_hash", "sha256",
    "-show_entries", "packet=pts_time,dts_time,duration_time,data_hash,flags", "-of", "json", path,
  ], { encoding: "utf8" });
  return (JSON.parse(raw) as { packets: {
    pts_time: string; dts_time: string; duration_time?: string; data_hash: string; flags: string;
  }[] }).packets.filter((packet) => !packet.flags.includes("D"));
}

// Decode at native size before reading the center pixel. FFmpeg 5's scaler
// can apply a different YUV matrix when resizing directly to one RGB pixel.
const centerPixel = "format=rgb24,crop=1:1";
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
    centerPixel,
    "-pix_fmt",
    "rgb24",
    "-f",
    "rawvideo",
    "pipe:1",
  ]);
  assert.equal(rgb.length, 3);
  return rgb;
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
    `${centerPixel},settb=1/24,setpts=N`,
    "-enc_time_base:v",
    "1/24",
    "-fps_mode",
    "passthrough",
    "-pix_fmt",
    "rgb24",
    "-f",
    "rawvideo",
    "pipe:1",
  ]);
}

const sourceTimeline = (source: string) => prepareFilmReshoot({
  source, start: 0, end: 3, resolution: 480, signal: AbortSignal.timeout(10_000),
});

// The small FFmpeg fixture uses 32-bit boxes. The returned slices share its bytes.
function mp4Children(parent: Buffer, type: string) {
  const children: Buffer[] = [];
  for (let offset = 0; offset < parent.length;) {
    const size = parent.readUInt32BE(offset);
    assert.ok(size >= 8 && offset + size <= parent.length);
    if (parent.toString("ascii", offset + 4, offset + 8) === type)
      children.push(parent.subarray(offset + 8, offset + size));
    offset += size;
  }
  return children;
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
    "drawbox=x=0:y=0:w=iw:h=ih:color=lime:t=fill:enable='gte(t,1.5)',scale=out_color_matrix=bt709:out_range=full,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=full",
    "-map", "0:v:0", "-map", "1:a:0", "-map", "1:a:0",
    "-filter:a:0", "volume=0",
    "-filter:a:1",
    "volume=0:enable='between(t,0.85,1.2)'",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuvj420p",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "pc",
    "-c:a",
    "aac",
    "-disposition:a:0", "0", "-disposition:a:1", "default",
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

  await t.test("copies the default AAC track and preserves colors outside a fractional cut", async () => {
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
    assert.deepEqual(
      moviePackets(output, "a:0").map((packet) => packet.data_hash),
      moviePackets(original, "a:1").map((packet) => packet.data_hash),
      "the original default AAC track survives the reshoot packet-for-packet",
    );
    assert.deepEqual(
      [picture.color_space, picture.color_primaries, picture.color_transfer, picture.color_range],
      ["bt709", "bt709", "bt709", "tv"],
    );
    assert.equal(picture.height, 480);
    assert.ok(Math.abs(picture.width / picture.height - 16 / 9) < 0.01);
    for (const [track, tolerance] of [[picture, 1 / 24], [audio, 1 / 44100]] as const) {
      assert.ok(Math.abs(Number(track.start_time)) < tolerance);
      assert.ok(Math.abs(Number(track.duration) - 2) <= tolerance);
    }
    assert.ok(Math.abs(Number(probe.format.duration) - 2) <= 1 / 24);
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
      if (at < request.film.start || at >= request.film.end) {
        const source = colorAt(original, at);
        assert.ok(
          rgb.every((level, channel) => Math.abs(level - source[channel]) <= 8),
          `original and reshoot RGB at ${at}s: ${[...source]} and ${[...rgb]}`,
        );
      }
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
  });

  await t.test("keeps the MP4 movie clock across AAC priming and fractional final packets", async () => {
    const delayed = join(dir, "fragmented.mp4");
    execFileSync("ffmpeg", [
      "-v", "error", "-itsoffset", "0.4", "-t", "1.6", "-i", original, "-i", original,
      "-map", "0:v:0", "-map", "1:a:1", "-c", "copy", "-movflags", "+frag_keyframe+delay_moov+default_base_moof",
      "-use_editlist", "1", "-avoid_negative_ts", "disabled", delayed,
    ]);
    const delayedPlan = await sourceTimeline(delayed);
    const delayedPackets = moviePackets(delayed, "v:0").sort((a, b) => Number(a.pts_time) - Number(b.pts_time));
    const delayedLast = delayedPackets.at(-1)!;
    assert.ok(delayedPlan.pictureStart > 300_000);
    assert.equal(delayedPlan.pictureEnd, Math.round((Number(delayedLast.pts_time) + Number(delayedLast.duration_time)) * 1_000_000));
    const delayedVideo = await upload(await readFile(delayed), "video/mp4");
    const exportResult = await send(reader.token, { ...request, video: delayedVideo });
    assert.equal(exportResult.status, 200, exportResult.ok ? undefined : await exportResult.text());
    const edited = join(dir, "edited-fragment.mp4");
    await writeFile(edited, Buffer.from(await exportResult.arrayBuffer()));
    const editedPackets = moviePackets(edited, "v:0");
    const editedLast = editedPackets.at(-1)!;
    const originalStart = Number(delayedPackets[0].pts_time);
    const originalEnd = Number(delayedLast.pts_time) + Number(delayedLast.duration_time);
    const tracks = probeMovie(edited).streams;
    const picture = tracks.find((s) => s.codec_type === "video")!;
    const sound = tracks.find((s) => s.codec_type === "audio")!;
    assert.ok(Math.abs(Number(editedPackets[0].pts_time) - originalStart) < 0.001, "first visible frame keeps its movie time");
    assert.ok(Math.abs(Number(editedLast.pts_time) - Number(delayedLast.pts_time)) < 0.001, "last visible frame keeps its movie time");
    // FFprobe 5 can omit the duration of the last VFR packet. The delivered
    // MP4 track includes its full presentation span, including that sample.
    const editedEnd = Number(picture.start_time) + Number(picture.duration);
    assert.ok(Math.abs(editedEnd - originalEnd) < 0.001, `picture ends at ${editedEnd}s, expected ${originalEnd}s`);
    assert.ok(Math.abs(Number(sound.start_time)) <= 1 / 44100);
    assert.ok(Math.abs(Number(sound.duration) - 2) <= 1 / 44100, `edited AAC duration: ${sound.duration}`);
    const editedAudio = moviePackets(edited, "a:0");
    const tail = editedAudio.at(-1)!;
    assert.equal(Math.round(Number(tail.pts_time) * 44100) + Math.round(Number(tail.duration_time) * 44100),
      2 * 44100, "the final AAC packet ends at the last source sample");
    const audioPayloads = (packets: typeof editedAudio) => packets
      .filter((packet) => Number(packet.pts_time) >= 0)
      .map((packet) => [packet.pts_time, packet.data_hash]);
    assert.deepEqual(audioPayloads(editedAudio), audioPayloads(moviePackets(delayed, "a:0")));
  });

  await t.test("preserves both ends of an ordinary MP4 edit starting inside an AAC packet", async () => {
    const bytes = await readFile(original);
    const [moov] = mp4Children(bytes, "moov");
    const movieTimescale = mp4Children(moov, "mvhd")[0].readUInt32BE(12);
    const editDuration = 84231 * movieTimescale / 44100;
    assert.ok(Number.isSafeInteger(editDuration));
    for (const track of mp4Children(moov, "trak")) {
      const [media] = mp4Children(track, "mdia");
      if (mp4Children(media, "hdlr")[0].toString("ascii", 8, 12) !== "soun") continue;
      assert.equal(mp4Children(media, "mdhd")[0].readUInt32BE(12), 44100);
      const [edit] = mp4Children(mp4Children(track, "edts")[0], "elst");
      assert.equal(edit[0], 0);
      assert.equal(edit.readUInt32BE(4), 1);
      edit.writeUInt32BE(editDuration, 8); // The edit length uses the movie clock.
      edit.writeInt32BE(1280, 12); // Media ticks. The first 256 samples of its second AAC packet are skipped.
      mp4Children(track, "tkhd")[0].writeUInt32BE(editDuration, 20);
    }
    const source = join(dir, "partial-audio-edit.mp4");
    await writeFile(source, bytes);
    const packets = moviePackets(source, "a:1");
    assert.equal(Math.round(Number(packets[0].pts_time) * 44100), -256);
    const video = await upload(bytes, "video/mp4");
    const result = await send(reader.token, { ...request, video });
    assert.equal(result.status, 200, result.ok ? undefined : await result.text());
    const output = join(dir, "reshoot-audio-edit.mp4");
    await writeFile(output, Buffer.from(await result.arrayBuffer()));
    const audio = probeMovie(output).streams.find((stream) => stream.codec_type === "audio")!;
    assert.equal(Math.round(Number(audio.start_time) * 44100), 0);
    assert.equal(Math.round(Number(audio.duration) * 44100), 84231);
    const delivered = moviePackets(output, "a:0");
    const identity = ({ pts_time, data_hash }: typeof packets[number]) => [pts_time, data_hash];
    assert.deepEqual(delivered.map(identity), packets.map(identity));
    const tail = delivered.at(-1)!;
    assert.equal(Math.round(Number(tail.pts_time) * 44100) + Math.round(Number(tail.duration_time) * 44100), 84231);
  });

  await t.test("preserves uploaded VFR and retained timestamps through full and partial reshoots", async () => {
    const variableRate = join(dir, "silent-vfr.mp4");
    execFileSync("ffmpeg", [
      "-v", "error", "-i", original, "-an", "-vf", "select='lt(n,2)+eq(n,17)+gte(n,36)'",
      "-fps_mode", "vfr", "-c:v", "libx264", "-threads", "1", variableRate,
    ]);
    const silentVideo = await upload(await readFile(variableRate), "video/mp4");
    const { rows: [stored] } = await f.db.query("SELECT object_key FROM assets WHERE public_id=$1", [silentVideo]);
    const storedPath = join(dir, "uploaded-vfr.mp4");
    await writeFile(storedPath, await f.p.storage.read(stored.object_key));
    assert.equal(Number(probeMovie(storedPath).format.duration), 2);
    const originalPackets = moviePackets(variableRate, "v:0");
    assert.deepEqual(moviePackets(storedPath, "v:0"), originalPackets);

    const legacy = join(dir, "legacy-faststart.mp4");
    execFileSync("ffmpeg", ["-v", "error", "-i", variableRate, "-c", "copy", "-movflags", "+faststart", legacy]);
    assert.equal((await sourceTimeline(legacy)).pictureEnd, 2_000_000);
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

    const partial = await send(reader.token, {
      ...request, video: silentVideo, film: { ...request.film, start: 0.61, end: 1.54 },
    });
    assert.equal(partial.status, 200, partial.ok ? undefined : await partial.text());
    const partialPath = join(dir, "partial-vfr.mp4");
    await writeFile(partialPath, Buffer.from(await partial.arrayBuffer()));
    const pts = moviePackets(partialPath, "v:0").map((packet) => Number(packet.pts_time));
    for (const packet of originalPackets) {
      const before = Number(packet.pts_time);
      if (before < 0.61 || before >= 1.54) assert.ok(pts.includes(before), `missing source PTS ${before}`);
    }
    assert.ok(pts.includes(0.61) && pts.includes(1.54));
    assert.equal(Number(probeMovie(partialPath).format.duration), 2);
  });

  await t.test("renders all 120 frames of a five-second silent storyboard", async () => {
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

});
