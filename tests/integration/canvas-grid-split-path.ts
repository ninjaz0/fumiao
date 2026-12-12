import assert from "node:assert/strict";
import { observeMenuEntry } from "./menu-motion.js";
import { expect, type Page } from "@playwright/test";
import { holdJsonResponse } from "./canvas-dismiss-upload.js";
import { newNode, type CanvasNode, type Project } from "../../apps/web/canvas-editor/types.js";

async function checkSplitPixels(page: Page, src: string, ordered: string[], cols: number, rows: number) {
  const pixels = await page.evaluate(async ({ src, ordered, cols, rows }) => {
    const [source, ...cells] = await Promise.all([src, ...ordered].map(async id => {
      const image = new Image();
      image.src = "/media/" + id;
      await image.decode();
      return image;
    }));
    const width = source.naturalWidth, height = source.naturalHeight;
    const [original, stitched] = Array.from({ length: 2 }, () => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      return canvas.getContext("2d")!;
    });
    original.drawImage(source, 0, 0);
    const rowWidths = [];
    let top = 0;
    for (let row = 0; row < rows; row++) {
      let left = 0;
      for (const image of cells.slice(row * cols, (row + 1) * cols)) {
        stitched.drawImage(image, left, top);
        left += image.naturalWidth;
      }
      rowWidths.push(left);
      top += cells[row * cols].naturalHeight;
    }
    const expected = original.getImageData(0, 0, width, height).data;
    const actual = stitched.getImageData(0, 0, width, height).data;
    return {
      width, height, rowWidths, stitchedHeight: top,
      sizes: cells.map(image => [image.naturalWidth, image.naturalHeight]),
      firstDifferentByte: actual.findIndex((byte, i) => byte !== expected[i]),
    };
  }, { src, ordered, cols, rows });
  assert.deepEqual(pixels.rowWidths, Array<number>(rows).fill(pixels.width));
  assert.equal(pixels.stitchedHeight, pixels.height);
  for (const [w, h] of pixels.sizes) {
    // The last slice may include the pixels remaining after integer division.
    assert.ok(w >= Math.floor(pixels.width / cols) && w < pixels.width / cols + cols);
    assert.ok(h >= Math.floor(pixels.height / rows) && h < pixels.height / rows + rows);
  }
  assert.equal(pixels.firstDifferentByte, -1, "PNG tiles must restore every source pixel in canvas order");
}

