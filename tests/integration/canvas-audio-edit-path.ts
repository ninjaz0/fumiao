import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { expect, type Locator, type Page, type Route } from "@playwright/test";
import type { CanvasNode, Project } from "../../apps/web/canvas-editor/types.js";

type ReadProject = () => Promise<Project>;
type PrivateAudio = CanvasNode & { media_id: string };
const button = (root: Locator, name: string) => root.getByRole("button", { name, exact: true });
const card = (page: Page, id: string) => page.locator('.react-flow__node[data-id="' + id + '"]');
const toolbar = (page: Page) => page.getByRole("toolbar", { name: "节点操作", exact: true });
const sliderValue = (slider: Locator) =>
  slider.evaluate((el) => Number(el.getAttribute("aria-valuenow") ?? (el as HTMLInputElement).value));

async function pick(page: Page, node: CanvasNode) {
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+1");
  await card(page, node.id).click({ position: { x: 20, y: 20 } });
}

async function savedAudio(
  read: ReadProject,
  before: Project,
  source: CanvasNode,
  title: string,
): Promise<PrivateAudio> {
  const ids = new Set(before.document.nodes.map((n) => n.id));
  const saved = async () => (await read()).document.nodes.find((n) => !ids.has(n.id) && n.title === title);
  await expect.poll(async () => (await saved())?.media_id, { timeout: 15000 }).toBeTruthy();
  const project = await read();
  const added = project.document.nodes.filter((n) => !ids.has(n.id));
  assert.equal(added.length, 1);
  const result = added[0];
  assert.ok(
    result.type === "audio" && result.use_media && result.media_id && result.media_id !== source.media_id,
  );
  assert.deepEqual(
    project.document.edges.filter((e) => e.target === result.id).map((e) => e.source),
    [source.id],
  );
  assert.equal(project.document.nodes.find((n) => n.id === source.id)?.media_id, source.media_id);
  return { ...result, media_id: result.media_id };
}

// Decode the actual private WAV in Chromium. Compare PCM rather than file headers when checking stems.
function audioSignal(page: Page, media: string) {
  return page.evaluate(async (id) => {
    const url = new URL("/media/" + id, location.origin);
    const workspace = new URL(location.href).searchParams.get("workspace");
    if (workspace) url.searchParams.set("workspace", workspace);
    const res = await fetch(url);
    if (!res.ok) throw new Error("私有 WAV 读取失败 " + res.status);
    const encoded = await res.arrayBuffer();
    const header = new TextDecoder("ascii").decode(encoded.slice(0, 12));
    if (!header.startsWith("RIFF") || !header.endsWith("WAVE")) throw new Error("输出文件必须是 WAV");
    const file = new DataView(encoded);
    let channels = 0,
      sampleRate = 0;
    for (let at = 12; at + 24 <= file.byteLength;) {
      const length = file.getUint32(at + 4, true);
      if (file.getUint32(at) === 0x666d7420) {
        // WAVE fmt chunk before the sample data
        channels = file.getUint16(at + 10, true);
        sampleRate = file.getUint32(at + 12, true);
        break;
      }
      at += 8 + length + (length % 2);
    }
    if (!channels || !sampleRate) throw new Error("音频缺少声道或采样率");
    const context = new OfflineAudioContext(1, 1, 16000);
    const audio = await context.decodeAudioData(encoded);
    const samples = audio.getChannelData(0),
      rate = audio.sampleRate;
    const [early, middle, late] = [
      [0.04, 0.15],
      [audio.duration * 0.4, audio.duration * 0.6],
      [audio.duration - 0.15, audio.duration - 0.04],
    ].map(([from, to]) => {
      const start = Math.round(rate * from),
        end = Math.round(rate * to);
      let energy = 0;
      for (let i = start; i < end; i++) energy += samples[i] * samples[i];
      return Math.sqrt(energy / (end - start));
    });
    const start = Math.floor(samples.length * 0.4),
      end = Math.floor(samples.length * 0.6);
    let rising = 0;
    for (let i = start; i < end; i++) if (samples[i] <= 0 && samples[i + 1] > 0) rising++;
    const bytes = new Float32Array(samples.subarray(0, rate)).buffer;
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return {
      duration: audio.duration,
      channels,
      sampleRate,
      early,
      middle,
      late,
      frequency: (rising * rate) / (end - start),
      hash: Array.from(digest).join("."),
    };
  }, media);
}

