import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import sharp from "sharp";
import type { CanvasNode, Project } from "../../apps/web/canvas-editor/types.js";

const ratios = ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"];
const handles = ["左上角", "上边", "右上角", "右边", "右下角", "下边", "左下角", "左边"];
const button = (dialog: Locator, name: string) => dialog.getByRole("button", { name, exact: true });
type ReadProject = () => Promise<Project>;

async function openCrop(page: Page, source: CanvasNode) {
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+1");
  await page.locator('.react-flow__node[data-id="' + source.id + '"]').click({ position: { x: 20, y: 20 } });
  const tools = page.getByRole("toolbar", { name: "节点操作", exact: true });
  await button(tools, "更多工具").click();
  const name = source.type === "image" ? "裁剪与旋转" : "裁剪";
  await button(tools, name).click();
  const dialog = page.getByRole("dialog", { name, exact: true });
  await expect(button(dialog, "21:9")).toBeVisible();
  await expect(button(dialog, "确认")).toBeEnabled();
  return dialog;
}

async function size(dialog: Locator): Promise<[number, number]> {
  const text = await dialog.getByLabel("输出尺寸", { exact: true }).innerText();
  const match = /(\d+)\s*[×x]\s*(\d+)/i.exec(text);
  assert.ok(match, text);
  return [Number(match[1]), Number(match[2])];
}

async function checkControls(dialog: Locator, width: number, height: number) {
  assert.deepEqual(await size(dialog), [width, height]);
  const ratioButtons = dialog.getByRole("button", { name: /^\d+:\d+$/ });
  assert.deepEqual(await ratioButtons.allTextContents(), ratios);
  await expect(dialog.getByRole("button", { name: /^\d+:\d+$/, pressed: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: /^调整裁剪框/ })).toHaveCount(8);
  for (const handle of handles) await expect(button(dialog, "调整裁剪框" + handle)).toBeVisible();
  await expect(button(dialog, "移动裁剪区域")).toBeVisible();
}

async function saveCrop(dialog: Locator, source: CanvasNode, read: ReadProject) {
  const before = (await read()).document;
  const ids = new Set(before.nodes.map((n) => n.id));
  await button(dialog, "确认").click();
  await expect(dialog).toBeHidden({ timeout: 30000 });
  await expect.poll(async () => (await read()).document.nodes.length).toBe(before.nodes.length + 1);
  const graph = (await read()).document;
  const result = graph.nodes.find((n) => !ids.has(n.id))!;
  assert.equal(result.type, source.type);
  assert.equal(result.title, source.title + (source.type === "image" ? " · 裁剪与旋转" : " · 裁剪"));
  assert.ok(result.use_media && result.media_id && result.media_id !== source.media_id);
  assert.equal(graph.nodes.find((n) => n.id === source.id)?.media_id, source.media_id);
  assert.deepEqual(
    graph.edges.filter((e) => e.target === result.id).map((e) => e.source),
    [source.id],
  );
  return result.media_id;
}

async function download(page: Page, id: string, contentType: string) {
  const response = await page.request.get("/media/" + id);
  assert.ok(response.ok(), "private media returned HTTP " + response.status());
  assert.ok(response.headers()["content-type"].startsWith(contentType));
  return response.body();
}

