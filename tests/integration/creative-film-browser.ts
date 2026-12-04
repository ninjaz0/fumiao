import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import sharp from "sharp";

test("局部重拍保留原片前后画面、时长与音轨，关键帧可以导出", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "creative-film-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const video = join(dir, "source.mp4");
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
    "-af",
    "volume=0:enable='between(t,0.35,1.65)'",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    video,
  ]);
  const input = await readFile(video);
  const grid = await sharp({
    create: { width: 320, height: 180, channels: 3, background: "blue" },
  })
    .png()
    .toBuffer();
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: "ts",
      contents: `
    import {renderToolFilm} from "./apps/web/studio/creative/film-render";
    document.querySelector("button").onclick = () => {
      window.recording = renderToolFilm("reshoot",{seconds:2,start:0.5,end:1.5,ratio:"16:9",x:.5,y:.5},"grid",{video:"source"},new AbortController().signal,()=>{})
        .then(async f=>Array.from(new Uint8Array(await f.arrayBuffer())));
    };`,
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    loader: { ".css": "empty" },
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route("http://localhost/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/media/grid")
      return route.fulfill({ contentType: "image/png", body: grid });
    if (path === "/media/source")
      return route.fulfill({ contentType: "video/mp4", body: input });
    return route.fulfill({
      contentType: "text/html",
      body: "<button>录制</button>",
    });
  });
  await page.goto("http://localhost/");
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    const nextFrame = window.requestAnimationFrame.bind(window);
    HTMLMediaElement.prototype.play = async function () {
      // Playback can start late, and its promise can reach the renderer later still.
      await new Promise((resolve) => setTimeout(resolve, 450));
      await play.call(this);
      await new Promise((resolve) => setTimeout(resolve, 450));
      // The last display refresh arrives after the movie's deadline.
      window.requestAnimationFrame = (draw) =>
        this.currentTime < 1.85
          ? nextFrame(draw)
          : window.setTimeout(() => draw(performance.now()), 500);
    };
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.getByRole("button").click();
  const bytes = await page.evaluate(
    () => (window as unknown as { recording: Promise<number[]> }).recording,
  );
  const output = join(dir, "output");
  await writeFile(output, Buffer.from(bytes));
  const probe = JSON.parse(
    execFileSync(
      "ffprobe",
      ["-v", "error", "-show_streams", "-show_format", "-of", "json", output],
      { encoding: "utf8" },
    ),
  );
  assert.ok(
    probe.streams.some((s: { codec_type: string }) => s.codec_type === "audio"),
  );
  const duration = Number(probe.format.duration || probe.streams[0].duration);
  if (Number.isFinite(duration))
    assert.ok(Math.abs(duration - 2) < 0.35, `duration ${duration}`);
  function pixel(seconds: number) {
    return execFileSync("ffmpeg", [
      "-v",
      "error",
      "-i",
      output,
      "-ss",
      String(seconds),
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
  }
  for (const [time, color] of [
    [0.2, 0],
    [1, 2],
    [1.75, 0],
  ] as const) {
    const rgb = pixel(time);
    assert.ok(
      rgb[color] > 160 && rgb[color === 0 ? 2 : 0] < 80,
      `frame ${time}: ${rgb.toJSON().data}`,
    );
  }
  const pcm = execFileSync("ffmpeg", [
    "-v", "error", "-i", output, "-map", "0:a:0", "-ac", "1",
    "-af", "aresample=8000:first_pts=0", "-f", "s16le", "pipe:1",
  ]);
  for (const [time, audible] of [[0.18, true], [1, false], [1.82, true]] as const) {
    const start = Math.round(time * 8000);
    assert.ok(pcm.length >= (start + 400) * 2, `missing audio at ${time}s`);
    let peak = 0;
    for (let i = start; i < start + 400; i++)
      peak = Math.max(peak, Math.abs(pcm.readInt16LE(i * 2)));
    assert.equal(peak > 500, audible, `audio at ${time}s: peak ${peak}`);
  }
});