export async function verifyCanvasGridSplit(page: Page, read: () => Promise<Project>, sourceId: string) {
  const baseline = await read();
  const before = baseline.document;
  const source = before.nodes.find(node => node.id === sourceId)!;
  assert.ok(source.media_id);
  const originalMedia = source.media_id;
  const workspace = page.locator(".canvas-workspace");
  const picture = page.locator('.react-flow__node[data-id="' + source.id + '"]');
  const toolbar = page.getByRole("toolbar", { name: "节点操作", exact: true });
  const more = toolbar.getByRole("button", { name: "更多工具", exact: true });
  const entry = toolbar.getByRole("button", { name: "宫格切分", exact: true });
  const grid = page.getByRole("menu", { name: "宫格切分", exact: true });
  const preset = (size: number) => grid.getByRole("button", { name: size + " × " + size, exact: true });
  const cell = (col: number, row: number) =>
    grid.getByRole("button", { name: "自定义宫格 " + col + " × " + row, exact: true });
  const splitPath = "/api/canvases/" + baseline.id + "/nodes/" + source.id + "/grid-split";
  const originalIds = new Set(before.nodes.map(n => n.id));

  async function selectSource() {
    await workspace.focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Shift+1");
    await picture.click({ position: { x: 22, y: 20 } });
    await more.click();
  }
  async function checkResult(cols: number, rows: number) {
    const count = cols * rows;
    await expect(grid).toHaveCount(0);
    await expect(page.getByRole("toolbar", { name: "多选批量操作" }).getByLabel("已选 " + count + " 个节点")).toBeVisible();
    await expect.poll(async () => (await read()).document.nodes.length).toBe(before.nodes.length + count);
    const saved = (await read()).document;
    assert.deepEqual(saved.edges, before.edges);
    assert.deepEqual(saved.nodes.filter(n => originalIds.has(n.id)), before.nodes);
    const added = saved.nodes.filter(n => !originalIds.has(n.id)).sort((a, b) => a.y - b.y || a.x - b.x);
    await expect.poll(() => page.locator(".react-flow__node.selected").evaluateAll(
      nodes => nodes.map(n => n.getAttribute("data-id")).sort(),
    )).toEqual(added.map(n => n.id).sort());
    assert.equal(new Set(added.map(n => n.media_id)).size, count);
    for (const [index, n] of added.entries()) {
      assert.ok(n.type === "image" && n.use_media && n.media_id && n.media_id !== originalMedia);
      assert.ok(n.x >= source.x + source.width);
      if (index % cols) {
        const previous = added[index - 1];
        assert.equal(n.y, previous.y);
        assert.ok(n.x >= previous.x + previous.width);
      }
      if (index >= cols) {
        const above = added[index - cols];
        assert.equal(n.x, above.x);
        assert.ok(n.y >= above.y + above.height);
      }
    }
    await checkSplitPixels(page, originalMedia, added.map(n => n.media_id!), cols, rows);
    await workspace.focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await read()).document).toEqual(before);
  }

  await selectSource();
  const motion = await observeMenuEntry(page, ".wb-grid-split-menu", "animationstart");
  await entry.click();
  await expect(grid).toBeVisible();
  const caption = grid.getByText("自定义宫格", { exact: true });
  await expect(caption).toBeVisible();
  const anchor = await entry.boundingBox(), popup = await grid.boundingBox();
  assert.ok(anchor && popup);
  assert.ok(popup.y <= anchor.y + anchor.height && popup.y + popup.height >= anchor.y);
  const sideGap = Math.min(
    Math.abs(popup.x - (anchor.x + anchor.width)),
    Math.abs(anchor.x - (popup.x + popup.width)),
  );
  assert.ok(sideGap < 32, "the submenu opens alongside the More Tools entry");
  // The submenu settles in (app/motion.css); measure its rows once it has landed.
  await grid.evaluate((el) =>
    Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );
  const frames = await motion.jsonValue();
  await motion.dispose();
  assert.equal(frames.length, 5);
  assert.ok(frames[0].opacity < frames[4].opacity, JSON.stringify(frames));
  assert.ok(frames.every(f => f.x === frames[0].x && f.y === frames[0].y), JSON.stringify(frames));
  for (const n of [2, 3, 4, 5]) await expect(preset(n)).toBeEnabled();
  // All four rows from one frame, so they are compared at the same moment.
  const presetBoxes = await grid.evaluate((el) =>
    [2, 3, 4, 5].map((n) => {
      const button = [...el.querySelectorAll("button")].find(
        (b) => b.getAttribute("aria-label") === `${n} × ${n}` || b.textContent?.trim() === `${n} × ${n}`,
      );
      if (!button) throw new Error(`missing ${n} × ${n} preset`);
      const { x, y, width, height } = button.getBoundingClientRect();
      return { x, y, width, height };
    }),
  );
  for (let i = 1; i < presetBoxes.length; i++) {
    assert.ok(Math.abs(presetBoxes[0].y - presetBoxes[i].y) <= 1);
    assert.ok(presetBoxes[i].x >= presetBoxes[i - 1].x + presetBoxes[i - 1].width - 1);
  }
  const custom = grid.getByRole("button", { name: /^自定义宫格 / });
  await expect(custom).toHaveCount(49);
  const matrix = await custom.evaluateAll(elements => elements.map(el => {
    const r = el.getBoundingClientRect();
    return { label: el.getAttribute("aria-label"), x: r.x, y: r.y, w: r.width, h: r.height, disabled: el.matches(":disabled") };
  }));
  const captionBounds = await caption.boundingBox();
  assert.ok(captionBounds && captionBounds.y >= presetBoxes[0].y + presetBoxes[0].height - 1);
  assert.ok(matrix[0].y >= captionBounds.y + captionBounds.height - 1);
  for (const [i, option] of matrix.entries()) {
    const col = i % 7, row = Math.floor(i / 7);
    assert.equal(option.label, "自定义宫格 " + (col + 1) + " × " + (row + 1));
    assert.ok(!option.disabled && option.w > 0 && option.h > 0);
    assert.ok(Math.abs(option.x - matrix[col].x) <= 1);
    assert.ok(Math.abs(option.y - matrix[row * 7].y) <= 1);
    if (col) assert.ok(option.x >= matrix[i - 1].x + matrix[i - 1].w - 1);
    if (row) assert.ok(option.y >= matrix[i - 7].y + matrix[i - 7].h - 1);
  }
  for (const focus of [entry, picture]) {
    await focus.focus();
    await expect(grid).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(grid).toHaveCount(0);
    await expect(entry).toBeFocused();
    await expect(more).toHaveAttribute("aria-expanded", "true");
    await expect(picture).toHaveClass(/\bselected\b/);
    if (focus === entry) await entry.click();
  }

  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const failed = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith(splitPath));
  await page.route("**" + splitPath, async route => {
    await gate;
    await route.fulfill({ status: 503, json: { detail: "切片服务暂时不可用" } });
  }, { times: 1 });
  try {
    await entry.click();
    const requested = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith(splitPath));
    await cell(2, 2).click();
    assert.deepEqual((await requested).postDataJSON(), { rows: 2, cols: 2, media_id: originalMedia });
    await more.click();
    await expect(entry).toBeDisabled();
    assert.deepEqual((await read()).document, before);
  } finally {
    release();
  }
  assert.equal((await failed).status(), 503);
  await expect(page.getByText("切片服务暂时不可用", { exact: true })).toBeVisible();
  await expect(entry).toBeEnabled();
  assert.deepEqual((await read()).document, before);
  await entry.click();
  const retried = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith(splitPath));
  await preset(2).click();
  assert.equal((await retried).status(), 200);
  await checkResult(2, 2);

  await selectSource();
  await entry.press("ArrowRight");
  await expect(preset(2)).toBeFocused();
  for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
  await expect(cell(1, 1)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(cell(1, 2)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  for (let i = 1; i < 6; i++) await page.keyboard.press("ArrowRight");
  await expect(cell(6, 1)).toBeFocused();
  const rectangular = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith(splitPath));
  await page.keyboard.press("Enter");
  const response = await rectangular;
  assert.deepEqual(response.request().postDataJSON(), { rows: 1, cols: 6, media_id: originalMedia });
  assert.equal(response.status(), 200);
  await checkResult(6, 1);
  console.log("PASS finished-image grid menu: 49 choices, Escape, recoverable failure, exact 2×2 and 6×1 pixels, selection, edges and undo");
}