async function extract(
  page: Page,
  source: CanvasNode,
  read: ReadProject,
  label: string,
  title = source.title + " · " + label,
  pending = false,
) {
  assert.ok(source.media_id);
  const path = (url: URL) => url.pathname === "/api/assets/" + source.media_id + "/clip";
  const before = await read();
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let payload: { output?: string; audioStem?: string; preserveAudio?: boolean } | undefined;
  const capture = async (route: Route) => {
    payload = route.request().postDataJSON();
    if (pending) await gate;
    await route.continue();
  };
  await page.route(path, capture);
  try {
    await button(toolbar(page), "声音分离").click();
    await button(toolbar(page), label).click();
    await expect(page.getByRole("dialog", { name: /编辑视频|编辑音频/ })).toHaveCount(0);
    await expect.poll(() => payload?.output).toBe("audio");
    assert.equal(
      payload?.audioStem,
      label === "提取人声" ? "voice" : label === "提取背景音" ? "background" : undefined,
    );
    if (pending) {
      assert.equal(payload?.preserveAudio, true);
      await expect(page.getByRole("status").filter({ hasText: "正在" + label + "…" })).toBeVisible();
      await expect(button(toolbar(page), "声音分离")).toBeDisabled();
      assert.deepEqual(
        (await read()).document.nodes.map((n) => n.id),
        before.document.nodes.map((n) => n.id),
      );
      await expect(card(page, source.id)).toHaveClass(/\bselected\b/);
    }
    release();
    const result = await savedAudio(read, before, source, title);
    await expect(page.getByRole("status").filter({ hasText: "正在" + label + "…" })).toHaveCount(0);
    await expect(card(page, source.id)).toHaveClass(/\bselected\b/);
    await expect(card(page, result.id)).not.toHaveClass(/\bselected\b/);
    return result;
  } finally {
    release();
    await page.unroute(path, capture);
  }
}

async function verifyWaveform(region: Locator) {
  await expect(region).toBeVisible();
  const rect = await region.boundingBox();
  assert.ok(rect && Math.abs(rect.width - 480) < 3 && Math.abs(rect.height - 104) < 3, JSON.stringify(rect));
  const wave = region.locator("canvas[aria-label='音频波形']");
  await expect(wave).toHaveAttribute("data-ready", "true");
  const [quiet, strong] = await wave.evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas;
    const data = canvas.getContext("2d")!.getImageData(0, 0, width, height).data;
    return [
      [0.025, 0.085],
      [0.38, 0.62],
    ].map(([left, right]) => {
      const from = Math.floor(width * left),
        to = Math.floor(width * right);
      let active = 0;
      for (let x = from; x < to; x++)
        for (let y = 0; y < height; y++) if (data[(y * width + x) * 4 + 3] > 0) active++;
      return active / (to - from);
    });
  });
  assert.ok(
    strong > quiet * 2,
    "waveform must reflect the quieter introduction: " + JSON.stringify({ quiet, strong }),
  );
}

async function confirmEdit(
  page: Page,
  panel: Locator,
  source: PrivateAudio,
  read: ReadProject,
  label: string,
  submit = "确认",
  title = source.title + " · " + label,
) {
  const before = await read();
  const [req] = await Promise.all([
    page.waitForRequest(
      (r) =>
        r.method() === "POST" && new URL(r.url()).pathname === "/api/assets/" + source.media_id + "/clip",
    ),
    button(panel, submit).click(),
  ]);
  await expect(panel).toBeHidden({ timeout: 15000 });
  return {
    result: await savedAudio(read, before, source, title),
    params: req.postDataJSON(),
  };
}

