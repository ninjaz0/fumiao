import assert from "node:assert/strict";
import { expect, type Page } from "@playwright/test";
import sharp from "sharp";
import type { CanvasNode, Project } from "../../apps/web/canvas-editor/types.js";

export async function verifyVideoFrameCapture(page: Page, source: CanvasNode, read: () => Promise<Project>, selectSource: () => Promise<void>) {
  await selectSource();
  const buttons = page.getByRole("toolbar", { name: "节点操作" });
  await buttons.getByRole("button", { name: "截取帧", exact: true }).click();
  await buttons.getByRole("button", { name: "自定义", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "截取帧", exact: true });
  const capture = panel.getByRole("button", { name: "截取帧", exact: true });
  const confirm = panel.getByRole("button", { name: "确认", exact: true });
  const head = panel.getByRole("slider", { name: "播放头" });
  await expect(confirm).toBeDisabled();
  await expect(capture).toBeEnabled();
  const original = (await read()).document;
  await capture.click();
  await panel.getByRole("button", { name: "移除第 1 帧" }).click();
  await expect(confirm).toBeDisabled();
  await capture.click();
  await head.press("Shift+ArrowRight");
  await head.press("Shift+ArrowRight");
  await capture.click();
  await expect(panel.getByRole("button", { name: "移除第 2 帧" })).toBeVisible();
  await confirm.click();
  await expect(panel).toHaveCount(0, { timeout: 20000 });
  await expect.poll(async () => (await read()).document.nodes.length).toBe(original.nodes.length + 2);
  const after = (await read()).document;
  const added = after.nodes.filter(n => !original.nodes.some(prior => n.id === prior.id));
  assert.equal(after.edges.length, original.edges.length + 2);
  for (const [i, node] of added.entries()) {
    assert.ok(node.type === "image" && node.use_media && node.media_id);
    const link = after.edges.filter(e => e.target === node.id);
    assert.equal(link.length, 1);
    assert.equal(link[0].source, source.id);
    await expect(page.locator('.react-flow__edge[data-id="' + link[0].id + '"] path.react-flow__edge-path')).toHaveCount(1);
    const media = await page.request.get("/media/" + node.media_id);
    assert.equal(media.status(), 200);
    assert.match(media.headers()["content-type"], /^image\/png/);
    const {data, info} = await sharp(await media.body()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([info.width, info.height], [192, 120]);
    const channel = i === 0 ? 0 : 2;
    assert.ok(data[channel] > 205 && data[2 - channel] < 45, "captured PNG must contain its own decoded frame");
  }
  await expect(page.locator('.react-flow__node.selected[data-id="' + source.id + '"]')).toHaveCount(1);
  for (let count = 1; count >= 0; count--) {
    await page.locator(".canvas-workspace").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await read()).document.nodes.length).toBe(original.nodes.length + count);
  }
  assert.equal((await read()).document.edges.length, original.edges.length);
  console.log("PASS custom frame capture removes previews, saves decoded original-size PNGs and visible source edges, and undoes each frame independently");
}
