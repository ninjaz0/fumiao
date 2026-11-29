import assert from "node:assert/strict";
import { expect, type Locator, type Page } from "@playwright/test";
import type {
  CanvasNode,
  Project,
} from "../../apps/web/canvas-editor/types.js";

export async function verifyColorGrade(
  page: Page,
  source: CanvasNode,
  toolbar: Locator,
  read: () => Promise<Project>,
) {
  await toolbar.getByRole("button", { name: "图片调色", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "图片调色", exact: true }),
    preview = panel.getByLabel("调色效果预览");
  const confirm = panel.getByRole("button", { name: "确认", exact: true });
  await expect(panel.getByRole("tab")).toHaveText([
    "调色",
    "滤镜",
    "AI 追色",
    "LUT",
  ]);
  await expect(panel.getByRole("slider")).toHaveCount(6);
  await expect(confirm).toBeDisabled();
  const pixel = () =>
    preview.evaluate((el: HTMLCanvasElement) =>
      Array.from(el.getContext("2d")!.getImageData(15, 15, 1, 1).data),
    );
  await expect.poll(async () => (await pixel())[3]).toBe(255);
  const sourceCard = page.locator(
    '.react-flow__node[data-id="' + source.id + '"]',
  );
  await expect(sourceCard).toHaveCSS("opacity", "0");
  const track = panel.getByRole("slider", { name: "色温", exact: true });
  assert.notEqual(
    await track.evaluate((el) => getComputedStyle(el).backgroundImage),
    "none",
  );
  const original = await pixel();
  await panel.getByRole("spinbutton", { name: "色温数值" }).fill("60");
  await expect.poll(pixel).not.toEqual(original);
  const compare = panel.getByRole("button", { name: "按住对比原图" });
  await compare.focus();
  await page.keyboard.down("Space");
  await expect.poll(pixel).toEqual(original);
  await page.keyboard.up("Space");
  await expect.poll(pixel).not.toEqual(original);
  await panel.getByRole("tab", { name: "滤镜", exact: true }).click();
  await expect(panel.locator(".wb-grade-presets button")).toHaveCount(17);
  await panel.getByRole("button", { name: "富士蓝", exact: true }).click();
  const strength = panel.getByRole("slider", { name: "强度" });
  await expect(strength).toHaveValue("80");
  await strength.focus();
  await page.keyboard.press("End");
  await expect(strength).toHaveValue("100");
  await panel.getByRole("button", { name: "重置", exact: true }).click();
  await expect(confirm).toBeDisabled();
  await expect.poll(pixel).toEqual(original);
  await panel.getByRole("tab", { name: "AI 追色", exact: true }).click();
  const choose = async () => {
    await panel.getByRole("button", { name: "导入图片" }).click();
    await panel.getByRole("button", { name: "从画布选择" }).click();
    await expect(panel).toBeHidden();
  };
  await choose();
  await page.keyboard.press("Escape");
  await expect(panel).toBeVisible();
  await choose();
  const node = page.locator('.react-flow__node[data-id="' + source.id + '"]');
  await node.click({ position: { x: 24, y: 18 } });
  await expect(panel.getByRole("img", { name: "追色参考图" })).toBeVisible();
  await panel.getByRole("button", { name: "移除参考图" }).click();
  await expect(confirm).toBeDisabled();
  await panel.getByRole("button", { name: "导入图片" }).click();
  await panel.getByRole("button", { name: "从资产库添加" }).click();
  const library = panel.locator(".wb-grade-assets button");
  await expect(library.first()).toBeVisible();
  await library.first().click();
  await expect(panel.getByRole("img", { name: "追色参考图" })).toBeVisible();
  await panel.getByRole("button", { name: "重置", exact: true }).click();
  await panel.getByRole("tab", { name: "LUT", exact: true }).click();
  const input = panel.getByLabel("选择 LUT 文件");
  await input.setInputFiles({
    name: "broken.cube",
    mimeType: "text/plain",
    buffer: Buffer.from("LUT_3D_SIZE 2\n0 0 0"),
  });
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(confirm).toBeDisabled();
  await input.setInputFiles({
    name: "swap.cube",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "LUT_3D_SIZE 2\n0 0 0\n0 0 1\n0 1 0\n0 1 1\n1 0 0\n1 0 1\n1 1 0\n1 1 1",
    ),
  });
  const swapped = [original[2], original[1], original[0], original[3]];
  await expect.poll(pixel).toEqual(swapped);
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 780 });
  const frame = await panel.locator(".wb-grade-panel").boundingBox();
  assert.ok(
    frame &&
      frame.x >= 0 &&
      frame.x + frame.width <= 390 &&
      frame.y >= 0 &&
      frame.y + frame.height <= 780,
  );
  await confirm.click();
  await expect(panel).toHaveCount(0);
  await expect
    .poll(async () =>
      (await read()).document.nodes.some(
        (n) => n.title.endsWith(" · 图片调色") && !!n.media_id,
      ),
    )
    .toBe(true);
  const saved = (await read()).document;
  const result = saved.nodes.find((n) => n.title.endsWith(" · 图片调色"))!;
  assert.ok(
    saved.edges.some((e) => e.source === source.id && e.target === result.id),
  );
  assert.equal(
    saved.nodes.find((n) => n.id === source.id)?.media_id,
    source.media_id,
  );
  const actual = await page.evaluate(async (id) => {
    const img = new Image();
    img.src = "/media/" + id;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const cx = c.getContext("2d")!;
    cx.drawImage(img, 0, 0);
    return {
      w: c.width,
      h: c.height,
      pixel: Array.from(cx.getImageData(15, 15, 1, 1).data),
    };
  }, result.media_id!);
  assert.deepEqual(actual, { w: 420, h: 320, pixel: swapped });
  await page.setViewportSize({ width: 1494, height: 900 });
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Shift+1");
  await node.click({ position: { x: 30, y: 18 } });
  console.log(
    "PASS image grading, original comparison, manual controls, 17 presets, reference pickers, cube validation, mobile layout and full-size PNG pixels",
  );
}
