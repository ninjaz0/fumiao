import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium, expect, type Browser } from "@playwright/test";

// Escape on the canvas closes one thing per press, the newest first, and
// only a press that finds nothing open clears the selection: with focus on a
// node, inside a menu, or in the expanded composer's prompt. Workbench
// settings leave with the shared dialog exit, from X and from Escape.

const harness = spawn(
  process.execPath,
  ["--import", "tsx", "tests/integration/smoke-studio-nest.ts", "--serve"],
  { stdio: ["ignore", "pipe", "pipe"] },
);
const exited = once(harness, "exit");
let browser: Browser | undefined;

try {
  const [, origin, name, password] = await new Promise<RegExpMatchArray>((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`Studio harness startup timed out\n${output}`)), 180_000);
    const collect = (chunk: Buffer) => {
      output += chunk.toString();
      const match = output.match(/Isolated Studio (http:\/\/[^\s]+)\/studio\nSynthetic login ([^\s]+) \/ ([^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match); }
    };
    harness.stdout.on("data", collect);
    harness.stderr.on("data", collect);
    harness.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Studio harness exited: ${code}`)); });
  });
  browser = await chromium.launch();
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 1280, height: 800 },
    reducedMotion: "no-preference",
  });
  try {
    const login = await context.request.post("/api/login", { data: { name, password } });
    assert.equal(login.status(), 200);
    const page = await context.newPage();
    await page.goto("/studio");
    await page.getByRole("button", { name: "画布", exact: true }).click();
    await page
      .locator(".project-list-heading")
      .getByRole("button", { name: "新建画布", exact: true })
      .click();
    await page.getByRole("button", { name: "添加图片", exact: true }).click();
    const image = page.getByRole("group", { name: /^图片节点 / });
    const contextMenu = page.locator(".context-menu");
    await expect(image).toHaveClass(/\bselected\b/);

    // Focus on the node: the first Escape closes the menu and leaves the
    // node selected; the next one clears the selection.
    await image.click({ button: "right" });
    await expect(contextMenu).toBeVisible();
    await image.focus();
    await page.keyboard.press("Escape");
    await expect(contextMenu).toHaveCount(0);
    await expect(image).toHaveClass(/\bselected\b/);
    await expect(image).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(image).not.toHaveClass(/\bselected\b/);
    console.log("Escape on a focused node closes its context menu first, then clears the selection");

    // Focus inside the menu: Escape closes it and hands focus to the node.
    await image.click({ button: "right" });
    await expect(contextMenu).toBeVisible();
    await expect(image).toHaveClass(/\bselected\b/);
    await contextMenu.getByRole("button").first().focus();
    await page.keyboard.press("Escape");
    await expect(contextMenu).toHaveCount(0);
    await expect(image).toHaveClass(/\bselected\b/);
    await expect(image).toBeFocused();
    console.log("Escape inside a context menu closes it and returns focus to its node");

    // A header menu over the asset manager: one press each, menu first.
    const manager = page.getByRole("complementary", { name: "资产管理" });
    await page.getByRole("button", { name: "资产管理", exact: true }).click();
    await expect(manager).toBeVisible();
    const projectMenu = page.getByRole("button", { name: "项目菜单", exact: true });
    const projectSearch = page.getByRole("textbox", { name: "搜索工作区画布" });
    await projectMenu.click();
    await expect(projectSearch).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(projectSearch).toHaveCount(0);
    await expect(manager).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(manager).toHaveCount(0);
    console.log("Escape closes a header menu before the asset manager under it");

    // In the expanded composer's prompt: Escape folds the composer and keeps
    // the node and the text; it never clears the selection from a field.
    await image.click();
    const composer = page.getByRole("region", { name: "图片生成器" });
    await composer.getByRole("button", { name: "展开生成器" }).click();
    await expect(composer).toHaveClass(/wb-expanded-composer/);
    const prompt = composer.getByPlaceholder(/描述你想生成的图片/);
    await prompt.fill("一只猫");
    await page.keyboard.press("Escape");
    await expect(composer).not.toHaveClass(/wb-expanded-composer/);
    await expect(prompt).toBeFocused();
    await expect(prompt).toHaveValue("一只猫");
    await page.keyboard.press("Escape");
    await expect(composer).toBeVisible();
    await expect(image).toHaveClass(/\bselected\b/);
    console.log("Escape in the expanded prompt folds the composer and keeps the selection");

    // Workbench settings leave with the shared exit: closed at once, then
    // unmounted when it ends (a key press ends it early).
    await page.addStyleTag({ content: ":root { --motion-exit: 3s !important; }" });
    const settings = page.locator("dialog.wb-settings");
    for (const leave of ["返回画布", "Escape"]) {
      if (leave === "Escape") await page.locator('.wb-node-face[data-tool="subject"]').click();
      else await page.getByRole("button", { name: "主体", exact: true }).click();
      await expect(settings).toHaveAttribute("open", "");
      if (leave === "Escape") await page.keyboard.press("Escape");
      else await settings.getByRole("button", { name: leave }).click();
      await expect(settings).not.toHaveAttribute("open", "");
      await expect(settings, `${leave} plays the shared exit before it unmounts`).toHaveCount(1);
      await page.keyboard.press("Shift");
      await expect(settings).toHaveCount(0);
    }
    console.log("Subject settings leave through the shared dialog exit from X and from Escape");
  } finally {
    await context.close();
  }
} finally {
  await browser?.close();
  harness.kill("SIGTERM");
  await exited;
}
