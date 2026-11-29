import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type BrowserContext, type Page } from "@playwright/test";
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
  try {
    const source = join(temp, "source.mp4");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:size=192x120:rate=24:duration=1.6",
      "-f",
      "lavfi",
      "-i",
      "color=blue:size=192x120:rate=24:duration=1.6",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=500:duration=3.2",
      "-filter_complex",
      "[0:v][1:v]concat=n=2:v=1:a=0[v]",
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
        "X-File-Name": "clip.mp4",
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
    await page.goto("/studio");
    await page.locator('nav [data-nav="canvas"]').click();
    await page
      .locator('a[href*="/canvas/' + project.id + '"]')
      .first()
      .click();
    const film = page.locator('[data-id="film"] .node-video');
    await film.click({ position: { x: 20, y: 20 } });
    await page.getByRole("button", { name: "视频剪辑" }).click();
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
    await page.locator(".canvas-workspace").focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Shift+1");
    await film.click({ position: { x: 20, y: 20 } });
    await page.getByRole("button", { name: "视频剪辑" }).click();
    await page.getByRole("button", { name: "音频分离", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "编辑视频" });
    await edit.getByRole("button", { name: "保存到画布" }).click();
    await expect(edit).toHaveCount(0, { timeout: 30000 });
    const output = () =>
      read().then(
        (p) => p.document.nodes.find((n) => n.type === "audio")?.media_id,
      );
    await expect.poll(output).toBeTruthy();
    const audio = await api.get("/media/" + (await output()));
    assert.equal((await audio.body()).subarray(0, 4).toString(), "RIFF");
    await page.locator(".canvas-workspace").focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Shift+1");
    await film.click({ position: { x: 20, y: 20 } });
    await page.getByRole("button", { name: "视频剪辑" }).click();
    await page.getByRole("button", { name: "在多轨编辑器中打开" }).click();
    const tracks = page.getByRole("region", { name: "多轨时间线" });
    const clip = tracks.getByRole("button", { name: /双色短片/ });
    await clip.click();
    await page.getByLabel("轨道", { exact: true }).selectOption("1");
    await page
      .getByRole("spinbutton", { name: "时间线起点（秒）" })
      .fill("1.5");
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
    await page.getByRole("button", { name: "返回画布", exact: true }).click();
    await expect
      .poll(async () => {
        const tool = (await read()).document.nodes.find(
          (n) => n.workbench?.kind === "timeline",
        );
        const item = tool?.workbench?.items?.[0];
        return [item?.track, item?.at];
      })
      .toEqual([1, 1.5]);
    const cues = (await read()).document.nodes.find(
      (n) => n.workbench?.kind === "timeline",
    )?.workbench?.subtitles;
    assert.equal(cues?.[0].text, "海面上的晨光");
    assert.equal(cues?.[0].end, 1.1);
    console.log(
      "PASS private video edits, multi-segment reverse, rotated pixels, speed, extracted audio, and positioned timeline tracks",
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