test("画布在低帧率录制的两次采样之间仍会更新画面", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import {recordCanvas} from './apps/web/canvas-editor/workbench/record-canvas';
        window.paintTimes = async () => {
          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');
          const times = [];
          await recordCanvas(canvas, 1, (time) => {
            ctx.fillStyle = 'rgb(' + Math.round(time * 255) + ',0,0)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            times.push(time);
          }, new AbortController().signal, undefined, 1);
          return times;
        };`,
    },
    bundle: true,
    write: false,
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const times = await page.evaluate(() =>
    (window as unknown as { paintTimes(): Promise<number[]> }).paintTimes(),
  );
  // One capture interval spans the whole clip. Display refreshes still need fresh pictures.
  assert.ok(times.filter((t) => t > 0.1 && t < 0.9).length >= 2, `paint times: ${times}`);
});

test("静音短片的时长从首帧进入编码器后起算", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "creative-duration-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import {recordCanvas} from './apps/web/canvas-editor/workbench/record-canvas';
        window.recordShortFilm = async () => {
          const cv = document.createElement('canvas');
          const ctx = cv.getContext('2d');
          const captureAfter = performance.now() + 450;
          const blob = await recordCanvas(cv, 1.5, (time) => {
            if (performance.now() < captureAfter) return;
            ctx.fillStyle = 'rgb(' + Math.min(255, time * 130) + ',60,40)';
            ctx.fillRect(0, 0, cv.width, cv.height);
          }, new AbortController().signal);
          return Array.from(new Uint8Array(await blob.arrayBuffer()));
        };
      `,
    },
    bundle: true,
    write: false,
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.evaluate(() => {
    window.MediaRecorder = class extends MediaRecorder {
      constructor(...args: ConstructorParameters<typeof MediaRecorder>) {
        super(...args);
        // Hold delivery of the real start event after the encoder has its first frame.
        this.addEventListener("start", () => {
          const until = performance.now() + 420;
          while (performance.now() < until) { /* main thread busy */ }
        }, { once: true });
      }
    };
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const bytes = await page.evaluate(() =>
    (
      window as unknown as { recordShortFilm(): Promise<number[]> }
    ).recordShortFilm(),
  );
  const output = join(dir, "clip");
  await writeFile(output, Buffer.from(bytes));
  const duration = Number(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "csv=p=0",
        output,
      ],
      { encoding: "utf8" },
    ).trim(),
  );
  assert.ok(Math.abs(duration - 1.5) < 0.22, `duration ${duration}`);
});

test("相邻关键帧的内容位移能被补间，并在原时间点还原关键帧", async (t) => {
  const browser = await chromium.launch({
    args: ["--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent("<canvas></canvas>");
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: "ts",
      contents: `
    import { prepareFilmMotion } from './apps/web/studio/creative/film-motion';
    window.measureMotion = async (side) => {
      const w=160,h=96,source=document.createElement('canvas');source.width=w*side;source.height=h*side;
      const context=source.getContext('2d');
      const value=(x,y)=>Math.round(128+72*Math.sin(x*.28)+42*Math.sin(.11*x+.15*y));
      for(let i=0;i<side*side;i++){
        const pixels=context.createImageData(w,h);
        for(let y=0;y<h;y++)for(let x=0;x<w;x++){
          const j=(y*w+x)*4;pixels.data.fill(value(x-i*10,y),j,j+3);pixels.data[j+3]=255;
        }
        context.putImageData(pixels,(i%side)*w,Math.floor(i/side)*h);
      }
      const image=new Image();image.src=source.toDataURL();await image.decode();
      const out=document.querySelector('canvas');out.width=w;out.height=h;
      const draw=prepareFilmMotion(image,w,h,side);if(!draw)throw Error('WebGL motion pipeline unavailable');
      const ctx=out.getContext('2d',{willReadFrequently:true});const errors=[];
      for(const p of [0,.5,1,side*side-1]){
        if(!draw.draw(ctx,p,false))throw Error('Unexpected WebGL context loss');
        const bytes=ctx.getImageData(0,0,w,h).data;let motion=0,dissolve=0,samples=0;
        for(let y=10;y<h-10;y++)for(let x=20;x<w-20;x++){
          const expected=value(x-10*p,y);motion+=Math.abs(expected-bytes[(y*w+x)*4]);
          dissolve+=Math.abs(expected-(value(x,y)+value(x-10,y))/2);samples++;
        }
        errors.push([motion/samples,dissolve/samples]);
      }
      draw.release();return errors;
    };`,
    },
    bundle: true,
    write: false,
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  for (const side of [2, 4]) {
    const errors = await page.evaluate(
      (gridSide) =>
        (
          window as unknown as {
            measureMotion(side: number): Promise<number[][]>;
          }
        ).measureMotion(gridSide),
      side,
    );
    for (const i of [0, 2, 3])
      assert.ok(errors[i][0] < 3, JSON.stringify(errors));
    assert.ok(errors[1][0] < errors[1][1] * 0.5, JSON.stringify(errors));
  }
});