export async function verifyImageCrop(page: Page, source: CanvasNode, read: ReadProject) {
  assert.ok(source.media_id);
  const original = await download(page, source.media_id, "image/png");
  const initial = (await read()).document;
  const panel = await openCrop(page, source);
  await checkControls(panel, 320, 160);

  // Free cropping uses independent edges. Keyboard nudges must map to decoded source pixels at every zoom.
  const right = button(panel, "调整裁剪框右边");
  const grip = await right.boundingBox(),
    region = await button(panel, "移动裁剪区域").boundingBox();
  assert.ok(grip && region);
  const x = grip.x + grip.width / 2,
    y = grip.y + grip.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - region.width / 4, y, { steps: 7 });
  await page.mouse.up();
  const [width, height] = await size(panel);
  assert.ok(width < 320 && width >= 2);
  assert.equal(height, 160);
  await right.press("ArrowRight");
  assert.deepEqual(await size(panel), [width + 1, 160]);
  await right.press("Shift+ArrowLeft");
  assert.deepEqual(await size(panel), [width - 9, 160]);
  for (const ratio of ratios) {
    await button(panel, ratio).click();
    await expect(button(panel, ratio)).toHaveAttribute("aria-pressed", "true");
    const [w, h] = await size(panel),
      [a, b] = ratio.split(":").map(Number);
    assert.ok(Math.abs(w * b - h * a) <= Math.max(a, b), [ratio, w, h].join(" "));
    assert.ok(w <= 320 && h <= 160);
  }
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  assert.deepEqual((await read()).document, initial);

  const square = await openCrop(page, source);
  await button(square, "1:1").click();
  assert.deepEqual(await size(square), [160, 160]);
  const move = button(square, "移动裁剪区域");
  for (let i = 0; i < 12; i++) await move.press("Shift+ArrowRight");
  const cropped = await download(page, await saveCrop(square, source, read), "image/png");
  const expectedSquare = await sharp(original)
    .extract({ left: 160, top: 0, width: 160, height: 160 })
    .ensureAlpha()
    .raw()
    .toBuffer();
  const decodedSquare = await sharp(cropped).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([decodedSquare.info.width, decodedSquare.info.height], [160, 160]);
  assert.ok(
    decodedSquare.data.equals(expectedSquare),
    "the rightmost square must preserve every original RGBA pixel",
  );

  // The asymmetric colour fields and unique top scanline distinguish all four transforms and both rotation directions.
  const transforms = [
    ["顺时针旋转", sharp(original).rotate(90)],
    ["逆时针旋转", sharp(original).rotate(270)],
    ["水平翻转", sharp(original).flop()],
    ["垂直翻转", sharp(original).flip()],
  ] as const;
  for (const [label, transform] of transforms) {
    const dialog = await openCrop(page, source);
    await button(dialog, label).click();
    const expected = await transform.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const dimensions = [expected.info.width, expected.info.height];
    assert.deepEqual(await size(dialog), dimensions);
    const png = await download(page, await saveCrop(dialog, source, read), "image/png");
    const actual = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([actual.info.width, actual.info.height], dimensions);
    assert.ok(actual.data.equals(expected.data), label + " must transform every pixel without resampling");
  }
  console.log(
    "PASS private image crop presets, eight handles, pointer and pixel keyboard nudges, cancellation and exact crops, rotations and flips",
  );
}

function audioSignature(file: string) {
  const rate = 8000;
  const samples = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-ss",
    "0.6",
    "-i",
    file,
    "-t",
    "0.4",
    "-ac",
    "1",
    "-ar",
    String(rate),
    "-f",
    "s16le",
    "pipe:1",
  ]);
  const count = samples.length / 2;
  assert.equal(count, 3200);
  let crossings = 0,
    power = 0,
    previous = samples.readInt16LE(0);
  for (let i = 0; i < count; i++) {
    const value = samples.readInt16LE(i * 2);
    if (previous <= 0 && value > 0) crossings++;
    power += value * value;
    previous = value;
  }
  return { frequency: (crossings * rate) / count, rms: Math.sqrt(power / count) };
}