export async function verifyAudioEditing(
  page: Page,
  video: CanvasNode,
  read: ReadProject,
  pickVideo: () => Promise<void>,
) {
  await pickVideo();
  const initial = await read();
  await page.route(
    (url) => url.pathname === "/api/assets/" + video.media_id + "/clip",
    (route) => route.fulfill({ status: 503, json: { detail: "测试音频服务暂不可用" } }),
    { times: 1 },
  );
  await button(toolbar(page), "声音分离").click();
  await button(toolbar(page), "分离音频").click();
  await expect(page.getByText("测试音频服务暂不可用", { exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "正在分离音频…" })).toHaveCount(0);
  assert.deepEqual((await read()).document, initial.document);
  await expect(card(page, video.id)).toHaveClass(/\bselected\b/);
  const sound = await extract(page, video, read, "分离音频", video.title + "_Audio1", true);
  const original = await audioSignal(page, sound.media_id);
  assert.ok(original.duration > 3 && original.duration < 3.4);
  assert.ok(
    Math.abs(original.frequency - 500) < 5 && original.middle > 0.025 && original.early < original.middle / 4,
  );
  const playable = card(page, sound.id).locator("audio");
  await expect.poll(() => playable.evaluate((a: HTMLAudioElement) => a.duration)).toBeGreaterThan(3);
  const again = await extract(page, video, read, "分离音频", video.title + "_Audio2");
  assert.notEqual(again.id, sound.id);
  assert.equal((await audioSignal(page, again.media_id)).hash, original.hash);
  await pickVideo();
  const voice = await extract(page, video, read, "提取人声");
  await pick(page, sound);
  assert.deepEqual(
    await toolbar(page)
      .getByRole("button")
      .evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") || e.textContent?.trim())),
    // Finished media keeps the delete every other node has.
    ["音频修剪", "变速", "声音分离", "下载", "删除节点"],
  );
  const background = await extract(page, sound, read, "提取背景音");
  const [vocals, backing] = await Promise.all([
    audioSignal(page, voice.media_id),
    audioSignal(page, background.media_id),
  ]);
  assert.notEqual(vocals.hash, backing.hash);
  assert.ok(backing.middle > 0.002);

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    button(toolbar(page), "下载").click(),
  ]);
  const file = await download.path();
  assert.ok(file);
  const actual = await page.request.get("/media/" + sound.media_id);
  assert.ok(actual.ok());
  assert.ok(
    (await readFile(file)).equals(await actual.body()),
    "audio download must contain the selected private WAV",
  );

  await button(toolbar(page), "音频修剪").click();
  const trim = page.getByRole("region", { name: "音频修剪", exact: true });
  await verifyWaveform(trim);
  const start = trim.getByRole("slider", { name: "修剪起点" }),
    end = trim.getByRole("slider", { name: "修剪终点" });
  const head = trim.getByRole("slider", { name: "播放头" });
  await start.press("ArrowRight");
  await expect.poll(() => sliderValue(start)).toBe(0.01);
  await start.press("Shift+ArrowRight");
  const from = await sliderValue(start);
  assert.ok(from > 0.6);
  await end.press("Shift+ArrowLeft");
  const to = await sliderValue(end);
  assert.ok(to > from + 0.5 && to < original.duration - 0.5);
  await head.press("Home");
  await button(trim, "播放").click();
  await expect(button(trim, "暂停")).toBeVisible();
  await expect.poll(() => sliderValue(head)).toBeGreaterThan(from);
  await button(trim, "暂停").click();
  const cut = await confirmEdit(page, trim, sound, read, "音频修剪");
  assert.equal(cut.params.preserveAudio, true);
  assert.deepEqual([cut.params.output, cut.params.start, cut.params.end], ["audio", from, to]);
  const shortened = await audioSignal(page, cut.result.media_id);
  assert.deepEqual([shortened.channels, shortened.sampleRate], [original.channels, original.sampleRate]);
  assert.ok(Math.abs(shortened.duration - (to - from)) < 0.05);
  assert.ok(Math.abs(shortened.frequency - 500) < 7 && shortened.early > original.middle * 0.7);
  console.log(
    "PASS one-click private audio and stems, preserved selection, audible WAV download, decoded waveform and source-bound trim",
  );

  await pick(page, sound);
  await button(toolbar(page), "变速").click();
  const speed = page.getByRole("region", { name: "变速", exact: true });
  await verifySpeed(page, speed, sound, read, original);
  await pick(page, sound);
  await card(page, sound.id).click({ button: "right", position: { x: 20, y: 20 } });
  const menu = page.locator(".context-menu");
  await menu.locator(".wb-context-media summary").click();
  await button(menu, "编辑音频").click();
  const legacy = page.getByRole("dialog", { name: "编辑音频", exact: true });
  const tools = legacy.getByRole("toolbar", { name: "剪辑工具" });
  await expect(button(tools, "截取")).toBeVisible();
  await button(tools, "倒放").click();
  await legacy.getByRole("checkbox", { name: "倒放画面与声音" }).check();
  await expect(button(tools, "倍速")).toBeVisible();
  const reversed = await confirmEdit(page, legacy, sound, read, "编辑", "保存到画布");
  assert.equal(reversed.params.reverse, true);
  const backwards = await audioSignal(page, reversed.result.media_id);
  assert.ok(backwards.late < original.middle / 4 && backwards.early > original.middle * 0.7);
  console.log("PASS legacy audio context editor preserves the independently playable reverse-WAV workflow");
  const viewport = page.viewportSize()!;
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await button(page.locator(".canvas-header"), "资产管理").click();
    const assets = page.getByRole("complementary", { name:"资产管理" });
    await button(assets, sound.title).click();
    await expect(assets).toHaveCount(0);
    await button(toolbar(page), "音频修剪").click();
    const editor = page.getByRole("region", { name:"音频修剪", exact:true });
    await expect(button(editor, "确认")).toBeEnabled();
    for (const control of [editor, button(editor, "确认"), editor.getByRole("slider", { name:"修剪终点" })]) {
      const r = await control.boundingBox();
      assert.ok(r && r.x >= -1 && r.x + r.width <= width + 1 && r.y >= 0 && r.y + r.height <= 845);
    }
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize(viewport);
  console.log("PASS choosing a finished asset on 390px and 320px returns to usable canvas editing controls");
}

