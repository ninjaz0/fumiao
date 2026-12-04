import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { chromium, type Browser, type Page } from "@playwright/test";

type Tokens = Record<
  "feedback" | "layout" | "enter" | "exit" | "sheet" | "sheetExit",
  number
> & { easeMove: string };

/** Computed transition lists read "0.2s, 0.2s"; compare them in seconds. */
const seconds = (list: string) => list.split(",").map((value) => parseFloat(value));
const near = (actual: number, expected: number) => Math.abs(actual - expected) < 1e-6;
function allNear(list: string, expected: number, message: string) {
  assert.ok(
    seconds(list).every((value) => near(value, expected)),
    `${message}: expected every value to be ${expected}s, got ${list}`,
  );
}

// Callbacks passed to the page stay free of named inner functions: tsx compiles
// those with a name helper that only exists in Node.
function readTokens(page: Page): Promise<Tokens> {
  return page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const [feedback, layout, enter, exit, sheet, sheetExit] = [
      "--motion-feedback",
      "--motion-layout",
      "--motion-enter",
      "--motion-exit",
      "--motion-sheet",
      "--motion-sheet-exit",
    ].map((name) => {
      const value = root.getPropertyValue(name).trim();
      return value.endsWith("ms") ? parseFloat(value) / 1000 : parseFloat(value);
    });
    const easeMove = root.getPropertyValue("--motion-ease-move").trim();
    return { feedback, layout, enter, exit, sheet, sheetExit, easeMove };
  });
}

function readRail(page: Page) {
  return page.evaluate(() => {
    const [side, floating, detail, nav, brand] = [
      ".side",
      ".floating-composer",
      ".detail-view",
      ".side nav .nav-label",
      ".side-head .brand > span",
    ].map((selector) => getComputedStyle(document.querySelector(selector)!));
    const [navLabel, brandLabel] = [nav, brand].map((css) => ({
      property: css.transitionProperty,
      duration: Math.max(...css.transitionDuration.split(",").map((value) => parseFloat(value))),
      delay: Math.max(...css.transitionDelay.split(",").map((value) => parseFloat(value))),
    }));
    return {
      side: side.transitionDuration,
      sideEase: side.transitionTimingFunction,
      floating: floating.transitionDuration,
      detail: detail.transitionDuration,
      nav: navLabel,
      brand: brandLabel,
    };
  });
}

type Box = { x: number; width: number };

/**
 * Flips the shell's `collapsed` class, freezes the transitions that starts at
 * `at` of their duration, flips it back, and reports the element's box at each
 * step. Transitions retarget from where they were; keyframes would restart.
 */
function reverseMidway(page: Page, selector: string, at: number) {
  return page.evaluate(
    ({ selector, at }) => {
      const element = document.querySelector<HTMLElement>(selector)!;
      const shell = document.querySelector(".shell")!;
      shell.classList.toggle("collapsed");
      const first = element
        .getAnimations()
        .filter((animation): animation is CSSTransition => animation instanceof CSSTransition);
      for (const animation of first) {
        animation.pause();
        animation.currentTime = Number(animation.effect!.getComputedTiming().duration) * at;
      }
      const midway: Box = element.getBoundingClientRect().toJSON();
      shell.classList.toggle("collapsed");
      const start: Box = element.getBoundingClientRect().toJSON();
      const reversed = element
        .getAnimations()
        .filter((animation): animation is CSSTransition => animation instanceof CSSTransition);
      const properties = reversed.map((animation) => animation.transitionProperty).sort();
      for (const animation of reversed) animation.finish();
      return {
        frozen: first.map((animation) => animation.transitionProperty).sort(),
        reversed: properties,
        midway,
        start,
        end: element.getBoundingClientRect().toJSON() as Box,
      };
    },
    { selector, at },
  );
}

