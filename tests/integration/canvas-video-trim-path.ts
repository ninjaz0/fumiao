import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import type { CanvasNode, Project } from "../../apps/web/canvas-editor/types.js";

const value = (slider: Locator) => slider.evaluate(el =>
  Number(el.getAttribute("aria-valuenow") ?? (el as HTMLInputElement).value),
);

export async function verifyVideoTrim(
  page: Page, source: CanvasNode, read: () => Promise<Project>, pick: () => Promise<void>, temp: string,
) {
  const original = (await read()).document;
  const open = async () => {
    await pick();
    await page.getByRole("toolbar", { name: "节点操作" }).getByRole("button", { name: "视频修剪", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "视频修剪", exact: true });
    await expect(dialog.getByRole("button", { name: "确认" })).toBeEnabled();
    return dialog;
  };
  const first = await open();
  const strip = first.getByRole("group", { name: "修剪时间轴" });
  await expect.poll(() => strip.locator("canvas").evaluateAll(els => {
    const samples = new Set<string>();
    for (const c of els as HTMLCanvasElement[]) {
      const pixel = c.getContext("2d")?.getImageData(c.width >> 1, c.height >> 1, 1, 1).data;
      if (pixel && pixel[3]) samples.add(pixel[0] > pixel[2] ? "red" : "blue");
    }
    return samples.size;
  })).toBe(2);
  await expect(first.getByRole("button", { name: "播放", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(first).toHaveCount(0);
  assert.equal((await read()).document.nodes.length, original.nodes.length);
  const dialog = await open();
  const start = dialog.getByRole("slider", { name: "修剪起点" });
  const end = dialog.getByRole("slider", { name: "修剪终点" });
  const playhead = dialog.getByRole("slider", { name: "播放头" });
  await start.press("ArrowRight");
  await expect.poll(() => value(start)).toBe(.01);
  await start.press("PageUp");
  await expect.poll(() => value(start)).toBe(.11);
  await start.press("Shift+ArrowRight");
  const from = await value(start);
  assert.equal(from, 1.11);
  await end.press("PageDown");
  const to = await value(end);
  assert.ok(to > 2 && to < 3.2);
  await playhead.press("Home");
  await dialog.getByRole("button", { name: "播放", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "暂停", exact: true })).toBeVisible();
  await expect.poll(() => value(playhead)).toBeGreaterThan(from);
  await dialog.getByRole("button", { name: "暂停", exact: true }).click();
  const route = "**/api/assets/" + source.media_id + "/clip*";
  await page.route(route, req => req.fulfill({ status: 503, json: { detail: "视频服务暂不可用" } }), { times: 1 });
  const confirm = dialog.getByRole("button", { name: "确认" });
  await confirm.click();
  await expect(dialog.getByRole("alert")).toContainText("视频服务暂不可用");
  assert.equal((await read()).document.nodes.length, original.nodes.length);
  assert.deepEqual([await value(start), await value(end)], [from, to]);
  const sourceBeforeTrim = (await read()).document.nodes.find(n => n.id === source.id);
  const success = page.waitForRequest(r => r.url().includes("/api/assets/" + source.media_id + "/clip") && r.method() === "POST");
  await confirm.click();
  const body = (await success).postDataJSON();
  assert.deepEqual([body.start, body.end, body.output], [from, to, "video"]);
  await expect(dialog).toHaveCount(0, { timeout: 30000 });
  await expect.poll(async () => (await read()).document.nodes.length).toBe(original.nodes.length + 1);
  const graph = (await read()).document;
  const output = graph.nodes.find(n => n.id !== source.id && n.title.endsWith(" · 修剪"));
  assert.ok(output?.media_id && output.media_id !== source.media_id);
  assert.deepEqual(graph.nodes.find(n => n.id === source.id), sourceBeforeTrim);
  assert.ok(graph.edges.some(e => e.source === source.id && e.target === output.id));
  const file = join(temp, "trimmed.mp4");
  const download = await page.request.get("/media/" + output.media_id);
  assert.ok(download.ok());
  await writeFile(file, await download.body());
  const meta = JSON.parse(execFileSync("ffprobe", [
    "-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", file,
  ], { encoding:"utf8" }));
  assert.ok(Math.abs(+meta.format.duration - (to - from)) < .12);
  assert.ok(meta.streams.some((s: { codec_type: string }) => s.codec_type === "audio"));
  assert.ok(meta.streams.some((s: { width: number; height: number }) => s.width === 192 && s.height === 120));
  console.log("PASS private video filmstrip, playback selection, 10ms handles, retry and trimmed MP4 with its original audio");
}
