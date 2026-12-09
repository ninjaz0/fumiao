import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import sharp from "sharp";
import { verifyAudioEditing } from "./canvas-audio-edit-path.js";
import { verifyVideoTrim } from "./canvas-video-trim-path.js";
import { verifyVideoCrop } from "./canvas-media-crop-path.js";
import { verifyVideoFrameCapture } from "./canvas-frame-capture-path.js";
import { verifyVideoFrameMarks } from "./canvas-video-mark-path.js";
import { newNode, type Project } from "../../apps/web/canvas-editor/types.js";

export async function verifyCanvasClip(
  context: BrowserContext,
  page: Page,
  origin: string,
  workspace: number,
) {
  const temp = await mkdtemp(join(tmpdir(), "canvas-clip-"));
  const headers = { Origin: origin, "X-Workspace-Id": String(workspace) };
  const api = context.request;
  const originalName = "🎬".repeat(81) + "-原文件.mp4";
  try {
    const source = join(temp, "source.mp4");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:size=192x120:rate=30:duration=1.6",
      "-f",
      "lavfi",
      "-i",
      "color=blue:size=192x120:rate=30:duration=1.6",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=500:duration=3.2,volume='if(lt(t,0.42),0.06,1)':eval=frame",
      "-filter_complex",
      "[0:v][1:v]concat=n=2:v=1:a=0,drawbox=x=64:y=14:w=12:h=10:color=white:t=fill[v]",
      "-map",
      "[v]",
      "-map",
      "2:a",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      "-pix_fmt",
      "yuv420p",
      source,
    ]);
    const upload = await api.post("/api/assets?kind=video", {
      headers: {
        ...headers,
        "X-File-Name": encodeURIComponent(originalName),
        "Content-Type": "video/mp4",
      },
      data: await readFile(source),
    });
    assert.equal(upload.status(), 200);
    const { id } = await upload.json();
    const path = "/api/assets/" + id + "/clip";
    const denied = await api.post(path, {
      headers: { ...headers, "X-Workspace-Id": "99999999" },
      data: { output: "audio" },
    });
    assert.ok([403, 404].includes(denied.status()));
    const shortest = await api.post(path, { headers, data: { output: "video", start: 0.21, end: 0.29 } });
    assert.equal(shortest.status(), 200, await shortest.text());
    const shortFile = join(temp, "80ms.mp4");
    await writeFile(shortFile, await shortest.body());
    const shortDuration = Number(execFileSync("ffprobe", [
      "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=duration", "-of", "csv=p=0", shortFile,
    ], { encoding: "utf8" }).trim());
    assert.ok(shortDuration > 0 && shortDuration < 0.15);
    const tooShort = await api.post(path, { headers, data: { output: "video", start: 0.21, end: 0.289 } });
    assert.equal(tooShort.status(), 400);
    const bad = await api.post(path, {
      headers,
      data: { output: "video", crop: { x: 0.9, y: 0, width: 0.5, height: 1 } },
    });
    assert.equal(bad.status(), 400);
    const reverse = await api.post(path, {
      headers,
      data: {
        output: "video",
        reverse: true,
        rotation: 90,
        speed: 2,
        crop: { x: 0.25, y: 0, width: 0.5, height: 1 },
      },
    });
    assert.equal(reverse.status(), 200);
    const reversed = join(temp, "reverse.mp4");
    await writeFile(reversed, await reverse.body());
    const info = JSON.parse(
      execFileSync(
        "ffprobe",
        [
          "-v",
          "error",
          "-show_entries",
          "stream=codec_type,width,height:format=duration",
          "-of",
          "json",
          reversed,
        ],
        { encoding: "utf8" },
      ),
    );
    const video = info.streams.find(
      (s: { codec_type: string }) => s.codec_type === "video",
    );
    assert.deepEqual([video.width, video.height], [120, 96]);
    assert.ok(
      info.streams.some(
        (s: { codec_type: string }) => s.codec_type === "audio",
      ),
    );
    assert.ok(Math.abs(Number(info.format.duration) - 1.6) < 0.12);
    const sample = (time: string) =>
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-ss",
        time,
        "-i",
        reversed,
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
    const blue = sample("0.1"),
      red = sample("1.4");
    assert.ok(blue[2] > blue[0] + 100 && red[0] > red[2] + 100);
    const title = "多轨剪辑 " + Date.now();
    const project: Project = await (
      await api.post("/api/canvases", { headers, data: { title } })
    ).json();
    const node = {
      ...newNode("video", 300, 120, 1),
      id: "film",
      title: "双色短片",
      media_id: id,
      use_media: true,
    };
    const save = await api.put("/api/canvases/" + project.id + "/document", {
      headers,
      data: {
        title,
        expected_revision: project.revision,
        document: { schemaVersion: 1, nodes: [node], edges: [] },
      },
    });
    assert.equal(save.status(), 200);
    const read = async (): Promise<Project> =>
      (await api.get("/api/canvases/" + project.id, { headers })).json();
    await page.setViewportSize({ width: 1494, height: 900 });
    await page.goto("/studio");
    await page.locator('nav [data-nav="canvas"]').click();
    await page
      .locator('a[href*="/canvas/' + project.id + '"]')
      .first()
      .click();
    const film = page.locator('[data-id="film"] .node-video');
    await film.click({ position: { x: 20, y: 20 } });
    async function pickFilm() {
      await page.locator(".canvas-workspace").focus();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Shift+1");
      await film.click({ position: { x: 20, y: 20 } });
    }
    await verifyVideoTrim(page, node, read, pickFilm, temp);
    await verifyVideoCrop(page, node, read, temp);
    await verifyVideoFrameCapture(page, node, read, pickFilm);
    await verifyVideoFrameMarks(page, node, read, pickFilm, temp);
    await pickFilm();
    await film.click({button:"right",position:{x:20,y:20}});
    await page.locator(".wb-context-media summary").click();
    await page.getByRole("button", { name: "光效", exact: true }).click();
    const colour = page.getByRole("dialog", { name: "编辑视频" });
    await colour.getByLabel("饱和度").fill("0");
    await colour
      .getByRole("button", { name: "保存到画布", exact: true })
      .click();
    await expect(colour).toHaveCount(0, { timeout: 30000 });
    const grey = async () =>
      (await read()).document.nodes.find(
        (n) => n.type === "video" && n.title.endsWith(" · 编辑"),
      )?.media_id;
    await expect.poll(grey).toBeTruthy();
    const grayFile = join(temp, "desaturated.mp4");
    await writeFile(
      grayFile,
      await (await api.get("/media/" + (await grey()))).body(),
    );
    const rgb = execFileSync("ffmpeg", [
      "-v",
      "error",
      "-ss",
      "0.2",
      "-i",
      grayFile,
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
    assert.ok(rgb.length === 3 && Math.max(...rgb) - Math.min(...rgb) < 6);
    for (const [label, channel] of [["首帧",0],["尾帧",2]] as const) {
      const previous = await read();
      const existing = new Set(previous.document.nodes.map(n => n.id));
      const original = previous.document.nodes.find(n => n.id === node.id);
      assert.equal(original?.media_id, id);
      assert.equal(original?.use_media, true);
      await pickFilm();
      await page.getByRole("button", {name:"截取帧",exact:true}).click();
      await page.getByRole("button", {name:label,exact:true}).click();
      const image = async () => (await read()).document.nodes.find(
        n => !existing.has(n.id) && n.type === "image" && n.title === node.title + " · " + label,
      )?.media_id;
      await expect.poll(image).toBeTruthy();
      const pixel = await page.evaluate(async id => {
        const im=new Image();im.src="/media/"+id;await im.decode();
        const c=document.createElement("canvas");c.width=c.height=1;
        const ctx=c.getContext("2d")!;ctx.drawImage(im,0,0,1,1);
        return Array.from(ctx.getImageData(0,0,1,1).data);
      },await image());
      assert.ok(
        pixel[channel] > 210 && pixel[2 - channel] < 35,
        label + "应取自实际视频对应端点，实际 RGBA: " + pixel.join(", "),
      );
    }
    for (const tool of ["补帧","超清"] as const) {
      const before = new Set((await read()).document.nodes.map(n=>n.id));
      await pickFilm();
      if (tool==="补帧") await page.getByRole("button",{name:"更多工具",exact:true}).click();
      await page.getByRole("button",{name:tool,exact:true}).click();
      const dialog = page.getByRole("dialog",{name:"编辑视频"});
      if (tool==="补帧") await dialog.getByLabel("目标帧率").selectOption("48");
      await dialog.getByRole("button",{name:"保存到画布"}).click();
      await expect(dialog).toHaveCount(0,{timeout:30000});
      const result = async () => (await read()).document.nodes.find(n=>!before.has(n.id)&&n.type==="video")?.media_id;
      await expect.poll(result).toBeTruthy();
      const artifact = join(temp,tool+".mp4");
      await writeFile(artifact,await(await api.get("/media/"+await result())).body());
      const info = JSON.parse(execFileSync("ffprobe",["-v","error","-select_streams","v:0","-show_entries","stream=width,height,avg_frame_rate","-of","json",artifact],{encoding:"utf8"})).streams[0];
      if(tool==="补帧") assert.equal(info.avg_frame_rate,"48/1");
      else assert.deepEqual([info.width,info.height],[384,240]);
    }
    await pickFilm();
    await page.getByRole("button", { name: "更多工具", exact: true }).click();
    const extend = page.getByRole("button", { name: "视频延长", exact: true });
    if (await extend.isEnabled()) {
      await extend.click();
      const preview = page.getByRole("dialog", { name: node.title, exact: true });
      const player = preview.locator("video");
      await expect
        .poll(() =>
          player.evaluate(
            (e: HTMLVideoElement) =>
              e.duration > 0 && e.currentTime > e.duration - 0.13 && e.paused,
          ),
        )
        .toBe(true);
      const uploadedFrame = page.waitForResponse((response) =>
        new URL(response.url()).pathname === "/api/assets" &&
        response.request().method() === "POST" &&
        response.request().headers()["x-frame-source"] === id,
      );
      await preview.getByRole("button", { name: /用作.*下一镜头首帧/ }).click();
      const receipt = await uploadedFrame;
      assert.equal(receipt.status(), 200, await receipt.text());
      const { id: frameMedia } = await receipt.json();
      await expect(preview).toHaveCount(0);
      await expect.poll(async () => {
        const { document } = await read();
        const frame = document.nodes.find((n) => n.media_id === frameMedia);
        const next = document.nodes.find((n) => n.title === "下一镜头");
        return document.edges.some((edge) => edge.source === frame?.id && edge.target === next?.id);
      }).toBe(true);
      console.log("PASS uploaded video continuation saves the selected frame and links it to the next shot");
      await pickFilm();
    }
    const reshootButton = page.getByRole("button", {
      name: "局部重拍",
      exact: true,
    });
    if (!(await reshootButton.isVisible()))
      await page.getByRole("button", { name: "更多工具", exact: true }).click();
    if (await reshootButton.isEnabled()) {
      await reshootButton.click();
      const retake = page.getByRole("dialog", {
        name: "局部重拍",
        exact: true,
      });
      await retake.getByLabel("开始（秒）").fill("0.4");
      await retake.getByLabel("结束（秒）").fill("2.5");
      await retake
        .getByLabel("重拍要求")
        .fill("镜头缓缓向右，保留海边的灯光。");
      await retake
        .getByRole("button", { name: "创建重拍节点", exact: true })
        .click();
      await expect(retake).toHaveCount(0, { timeout: 30000 });
      const findDraft = async () =>
        (await read()).document.nodes.find((n) => n.title.endsWith(" · 重拍"));
      await expect.poll(findDraft).toBeTruthy();
      const draft = (await findDraft())!,
        g = (await read()).document,
        ref = g.nodes.find((n) =>
          g.edges.some((e) => e.source === n.id && e.target === draft.id),
        )!;
      assert.ok(
        ref.media_id &&
          ref.media_id !== id &&
          draft.generation_mode === "omni_ref" &&
          draft.prompt.includes("灯光"),
      );
      assert.ok(
        g.edges.some((e) => e.source === node.id && e.target === ref.id),
      );
    }
    await pickFilm();
    await film.click({button:"right",position:{x:20,y:20}});
    await page.locator(".wb-context-media summary").click();
    await page.getByRole("button", { name: "拉片", exact: true }).click();
    const study = page.getByRole("dialog", { name: "视频拉片" });
    await study.getByLabel("采样帧数").selectOption("4");
    await expect(study.locator(".wb-filmstrip button")).toHaveCount(4);
    await study.locator(".wb-filmstrip button").last().click();
    await expect
      .poll(() =>
        study
          .locator("video")
          .evaluate((el) => (el as HTMLVideoElement).currentTime),
      )
      .toBeGreaterThan(2.5);
    await study.getByRole("button", { name: "保存拉片图" }).click();
    await expect(study).toHaveCount(0);
    await expect
      .poll(
        async () =>
          (await read()).document.nodes.find(
            (n) => n.title === "双色短片 · 拉片",
          )?.media_id,
      )
      .toBeTruthy();
    await verifyAudioEditing(page, node, read, pickFilm);
    const stems: Buffer[] = [];
    for (const stem of ["voice","background"]) {
      const response = await api.post(path,{headers,data:{output:"audio",audioStem:stem}});
      assert.equal(response.status(),200);
      const file = join(temp,stem+".wav");
      await writeFile(file,await response.body());
      stems.push(execFileSync("ffmpeg",["-v","error","-i",file,"-t","1","-ac","1","-ar","8000","-f","s16le","pipe:1"]));
    }
    assert.equal(stems[1].length,16000);
    assert.ok(stems[1].some(sample=>sample!==0),"单声道的背景音仍然可听");
    assert.ok(!stems[0].equals(stems[1]),"提取的人声与背景音应有不同波形");
    await page.locator(".canvas-workspace").focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Shift+1");
    await film.click({ position: { x: 20, y: 20 } });
    await film.click({button:"right",position:{x:20,y:20}});
    await page.locator(".wb-context-media summary").click();
    await page.getByRole("button", { name: "在多轨编辑器中打开" }).click();
    const tracks = page.getByRole("region", { name: "多轨时间线" });
    const clip = tracks.getByRole("button", { name: /双色短片/ });
    await clip.click();
    await page.getByLabel("轨道", { exact: true }).selectOption("1");
    await page
      .getByRole("spinbutton", { name: "时间线起点（秒）" })
      .fill("1.5");
    await page.getByRole("spinbutton", { name: "起始秒", exact: true }).fill("1.8");
    await page.getByRole("spinbutton", { name: "时长（秒）", exact: true }).fill("0.7");
    await page.getByRole("button", { name: "添加字幕" }).click();
    const panel = page.getByRole("region", { name: "字幕编辑" });
    await panel.getByLabel("字幕文本").fill("海面上的晨光");
    await panel.getByLabel("字幕开始（秒）").fill("0.2");
    await panel.getByLabel("字幕开始（秒）").press("Enter");
    await panel.getByLabel("字幕结束（秒）").fill("1.1");
    await panel.getByLabel("字幕结束（秒）").press("Enter");
    await tracks.getByRole("button", { name: "字幕 · 海面上的晨光" }).click();
    const download = page.waitForEvent("download");
    await panel.getByRole("button", { name: "导出 SRT 字幕" }).click();
    const local = await (await download).path();
    assert.ok(local);
    assert.match(
      await readFile(local, "utf8"),
      /00:00:00,200 --> 00:00:01,100/,
    );
    const beforeRender = new Set(
      (await read()).document.nodes.map((n) => n.id),
    );
    await page.evaluate((mediaId) => {
      const prototype = HTMLMediaElement.prototype;
      const time = Object.getOwnPropertyDescriptor(prototype, "currentTime")!;
      let delayedSeek: number | undefined;
      Object.defineProperty(prototype, "currentTime", {
        ...time,
        set(this: HTMLMediaElement, seconds: number) {
          if (!this.src.endsWith("/media/" + mediaId) || seconds < 1.7) {
            time.set!.call(this, seconds);
          } else if (delayedSeek === undefined) {
            delayedSeek = window.setTimeout(() => {
              Object.defineProperty(prototype, "currentTime", time);
              time.set!.call(this, seconds);
            }, 400);
          }
        },
      });
      document.addEventListener("restoreClipSeek", () => {
        window.clearTimeout(delayedSeek);
        Object.defineProperty(prototype, "currentTime", time);
      }, { once: true });
    }, id);
    try {
      await page.getByRole("button", { name: "发送到画布", exact: true }).click();
      await expect(
        page.getByRole("dialog", { name: "时间线", exact: true }),
      ).toHaveCount(0, { timeout: 45000 });
    } finally {
      await page.evaluate(() => document.dispatchEvent(new Event("restoreClipSeek")));
    }
    const rendered = async () =>
      (await read()).document.nodes.find(
        (n) =>
          n.type === "video" &&
          !beforeRender.has(n.id) &&
          !n.workbench &&
          n.media_id,
      )?.media_id;
    await expect.poll(rendered).toBeTruthy();
    const artifact = join(temp, "subtitled.mp4");
    await writeFile(
      artifact,
      await (await api.get("/media/" + (await rendered()))).body(),
    );
    function brightPixels(time: string) {
      const pixels = execFileSync("ffmpeg", [
        "-v",
        "error",
        "-i",
        artifact,
        "-ss",
        time,
        "-frames:v",
        "1",
        "-vf",
        "crop=iw:ih/3:0:ih*2/3,scale=320:60",
        "-pix_fmt",
        "gray",
        "-f",
        "rawvideo",
        "pipe:1",
      ]);
      assert.equal(pixels.length, 320 * 60);
      return pixels.filter((v) => v > 165).length;
    }
    assert.equal(brightPixels("0.1"), 0);
    assert.ok(brightPixels("0.65") > 10, "导出视频在字幕时段显示文字");
    assert.equal(brightPixels("1.3"), 0);
    const firstClipFrame = execFileSync("ffmpeg", [
      "-v", "error", "-i", artifact, "-ss", "1.62", "-frames:v", "1",
      "-vf", "crop=16:16:(iw-16)/2:(ih-16)/2,scale=1:1",
      "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
    ]);
    assert.ok(firstClipFrame.length === 3 && firstClipFrame[2] > 190 && firstClipFrame[0] < 60,
      `裁剪片段开头应显示蓝色画面，实际像素 = ${[...firstClipFrame]}`);
    await expect
      .poll(async () => {
        const tool = (await read()).document.nodes.find(
          (n) => n.workbench?.kind === "timeline",
        );
        const item = tool?.workbench?.items?.[0];
        return [item?.track, item?.at, item?.start, item?.duration];
      })
      .toEqual([1, 1.5, 1.8, 0.7]);
    const cues = (await read()).document.nodes.find(
      (n) => n.workbench?.kind === "timeline",
    )?.workbench?.subtitles;
    assert.equal(cues?.[0].text, "海面上的晨光");
    assert.equal(cues?.[0].end, 1.1);
    const completed = await read();
    const poster = {
      ...node, id: "poster", title: "双色动态海报", x: node.x - 500,
      animated_poster: true, poster_ratio: 1,
    };
    const withPoster = await api.put("/api/canvases/" + project.id + "/document", { headers, data: {
      title, expected_revision: completed.revision,
      document: { ...completed.document, nodes: [...completed.document.nodes, poster] },
    } });
    assert.equal(withPoster.status(), 200);
    await page.reload();
    await page.locator(".canvas-workspace").focus();
    await page.keyboard.press("Shift+1");
    const card = page.locator('.react-flow__node[data-id="poster"]');
    await card.click({ position: { x: 20, y: 20 } });
    await expect(card.locator("video")).toHaveJSProperty("loop", true);
    const gifDownload = page.waitForEvent("download");
    await page.getByRole("toolbar", { name: "节点操作", exact: true }).getByRole("button", { name: "下载", exact: true }).click();
    const gif = await gifDownload;
    assert.equal(gif.suggestedFilename(), poster.title + ".gif");
    const filename = await gif.path();
    assert.ok(filename);
    const gifInfo = JSON.parse(execFileSync("ffprobe", ["-v","error","-show_entries","stream=codec_name,width,height,nb_frames","-of","json",filename], { encoding: "utf8" }));
    assert.deepEqual([gifInfo.streams[0].codec_name, gifInfo.streams[0].width, gifInfo.streams[0].height], ["gif", 120, 120]);
    assert.ok(Number(gifInfo.streams[0].nb_frames) > 1);
    const existing = new Set((await read()).document.nodes.map((n) => n.id));
    await page.getByRole("button", { name: "资产管理", exact: true }).click();
    const manager = page.getByRole("complementary", { name: "资产管理" });
    await manager.getByRole("tab", { name: "全部资产" }).click();
    await manager.getByRole("searchbox", { name: "搜索资产" }).fill(originalName);
    await manager.getByRole("button", { name: originalName + "的操作", exact: true }).click();
    await manager.getByRole("menuitem", { name: "添加到画布" }).click();
    await expect.poll(async () => {
      const document = (await read()).document;
      return document.nodes.find((n) => !existing.has(n.id) && n.media_id === id)?.title;
    }).toBe("🎬".repeat(80));
    console.log("PASS asset manager preserves the filename and saves a valid 80-character canvas title");

    await expect(manager).toHaveCount(0);
    const suffix = "🎬".repeat(81);
    const uploadedTitles = ["a" + "🎬".repeat(79), "b" + "🎬".repeat(79)];
    const image = await sharp({ create: { width: 16, height: 16, channels: 3, background: "white" } }).png().toBuffer();
    const files = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "上传素材", exact: true }).click();
    await (await files).setFiles([
      { name: `a${suffix}.mp4`, mimeType: "video/mp4", buffer: await readFile(source) },
      { name: `b${suffix}.png`, mimeType: "image/png", buffer: image },
    ]);
    await expect.poll(async () => {
      const { document } = await read();
      return document.nodes.filter((n) => n.media_id && uploadedTitles.includes(n.title)).map((n) => n.type);
    }).toEqual(["video", "image"]);
    console.log("PASS direct video and image uploads persist titles with a complete emoji at the truncation boundary");
    console.log("PASS animated poster loop and private multi-frame GIF download at the source image aspect ratio");
    console.log(
      "PASS private video edits, multi-segment reverse, rotated pixels, speed, extracted audio, positioned timeline tracks and timed subtitles in the rendered MP4",
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