test(
  "Studio rail and phone drawer: token timing over studio.css, label choreography, popover tracking, interruption, drawer hit areas, workspace arrow and reduced motion",
  { timeout: 60_000 },
  async () => {
    const root = process.cwd();
    const [motionCss, polishCss, mobileCss, baselineStudioCss] =
      await Promise.all([
        readFile(join(root, "apps/web/app/motion.css"), "utf8"),
        readFile(join(root, "apps/web/studio/studio-polish.css"), "utf8"),
        readFile(join(root, "apps/web/studio/studio-mobile.css"), "utf8"),
        readFile(join(root, "baseline/production/static/studio.css"), "utf8"),
      ]);

    // Match apps/web/app/layout.tsx order: Next hoisted CSS first, baseline studio.css last.
    const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>${motionCss}\n${polishCss}\n${mobileCss}</style>
  <style id="baseline-studio">${baselineStudioCss}</style>
</head>
<body>
  <div id="app">
    <div class="shell">
      <aside class="side">
        <div class="side-head">
          <div class="brand">
            <img alt="" width="28" height="28" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />
            <span>弗淼 AIGC</span>
          </div>
          <button class="collapse-button" type="button" aria-label="收起侧栏"></button>
          <button class="expand-button" type="button" aria-label="展开侧栏"></button>
        </div>
        <button class="workspace-switch" data-menu="workspaces" type="button" style="width:100%;height:36px">
          <span class="space-badge">W</span>
          <span class="nav-label">默认工作区</span>
        </button>
        <nav>
          <button type="button"><span class="nav-label">创作</span></button>
        </nav>
      </aside>
      <button class="rail-backdrop" type="button" aria-label="关闭导航"></button>
      <main class="workspace">
        <header class="mobile-topbar">
          <button class="mobile-workspace-switch" type="button" aria-expanded="false">
            <span class="space-button-name">默认工作区</span>
            <svg class="chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="m2.5 4.5 3.5 3 3.5-3" /></svg>
          </button>
        </header>
      </main>
      <div class="floating-composer"></div>
      <div class="detail-view"></div>
    </div>
  </div>
  <div id="popover" class="popover" style="width:200px;height:120px"></div>
  <div id="posters">${["loading", "loaded", "failed"].map((state) => `
    <article class="asset-card"><button class="asset-preview" data-state="${state}">
      <span class="asset-video-cover" data-poster="${state}">
        <span class="placeholder-media" aria-hidden="true"></span>
        ${state === "failed" ? "" : '<img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />'}
      </span>
      <span class="asset-duration">00:04</span>
    </button></article>`).join("")}
  </div>
  <script>
    const shell = document.querySelector(".shell");
    const side = document.querySelector(".side");
    const trigger = document.querySelector('[data-menu="workspaces"]');
    const popover = document.getElementById("popover");
    function positionMenu() {
      if (!popover.classList.contains("open")) return;
      if (matchMedia("(max-width: 760px)").matches) return;
      const box = trigger.getBoundingClientRect();
      popover.style.left = Math.min(Math.max(12, box.right + 12), innerWidth - popover.offsetWidth - 12) + "px";
      popover.style.top = box.top + "px";
    }
    new ResizeObserver(positionMenu).observe(side);
    window.__openMenu = () => {
      popover.classList.add("open");
      positionMenu();
    };
  </script>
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
      const context = await browser.newContext({
        viewport: { width: 1080, height: 680 },
      });
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${port}/`);
      const tokens = await readTokens(page);

      // Video cards keep their placeholder mounted under the poster. Only a loaded
      // poster puts the duration back in its white, shadowed overlay style; while
      // loading or after a failure, studio.css keeps it muted and flat.
      const posters = await page.evaluate(() =>
        Object.fromEntries(
          [...document.querySelectorAll<HTMLElement>("#posters .asset-preview")].map((card) => {
            for (const animation of card.getAnimations({ subtree: true })) animation.finish();
            const duration = getComputedStyle(card.querySelector(".asset-duration")!);
            const icon = getComputedStyle(card.querySelector(".placeholder-media")!);
            return [card.dataset.state, { color: duration.color, shadow: duration.textShadow !== "none", icon: icon.opacity }];
          }),
        ),
      );
      assert.deepEqual(posters.loaded, { color: "rgb(255, 255, 255)", shadow: true, icon: "0" });
      for (const state of ["loading", "failed"]) {
        assert.notEqual(posters[state].color, "rgb(255, 255, 255)", `${state} poster keeps the muted duration`);
        assert.equal(posters[state].shadow, false);
        assert.equal(posters[state].icon, "1");
      }
      assert.ok(
        tokens.sheetExit < tokens.layout && tokens.exit < tokens.enter,
        "Collapsing and label exits must be quicker than their entrances",
      );

      // 1. Desktop expand: the rail and the fixed surfaces pinned to its edge move
      // as one on the layout beat, overriding the 0.52s baseline studio.css rule.
      const expanded = await readRail(page);
      allNear(expanded.side, tokens.layout, "Expanding rail");
      allNear(expanded.floating, tokens.layout, "Floating composer follows the rail");
      allNear(expanded.detail, tokens.layout, "Detail view follows the rail");
      assert.ok(
        expanded.sideEase.split(/,\s*(?=cubic|ease|linear)/).every((ease) => ease === tokens.easeMove),
        `Rail must use --motion-ease-move, got ${expanded.sideEase}`,
      );
      // Labels (including the brand, which studio.css gives a plain 150ms fade)
      // wait for room, slide in, and land together with the rail.
      for (const [name, label] of Object.entries({ nav: expanded.nav, brand: expanded.brand })) {
        assert.match(label.property, /\btranslate\b/, `${name} label slides over studio.css`);
        assert.match(label.property, /\bvisibility\b/, `${name} label hides over studio.css`);
        assert.ok(near(label.duration, tokens.enter), `${name} label enters on --motion-enter`);
        assert.ok(label.delay > 0, `${name} label waits for the rail to open`);
        assert.ok(
          label.delay + label.duration <= tokens.layout + 1e-6,
          `${name} label lands no later than the rail (${label.delay}+${label.duration}s > ${tokens.layout}s)`,
        );
      }

      // 2. Desktop collapse: quicker than expanding; labels leave at once and are
      // gone before the rail narrows past them. An open menu tracks its anchor.
      await page.evaluate(() => {
        (window as unknown as { __openMenu: () => void }).__openMenu();
        document.querySelector(".shell")!.classList.add("collapsed");
      });
      const collapsed = await readRail(page);
      allNear(collapsed.side, tokens.sheetExit, "Collapsing rail");
      allNear(collapsed.floating, tokens.sheetExit, "Floating composer follows the collapsing rail");
      for (const [name, label] of Object.entries({ nav: collapsed.nav, brand: collapsed.brand })) {
        assert.ok(near(label.duration, tokens.exit), `${name} label exits on --motion-exit`);
        assert.equal(label.delay, 0, `${name} label leaves without waiting`);
      }
      await page.waitForFunction(() => {
        const sideRight = document.querySelector(".side")!.getBoundingClientRect().right;
        const triggerRight = document
          .querySelector('[data-menu="workspaces"]')!
          .getBoundingClientRect().right;
        const popLeft = document.getElementById("popover")!.getBoundingClientRect().left;
        const brandTranslate = getComputedStyle(
          document.querySelector(".side-head .brand > span")!,
        ).translate;
        return (
          Math.abs(sideRight - 64) <= 1 &&
          Math.abs(popLeft - (triggerRight + 12)) <= 2 &&
          brandTranslate.startsWith("-4px")
        );
      });

      // The rail's state lives on the rail and the surfaces pinned to its edge, not as
      // inherited custom properties on .shell, which would restyle a whole library.
      const scoped = await page.evaluate(() => {
        const shell = getComputedStyle(document.querySelector(".shell")!);
        const [side, detail, workspace] = [".side", ".detail-view", ".workspace"].map((selector) =>
          getComputedStyle(document.querySelector(selector)!).getPropertyValue("--rail").trim(),
        );
        return {
          shell: ["--rail", "--rail-motion", "--rail-label-delay"].map((name) => shell.getPropertyValue(name).trim()),
          side,
          detail,
          page: workspace,
        };
      });
      assert.deepEqual(scoped, { shell: ["240px", "", ""], side: "64px", detail: "64px", page: "240px" });

      // 3. A second click mid-flight turns the rail around from where it is.
      const rail = await reverseMidway(page, ".side", 0.5);
      assert.ok(rail.frozen.includes("width") && rail.frozen.includes("min-width"), `Rail transitions: ${rail.frozen}`);
      assert.ok(rail.midway.width > 64 + 20 && rail.midway.width < 240 - 20, `Rail froze midway, got ${rail.midway.width}px`);
      assert.ok(rail.reversed.includes("width"), "Collapsing again starts a new width transition");
      assert.ok(
        Math.abs(rail.start.width - rail.midway.width) <= 1,
        `Reversed rail starts at ${rail.start.width}px instead of where it stopped (${rail.midway.width}px)`,
      );
      assert.equal(rail.end.width, 64);

      // 4. Phone (375x667): labels ride the drawer without the rail's -4px shift; the
      // dimmed page only fades, never relayouts, and stays out of the way when closed.
      // Toggling the sidebar closes menus in Studio, so the fixture does too.
      await page.evaluate(() => document.getElementById("popover")!.classList.remove("open"));
      await page.setViewportSize({ width: 375, height: 667 });
      await page.waitForFunction(
        () => document.querySelector(".side")!.getBoundingClientRect().right <= 0,
      );
      const phoneClosed = await page.evaluate(() => {
        const label = getComputedStyle(document.querySelector(".collapsed .side .nav-label")!);
        const brand = getComputedStyle(document.querySelector(".collapsed .side .brand > span")!);
        const backdrop = getComputedStyle(document.querySelector(".shell > .rail-backdrop")!);
        const side = getComputedStyle(document.querySelector(".side")!);
        return {
          navTranslate: label.translate,
          brandTranslate: brand.translate,
          backdropProperty: backdrop.transitionProperty,
          backdropDisplay: backdrop.display,
          drawerProperty: side.transitionProperty,
          drawerDuration: side.transitionDuration,
          drawerDelay: side.transitionDelay,
          hit: document.elementFromPoint(187, 333)?.closest(".side, .rail-backdrop") ?? null,
        };
      });
      assert.equal(phoneClosed.navTranslate, "none", "Drawer labels must not shift -4px while sliding closed");
      assert.equal(phoneClosed.brandTranslate, "none", "Drawer brand must not shift -4px while sliding closed");
      assert.match(phoneClosed.backdropProperty, /\bopacity\b/);
      assert.doesNotMatch(
        phoneClosed.backdropProperty,
        /\b(left|right|top|bottom|inset|width|height)\b/,
        "The dimmed page must fade, not animate layout",
      );
      assert.equal(phoneClosed.backdropDisplay, "none", "A closed drawer leaves no backdrop to tap");
      assert.equal(phoneClosed.hit, null, "The page is reachable while the drawer is closed");
      // Closing slides out on the sheet exit beat and stays visible until it is off screen.
      assert.deepEqual(phoneClosed.drawerProperty.split(", "), ["transform", "visibility"]);
      assert.ok(
        near(seconds(phoneClosed.drawerDuration)[0], tokens.sheetExit),
        `Drawer closes on --motion-sheet-exit, got ${phoneClosed.drawerDuration}`,
      );
      assert.ok(
        near(seconds(phoneClosed.drawerDelay)[1], tokens.sheetExit),
        `Drawer stays visible until it has slid away, got delays ${phoneClosed.drawerDelay}`,
      );

      // The phone workspace arrow follows aria-expanded and turns on the feedback beat.
      const arrow = await page.evaluate(() => {
        const button = document.querySelector(".mobile-workspace-switch")!;
        const chevron = button.querySelector<SVGElement>(".chevron")!;
        const closed = getComputedStyle(chevron).rotate;
        button.setAttribute("aria-expanded", "true");
        const turning = chevron
          .getAnimations()
          .filter((animation): animation is CSSTransition => animation instanceof CSSTransition)
          .map((animation) => [animation.transitionProperty, Number(animation.effect!.getComputedTiming().duration)]);
        for (const animation of chevron.getAnimations()) animation.finish();
        const open = getComputedStyle(chevron).rotate;
        button.setAttribute("aria-expanded", "false");
        for (const animation of chevron.getAnimations()) animation.finish();
        return { closed, turning, open, reclosed: getComputedStyle(chevron).rotate };
      });
      assert.equal(arrow.closed, "none");
      assert.deepEqual(arrow.turning, [["rotate", tokens.feedback * 1000]], "The arrow turns on --motion-feedback");
      assert.equal(arrow.open, "180deg");
      assert.equal(arrow.reclosed, "none");

      // 5. Phone open: drawer and dimmed page arrive together; the drawer sits above
      // the full-screen backdrop, so taps inside it reach its controls and taps on
      // the dimmed strip reach the close button.
      await page.evaluate(() => document.querySelector(".shell")!.classList.remove("collapsed"));
      const opening = await page.evaluate(() => ({
        drawer: getComputedStyle(document.querySelector(".side")!).transitionDuration,
        backdrop: getComputedStyle(document.querySelector(".shell > .rail-backdrop")!).transitionDuration,
      }));
      assert.ok(near(seconds(opening.drawer)[0], tokens.sheet), `Drawer opens on --motion-sheet, got ${opening.drawer}`);
      assert.ok(near(seconds(opening.backdrop)[0], tokens.sheet), `Backdrop fades in with the drawer, got ${opening.backdrop}`);
      await page.waitForFunction(() => {
        const box = document.querySelector(".side")!.getBoundingClientRect();
        const backdrop = getComputedStyle(document.querySelector(".shell > .rail-backdrop")!);
        return box.left === 0 && box.width > 200 && backdrop.opacity === "1";
      });
      const phoneOpen = await page.evaluate(() => {
        const box = document.querySelector(".side")!.getBoundingClientRect();
        const inside = document.elementFromPoint(box.width / 2, 120);
        const strip = document.elementFromPoint((box.right + innerWidth) / 2, 333);
        return {
          drawerRight: box.right,
          inside: Boolean(inside?.closest(".side")),
          strip: strip?.getAttribute("aria-label"),
        };
      });
      assert.ok(phoneOpen.drawerRight < 375, "The drawer leaves a strip of dimmed page to tap");
      assert.ok(phoneOpen.inside, "Taps inside the open drawer reach the drawer");
      assert.equal(phoneOpen.strip, "关闭导航", "Taps on the dimmed strip reach the close button");

      // 6. Tapping out mid-slide sends the drawer back from where it is.
      await page.evaluate(() => {
        document.querySelector(".shell")!.classList.add("collapsed");
        for (const animation of document.querySelector(".side")!.getAnimations()) animation.finish();
      });
      const drawer = await reverseMidway(page, ".side", 0.2);
      assert.ok(drawer.frozen.includes("transform"), `Drawer transitions: ${drawer.frozen}`);
      assert.ok(drawer.midway.x < -5 && drawer.midway.x > -drawer.midway.width + 5, `Drawer froze midway, got ${drawer.midway.x}px`);
      assert.ok(drawer.reversed.includes("transform"), "Closing again starts a new transform transition");
      assert.ok(
        Math.abs(drawer.start.x - drawer.midway.x) <= 1,
        `Reversed drawer starts at ${drawer.start.x}px instead of where it stopped (${drawer.midway.x}px)`,
      );
      assert.ok(drawer.end.x + drawer.end.width <= 0, "The drawer ends off screen");

      // 7. Reduced motion: the rail, the drawer and the dimmed page change at once.
      await page.emulateMedia({ reducedMotion: "reduce" });
      const reducedPhone = await page.evaluate(() => [
        getComputedStyle(document.querySelector(".side")!).transitionDuration,
        getComputedStyle(document.querySelector(".shell > .rail-backdrop")!).transitionDuration,
      ]);
      for (const duration of reducedPhone) assert.match(duration, /^0s(, 0s)*$/);
      const reducedArrow = await page.evaluate(() => {
        const button = document.querySelector(".mobile-workspace-switch")!;
        button.setAttribute("aria-expanded", "true");
        const chevron = button.querySelector(".chevron")!;
        return { rotate: getComputedStyle(chevron).rotate, running: chevron.getAnimations().length };
      });
      assert.deepEqual(reducedArrow, { rotate: "180deg", running: 0 });
      await page.setViewportSize({ width: 1080, height: 680 });
      const reduced = await readRail(page);
      assert.match(reduced.side, /^0s(, 0s)*$/);
      assert.equal(reduced.nav.duration + reduced.nav.delay, 0);
    } finally {
      await browser?.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
