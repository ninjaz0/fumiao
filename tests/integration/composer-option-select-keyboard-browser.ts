import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { chromium, expect, type Browser } from "@playwright/test";
import * as esbuild from "esbuild";

test(
  "OptionSelect exposes selected value in collapsed accessible name and closes menu when Tab or Shift+Tab leaves control",
  { timeout: 60_000 },
  async () => {
    const root = process.cwd();
    const [baseCss, overridesCss, motionCss, choiceMenuCss, bundle] = await Promise.all([
      readFile(join(root, "baseline/production/static/canvas.css"), "utf8"),
      readFile(
        join(root, "apps/web/canvas-editor/canvas-overrides.css"),
        "utf8",
      ),
      readFile(join(root, "apps/web/app/motion.css"), "utf8"),
      readFile(join(root, "apps/web/app/choice-menu.css"), "utf8"),
      esbuild.build({
        stdin: {
          contents: `
            import React, { useState } from "react";
            import { createRoot } from "react-dom/client";
            import { LayoutGrid } from "lucide-react";
            import { CinematographyPanel } from "./apps/web/canvas-editor/CinematographyPanel";
            import { OptionSelect } from "./apps/web/canvas-editor/OptionSelect";
            import { GENERATION_MODE_OPTIONS } from "./apps/web/canvas-editor/composer-options";

            function Harness() {
              const [mode, setMode] = useState("omni_ref");
              const [cine, setCine] = useState(null);
              const [open, setOpen] = useState(false);
              return (
                <div className="canvas-editor" style={{ padding: 32 }}>
                  <div className="node-composer" style={{ position: "relative", width: 520 }}>
                    <div className="fm-composer-wave3-bar">
                      <OptionSelect
                        ariaLabel="分镜生成链路"
                        icon={LayoutGrid}
                        value={mode}
                        options={GENERATION_MODE_OPTIONS}
                        onChange={setMode}
                      />
                    </div>
                    <button onClick={() => setOpen(true)}>导演参数</button>
                    {open && <CinematographyPanel value={cine} onChange={setCine} onClose={() => setOpen(false)} />}
                  </div>
                </div>
              );
            }

            createRoot(document.getElementById("app")!).render(<Harness />);
          `,
          resolveDir: root,
          sourcefile: "option-select-harness.tsx",
          loader: "tsx",
        },
        bundle: true,
        format: "iife",
        platform: "browser",
        jsx: "automatic",
        write: false,
      }),
    ]);

    const jsCode = bundle.outputFiles[0]!.text;
    const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <style>${baseCss}\n${overridesCss}\n${motionCss}\n${choiceMenuCss}</style>
</head>
<body>
  <div id="app"></div>
  <script>${jsCode}</script>
</body>
</html>`;

    const server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ headless: true });
      const page = await browser.newPage({
        viewport: { width: 1280, height: 800 },
      });
      await page.goto(`http://127.0.0.1:${port}/`);

      // 1. Collapsed chip and field buttons expose both field label and current selected value
      const modeBtn = page.getByRole("button", {
        name: "分镜生成链路：全能参考",
        exact: true,
      });
      await expect(modeBtn).toBeVisible();
      const initialBox = await modeBtn.boundingBox();
      assert.ok(initialBox && initialBox.width < 120 && initialBox.height >= 32);
      await expect(modeBtn).toHaveAttribute("aria-expanded", "false");
      await modeBtn.click();
      const modeMenu = page.getByRole("listbox", { name: "分镜生成链路" });
      const modeOptions = modeMenu.getByRole("option");
      const order = ["标准首帧", "经典首尾帧", "全能参考", "宫格构图预览"];
      await expect(modeOptions).toHaveText(order);
      const gridOption = modeMenu.getByRole("option", { name: "宫格构图预览" });
      const before = await gridOption.locator("span").boundingBox();
      assert.ok(before);
      await gridOption.click();
      const modeGridBtn = page.getByRole("button", {
        name: "分镜生成链路：宫格构图预览",
        exact: true,
      });
      await expect(modeGridBtn).toBeVisible();
      const gridBox = await modeGridBtn.boundingBox();
      assert.ok(gridBox && gridBox.width > initialBox.width && gridBox.height === initialBox.height);
      await expect(modeGridBtn).toHaveAttribute("aria-expanded", "false");
      await modeGridBtn.click();
      await expect(modeOptions).toHaveText(order);
      const after = await gridOption.locator("span").boundingBox();
      assert.ok(after);
      assert.equal(after.x, before.x, "the label stays put when selected");
      const labelLineCount = await gridOption.locator("span").evaluate((label) => {
        const range = document.createRange();
        range.selectNodeContents(label);
        return range.getClientRects().length;
      });
      assert.equal(labelLineCount, 1, "the longest label fits on one line");
      await expect(gridOption).toHaveAttribute("aria-selected", "true");
      await expect(gridOption).not.toBeFocused();
      await page.mouse.move(0, 0);
      await gridOption.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
      const selectedBackground = await gridOption.evaluate((el) => getComputedStyle(el).backgroundColor);
      await gridOption.hover();
      await expect(gridOption).toHaveCSS("background-color", selectedBackground);
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: "导演参数", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "导演镜头参数" })).toBeVisible();

      const shotSizeUnset = page.getByRole("button", {
        name: "导演参数-景别：不限定",
        exact: true,
      });
      await expect(shotSizeUnset).toBeVisible();
      await shotSizeUnset.click();
      await expect(
        page.getByRole("listbox", { name: "导演参数-景别", exact: true }),
      ).toBeVisible();
      await page.getByRole("option", { name: "全景", exact: true }).click();

      // Collapsed button now announces "导演参数-景别：全景"
      const shotSizeSelected = page.getByRole("button", {
        name: "导演参数-景别：全景",
        exact: true,
      });
      await expect(shotSizeSelected).toBeVisible();
      await expect(shotSizeSelected).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByRole("listbox")).toHaveCount(0);

      // 2. Re-open "景别", press Tab -> "景别" menu closes and focus lands on "导演参数-机位：不限定"
      await shotSizeSelected.click();
      await expect(shotSizeSelected).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByRole("listbox")).toHaveCount(1);

      await page.keyboard.press("Tab");
      const cameraAngleBtn = page.getByRole("button", {
        name: "导演参数-机位：不限定",
        exact: true,
      });
      await expect(cameraAngleBtn).toBeFocused();
      await expect(shotSizeSelected).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByRole("listbox")).toHaveCount(0);

      // 3. Open "机位" via keyboard ArrowDown -> only one listbox is open ("导演参数-机位")
      await page.keyboard.press("ArrowDown");
      await expect(cameraAngleBtn).toHaveAttribute("aria-expanded", "true");
      const openListboxes = page.getByRole("listbox");
      await expect(openListboxes).toHaveCount(1);
      await expect(
        page.getByRole("listbox", { name: "导演参数-机位", exact: true }),
      ).toBeVisible();

      // 4. Press Shift+Tab while "机位" menu is open -> "机位" menu closes and focus moves back to "导演参数-景别：全景"
      await page.keyboard.press("Shift+Tab");
      await expect(shotSizeSelected).toBeFocused();
      await expect(cameraAngleBtn).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByRole("listbox")).toHaveCount(0);

      // 5. Clicking trigger while open toggles it closed cleanly, and Escape restores focus to trigger
      await shotSizeSelected.click();
      await expect(shotSizeSelected).toHaveAttribute("aria-expanded", "true");
      await shotSizeSelected.click();
      await expect(shotSizeSelected).toHaveAttribute("aria-expanded", "false");
      await expect(shotSizeSelected).toBeFocused();

      await page.keyboard.press("ArrowDown");
      await expect(shotSizeSelected).toHaveAttribute("aria-expanded", "true");
      await page.keyboard.press("Escape");
      await expect(shotSizeSelected).toHaveAttribute("aria-expanded", "false");
      await expect(shotSizeSelected).toBeFocused();

      const cineDialog = page.getByRole("dialog", { name: "导演镜头参数" });
      const cineBox = await cineDialog.boundingBox();
      assert.ok(cineBox && cineBox.x > 2);
      await page.mouse.move(cineBox.x + 8, cineBox.y + 8);
      await page.mouse.down();
      await page.mouse.move(1, 1);
      await page.mouse.up();
      await expect(cineDialog).toHaveJSProperty("open", true);
      await page.mouse.click(1, 1);
      await expect(cineDialog).toHaveCount(0);

      const slow = await page.addStyleTag({ content:
        ":root { --motion-enter: 4s; --motion-exit: 2s; } .node-composer {position:fixed!important; left:48px!important; translate:12px 0;}"
      });
      for (const up of [false, true]) {
        await modeGridBtn.evaluate((button, up) => {
          button.closest<HTMLElement>(".node-composer")!.style.top = up ? "680px" : "80px";
        }, up);
        await modeGridBtn.press("ArrowDown");
        await expect(gridOption).toBeFocused();
        await expect(modeGridBtn).toHaveAttribute("data-choice-direction", up ? "up" : "down");
        const menu = await modeMenu.elementHandle();
        assert.ok(menu);
        const entry = await menu.evaluate(async (el, up) => {
          const animations = el.getAnimations();
          for (const a of animations) {
            a.pause();
            a.currentTime = Number(a.effect!.getComputedTiming().duration) / 4;
          }
          const button = el.previousElementSibling!;
          button.closest<HTMLElement>(".node-composer")!.style.translate = "21px 8px";
          await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          const trigger = button.getBoundingClientRect();
          const box = el.getBoundingClientRect();
          const dy = parseFloat(getComputedStyle(el).translate.split(" ")[1]);
          return {
            opacity: Number(getComputedStyle(el).opacity),
            dy,
            left: box.left - trigger.left,
            gap: up ? trigger.top - (box.bottom - dy) : box.top - dy - trigger.bottom,
          };
        }, up);
        assert.ok(entry.opacity > 0 && entry.opacity < 1, "the menu enters progressively");
        assert.ok(up ? entry.dy > 0 : entry.dy < 0, `the menu moves from the trigger: ${JSON.stringify({ up, ...entry })}`);
        assert.ok(Math.abs(entry.left) <= 1 && Math.abs(entry.gap - 5) <= 1, JSON.stringify(entry));
        await menu.evaluate(el => el.getAnimations().forEach(a => a.finish()));
        await page.keyboard.press("Escape");
        await expect(modeGridBtn).toBeFocused();
        await expect(modeMenu).toHaveCount(0);
        assert.equal(await menu.evaluate(el => el.isConnected && (el as HTMLElement).inert), true);
        const exiting = await menu.evaluate(el => {
          for (const animation of el.getAnimations()) {
            animation.pause();
            animation.currentTime = Number(animation.effect!.getComputedTiming().duration) / 2;
          }
          return Number(getComputedStyle(el).opacity);
        });
        assert.ok(exiting > 0 && exiting < 1, "the menu is fading while already dismissed");
        await page.keyboard.press("ArrowDown");
        await expect(gridOption).toBeFocused();
        assert.equal(await menu.evaluate(el => el.isConnected && !(el as HTMLElement).inert), true);
        assert.ok(await menu.evaluate(el => Number(getComputedStyle(el).opacity) >= 0.01));
        await menu.evaluate(el => el.getAnimations().forEach(a => a.finish()));
        await page.keyboard.press("Escape");
        await menu.waitForElementState("hidden");
        await menu.dispose();
      }
      await slow.evaluate(el => el.parentNode?.removeChild(el));
      await page.emulateMedia({ reducedMotion: "reduce" });
      await modeGridBtn.press("ArrowDown");
      assert.equal(await modeMenu.evaluate(el => el.getAnimations().length), 0);
      await page.keyboard.press("Escape");
      await expect(page.locator(".fm-option-menu")).toHaveCount(0);

      const remainingExpanded = await page
        .locator('[aria-haspopup="listbox"][aria-expanded="true"]')
        .count();
      assert.equal(remainingExpanded, 0);
    } finally {
      try {
        await browser?.close();
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  },
);

