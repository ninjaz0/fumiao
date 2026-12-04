import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import type { CanvasNode, Project } from "../../apps/web/canvas-editor/types.js";

export async function verifyVideoFrameMarks(
  page: Page, source: CanvasNode, read: () => Promise<Project>, pick: () => Promise<void>, directory: string,
) {
  assert.ok(source.media_id);
  const before = await read(), mediaPath = "/media/" + source.media_id;
  const workspace = "?workspace=" + before.workspace;
  const headers = { Origin: new URL(page.url()).origin, "X-Workspace-Id": String(before.workspace) };
  const fetchMedia = async (path: string) => {
    const response = await page.request.get(path + workspace, { headers });
    assert.equal(response.status(), 200);
    return response.body();
  };
  const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
  const sourceHash = hash(await fetchMedia(mediaPath));
  const toolbar = page.getByRole("toolbar", { name: "节点操作", exact: true });
  const dialog = page.getByRole("dialog", { name: "视频编辑", exact: true });
  const control = (title: string) => dialog.getByRole("button", { name: title, exact: true });
  const entry = toolbar.getByRole("button", { name: "视频编辑", exact: true });
  await pick();
  if (await entry.isDisabled()) {
    await expect(entry).toHaveAttribute("title", "当前工作区没有支持视频参考的模型");
    return;
  }
  async function open() {
    await pick();
    await entry.click();
    await expect(control("地标点")).toBeEnabled();
  }
  const seek = dialog.getByRole("slider", { name: "定位视频时间" });
  const preview = dialog.getByLabel("剪辑预览");
  const point = control("选择画面位置");
  const submit = control("创建视频编辑节点");
  const instruction = dialog.getByRole("textbox", { name: "编辑要求", exact: true });
  const list = dialog.getByRole("list", { name: "标记列表" });
  await open();
  const tools = dialog.getByRole("toolbar", { name: "标记工具" });
  for (const name of ["框选", "线段", "箭头", "文字", "地标点", "橡皮擦"]) {
    await expect(tools.getByRole("button", { name, exact: true })).toBeVisible({ timeout: 1500 });
  }
  await control("地标点").click();
  await dialog.getByLabel("标记修改要求").fill("关闭后应舍弃");
  await control("保存标记").click();
  await control("关闭").click();
  await expect(dialog).toHaveCount(0);
  assert.deepEqual((await read()).document, before.document);

  await open();
  await expect(list).toHaveCount(0);
  await dialog.getByLabel("开始（秒）").fill("0.4");
  await dialog.getByLabel("结束（秒）").fill("2.4");
  await seek.fill("0.75");
  await control("地标点").click();
  const box = await point.boundingBox();
  assert.ok(box);
  await point.click({ position: { x: box.width * .25, y: box.height * .75 } });
  const markGroup = dialog.getByRole("group", { name: "编辑画面标记 1" });
  const left = Number(await markGroup.getByLabel("距左（%）").inputValue());
  const top = Number(await markGroup.getByLabel("距顶（%）").inputValue());
  assert.ok(Math.abs(left - 25) < .6 && Math.abs(top - 75) < .6);
  await markGroup.getByLabel("标记修改要求").fill("把左侧的花盆改为白瓷");
  await expect(submit).toBeDisabled();
  await control("保存标记").click();
  await control("编辑标记 1").click();
  await markGroup.getByLabel("标记修改要求").fill("未确认的要求");
  await control("取消标记").click();
  await expect(list).toContainText("白瓷");
  await expect(list).not.toContainText("未确认");
  await control("编辑标记 1").click();
  await markGroup.getByLabel("标记修改要求").fill("把左侧花盆改成青瓷");
  await control("保存标记").click();

  await seek.fill("1.9");
  await control("地标点").click();
  await point.press("ArrowRight");
  await point.press("Shift+ArrowUp");
  const second = dialog.getByRole("group", { name: "编辑画面标记 2" });
  await expect(second.getByLabel("距左（%）")).toHaveValue("51");
  await expect(second.getByLabel("距顶（%）")).toHaveValue("40");
  await second.getByLabel("标记修改要求").fill("让远处灯笼发出暖光");
  await control("保存标记").click();
  await control("地标点").click();
  await dialog.getByLabel("标记修改要求").fill("删除的标记");
  await control("保存标记").click();
  await control("删除标记 3").click();
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await control("定位标记 1").click();
  await expect.poll(() => preview.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeCloseTo(.75, 2);
  await expect(dialog.getByLabel("画面标记 1", { exact: true })).toBeVisible();
  await expect(dialog.getByLabel("画面标记 2", { exact: true })).toHaveCount(0);
  await control("定位标记 2").click();
  await expect(dialog.getByLabel("画面标记 2", { exact: true })).toBeVisible();
  await dialog.getByLabel("开始（秒）").fill("1");
  await expect(dialog.getByRole("status")).toContainText("标记 1 超出截取范围");
  await expect(submit).toBeDisabled();
  await dialog.getByLabel("开始（秒）").fill("0.4");
  await expect(submit).toBeEnabled();
  const add = async (tool: string, time: string) => {
    await seek.fill(time);
    await control(tool).click();
  };
  await add("框选", "0.9");
  const rectangle = dialog.getByRole("group", { name: "编辑画面标记 4" });
  await expect(control("保存标记")).toBeDisabled();
  await point.scrollIntoViewIfNeeded();
  const frame = await point.boundingBox();
  assert.ok(frame);
  const at = (x: number, y: number) => ({ x: frame.x + x * frame.width, y: frame.y + y * frame.height });
  const bottomRight = at(.77, .73), topLeft = at(.29, .24);
  await page.mouse.move(bottomRight.x, bottomRight.y);
  await page.mouse.down();
  await page.mouse.move(topLeft.x, topLeft.y, { steps: 5 });
  await page.mouse.up();
  const upperEdge = Number(await rectangle.getByLabel("终点距顶（%）").inputValue());
  assert.ok(Math.abs(upperEdge - 24) < .6);
  await control("蓝色").click();
  await rectangle.getByLabel("标记修改要求").fill("替换框内的物体");
  await control("保存标记").click();
  await expect(dialog.getByLabel("画面标记 4", { exact: true }).locator("rect")).toHaveAttribute("stroke", "#75bfff");

  await add("箭头", "1.1");
  const arrow = dialog.getByRole("group", { name: "编辑画面标记 5" });
  await arrow.getByLabel("终点距左（%）").fill("25");
  await arrow.getByLabel("终点距顶（%）").fill("35");
  await control("黄色").click();
  await control("保存标记").click();
  await expect(dialog.getByLabel("画面标记 5", { exact: true }).locator("line")).toHaveAttribute("marker-end", /^url\(#/);

  await add("线段", "1.2");
  await dialog.getByLabel("终点距顶（%）").fill("80");
  await control("保存标记").click();
  await expect(dialog.getByLabel("画面标记 6", { exact: true }).locator("line")).toHaveAttribute("y2", "80%");
  await control("橡皮擦").click();
  const erase = control("擦除标记 6");
  await erase.scrollIntoViewIfNeeded();
  const eraser = await erase.boundingBox();
  assert.ok(eraser);
  await page.mouse.click(eraser.x + eraser.width / 2, eraser.y + eraser.height / 2);
  await expect(list.getByRole("listitem")).toHaveCount(4);
  await control("橡皮擦").press("Escape");
  await expect(control("橡皮擦")).toHaveAttribute("aria-pressed", "false");

  await add("文字", "2.1");
  await expect(control("保存标记")).toBeDisabled();
  await dialog.getByLabel("画面文字").fill("窗边的蓝灯");
  await control("绿色").click();
  await control("保存标记").click();
  await expect(dialog.getByLabel("画面标记 7", { exact: true })).toContainText("窗边的蓝灯");
  await instruction.fill("保留原镜头运动，沿标记 5 的方向移动标记 7 处的灯");
  const clipPath = "/api/assets/" + source.media_id + "/clip";
  const exported = page.waitForResponse(response => new URL(response.url()).pathname === clipPath && response.request().method() === "POST");
  await submit.click();
  const result = await exported;
  assert.equal(result.status(), 200);
  const requested = result.request().postDataJSON();
  await expect(dialog).toHaveCount(0, { timeout: 30000 });
  const title = source.title.slice(0, 60) + " · 视频编辑";
  const ids = new Set(before.document.nodes.map(node => node.id));
  const target = (project: Project) => project.document.nodes.find(node => !ids.has(node.id) && node.title === title);
  await expect.poll(async () => target(await read())?.prompt).toContain("青瓷");
  const saved = await read(), draft = target(saved)!;
  assert.equal(draft.type, "video");
  assert.equal(draft.generation_mode, "omni_ref");
  assert.ok(draft.params.model);
  const h3 = draft.params.model === "MiniMax H3";
  if (h3) assert.equal(draft.params.h3?.mode, "reference");
  assert.deepEqual(requested, { output: "video", start: .4, end: 2.4, preserveResolution: true, ...(h3 && { frameRate: 24 }) });
  assert.ok(draft.prompt.includes(`标记 1（片段 0.35 秒，红色地标点，距左 ${left}%，距顶 ${top}%）把左侧花盆改成青瓷`));
  assert.ok(draft.prompt.includes("标记 2（片段 1.50 秒，红色地标点，距左 51%，距顶 40%）让远处灯笼发出暖光"));
  assert.match(draft.prompt, /标记 4（片段 0\.50 秒，蓝色框选，左上（距左 [\d.]+%，距顶 [\d.]+%），右下（距左 [\d.]+%，距顶 [\d.]+%））替换框内的物体/);
  assert.ok(draft.prompt.includes("标记 5（片段 0.70 秒，黄色箭头，从（距左 50%，距顶 50%）到（距左 25%，距顶 35%））"));
  assert.ok(draft.prompt.includes("标记 7（片段 1.70 秒，绿色文字，距左 50%，距顶 50%，标注文字「窗边的蓝灯」）"));
  assert.ok(draft.prompt.includes("保留原镜头运动"));
  assert.doesNotMatch(draft.prompt, /黄色线段|删除的标记|未确认的要求|关闭后应舍弃/);
  const inputs = saved.document.edges.filter(edge => edge.target === draft.id);
  assert.equal(inputs.length, 1);
  const ref = saved.document.nodes.find(node => node.id === inputs[0].source)!;
  assert.ok(ref.type === "video" && ref.use_media && ref.media_id && ref.media_id !== source.media_id);
  assert.ok(saved.document.edges.some(edge => edge.source === source.id && edge.target === ref.id));
  assert.deepEqual(saved.document.nodes.find(node => node.id === source.id), before.document.nodes.find(node => node.id === source.id));
  assert.equal(hash(await fetchMedia(mediaPath)), sourceHash);

  const clean = await page.request.post(clipPath, { headers, data: requested });
  assert.equal(clean.status(), 200);
  const markedFile = join(directory, "video-edit-reference.mp4"), cleanFile = join(directory, "video-edit-clean.mp4");
  await writeFile(markedFile, await fetchMedia("/media/" + ref.media_id));
  await writeFile(cleanFile, await clean.body());
  const frameHashes = (file: string) => execFileSync("ffmpeg", ["-v", "error", "-i", file, "-map", "0:v:0", "-map", "0:a:0", "-f", "framemd5", "pipe:1"], { encoding: "utf8" });
  assert.equal(frameHashes(markedFile), frameHashes(cleanFile), "实际参考片段的每帧像素及声音应与相同时段的普通截取一致");
  const info = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height,avg_frame_rate:format=duration", "-of", "json", markedFile], { encoding: "utf8" }));
  const picture = info.streams.find((stream: { codec_type: string }) => stream.codec_type === "video");
  assert.deepEqual([picture.width, picture.height], [192, 120]);
  if (h3) assert.equal(picture.avg_frame_rate, "24/1");
  assert.ok(Math.abs(Number(info.format.duration) - 2) < .12);

  const isUpload = (url: URL) => url.pathname === "/api/assets" && url.searchParams.get("kind") === "edited-video";
  async function holdUpload() {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(isUpload, async route => {
      await gate;
      await route.continue();
    }, { times: 1 });
    return { started: page.waitForRequest(request => isUpload(new URL(request.url())), { timeout: 30000 }), release };
  }

  await open();
  await instruction.fill("取消时正在存储选段");
  if (h3) {
    const end = dialog.getByLabel("结束（秒）");
    const original = await end.inputValue();
    await end.fill("1.5");
    await expect(dialog.getByRole("status")).toContainText("参考片段需为 2–15 秒");
    await expect(submit).toBeDisabled();
    await end.fill(original);
  }
  const canceled = await holdUpload();
  const canceledRequest = page.waitForEvent("requestfailed", request => isUpload(new URL(request.url())));
  try {
    await submit.click();
    await canceled.started;
    await control("关闭").click();
    await open();
  } finally {
    canceled.release();
  }
  assert.match((await canceledRequest).failure()?.errorText ?? "", /abort/i);
  await instruction.fill("仅提高背景明度");
  await submit.click();
  await expect(dialog).toHaveCount(0, { timeout: 30000 });
  await expect.poll(async () => (await read()).document.nodes.filter(node => node.title === title && node.prompt === "仅提高背景明度").length).toBe(1);
  assert.equal((await read()).document.nodes.filter(node => node.title === title).length, 2);

  await open();
  await instruction.fill("来源切换后不写入");
  const stale = await holdUpload();
  const staleUpload = page.waitForResponse(response => isUpload(new URL(response.url())));
  const replace = async (withNode: CanvasNode) => {
    const latest = await read();
    const response = await page.request.put("/api/canvases/" + latest.id + "/document" + workspace, { headers, data: {
      expected_revision: latest.revision,
      title: latest.title,
      document: { ...latest.document, nodes: latest.document.nodes.map(node => node.id === source.id ? withNode : node) },
    } });
    assert.equal(response.status(), 200, await response.text());
    await expect(page.locator(`[data-id="${source.id}"] .node-title input`)).toHaveValue(withNode.title, { timeout: 10000 });
  };
  try {
    await submit.click();
    await stale.started;
    await replace({ ...source, media_id: ref.media_id, title: "另一成员替换素材" });
  } finally {
    stale.release();
  }
  assert.equal((await staleUpload).status(), 200);
  await expect(dialog.getByRole("alert")).toContainText("来源视频已更换");
  await expect(instruction).toHaveValue("来源切换后不写入");
  await control("关闭").click();
  assert.equal((await read()).document.nodes.filter(node => node.title === title).length, 2);

  const generated = { ...source, use_media: false, title: "跟随最新生成的来源" };
  await replace(generated);
  await open();
  await instruction.fill("协作者生成新版时保留编辑要求");
  const newerJob = await holdUpload();
  const runsPath = `/api/canvases/${before.id}/runs`;
  const isRuns = (url: URL) => url.pathname === runsPath;
  try {
    await submit.click();
    await newerJob.started;
    // A new job link can change the visible video without changing the canvas revision.
    await page.route(isRuns, route => route.fulfill({ json: { runs: [{
      id: 9999, canvas_node: source.id, status: "done", result: ref.media_id, kind: "video",
    }] } }));
  } finally {
    newerJob.release();
  }
  try {
    await expect(dialog.getByRole("alert")).toContainText("来源视频已更换");
    await expect(instruction).toHaveValue("协作者生成新版时保留编辑要求");
  } finally {
    await page.unroute(isRuns);
  }
  await control("关闭").click();
  assert.equal((await read()).document.nodes.filter(node => node.prompt === "协作者生成新版时保留编辑要求").length, 0);
  await replace(source);

  if (h3) {
    const long = join(directory, "long-video-edit.mp4");
    execFileSync("ffmpeg", ["-v", "error", "-stream_loop", "4", "-i", markedFile, "-t", "8", "-c", "copy", long]);
    const uploaded = await page.request.post("/api/assets?kind=edited-video", {
      headers: { ...headers, "Content-Type": "video/mp4", "X-File-Name": "long-video-edit.mp4" }, data: await readFile(long),
    });
    assert.equal(uploaded.status(), 200, await uploaded.text());
    await replace({ ...source, media_id: (await uploaded.json()).id, title: "较长视频参考" });
    await open();
    await dialog.getByLabel("结束（秒）").fill("7.2");
    await instruction.fill("用 7.2 秒视频作参考");
    await submit.click();
    await expect(dialog).toHaveCount(0, { timeout: 30000 });
    await expect.poll(async () => (await read()).document.nodes.find(node => node.prompt === "用 7.2 秒视频作参考")?.params.seconds).toBe(10);
    await pick();
    await replace(source);
  }

  const viewport = page.viewportSize()!;
  for (const width of [390, 320]) {
    await open();
    await page.setViewportSize({ width, height: 790 });
    await add("框选", "1.0");
    await point.scrollIntoViewIfNeeded();
    const touchFrame = await point.boundingBox();
    assert.ok(touchFrame);
    const x = (fraction: number) => touchFrame.x + fraction * touchFrame.width;
    const y = (fraction: number) => touchFrame.y + fraction * touchFrame.height;
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x(.2), y: y(.3) }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x(.8), y: y(.7) }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await cdp.detach();
    }
    await expect(control("保存标记")).toBeEnabled();
    await control("保存标记").click();
    await expect(list).toContainText("红色框选");
    await expect(submit).toBeDisabled();
    assert.ok(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1), `视频编辑不应在 ${width}px 横向溢出`);
    await control("关闭").click();
    await page.setViewportSize(viewport);
  }
  await pick();
  await toolbar.getByRole("button", { name: "局部重拍", exact: true }).click();
  const retake = page.getByRole("dialog", { name: "局部重拍", exact: true });
  await expect(retake.getByRole("toolbar", { name: "标记工具" })).toHaveCount(0);
  await retake.getByRole("button", { name: "关闭", exact: true }).click();
  console.log("PASS frame-specific video marks, touch and keyboard geometry, trim-relative instructions, private reference pixels and audio, H3-compatible frame rate and duration, canceled upload and replaced sources");
}
