import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { initializeHomepage } from "../../apps/web/home/bootstrap.js";
import { pinDuringRail } from "../../apps/web/studio/rail-settle.js";

type Globals = Record<string, unknown>;

function install(values: Globals) {
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Globals)[key];
    }
  };
}

function appearancePage(saved: string | null, systemDark: boolean) {
  const store = new Map<string, string>();
  if (saved !== null) store.set("fumiao-appearance", saved);
  const system = Object.assign(new EventTarget(), { matches: systemDark });
  const window = Object.assign(new EventTarget(), {
    matchMedia: (query: string) => {
      assert.equal(query, "(prefers-color-scheme: dark)");
      return system;
    },
  }) as EventTarget & { setFumiaoTheme?: (value: "light" | "dark") => void };
  const meta = { name: "", content: "" };
  const document = {
    documentElement: { dataset: {} as Record<string, string> },
    createElement: () => meta,
    head: { append: () => {} },
  };
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  };
  const restore = install({ window, document, localStorage });
  let themeEvents = 0;
  window.addEventListener("fumiao-theme", () => themeEvents++);
  initializeHomepage({ homepage: false, syncThemeColor: true });
  return {
    window,
    meta,
    theme: () => document.documentElement.dataset.theme,
    themeEvents: () => themeEvents,
    systemChanges(dark: boolean) {
      system.matches = dark;
      system.dispatchEvent(new Event("change"));
    },
    restore,
  };
}

test("an appearance the user never chose follows the system before first paint", (t) => {
  const page = appearancePage(null, true);
  t.after(page.restore);
  assert.equal(page.theme(), "dark");
  assert.equal(page.meta.content, "#171918");
});

test("a saved appearance wins over the system setting", (t) => {
  const page = appearancePage("light", true);
  t.after(page.restore);
  assert.equal(page.theme(), "light");
  assert.equal(page.meta.content, "#f8f9fa");
});

test("system changes apply live only until the user picks an appearance", (t) => {
  const page = appearancePage(null, false);
  t.after(page.restore);
  assert.equal(page.theme(), "light");
  page.systemChanges(true);
  assert.equal(page.theme(), "dark");
  assert.equal(page.themeEvents(), 1, "controls re-read the theme on the shared event");
  page.window.setFumiaoTheme!("light");
  page.systemChanges(true);
  page.systemChanges(false);
  page.systemChanges(true);
  assert.equal(page.theme(), "light");
});

function railPage({
  side = 240,
  target = 64,
  container = 1200,
  duration = "0.24s, 0.24s, 0.24s",
} = {}) {
  const geometry = { side, container };
  const sideElement = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ width: geometry.side }),
  });
  const styles = new Map<string, string>();
  const containerStyle = {
    get overflowX() {
      return styles.get("overflow-x") ?? "";
    },
    set overflowX(value: string) {
      styles.set("overflow-x", value);
    },
    removeProperty: (name: string) => void styles.delete(name),
  };
  const containerElement = {
    style: containerStyle,
    getBoundingClientRect: () => ({ width: geometry.container }),
  };
  const gridStyle = {
    width: "",
    removeProperty(name: string) {
      if (name === "width") this.width = "";
    },
  };
  const grid = { parentElement: containerElement, style: gridStyle };
  const railTarget = { value: target };
  const window = Object.assign(new EventTarget(), {
    setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms),
  });
  const restore = install({
    window,
    getComputedStyle: (element: unknown) =>
      element === sideElement
        ? {
            getPropertyValue: (name: string) => (name === "--rail" ? ` ${railTarget.value}px` : ""),
            transitionDuration: duration,
            transitionDelay: "0s",
          }
        : { paddingLeft: "40px", paddingRight: "40px", borderLeftWidth: "0px", borderRightWidth: "0px" },
  });
  let released = 0;
  const handle = pinDuringRail(
    sideElement as unknown as HTMLElement,
    grid as unknown as HTMLElement,
    () => released++,
  );
  const transitionEnd = (propertyName: string) =>
    sideElement.dispatchEvent(Object.assign(new Event("transitionend"), { propertyName }));
  return {
    handle,
    geometry,
    railTarget,
    window,
    width: () => gridStyle.width,
    clip: () => containerStyle.overflowX,
    released: () => released,
    transitionEnd,
    restore() {
      // Let go first so no pending fallback timer outlives the stubbed globals.
      handle?.release();
      restore();
    },
  };
}

test("collapsing pins the asset grid at its settled width and clips the overhang", (t) => {
  const page = railPage();
  t.after(page.restore);
  assert.ok(page.handle);
  // 1200px column minus 80px padding, plus the 176px the rail gives back.
  assert.equal(page.width(), "1296px");
  assert.equal(page.clip(), "clip");
  page.transitionEnd("min-width");
  assert.equal(page.width(), "1296px", "only the rail's width transition settles it");
  page.transitionEnd("width");
  assert.equal(page.width(), "");
  assert.equal(page.clip(), "");
  assert.equal(page.released(), 1);
});

test("reversing mid-flight re-aims from the column's live width", (t) => {
  const page = railPage();
  t.after(page.restore);
  page.geometry.side = 150;
  page.geometry.container = 1290;
  page.railTarget.value = 240;
  assert.equal(page.handle!.update(), true);
  assert.equal(page.width(), "1120px");
  assert.equal(page.released(), 0);
});

test("nothing is pinned without a running width transition", (t) => {
  const still = railPage({ duration: "0s" });
  t.after(still.restore);
  assert.equal(still.handle, null);
  assert.equal(still.width(), "");
});

test("nothing is pinned when the rail is already at its width", (t) => {
  const settled = railPage({ side: 64, target: 64 });
  t.after(settled.restore);
  assert.equal(settled.handle, null);
  assert.equal(settled.clip(), "");
});

test("a resize lets the grid go", (t) => {
  const resized = railPage();
  t.after(resized.restore);
  resized.window.dispatchEvent(new Event("resize"));
  assert.equal(resized.width(), "");
  assert.equal(resized.released(), 1);
});

test("a lost transition end lets the grid go after the rail's own duration", (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  const stalled = railPage();
  t.after(stalled.restore);
  mock.timers.tick(359);
  assert.equal(stalled.width(), "1296px");
  mock.timers.tick(1);
  assert.equal(stalled.width(), "");
  assert.equal(stalled.released(), 1);
});