async function verifySpeed(
  page: Page,
  speed: Locator,
  sound: PrivateAudio,
  read: ReadProject,
  original: Awaited<ReturnType<typeof audioSignal>>,
) {
  await expect(speed).toBeVisible();
  await expect(toolbar(page)).toHaveCount(0);
  await expect(button(speed, "确认")).toBeDisabled();
  const rate = speed.getByLabel("播放速度", { exact:true }), slider = speed.getByRole("slider", { name:"调节倍速" });
  await expect(rate).toBeEnabled();
  await slider.hover();
  const rail = await slider.boundingBox();
  assert.ok(rail);
  const divisions = slider.locator(".wb-audio-speed-track > span");
  await expect(divisions).toHaveCount(6);
  const widths = await divisions.evaluateAll(parts => parts.map(part => part.getBoundingClientRect().width));
  assert.ok(Math.min(...widths) > 0 && Math.max(...widths) - Math.min(...widths) < 1);
  for (const [fraction, expected] of [[.25, .75], [.5, 2], [.75, 3.5]]) {
    await page.mouse.click(rail.x + fraction * rail.width, rail.y + rail.height / 2);
    await expect.poll(() => rate.inputValue().then(Number)).toBe(expected);
  }
  const thumb = slider.locator("i");
  for (const [value, fraction] of [
    [.1, 0], [.3, 1 / 12], [.5, 1 / 6], [1, 1 / 3], [1.5, 5 / 12], [2, .5],
    [3, 2 / 3], [4, 5 / 6], [5, 31 / 36], [7, 11 / 12], [10, 1],
  ]) {
    await rate.fill(String(value));
    await rate.press("Enter");
    await expect.poll(async () => {
      const handle = await thumb.boundingBox();
      return handle ? Math.abs(handle.x + handle.width / 2 - rail.x - fraction * rail.width) : Infinity;
    }).toBeLessThan(1);
  }
  await slider.press("Home");
  await expect.poll(() => rate.inputValue().then(Number)).toBe(.1);
  await slider.press("End");
  await expect.poll(() => rate.inputValue().then(Number)).toBe(10);
  await button(speed,"重置").click();
  await expect(button(speed,"确认")).toBeDisabled();
  await slider.press("ArrowRight");
  await expect.poll(() => rate.inputValue().then(Number)).toBe(1.01);
  const length = speed.getByLabel("输出时长", { exact:true });
  await length.fill(String(original.duration / 2));
  await length.press("Enter");
  await expect.poll(() => rate.inputValue().then(Number)).toBeCloseTo(2, 1);
  await rate.fill("2"); await rate.press("Enter");
  await expect(button(speed,"确认")).toBeEnabled();
  const preview = card(page,sound.id);
  const region = await speed.boundingBox();
  assert.ok(region && Math.abs(region.width - 408) < 3 && Math.abs(region.height - 260) < 3);
  await expect.poll(async () => Math.abs((await preview.boundingBox())!.width - 397)).toBeLessThan(5);
  const audio = preview.locator("audio");
  await expect.poll(() => audio.evaluate((v: HTMLAudioElement) => v.playbackRate)).toBe(2);
  await button(preview,"播放 " + sound.title).click();
  await expect
    .poll(() =>
      audio.evaluate((v: HTMLAudioElement) => !v.paused && !v.muted && v.volume > 0 && v.currentTime > 0.05),
    )
    .toBe(true);
  await button(preview, "暂停 " + sound.title).click();
  const fast = await confirmEdit(page, speed, sound, read, "变速","确认",sound.title + "_2x");
  await expect(preview).toHaveClass(/\bselected\b/);
  await expect.poll(() => audio.evaluate((v: HTMLAudioElement) => v.playbackRate)).toBe(1);
  assert.equal(fast.params.speed, 2);
  assert.equal(fast.params.output, "audio");
  assert.equal(fast.params.preserveAudio, true);
  const result = await audioSignal(page, fast.result.media_id);
  assert.deepEqual([result.channels, result.sampleRate], [original.channels, original.sampleRate]);
  assert.ok(Math.abs(result.duration - original.duration / 2) < 0.08);
  assert.ok(Math.abs(result.frequency - 500) < 7 && result.middle > 0.025);
  await button(toolbar(page), "变速").click();
  await expect(rate).toBeEnabled();
  await rate.fill("0.5"); await rate.press("Enter");
  await expect.poll(() => audio.evaluate((v: HTMLAudioElement) => v.playbackRate)).toBe(.5);
  await button(preview, "播放 " + sound.title).focus();
  await page.keyboard.press("Escape");
  await expect(speed).toBeHidden();
  await expect(preview).toHaveClass(/\bselected\b/);
  await expect.poll(() => audio.evaluate((v: HTMLAudioElement) => v.playbackRate)).toBe(1);
  console.log("PASS audible 2x preview and real pitch-preserving private WAV at half duration");
}