test(
  "Director preview composes six settings, applies one draft, and supports reduced motion and short viewports",
  { timeout: 60_000 },
  async () => {
    const root = process.cwd();
    const [baseCss, overridesCss, choiceMenuCss, bundle] = await Promise.all([
      readFile(join(root, "baseline/production/static/canvas.css"), "utf8"),
      readFile(
        join(root, "apps/web/canvas-editor/canvas-overrides.css"),
        "utf8",
      ),
      readFile(join(root, "apps/web/app/choice-menu.css"), "utf8"),
      esbuild.build({
        stdin: {
          contents: `
            import React, { useEffect, useState } from "react";
            import { createRoot } from "react-dom/client";
            import { CinematographyPanel } from "./apps/web/canvas-editor/CinematographyPanel";

            function PreviewHarness() {
              const [cine, setCine] = useState({ lens: "旧版镜头" });
              const [changes, setChanges] = useState(0);
              const [open, setOpen] = useState(false);
              useEffect(() => {
                const acceptRemote = (event) => setCine((previous) => ({ ...previous, ...event.detail }));
                window.addEventListener("director-update", acceptRemote);
                return () => window.removeEventListener("director-update", acceptRemote);
              }, []);
              return (
                <div className="canvas-editor canvas-workspace" style={{ height: "100dvh", position: "relative" }}>
                  <div
                    className="node-composer"
                    style={{ position: "absolute", left: 160, bottom: 48, width: 520, height: 220 }}
                  >
                    <button onClick={() => setOpen(true)}>导演参数</button>
                    {open && <CinematographyPanel
                      value={cine}
                      onChange={(next) => { setCine(next); setChanges(changes + 1); }}
                      onClose={() => setOpen(false)}
                    />}
                    <output aria-label="已保存参数">{JSON.stringify(cine)}</output>
                    <output aria-label="保存次数">{changes}</output>
                  </div>
                </div>
              );
            }

            createRoot(document.getElementById("app")!).render(<PreviewHarness />);
          `,
          resolveDir: root,
          sourcefile: "floating-cine-harness.tsx",
          loader: "tsx",
        },
        bundle: true,
        format: "iife",
        platform: "browser",
        jsx: "automatic",
        write: false,
      }),
    ]);

    const jsCode = bundle.outputFiles[0]!.text;
    const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <style>${baseCss}\n${overridesCss}\n${choiceMenuCss}</style>
</head>
<body style="margin:0">
  <div id="app"></div>
  <script>${jsCode}</script>
</body>
</html>`;

    const previewImages = new Map(await Promise.all(
      [
        "eye-level", "low-angle", "high-angle", "overhead", "over-shoulder",
        "over-shoulder-low", "over-shoulder-high", "over-shoulder-overhead",
      ].map(async (angle) => {
        const url = `/director-preview/${angle}.webp`;
        return [url, await readFile(join(root, "apps/web/public", url))] as const;
      }),
    ));
    const server = createServer((req, res) => {
      const image = previewImages.get(req.url ?? "");
      if (image) {
        res.writeHead(200, { "Content-Type": "image/webp" }).end(image);
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ headless: true });
      const page = await browser.newPage({
        viewport: { width: 1280, height: 800 },
      });
      await page.goto(`http://127.0.0.1:${port}/`);

      const trigger = page.getByRole("button", { name: "导演参数", exact: true });
      const dialog = page.getByRole("dialog", { name: "导演镜头参数" });
      const saved = page.getByLabel("已保存参数");
      const changes = page.getByLabel("保存次数");
      await trigger.click();
      await expect(dialog.getByRole("group", { name: "示例预览" })).toBeVisible();
      const image = dialog.locator(".fm-cine-frame-image");
      await expect(image).toHaveAttribute("src", /eye-level\.webp$/);
      await expect(image).toHaveJSProperty("naturalWidth", 832);

      const select = async (field: string, current: string, next: string) => {
        const button = dialog.getByRole("button", { name: `导演参数-${field}：${current}`, exact: true });
        await button.click();
        const listbox = dialog.getByRole("listbox", { name: `导演参数-${field}`, exact: true });
        const choice = listbox.getByRole("option", { name: next, exact: true });
        await choice.scrollIntoViewIfNeeded();
        await choice.click();
        await expect(button).toHaveCount(0);
      };
      const view = dialog.locator(".fm-cine-view");
      const initialTransform = await view.evaluate((el) => getComputedStyle(el).transform);
      await select("景别", "不限定", "过肩镜头");
      await expect(image).toHaveAttribute("src", /over-shoulder\.webp$/);
      await select("景别", "过肩镜头", "特写");
      await expect(view).not.toHaveCSS("transform", initialTransform);
      const closeTransform = await view.evaluate((el) => getComputedStyle(el).transform);
      await select("焦段", "旧版镜头", "85mm人像");
      await expect(view).not.toHaveCSS("transform", closeTransform);
      await select("焦段", "85mm人像", "旧版镜头");
      await expect(view).toHaveCSS("transform", closeTransform);
      await select("机位", "不限定", "高角度俯拍");
      await expect(image).toHaveAttribute("src", /high-angle\.webp$/);
      await select("景别", "特写", "过肩镜头");
      await expect(image).toHaveAttribute("src", /over-shoulder-high\.webp$/);
      await expect(image).toHaveJSProperty("naturalWidth", 832);
      await select("景别", "过肩镜头", "特写");
      const initialFilter = await image.evaluate((el) => getComputedStyle(el).filter);
      await select("光影", "不限定", "黄金时刻");
      await expect(image).not.toHaveCSS("filter", initialFilter);
      const lightFilter = await image.evaluate((el) => getComputedStyle(el).filter);
      await select("氛围", "不限定", "复古胶片");
      await expect(image).not.toHaveCSS("filter", lightFilter);

      await select("景别", "特写", "大远景");
      await select("机位", "高角度俯拍", "荷兰斜角");
      await select("焦段", "旧版镜头", "24mm广角");
      const wideTransform = await view.evaluate((el) => getComputedStyle(el).transform);
      await select("焦段", "24mm广角", "35mm人文");
      await expect(view).not.toHaveCSS("transform", wideTransform);

      await page.emulateMedia({ reducedMotion: "reduce" });
      const motion = dialog.locator(".fm-cine-motion");
      const animations = () => motion.evaluate((el) => el.getAnimations().length);
      await select("运镜", "不限定", "缓慢推进");
      assert.equal(await animations(), 0);
      await dialog.getByRole("button", { name: "重播运镜" }).click();
      await expect.poll(animations).toBe(1);
      await motion.evaluate(async (el) => el.getAnimations()[0]?.finished);
      await dialog.getByRole("button", { name: "重播运镜" }).click();
      await expect.poll(() => motion.evaluate((el) => el.getAnimations()[0]?.playState)).toBe("running");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await expect(saved).toHaveText('{"lens":"旧版镜头"}');
      await expect(changes).toHaveText("0");

      await page.setViewportSize({ width: 390, height: 340 });
      await trigger.click();
      const initialBox = await dialog.boundingBox();
      assert.ok(initialBox && initialBox.x >= 0 && initialBox.x + initialBox.width <= 390);
      assert.ok(await dialog.evaluate((el) => el.scrollHeight > el.clientHeight));
      await dialog.getByRole("button", { name: "重置" }).click();
      await select("氛围", "不限定", "复古胶片");
      await dialog.getByRole("button", { name: "应用" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(saved).toHaveText('{"mood":"复古胶片"}');
      await expect(changes).toHaveText("1");
      await trigger.click();
      await expect(dialog.getByRole("button", { name: "导演参数-氛围：复古胶片" })).toBeVisible();

      const remoteUpdate = async (fields: Record<string, string>) => {
        await page.evaluate((detail) => {
          window.dispatchEvent(new CustomEvent("director-update", { detail }));
        }, fields);
        await expect.poll(async () => JSON.parse((await saved.textContent())!)).toMatchObject(fields);
      };
      await select("光影", "不限定", "黄金时刻");
      await remoteUpdate({ lens: "85mm人像" });
      await expect(dialog.getByRole("button", { name: "导演参数-焦段：85mm人像" })).toBeVisible();
      await dialog.getByRole("button", { name: "应用" }).click();
      await expect(dialog).toHaveCount(0);
      assert.deepEqual(JSON.parse((await saved.textContent())!), {
        mood: "复古胶片", lighting: "黄金时刻", lens: "85mm人像",
      });

      await trigger.click();
      await select("光影", "黄金时刻", "柔和室内光");
      await select("景别", "不限定", "特写");
      await remoteUpdate({ lighting: "历史光影" });
      await dialog.getByRole("button", { name: "应用" }).click();
      await expect(dialog.getByRole("alert")).toContainText("光影");
      await expect(dialog.getByRole("button", { name: "导演参数-光影：柔和室内光" })).toBeVisible();
      await expect(changes).toHaveText("2");
      await expect(saved).toContainText("历史光影");

      await select("光影", "柔和室内光", "历史光影");
      await dialog.getByRole("button", { name: "应用" }).click();
      await expect(dialog).toHaveCount(0);
      assert.deepEqual(JSON.parse((await saved.textContent())!), {
        shot_size: "特写", mood: "复古胶片", lighting: "历史光影", lens: "85mm人像",
      });
      await expect(changes).toHaveText("3");

      await trigger.click();
      await select("光影", "历史光影", "自然日光");
      await remoteUpdate({ lighting: "暖光草案" });
      await dialog.getByRole("button", { name: "应用" }).click();
      await expect(dialog.getByRole("alert")).toContainText("暖光草案");
      await select("光影", "自然日光", "历史光影");
      await dialog.getByRole("button", { name: "应用" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(saved).toContainText("历史光影");
      await expect(changes).toHaveText("4");

      await trigger.click();
      await select("光影", "历史光影", "黄金时刻");
      await remoteUpdate({ lighting: "夜间补光" });
      await dialog.getByRole("button", { name: "应用" }).click();
      await expect(dialog.getByRole("alert")).toContainText("夜间补光");
      await remoteUpdate({ lighting: "晨间逆光" });
      const reset = dialog.getByRole("button", { name: "重置" });
      const apply = dialog.getByRole("button", { name: "应用" });
      await reset.click();
      await expect(apply).toBeFocused();
      await apply.click();
      await expect(dialog.getByRole("alert")).toContainText("晨间逆光");
      await expect(saved).toContainText("晨间逆光");
      await expect(changes).toHaveText("4");
      await reset.click();
      await expect(apply).toBeFocused();
      await apply.click();
      await expect(dialog).toHaveCount(0);
      await expect(saved).toHaveText("null");
      await expect(changes).toHaveText("5");
    } finally {
      try {
        await browser?.close();
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  },
);

test(
  "Studio popover clears desktop choice width on mobile sheet transition and Canvas choice menus support ArrowUp from container and restore trigger focus on selection",
  { timeout: 60_000 },
  async () => {
    const root = process.cwd();
    const [
      studioCss,
      polishCss,
      mobileCss,
      canvasCss,
      overridesCss,
      choiceMenuCss,
      bundle,
    ] = await Promise.all([
      readFile(join(root, "baseline/production/static/studio.css"), "utf8"),
      readFile(join(root, "apps/web/studio/studio-polish.css"), "utf8"),
      readFile(join(root, "apps/web/studio/studio-mobile.css"), "utf8"),
      readFile(join(root, "baseline/production/static/canvas.css"), "utf8"),
      readFile(join(root, "apps/web/canvas-editor/canvas-overrides.css"), "utf8"),
      readFile(join(root, "apps/web/app/choice-menu.css"), "utf8"),
      esbuild.build({
        stdin: {
          contents: `
            import React, { useCallback, useLayoutEffect, useRef, useState } from "react";
            import { createRoot } from "react-dom/client";
            import {
              alignChoiceMenuToTrigger,
              positionStudioPopover,
              restoreChoiceMenuTriggerFocus,
              stepChoiceMenuFocus,
            } from "./apps/web/canvas-editor/choice-menu-position";

            function Harness() {
              const [studioOpen, setStudioOpen] = useState(true);
              const [canvasMenu, setCanvasMenu] = useState<"candidates" | null>(null);
              const [candidateCount, setCandidateCount] = useState<1 | 2>(1);
              const studioTriggerRef = useRef<HTMLButtonElement | null>(null);
              const popoverRef = useRef<HTMLDivElement | null>(null);
              const openedByKeyboard = useRef(false);

              const reposition = useCallback(() => {
                positionStudioPopover(
                  studioTriggerRef.current,
                  popoverRef.current,
                  window.innerWidth,
                  window.innerHeight,
                  window.matchMedia("(max-width: 760px)").matches,
                );
              }, []);

              useLayoutEffect(() => {
                if (!studioOpen) return;
                reposition();
                window.addEventListener("resize", reposition);
                return () => window.removeEventListener("resize", reposition);
              }, [studioOpen, reposition]);

              const mountCanvasChoice = useCallback((el: HTMLDivElement | null) => {
                const cleanup = alignChoiceMenuToTrigger(el);
                if (el && openedByKeyboard.current) {
                  (el.querySelector<HTMLButtonElement>('button[aria-pressed="true"]:not(:disabled)') ?? el).focus();
                } else {
                  el?.focus({ preventScroll: true });
                }
                return cleanup;
              }, []);

              return (
                <div>
                  <div id="app" style={{ padding: 24 }}>
                    <button
                      ref={studioTriggerRef}
                      type="button"
                      className="fm-choice-trigger fm-choice-trigger-wide"
                      data-menu="reference-mode"
                      aria-label="选择参考模式"
                      onClick={() => setStudioOpen((v) => !v)}
                      style={{ marginTop: 680 }}
                    >
                      <span>全能参考</span>
                    </button>
                  </div>
                  <div
                    id="popover"
                    ref={popoverRef}
                    className={"popover" + (studioOpen ? " open" : "")}
                  >
                    <div className="choice-list fm-choice-menu" role="listbox" aria-label="选择参考模式">
                      <button type="button" role="option" aria-selected="true"><span>全能参考</span></button>
                      <button type="button" role="option" aria-selected="false"><span>首尾帧</span></button>
                    </div>
                  </div>
                  <div
                    className="canvas-editor"
                    onKeyDown={(e) => {
                      const pop = (e.target as HTMLElement).closest(".cv-menu");
                      if (!pop) return;
                      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
                        e.preventDefault();
                        const buttons = Array.from(pop.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
                        const next = stepChoiceMenuFocus(buttons, buttons.indexOf(document.activeElement as HTMLButtonElement), e.key);
                        if (next >= 0) buttons[next]?.focus();
                      }
                      if (e.key === "Escape") {
                        e.preventDefault();
                        restoreChoiceMenuTriggerFocus(pop);
                        setCanvasMenu(null);
                      }
                    }}
                  >
                    <div className="parameter-wrap menu-trigger" style={{ position: "relative", marginTop: 40 }}>
                      <button
                        type="button"
                        className="parameter fm-choice-trigger fm-choice-trigger-count"
                        aria-label="候选数量"
                        aria-expanded={canvasMenu === "candidates"}
                        data-choice-direction="up"
                        onKeyDown={(e) => {
                          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                            e.preventDefault();
                            openedByKeyboard.current = true;
                            setCanvasMenu("candidates");
                          }
                        }}
                        onClick={(e) => {
                          openedByKeyboard.current = e.detail === 0;
                          setCanvasMenu((cur) => (cur === "candidates" ? null : "candidates"));
                        }}
                      >
                        {candidateCount} 个
                      </button>
                      {canvasMenu === "candidates" && (
                        <div
                          ref={mountCanvasChoice}
                          className="cv-menu duration-menu candidate-menu fm-choice-menu"
                          role="group"
                          aria-label="候选数量"
                          tabIndex={-1}
                        >
                          {([1, 2] as const).map((count) => (
                            <button
                              key={count}
                              type="button"
                              aria-pressed={candidateCount === count}
                              onClick={(e) => {
                                setCandidateCount(count);
                                restoreChoiceMenuTriggerFocus(e.currentTarget);
                                setCanvasMenu(null);
                              }}
                            >
                              <span>{count} 个候选</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            }

            createRoot(document.getElementById("root")!).render(<Harness />);
          `,
          resolveDir: root,
          sourcefile: "studio-canvas-choice-regression.tsx",
          loader: "tsx",
        },
        bundle: true,
        format: "iife",
        platform: "browser",
        jsx: "automatic",
        write: false,
      }),
    ]);

    const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>${polishCss}\n${mobileCss}\n${choiceMenuCss}\n${canvasCss}\n${overridesCss}</style>
  <style>${studioCss}</style>
</head>
<body style="margin:0">
  <div id="root"></div>
  <script>${bundle.outputFiles[0]!.text}</script>
</body>
</html>`;

    const server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ headless: true });
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(`http://127.0.0.1:${port}/`);

      const studioBtn = page.getByRole("button", { name: "选择参考模式" });
      const popover = page.locator("#popover");
      await expect(studioBtn).toHaveAttribute("data-choice-direction", "up");
      const desktopPopBox = await popover.boundingBox();
      const desktopBtnBox = await studioBtn.boundingBox();
      assert.ok(desktopPopBox && desktopBtnBox);
      assert.ok(Math.abs(desktopPopBox.width - desktopBtnBox.width) <= 1);

      // Resize down to mobile (375x667): #popover[data-sheet] must expand to full 375px width and clear data-choice-direction!
      await page.setViewportSize({ width: 375, height: 667 });
      await expect(popover).toHaveAttribute("data-sheet", "");
      await expect(studioBtn).not.toHaveAttribute("data-choice-direction");
      const mobileSheetBox = await popover.boundingBox();
      assert.ok(mobileSheetBox);
      assert.ok(
        Math.abs(mobileSheetBox.width - 375) <= 1,
        `Mobile #popover[data-sheet] must be full width 375px, got ${mobileSheetBox.width}`,
      );

      // Switch back to desktop to verify Canvas .cv-menu pointer-open ArrowUp + selection focus restoration
      await page.setViewportSize({ width: 1280, height: 800 });
      const countBtn = page.getByRole("button", { name: "候选数量" });
      await countBtn.click();
      const candidateMenu = page.getByRole("group", { name: "候选数量" });
      await expect(candidateMenu).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(candidateMenu.getByRole("button", { name: "2 个候选" })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(candidateMenu).toHaveCount(0);
      await expect(countBtn).toHaveText("2 个");
      await expect(countBtn).toBeFocused();

      // Closed Canvas trigger opens on ArrowDown and focuses selected option ("2 个候选")
      await page.keyboard.press("ArrowDown");
      await expect(candidateMenu.getByRole("button", { name: "2 个候选" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(countBtn).toBeFocused();
    } finally {
      try {
        await browser?.close();
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  },
);

test(
  "Canvas generator references line up with the controls and leave each thumbnail edge visible",
  { timeout: 60_000 },
  async () => {
    const root = process.cwd();
    const [baseCss, overridesCss, choiceMenuCss, still, bundle] = await Promise.all([
      readFile(join(root, "baseline/production/static/canvas.css"), "utf8"),
      readFile(join(root, "apps/web/canvas-editor/canvas-overrides.css"), "utf8"),
      readFile(join(root, "apps/web/app/choice-menu.css"), "utf8"),
      readFile(join(root, "apps/web/public/mark.svg")),
      esbuild.build({
        stdin: {
          contents: `
            import React, { useState } from "react";
            import { createRoot } from "react-dom/client";
            import { ChevronDown, Clapperboard, Link2 } from "lucide-react";
            import { H3Inputs } from "./apps/web/canvas-editor/H3Inputs";
            import { OptionSelect } from "./apps/web/canvas-editor/OptionSelect";
            import { ReferencePromptInput } from "./apps/web/canvas-editor/ReferencePromptInput";
            import { GENERATION_MODE_OPTIONS } from "./apps/web/canvas-editor/composer-options";

            const assets = [
              { id: "still", kind: "ref", mime: "image/svg+xml", w: 1280, h: 720, owner: 1 },
              { id: "clip", kind: "video", mime: "video/mp4", w: 1280, h: 720, seconds: 3, has_audio: true, owner: 1 },
            ];
            const noop = () => {};

            function Harness() {
              const [mode, setMode] = useState("omni_ref");
              const [prompt, setPrompt] = useState("中景，守塔人推开窗。");
              return (
                <div className="canvas-editor" style={{ padding: 32 }}>
                  <section className="node-composer" aria-label="全能参考生成器" style={{ position: "relative", width: 520 }}>
                    <H3Inputs options={{ mode: "reference", video_audio: ["clip"] }} ids={["still", "clip"]} assets={assets}
                      onChange={noop} onAsset={noop} onMention={noop} onBusy={noop} />
                    <div className="fm-composer-wave3-bar">
                      <OptionSelect ariaLabel="分镜生成链路" icon={Link2} value={mode} options={GENERATION_MODE_OPTIONS} onChange={setMode} />
                      <button type="button" className="fm-ui-chip">
                        <Clapperboard size={14} /><span>导演参数</span><ChevronDown size={13} className="fm-ui-chevron" />
                      </button>
                    </div>
                    <ReferencePromptInput value={prompt} onChange={setPrompt} onKeyDown={noop} />
                  </section>
                  <section className="node-composer" aria-label="首尾帧生成器" style={{ position: "relative", width: 520, marginTop: 24 }}>
                    <H3Inputs options={{ mode: "frames", first_frame: "still", last_frame: null, video_audio: [] }} ids={[]} assets={assets}
                      onChange={noop} onAsset={noop} onMention={noop} onBusy={noop} />
                  </section>
                </div>
              );
            }

            createRoot(document.getElementById("app")!).render(<Harness />);
          `,
          resolveDir: root,
          sourcefile: "generator-references-harness.tsx",
          loader: "tsx",
        },
        bundle: true,
        format: "iife",
        platform: "browser",
        jsx: "automatic",
        write: false,
      }),
    ]);

    const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <style>${baseCss}\n${overridesCss}\n${choiceMenuCss}</style>
</head>
<body style="margin:0">
  <div id="app"></div>
  <script>${bundle.outputFiles[0]!.text}</script>
</body>
</html>`;

    const server = createServer((req, res) => {
      if (req.url?.startsWith("/media/")) {
        res.writeHead(200, { "Content-Type": "image/svg+xml" });
        res.end(still);
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ headless: true });
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.goto(`http://127.0.0.1:${port}/`);

      const composer = page.getByRole("region", { name: "全能参考生成器" });
      const box = async (locator: ReturnType<typeof page.locator>) => {
        const value = await locator.boundingBox();
        assert.ok(value);
        return value;
      };
      const contentLeft = await composer.evaluate((el) => {
        const style = getComputedStyle(el);
        return el.getBoundingClientRect().left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
      });
      const card = composer.locator(".cv-h3-card").first();
      const cardBox = await box(card);
      const chipBox = await box(composer.getByRole("button", { name: "分镜生成链路：全能参考", exact: true }));
      const promptBox = await box(composer.getByRole("textbox", { name: "生成提示词" }));
      for (const [name, left] of [["first reference", cardBox.x], ["mode chip", chipBox.x], ["prompt", promptBox.x]] as const) {
        assert.ok(Math.abs(left - contentLeft) <= 0.5, `${name} starts on the composer content edge (${left} vs ${contentLeft})`);
      }

      // Thumbnails are square tiles; the add tile matches them.
      const addBox = await box(composer.getByRole("button", { name: "参考内容", exact: true }));
      assert.deepEqual([cardBox.width, cardBox.height], [72, 72]);
      assert.deepEqual([addBox.width, addBox.height, addBox.y], [72, 72, cardBox.y]);
      await expect(composer.getByRole("button", { name: "参考内容", exact: true })).toHaveCSS("border-top-style", "dashed");

      // The name tag sits on the picture instead of covering its lower edge.
      const captionBox = await box(card.locator("button > span"));
      assert.ok(captionBox.y + captionBox.height <= cardBox.y + cardBox.height - 2, "caption leaves the thumbnail's lower edge visible");
      assert.ok(captionBox.x >= cardBox.x + 2 && captionBox.width < cardBox.width - 4, "caption is a tag inside the thumbnail");

      // Removing stays inside the tile and appears on hover or keyboard focus.
      const remove = composer.getByRole("button", { name: "移除图片1" });
      const removeBox = await box(remove);
      assert.ok(
        removeBox.x >= cardBox.x && removeBox.y >= cardBox.y &&
          removeBox.x + removeBox.width <= cardBox.x + cardBox.width &&
          removeBox.y + removeBox.height <= cardBox.y + cardBox.height,
        "remove button stays within the thumbnail",
      );
      await page.mouse.move(0, 0);
      await expect(remove).toHaveCSS("opacity", "0");
      await card.hover();
      await expect(remove).toHaveCSS("opacity", "1");
      await page.mouse.move(0, 0);
      await expect(remove).toHaveCSS("opacity", "0");
      await remove.focus();
      await expect(remove).toHaveCSS("opacity", "1");

      // Quote and sound controls sit centred under their tile.
      const mentionBox = await box(composer.getByRole("button", { name: "引用图片1" }));
      assert.ok(Math.abs(mentionBox.x + mentionBox.width / 2 - (cardBox.x + cardBox.width / 2)) <= 1, "quote button is centred under the tile");
      const sound = composer.getByRole("checkbox", { name: "声音" });
      await expect(sound).toBeChecked();
      assert.notEqual(await sound.evaluate((el) => getComputedStyle(el).accentColor), "auto");

      // Both mode chips share padding, gap and weight.
      const chipStyles = await composer.locator(".fm-composer-wave3-bar .fm-ui-chip").evaluateAll((chips) =>
        chips.map((chip) => {
          const style = getComputedStyle(chip);
          return [style.paddingLeft, style.paddingRight, style.columnGap, style.fontWeight, style.height].join(" ");
        }),
      );
      assert.equal(chipStyles.length, 2);
      assert.equal(chipStyles[0], chipStyles[1], `mode chips match: ${chipStyles.join(" | ")}`);

      // The prompt grows with its text instead of showing a resize grip.
      const prompt = composer.getByRole("textbox", { name: "生成提示词" });
      await expect(prompt).toHaveCSS("resize", "none");
      await prompt.fill(["中景，守塔人推开窗。", "海风吹动窗帘。", "镜头缓慢推进。", "灯塔亮起。", "画面停在侧脸。"].join("\n"));
      const grown = await box(prompt);
      assert.ok(grown.height > promptBox.height, `prompt grows with its text (${promptBox.height} -> ${grown.height})`);

      // An empty frame slot reads as an upload target with its caption inside the border.
      const frames = page.getByRole("region", { name: "首尾帧生成器" });
      const emptySlot = frames.getByRole("button", { name: "上传尾帧" });
      await expect(emptySlot).toHaveAttribute("data-empty", "true");
      await expect(emptySlot).toHaveCSS("border-top-style", "dashed");
      await expect(emptySlot.locator("span")).toHaveCSS("position", "static");
      await expect(frames.getByRole("button", { name: "预览首帧" })).not.toHaveAttribute("data-empty");
      const slotBox = await box(emptySlot);
      const slotCaption = await box(emptySlot.locator("span"));
      assert.ok(slotCaption.y + slotCaption.height <= slotBox.y + slotBox.height - 2, "empty slot keeps its lower border");
    } finally {
      try {
        await browser?.close();
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  },
);

test(
  "Canvas chrome keeps tags, menus, the minimap and the mobile assistant clear of each other",
  { timeout: 60_000 },
  async () => {
    const root = process.cwd();
    const sheets = await Promise.all(
      [
        "apps/web/canvas-editor/canvas-overrides.css",
        "apps/web/canvas-editor/script-workspace.css",
        "apps/web/canvas-editor/workbench/workbench.css",
        "apps/web/app/choice-menu.css",
        // The baseline stylesheet loads after the bundled overrides in the app.
        "baseline/production/static/canvas.css",
      ].map((file) => readFile(join(root, file), "utf8")),
    );
    const icon = '<svg width="16" height="16" viewBox="0 0 24 24"></svg>';
    const html = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8" />${sheets.map((css) => `<style>${css}</style>`).join("\n")}</head>
<body style="margin:0">
  <div id="canvas-root">
    <div class="canvas-workspace" data-surface="canvas" style="position:relative;height:100vh;overflow:hidden">
      <aside class="insert-toolbar" aria-label="添加节点"><div class="wb-rail-scroll">
        ${Array.from({ length: 11 }, (_, i) => `<button class="icon-button" aria-label="工具 ${i + 1}">${icon}</button>`).join("")}
        <div class="menu-divider"></div><button class="icon-button" aria-label="上传素材">${icon}</button>
      </div></aside>
      <div class="react-flow__panel react-flow__minimap" style="bottom:64px;left:12px;width:200px;height:150px"></div>
      <footer class="viewport-dock">
        <button class="icon-button" aria-label="撤销">${icon}</button><button class="icon-button" aria-label="重做">${icon}</button>
        <span class="dock-divider"></span>
        <button class="icon-button" aria-label="选择">${icon}</button><button class="icon-button" aria-label="小地图">${icon}</button>
        <button class="icon-button" aria-label="连线">${icon}</button><span class="dock-divider"></span>
        <span class="menu-trigger"><button class="zoom-button" aria-label="缩放菜单">100%</button></span>
      </footer>
      <button class="fm-agent-orb" aria-label="AI 创作助手"><span class="fm-agent-orb-dot"></span><span class="fm-agent-orb-label">AI 创作助手</span></button>
      <div style="position:absolute;left:420px;top:160px;width:320px;height:240px">
        <div class="content-node kind-sticky selected tag-yellow" style="--zoom:1">
          <div class="node-title">${icon}<input aria-label="节点名称 便签" value="便签" /><span class="tag-dot yellow"></span></div>
          <button class="wb-node-tag menu-trigger nodrag" aria-label="为 便签 添加标签">${icon}</button>
          <div class="node-content"></div>
        </div>
      </div>
      <div class="cv-menu context-menu" style="left:820px;top:80px">
        <button>${icon}复制<span>⌘C</span></button>
        <details class="wb-context-media" open>
          <summary>${icon}素材操作${icon}</summary>
          <div><button>替换内容</button><button>编辑图片</button><button>在图层编辑器中打开</button><button>在多轨编辑器中打开</button></div>
        </details>
        <button>${icon}下载</button>
      </div>
      <div class="cv-menu project-menu fm-project-switcher-menu" style="left:420px;top:520px">
        <div class="fm-project-switcher-search">${icon}<input aria-label="搜索工作区画布" placeholder="搜索并切换工作区画布…" /></div>
      </div>
    </div>
  </div>
</body>
</html>`;

    const server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}/`;
    const box = async (locator: { boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null> }) => {
      const value = await locator.boundingBox();
      assert.ok(value);
      return value;
    };

    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ headless: true });
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(url);

      // Panels that use the quiet fill get one in both themes.
      const soft = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--cv-soft").trim());
      const lightSoft = await soft();
      assert.ok(lightSoft, "--cv-soft is defined for the light theme");
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
      const darkSoft = await soft();
      assert.ok(darkSoft && darkSoft !== lightSoft, "--cv-soft has its own dark value");
      await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));

      // The tag button no longer covers the colour dot at the end of the title row.
      const dot = await box(page.locator(".tag-dot"));
      const tag = await box(page.getByRole("button", { name: "为 便签 添加标签" }));
      assert.ok(dot.x + dot.width <= tag.x, `tag dot ends (${dot.x + dot.width}) before the tag button (${tag.x})`);

      // The nested asset actions list one per row and keep the menu narrow.
      const menu = await box(page.locator(".context-menu"));
      assert.ok(menu.width < 260, `context menu stays narrow, got ${menu.width}`);
      const rows = await page.locator(".wb-context-media > div > button").evaluateAll((buttons) =>
        buttons.map((button) => {
          const { top, width } = button.getBoundingClientRect();
          return { top: Math.round(top), width: Math.round(width) };
        }),
      );
      assert.equal(new Set(rows.map((row) => row.top)).size, rows.length, "each asset action has its own row");
      assert.equal(new Set(rows.map((row) => row.width)).size, 1, "asset actions span the submenu");
      await expect(page.locator(".wb-context-media > summary")).toHaveCSS("display", "flex");

      // The minimap sits on the dock's edge and the rail ends above it.
      const minimap = await box(page.locator(".react-flow__minimap"));
      const dock = await box(page.locator(".viewport-dock"));
      const rail = await box(page.locator(".insert-toolbar"));
      assert.equal(minimap.x, dock.x, "minimap starts on the dock's left edge");
      assert.ok(rail.y + rail.height <= minimap.y, `rail (${rail.y + rail.height}) ends above the minimap (${minimap.y})`);

      // The switcher field shows one focus ring around the rounded field.
      await page.getByRole("textbox", { name: "搜索工作区画布" }).focus();
      await expect(page.getByRole("textbox", { name: "搜索工作区画布" })).toHaveCSS("outline-style", "none");
      await expect(page.locator(".fm-project-switcher-search")).toHaveCSS("outline-style", "solid");

      // On a phone with the composer open, the assistant orb sits beside the dock.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator(".canvas-workspace").evaluate((el) => el.setAttribute("data-composer-open", "true"));
      const orb = await box(page.getByRole("button", { name: "AI 创作助手" }));
      const phoneDock = await box(page.locator(".viewport-dock"));
      const zoom = await box(page.getByRole("button", { name: "缩放菜单" }));
      assert.ok(phoneDock.x + phoneDock.width <= orb.x, `dock (${phoneDock.x + phoneDock.width}) stops before the orb (${orb.x})`);
      assert.ok(zoom.x + zoom.width <= orb.x, "the zoom percentage stays visible");
      assert.ok(Math.abs(orb.y + orb.height / 2 - (phoneDock.y + phoneDock.height / 2)) <= 1, "the orb is centred in the dock's row");
    } finally {
      try {
        await browser?.close();
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  },
);