export async function verifyVideoCrop(page: Page, source: CanvasNode, read: ReadProject, temp: string) {
  assert.ok(source.media_id);
  const panel = await openCrop(page, source);
  await checkControls(panel, 192, 120);
  await expect(button(panel, "顺时针旋转")).toHaveCount(0);
  await button(panel, "播放").click();
  await button(panel, "暂停").click();
  await panel.getByRole("slider", { name: "播放进度" }).press("End");
  await expect
    .poll(() => panel.locator("video").evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(2.8);
  await button(panel, "9:16").click();
  await button(panel, "重置").click();
  assert.deepEqual(await size(panel), [192, 120]);
  await button(panel, "1:1").click();
  assert.deepEqual(await size(panel), [120, 120]);
  await button(panel, "移动裁剪区域").press("Shift+ArrowRight");
  const [request, output] = await Promise.all([
    page.waitForRequest(
      (r) =>
        r.method() === "POST" && new URL(r.url()).pathname === "/api/assets/" + source.media_id + "/clip",
    ),
    saveCrop(panel, source, read),
  ]);
  const body = request.postDataJSON();
  assert.equal(body.output, "video");
  assert.equal(body.preserveResolution, true);
  assert.deepEqual(
    [body.crop.x * 192, body.crop.y * 120, body.crop.width * 192, body.crop.height * 120].map(Math.round),
    [46, 0, 120, 120],
  );
  const sourceFile = join(temp, "crop-input.mp4"),
    outputFile = join(temp, "crop-output.mp4");
  await Promise.all([
    writeFile(sourceFile, await download(page, source.media_id, "video/mp4")),
    writeFile(outputFile, await download(page, output, "video/mp4")),
  ]);
  const probe = (file: string) =>
    JSON.parse(
      execFileSync(
        "ffprobe",
        [
          "-v",
          "error",
          "-show_entries",
          "stream=codec_type,width,height:format=duration",
          "-of",
          "json",
          file,
        ],
        { encoding: "utf8" },
      ),
    ) as { streams: { codec_type: string; width?: number; height?: number }[]; format: { duration: string } };
  const release = probe(outputFile),
    video = release.streams.find((s) => s.codec_type === "video");
  assert.deepEqual([video?.width, video?.height], [120, 120]);
  assert.ok(release.streams.some((s) => s.codec_type === "audio"));
  assert.ok(Math.abs(+release.format.duration - +probe(sourceFile).format.duration) < 0.13);
  const sourceTone = audioSignature(sourceFile),
    outputTone = audioSignature(outputFile);
  assert.ok(
    Math.abs(sourceTone.frequency - 500) < 5 && Math.abs(outputTone.frequency - sourceTone.frequency) < 5,
  );
  assert.ok(
    sourceTone.rms > 1000 && outputTone.rms > 0.8 * sourceTone.rms && outputTone.rms < 1.2 * sourceTone.rms,
  );
  function frameAt(file: string, time: string) {
    return execFileSync("ffmpeg", [
      "-v",
      "error",
      "-ss",
      time,
      "-i",
      file,
      "-frames:v",
      "1",
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "pipe:1",
    ]);
  }
  function marker(frame: Buffer, width: number, cropLeft: number) {
    const points: number[] = [];
    for (let i = 0; i < frame.length; i += 3) {
      // Both backgrounds have zero green. White stays well above the midpoint after H.264 chroma subsampling.
      if (frame[i + 1] > 128) {
        const pixel = i / 3;
        points.push(Math.floor(pixel / width) * 120 + (pixel % width) - cropLeft);
      }
    }
    return points;
  }
  for (const [time, channel] of [
    ["0.3", 0],
    ["2.5", 2],
  ] as const) {
    const frame = frameAt(outputFile, time);
    assert.equal(frame.length, 120 * 120 * 3);
    const corner = (5 * 120 + 5) * 3;
    assert.ok(frame[corner + channel] > 190 && frame[corner + 2 - channel] < 50);
    // The source's white marker starts at (64, 14). Cropping from x=46 moves it to (18, 14).
    const fromSource = marker(frameAt(sourceFile, time), 192, 46);
    const expected = Array.from({ length: 120 }, (_, i) => (14 + Math.floor(i / 12)) * 120 + 18 + (i % 12));
    assert.deepEqual(fromSource, expected);
    assert.deepEqual(marker(frame, 120, 0), fromSource);
  }
  console.log(
    "PASS private video crop clips the selected source pixels, preserves resolution, both coloured segments, duration and original 500 Hz audio",
  );
}
