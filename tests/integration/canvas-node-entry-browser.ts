import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium, expect, type Browser } from "@playwright/test";

// A node that appears on the canvas fades in, once (motion.ts settleIn).
// Its size never changes while React Flow measures it, so an edge drawn to a
// node that has just appeared ends on that node's handle; and a node the
// canvas remounts while panning (off-screen nodes are not rendered) has
// already arrived, so it does not play its entrance again.

type Entrance = { id: string | null; properties: string[] };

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
  // Record every entrance a canvas node plays and what it animates.
  await context.addInitScript(() => {
    const entrances: Entrance[] = [];
    Object.assign(window, { entrances });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (
      this: Element,
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      if (this.classList.contains("content-node")) {
        const frames = Array.isArray(keyframes) ? keyframes : [keyframes ?? {}];
        entrances.push({
          id: this.closest(".react-flow__node")?.getAttribute("data-id") ?? null,
          properties: [...new Set(frames.flatMap((frame) => Object.keys(frame)))]
            .filter((key) => !["offset", "easing", "composite"].includes(key)),
        });
      }
      return animate.call(this, keyframes, options);
    };
  });
  try {
    const login = await context.request.post("/api/login", { data: { name, password } });
    assert.equal(login.status(), 200);
    const page = await context.newPage();
    const entrances = () => page.evaluate(() => (window as unknown as { entrances: Entrance[] }).entrances);
    await page.goto("/studio");
    await page.getByRole("button", { name: "画布", exact: true }).click();
    await page
      .locator(".project-list-heading")
      .getByRole("button", { name: "新建画布", exact: true })
      .click();

    // An edge to a node that has just appeared ends on its handle.
    await page.getByRole("button", { name: "添加文本", exact: true }).click();
    const text = page.getByRole("group", { name: /^文本节点 / });
    await expect(text).toBeVisible();
    await text.getByRole("button", { name: /^从 .+ 新建连接$/ }).click();
    await page.locator(".downstream-menu").getByRole("button", { name: "图片" }).click();
    await expect.poll(async () => (await entrances()).length).toBe(2);
    const [first, second] = await entrances();
    const image = page.locator(`.react-flow__node[data-id="${second.id}"]`);
    await expect(image).toBeVisible();
    await page.waitForFunction(
      (id) => !document.querySelector(`.react-flow__node[data-id="${id}"] .content-node`)?.getAnimations().length,
      second.id,
    );
    // React Flow ends an edge at the left middle of a target handle.
    const gap = await page.evaluate((id) => {
      const path = document.querySelector<SVGPathElement>(".react-flow__edge-path")!;
      const end = path.getPointAtLength(path.getTotalLength());
      const point = new DOMPoint(end.x, end.y).matrixTransform(path.getScreenCTM()!);
      const handle = document
        .querySelector(`.react-flow__node[data-id="${id}"] .react-flow__handle.target`)!
        .getBoundingClientRect();
      return Math.hypot(point.x - handle.left, point.y - (handle.top + handle.height / 2));
    }, second.id);
    assert.ok(gap < 1.5, `The new edge must end on the handle it connects to; it is ${gap.toFixed(1)}px away`);
    for (const entrance of [first, second])
      assert.deepEqual(entrance.properties, ["opacity"], "A node fades in without changing its size");
    console.log(`A new node fades in without moving its handles; its edge ends ${gap.toFixed(2)}px from the handle`);

    // A node remounted by panning it out of view and back has already arrived.
    await page.getByRole("button", { name: "添加便签", exact: true }).click();
    await expect.poll(async () => (await entrances()).length).toBe(3);
    const note = (await entrances())[2].id;
    const noteNode = page.locator(`.react-flow__node[data-id="${note}"]`);
    await page.mouse.move(1100, 600);
    await page.mouse.wheel(0, 4000);
    await expect(noteNode).toHaveCount(0);
    await page.mouse.wheel(0, -4000);
    await expect(noteNode).toHaveCount(1);
    assert.equal(
      (await entrances()).filter((entrance) => entrance.id === note).length,
      1,
      "Panning a new node away and back must not replay its entrance",
    );
    console.log("A new node remounted by panning does not play its entrance again");
  } finally {
    await context.close();
  }
} finally {
  await browser?.close();
  harness.kill("SIGTERM");
  await exited;
}
