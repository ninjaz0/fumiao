import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chromium, expect } from "@playwright/test";
import sharp from "sharp";

const harness = spawn(
  process.execPath,
  ["--import", "tsx", "tests/integration/smoke-studio-nest.ts", "--serve"],
  { stdio: ["ignore", "pipe", "pipe"] },
);
const exited = once(harness, "exit");
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const [, origin, user, password] = await new Promise<RegExpMatchArray>(
    (resolve, reject) => {
      let output = "";
      const timer = setTimeout(
        () => reject(new Error(`Studio harness startup timed out: ${output}`)),
        180_000,
      );
      const collect = (chunk: Buffer) => {
        output += chunk.toString();
        const login = output.match(
          /Isolated Studio (http:\/\/[^\s]+)\/studio\nSynthetic login ([^\s]+) \/ ([^\s]+)/,
        );
        if (login) {
          clearTimeout(timer);
          resolve(login);
        }
      };
      harness.stdout.on("data", collect);
      harness.stderr.on("data", collect);
      harness.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Studio harness exited: ${code}\n${output}`));
      });
    },
  );
  const audio = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=duration=2",
    "-f",
    "wav",
    "pipe:1",
  ]);
  const video = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=320x240:duration=2",
    "-c:v",
    "libx264",
    "-threads",
    "2",
    "-movflags",
    "frag_keyframe+empty_moov",
    "-f",
    "mp4",
    "pipe:1",
  ]);
  const image = await sharp({
    create: { width: 240, height: 160, channels: 3, background: "#537ec5" },
  })
    .png()
    .toBuffer();

  browser = await chromium.launch();
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  const evidence = process.env.ASSET_PREVIEW_EVIDENCE;
  await page.goto("/studio");
  await page.locator('[name="user"]').fill(user);
  await page.locator('[name="pw"]').fill(password);
  await page.locator('.auth-form [type="submit"]').click();
  const home = page.locator('nav [data-nav="home"]');
  const library = page.locator('nav [data-nav="library"]');
  const prompt = page.locator("#home-composer #prompt");
  const tokens = prompt.locator(".reference-token");
  for (const draft of ["第一行\n第二行", "@图片1", "第一行\n\n@图片1 在这里"]) {
    await prompt.fill(draft);
    await library.click();
    await home.click();
    await expect.poll(() => prompt.innerText()).toBe(draft);
    await expect(tokens).toHaveCount(0);
  }
  await prompt.fill("");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "添加参考内容" }).click();
  await page.getByRole("button", { name: "上传素材" }).click();
  await (
    await chooser
  ).setFiles([
    { name: "preview.wav", mimeType: "audio/wav", buffer: audio },
    { name: "preview.mp4", mimeType: "video/mp4", buffer: video },
    { name: "preview.png", mimeType: "image/png", buffer: image },
  ]);
  await expect(page.locator(".reference-deck-count")).toHaveText("3", {
    timeout: 30_000,
  });

  const cdp = await context.newCDPSession(page);
  const dialog = page.getByRole("dialog");
  async function accessibleName(media: string) {
    const { root } = await cdp.send("DOM.getDocument");
    const { nodeId } = await cdp.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector: "#modal",
    });
    const { nodes } = await cdp.send("Accessibility.getPartialAXTree", {
      nodeId,
      fetchRelatives: false,
    });
    assert.equal(nodes[0].role?.value, "dialog");
    const name = String(nodes[0].name?.value ?? "");
    if (evidence) {
      await page.mouse.move(10, 10);
      await page.screenshot({ path: `${evidence}/${media}.png` });
      console.log(
        `Chromium AX (${media}): role=dialog name=${JSON.stringify(name)}`,
      );
    }
    return name;
  }

  const names = [];
  await library.click();
  for (const [tab, media] of [
    ["语音", "audio"],
    ["视频", "video"],
  ]) {
    await page.getByRole("tab", { name: tab, exact: true }).click();
    const opener = page.locator(
      '#library-grid .asset-preview[data-act="h3-preview"]',
    );
    await expect(opener).toHaveCount(1);
    await opener.press("Enter");
    await expect(dialog.locator(`${media}[controls]`)).toBeVisible();
    names.push(await accessibleName(media));
    const player = await dialog.locator(`${media}[controls]`).elementHandle();
    await player.evaluate(async (element) => {
      if (!(element instanceof HTMLMediaElement)) throw new Error("Missing media player");
      await element.play();
    });
    await expect.poll(() => player.evaluate((element) =>
      element instanceof HTMLMediaElement && !element.paused && element.currentTime > 0,
    )).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await expect.poll(() => player.evaluate((element) =>
      element instanceof HTMLMediaElement && element.paused,
    )).toBe(true);
    await player.dispose();
  }

  await home.click();
  await page.locator(".reference-deck-count").click();
  await page
    .locator("#popover")
    .getByRole("button", { name: "预览图片1", exact: true })
    .click();
  const preview = dialog.locator("img");
  await expect(preview).toHaveJSProperty("naturalWidth", 240);
  const imageId = await preview.evaluate((img: HTMLImageElement) => new URL(img.src).pathname.split("/")[2]);
  assert.match(imageId, /^[a-f0-9]{32}$/);
  names.push(await accessibleName("image"));

  assert.deepEqual(names, ["音频预览", "视频预览", "图片预览"]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await library.click();
  await page.getByRole("tab", { name: "图片", exact: true }).click();
  const imageCard = page.locator(`#library-grid [data-act="image-detail"][data-key="${imageId}"]`);
  await expect(imageCard).toHaveCount(1);
  await imageCard.click();
  const detail = page.locator(".image-detail");
  const picture = detail.getByRole("img", { name: "参考图片" });
  await expect(picture).toHaveJSProperty("naturalWidth", 240);
  const source = await picture.getAttribute("src");
  assert.ok(source);
  const deleteRequests: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "DELETE" && new URL(request.url()).pathname.startsWith("/api/assets/")) {
      deleteRequests.push(request.url());
    }
  });
  for (const dismiss of ["cancel", "escape"]) {
    await detail.getByRole("button", { name: "删除", exact: true }).click();
    await expect(dialog).toHaveAccessibleName("删除该图片？");
    await expect(dialog).toBeVisible();
    const cancel = dialog.getByRole("button", { name: "取消", exact: true });
    await expect(cancel).toBeFocused();
    await expect(dialog.getByRole("button", { name: "删除", exact: true })).toBeVisible();
    if (dismiss === "cancel") await cancel.click();
    else await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(picture).toBeVisible();
    await expect(picture).toHaveAttribute("src", source);
  }
  assert.deepEqual(deleteRequests, []);
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await expect(imageCard).toBeVisible();
  await home.click();
  const creation = page.locator('#home-composer [data-menu="creation"]');
  const switchCreation = async (name: string) => {
    await creation.click();
    await page.getByRole("option", { name, exact: true }).click();
    await expect(creation).toHaveText(name);
  };
  for (const label of ["图片1", "视频1"]) {
    await prompt.fill("");
    await page.getByRole("button", { name: "引用参考", exact: true }).click();
    await page.getByRole("button", { name: "引用" + label, exact: true }).click();
    await expect(tokens).toHaveText(label);
    await switchCreation("语音生成");
    await expect(tokens).toHaveCount(0);
    await expect(page.locator("#home-composer .reference-deck-count")).toBeHidden();
    await library.click();
    await page.getByRole("tab", { name: "图片", exact: true }).click();
    await page.locator(`#library-grid [data-act="use"][data-key="${imageId}"]`).click();
    await expect(page.locator("#toast")).toHaveText("当前语音生成不支持参考图片，请先切换为视频生成或图片生成");
    await expect(imageCard).toBeVisible();
    await home.click();
    await switchCreation("视频生成");
    await expect(tokens).toHaveText(label);
  }
  await switchCreation("语音生成");
  const advanced = page.getByRole("button", { name: "更多设置", exact: true });
  const seed = page.getByRole("textbox", { name: "随机种子" });
  const saveSeed = page.locator("#popover").getByRole("button", { name: "确定", exact: true });
  for (const accepted of ["0", "4294967295"]) {
    await advanced.click();
    await seed.fill(accepted);
    await saveSeed.click();
    await expect(seed).toBeHidden();
    for (const rejected of ["4294967296", "-1"]) {
      await advanced.click();
      await expect(seed).toHaveValue(accepted);
      await seed.fill(rejected);
      await saveSeed.click();
      await expect(page.locator("#toast")).toHaveText(/随机种子需为|请输入有效的非负整数/);
      await expect(seed).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(seed).toBeHidden();
    }
    await switchCreation("视频生成");
    await switchCreation("语音生成");
    await advanced.click();
    await expect(seed).toHaveValue(accepted);
    await page.keyboard.press("Escape");
  }
  console.log(
    `Chromium dialog names: ${names.join("、")}; Escape restores the asset opener.`,
  );
} finally {
  await browser?.close();
  harness.kill("SIGTERM");
  await exited;
}