export async function verifyLegacyGridCrop(page: Page, project: Project, headers: Record<string, string>, image: CanvasNode) {
  const sheet = { ...image, generation_mode: "grid_preview", grid_layout: "2x2" };
  const video = { ...newNode("video", 960, 160, 2), title: "旧分镜视频" };
  const path = "/api/canvases/" + project.id;
  const read = async (): Promise<Project> => (await page.request.get(path, { headers })).json();
  const oldEdge = { id: "preview-first-frame", source: sheet.id, target: video.id };
  const seeded = await page.request.put(path + "/document", {
    headers, data: {
      title: project.title, expected_revision: project.revision,
      document: { schemaVersion: 1, nodes: [sheet, video], edges: [oldEdge] },
    },
  });
  assert.equal(seeded.status(), 200, await seeded.text());
  const before = (await read()).document;
  await page.goto("/canvas/" + project.id + "?workspace=" + project.workspace);
  await page.locator('.react-flow__node[data-id="' + sheet.id + '"]').click();
  // 取消 leaves with the shared dialog exit, like X and Escape: closed at
  // once, unmounted when the exit ends (a key press ends it early).
  const reduced = await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const slowExit = await page.addStyleTag({ content: ":root { --motion-exit: 3s !important; }" });
  const opener = page.getByRole("button", { name: "宫格裁切", exact: true });
  const cropPath = path + "/nodes/" + sheet.id + "/grid-crop";
  const initial = await read();
  const nodeCount = page.locator(".wb-summary .node-count");
  const initialCount = await nodeCount.innerText();
  const leaving = page.locator('dialog[aria-label="宫格构图单格裁切"]');
  try {
    for (const releaseAt of ["during exit", "while reopening"]) {
      const receipt = await holdJsonResponse(page, "POST", cropPath);
      try {
        await opener.click();
        await leaving.getByRole("button", { name: "裁切为新参考图 / 首帧" }).click();
        await expect.poll(() => receipt.evaluate(gate => gate.accepted()), { timeout: 15000 }).toBe(true);
        await leaving.getByRole("button", { name: "取消", exact: true }).click();
        await expect(leaving).not.toHaveAttribute("open", "");
        await expect(leaving, "取消 plays the shared exit before it unmounts").toHaveCount(1);
        if (releaseAt === "while reopening") {
          await page.keyboard.press("Shift");
          await expect(leaving).toHaveCount(0);
          await opener.hover();
          await page.mouse.down();
        }
        await receipt.evaluate(gate => gate.release());
        await expect.poll(() => receipt.evaluate(gate => gate.processed())).toBe(true);
        if (releaseAt === "while reopening") {
          await page.mouse.up();
          await expect(leaving).toHaveAttribute("open", "");
          await page.keyboard.press("Shift");
          await expect(leaving, "the old crop must not dismiss the new dialog").toHaveAttribute("open", "");
        } else {
          await expect(leaving).toHaveCount(1);
          await page.keyboard.press("Shift");
          await expect(leaving).toHaveCount(0);
        }
        await expect(nodeCount).toHaveText(initialCount);
        const saved = await read();
        assert.equal(saved.revision, initial.revision);
        assert.deepEqual(saved.document, initial.document);
      } finally {
        await receipt.evaluate(gate => gate.restore());
        await receipt.dispose();
      }
    }
  } finally {
    await slowExit.evaluate((style) => (style as HTMLStyleElement).remove());
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
  }
  const crop = page.getByRole("dialog", { name: "宫格构图单格裁切" });
  await expect(crop.getByRole("button", { name: /^选择第 \d+ 格$/ })).toHaveCount(4);
  await crop.getByRole("button", { name: "选择第 4 格" }).click();
  const submitted = page.waitForResponse(r => r.url().endsWith(cropPath));
  await crop.getByRole("button", { name: "裁切为新参考图 / 首帧" }).click();
  const result = await submitted;
  assert.equal(result.status(), 200);
  assert.deepEqual(result.request().postDataJSON(), { rows: 2, cols: 2, row: 1, col: 1 });
  const { asset_id: asset, width, height } = await result.json();
  assert.deepEqual([width, height], [160, 80]);
  await expect(crop).toHaveCount(0);
  await expect.poll(async () => (await read()).document.nodes.find(n => n.id === video.id)?.params.h3?.first_frame).toBe(asset);
  const after = (await read()).document;
  assert.equal(after.nodes.length, before.nodes.length + 1);
  assert.deepEqual(after.nodes.find(n => n.id === sheet.id), before.nodes.find(n => n.id === sheet.id));
  const cropped = after.nodes.find(n => n.media_id === asset)!;
  assert.ok(cropped?.use_media);
  assert.equal(after.edges.length, before.edges.length + 1);
  assert.ok(after.edges.some(e => e.id === oldEdge.id));
  assert.ok(after.edges.some(e => e.source === cropped.id && e.target === video.id));
  console.log("PASS legacy 2×2 crop: cancelled receipts preserve both dialogs and the graph; the confirmed cell supplies the downstream first frame");
}
