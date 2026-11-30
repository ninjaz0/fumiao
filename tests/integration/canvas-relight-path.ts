import assert from "node:assert/strict";
import { expect, type Locator, type Page } from "@playwright/test";
import sharp from "sharp";
import {
  newNode,
  type CanvasNode,
  type Job,
  type Project,
  type Studio,
} from "../../apps/web/canvas-editor/types.js";
import type { CanvasQuoteItem } from "../../apps/web/canvas-editor/useMediaQuote.js";

const card = (page: Page, id: string) => page.locator('.react-flow__node[data-id="' + id + '"]');
const button = (panel: Locator, name: string) => panel.getByRole("button", { name, exact: true });

async function openRelight(page: Page, source: CanvasNode) {
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+1");
  await card(page, source.id).click({ position: { x: 20, y: 20 } });
  const toolbar = page.getByRole("toolbar", { name: "节点操作", exact: true });
  await button(toolbar, "更多工具").click();
  await button(toolbar, "智能打光").click();
  const panel = page.getByRole("dialog", { name: "智能打光", exact: true });
  await expect(panel.getByRole("img", { name: "打光效果预览" })).toBeVisible();
  return panel;
}

// Hash every RGBA byte, including transparent pixels. Decode the private original independently for comparison.
function pixels(preview: Locator, media?: string) {
  return preview.evaluate(async (canvas: HTMLCanvasElement, id) => {
    let source = canvas;
    if (id) {
      const original = new Image();
      original.src = "/media/" + encodeURIComponent(id);
      await original.decode();
      source = document.createElement("canvas");
      source.width = canvas.width;
      source.height = canvas.height;
      source.getContext("2d")!.drawImage(original, 0, 0, source.width, source.height);
    }
    const bytes = source.getContext("2d")!.getImageData(0, 0, source.width, source.height).data;
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return Array.from(digest, (value) => value.toString(16).padStart(2, "0")).join("");
  }, media);
}

async function exerciseLighting(page: Page, panel: Locator, media: string) {
  const preview = panel.locator(".wb-relight-source");
  const brightness = panel.getByRole("slider", { name: "亮度", exact: true });
  const position = panel.getByRole("combobox", { name: "当前光位", exact: true });
  const color = button(panel, "选择灯光颜色");
  const compare = button(panel, "对比原图");
  await expect(brightness).toHaveValue("50");
  await expect(position).toHaveValue("顺光");
  await expect(button(panel, "柔光")).toHaveAttribute("aria-pressed", "true");
  await expect(color).toHaveText("#FFFFFF");
  await expect(panel.getByRole("heading", { name: "光源设置" })).toBeVisible();
  const presets = panel.getByRole("region", { name: "灯光预设" });
  await expect(presets.getByRole("button")).toHaveCount(10);

  const original = await pixels(preview, media);
  await compare.click();
  await expect.poll(() => pixels(preview)).toBe(original);
  await compare.click();
  await expect.poll(() => pixels(preview)).not.toBe(original);
  const initial = await pixels(preview);
  async function checkChanges(change: () => Promise<unknown>) {
    const before = await pixels(preview);
    await change();
    await expect.poll(() => pixels(preview)).not.toBe(before);
  }

  for (const [name, hex, strength, diffusion] of [
    ["落日余晖", "#E2662F", "60", "柔光"],
    ["赛博朋克", "#BF00FF", "30", "硬光"],
    ["过曝胶片", "#FFFFFF", "100", "柔光"],
    ["诺兰冷灰", "#A8BBCE", "56", "硬光"],
  ]) {
    await checkChanges(() => button(presets, name).click());
    await expect(button(presets, name)).toHaveAttribute("aria-pressed", "true");
    await expect(color).toHaveText(hex);
    await expect(brightness).toHaveValue(strength);
    await expect(button(panel, diffusion)).toHaveAttribute("aria-pressed", "true");
  }

  await expect(button(panel, "透视")).toHaveAttribute("aria-pressed", "true");
  await button(panel, "正面").click();
  await expect(button(panel, "正面")).toHaveAttribute("aria-pressed", "true");
  const lamp = panel.getByRole("group", { name: "灯位", exact: true });
  await lamp.scrollIntoViewIfNeeded();
  const box = await lamp.boundingBox();
  assert.ok(box);
  await checkChanges(async () => {
    await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.78, box.y + box.height * 0.63, { steps: 6 });
    await page.mouse.up();
  });
  await expect(button(presets, "诺兰冷灰")).toHaveAttribute("aria-pressed", "false");
  await button(panel, "重置打光").click();
  await expect.poll(() => pixels(preview)).toBe(initial);
  await expect(position).toHaveValue("顺光");
  await expect(brightness).toHaveValue("50");
  await expect(color).toHaveText("#FFFFFF");
  await expect(button(panel, "柔光")).toHaveAttribute("aria-pressed", "true");

  await checkChanges(() => button(panel, "左侧").click());
  await expect(position).toHaveValue("左正侧光");
  await checkChanges(() => lamp.press("ArrowRight"));
  await checkChanges(() => lamp.press("ArrowUp"));
  await checkChanges(() => brightness.press("End"));
  await expect(brightness).toHaveValue("100");
  await color.click();
  const hex = panel.getByRole("textbox", { name: "HEX 颜色", exact: true });
  await checkChanges(() => hex.fill("#369CE2"));
  await hex.press("Enter");
  await expect(color).toHaveText("#369CE2");
  await color.click();
  await checkChanges(() => button(panel, "硬光").click());
  const custom = await pixels(preview);
  await compare.click();
  await expect.poll(() => pixels(preview)).toBe(original);
  await compare.click();
  await expect.poll(() => pixels(preview)).toBe(custom);
}

export async function verifyRelight(page: Page, source: CanvasNode, read: () => Project) {
  assert.ok(source.media_id);
  const workspace = new URL(page.url()).searchParams.get("workspace");
  assert.ok(workspace);
  const studio: Studio = await page.evaluate(async (id) => {
    const res = await fetch("/api/state?workspace=" + encodeURIComponent(id));
    if (!res.ok) throw new Error("无法取得测试工作区");
    return res.json();
  }, workspace);
  const model = studio.images.default_model;
  const panel = await openRelight(page, source);
  await exerciseLighting(page, panel, source.media_id);
  await button(panel, "模型与清晰度").click();
  await panel.getByLabel("选择模型", { exact: true }).selectOption(model);
  const resolution = panel.getByLabel("清晰度", { exact: true });
  await resolution.selectOption("1K");
  await expect(panel.getByText("✦ 1", { exact: true })).toBeVisible();
  const [quoteRequest] = await Promise.all([
    page.waitForRequest(
      (r) =>
        r.method() === "POST" &&
        new URL(r.url()).pathname === "/api/quotes/batch" &&
        (r.postDataJSON().items as CanvasQuoteItem[]).some(
          (i) => i.model === model && i.params.resolution === "2K",
        ),
    ),
    resolution.selectOption("2K"),
  ]);
  const quote = (quoteRequest.postDataJSON().items as CanvasQuoteItem[]).find(
    (i) => i.model === model && i.params.resolution === "2K",
  )!;
  assert.equal(quote.kind, "image");
  assert.equal(quote.count, 1);
  assert.deepEqual(quote.refs, [source.media_id]);
  await expect(panel.getByText("✦ 2.5", { exact: true })).toBeVisible();
  await button(panel, "模型与清晰度").click();
  const [request] = await Promise.all([
    page.waitForRequest((r) => r.method() === "POST" && new URL(r.url()).pathname.endsWith("/candidates")),
    button(panel, "生成智能打光").click(),
  ]);
  const body = request.postDataJSON();
  const graph = read();
  const node = graph.document.nodes.find((n) => n.id === new URL(request.url()).pathname.split("/").at(-2));
  assert.ok(node);
  assert.equal(node.type, "image");
  assert.match(node.title, /智能打光$/);
  assert.match(node.prompt, /自定义.*方位角 -85°，仰角 5°.*#369CE2.*亮度 100\/100.*硬光/s);
  assert.equal(node.params.model, model);
  assert.equal(node.params.resolution, "2K");
  assert.equal(node.extra_params?.resolution, "2K");
  assert.deepEqual(
    graph.document.edges.filter((e) => e.target === node.id).map((e) => e.source),
    [source.id],
  );
  assert.equal(graph.document.nodes.find((n) => n.id === source.id)?.media_id, source.media_id);
  assert.deepEqual(body.expected_refs, [source.media_id]);
  assert.deepEqual(
    [
      body.count,
      body.expected_revision,
      body.price_revision,
      body.max_charge,
      body.route_revision,
      body.price_revision_id,
    ],
    [1, graph.revision, 77, "2.5", "sample-route", "sample-price"],
  );
  console.log(
    "PASS finished-image relighting renders original and adjusted RGBA pixels and binds generation to the quoted private image",
  );
  await verifyRelightDraft(page, source.media_id, studio, workspace);
}

async function verifyRelightDraft(page: Page, originalMedia: string, studio: Studio, workspace: string) {
  const api = page.context().request;
  const headers = { Origin: new URL(page.url()).origin, "X-Workspace-Id": workspace };
  const next = await api.post("/api/assets", {
    headers: { ...headers, "Content-Type": "image/png", "X-File-Name": "relight-later-result.png" },
    data: await sharp({ create: { width: 64, height: 96, channels: 3, background: "#C53242" } })
      .png()
      .toBuffer(),
  });
  assert.ok(next.ok(), await next.text());
  const { id: nextMedia }: { id: string } = await next.json();
  assert.notEqual(nextMedia, originalMedia);
  const create = await api.post("/api/canvases", { headers, data: { title: "打光草稿私有原图快照" } });
  assert.ok(create.ok(), await create.text());
  const project: Project = await create.json();
  const path = "/api/canvases/" + project.id;
  const source = { ...newNode("image", 110, 120, 1), title: "持续生成的原图" };
  const put = await api.put(path + "/document", {
    headers,
    data: {
      expected_revision: project.revision,
      title: project.title,
      document: { ...project.document, nodes: [source] },
    },
  });
  assert.ok(put.ok(), await put.text());
  const read = async (): Promise<Project> => {
    const response = await api.get(path, { headers });
    assert.ok(response.ok(), await response.text());
    return response.json();
  };
  const job: Job = {
    id: 1,
    canvas_node: source.id,
    owner: studio.me.id,
    kind: "image",
    status: "done",
    result: originalMedia,
    note: "",
    prompt: "",
    refs: [],
    width: 420,
    height: 320,
    created: 1,
    seconds: 0,
    quality: 0,
    ratio: "4:3",
    image_quality: "",
    model: studio.images.default_model,
  };
  const runs = [job];
  let catalogue = { ...studio, images: { ...studio.images, models: {}, default_model: "" } };
  const refs: string[][] = [];
  let submissions = 0;
  const editor = await page.context().newPage();
  try {
    // Only run history and the unpriced provider are simulated. Both images and every graph save use the workspace API.
    await editor.route("**/api/state*", (route) => route.fulfill({ json: catalogue }));
    await editor.route(
      (url) => url.pathname === path + "/runs",
      (route) => route.fulfill({ json: { runs } }),
    );
    await editor.route("**/api/quotes/batch*", (route) => {
      const items: CanvasQuoteItem[] = route.request().postDataJSON().items;
      refs.push(...items.filter((i) => i.kind === "image").map((i) => i.refs));
      return route.fulfill({
        json: {
          price_revision: studio.pricing.revision,
          items: items.map(() => ({ allowed: false, priced: false, reason: "打光测试暂无报价" })),
        },
      });
    });
    await editor.route(
      (url) => url.pathname.endsWith("/candidates") || url.pathname.endsWith("/batch-runs"),
      (route) => {
        submissions++;
        return route.fulfill({ json: {} });
      },
    );
    await editor.setViewportSize({ width: 1494, height: 900 });
    await editor.goto("/canvas/" + project.id + "?workspace=" + workspace);
    const image = card(editor, source.id).getByRole("img", { name: source.title, exact: true });
    await expect(image).toHaveAttribute("src", new RegExp("/media/" + originalMedia + "(?:\\?|$)"));
    const draft = await openRelight(editor, source);
    await button(draft, "赛博朋克").click();
    await expect(draft.getByText("暂无报价", { exact: true })).toBeVisible();
    await expect(button(draft, "生成智能打光")).toBeDisabled();
    await button(draft, "仅创建节点").click();
    await expect
      .poll(async () => (await read()).document.nodes.some((n) => n.title.endsWith(" · 智能打光")))
      .toBe(true);
    const prepared = await read();
    const target = prepared.document.nodes.find((n) => n.title.endsWith(" · 智能打光"))!;
    assert.match(target.prompt, /赛博朋克.*#BF00FF.*亮度 30\/100.*硬光/s);

    catalogue = studio;
    runs.unshift({ ...job, id: 2, created: 2, width: 64, height: 96, ratio: "2:3", result: nextMedia });
    await editor.reload();
    await expect(image).toHaveAttribute("src", new RegExp("/media/" + nextMedia + "(?:\\?|$)"));
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
    const saved = await read();
    const inputs = saved.document.edges
      .filter((e) => e.target === target.id)
      .map((e) => saved.document.nodes.find((n) => n.id === e.source)!);
    assert.equal(inputs.length, 1);
    assert.ok(inputs[0].use_media && inputs[0].media_id === originalMedia && inputs[0].id !== source.id);
    assert.ok(saved.document.edges.some((e) => e.source === source.id && e.target === inputs[0].id));
    assert.equal(saved.document.nodes.find((n) => n.id === source.id)?.media_id, null);
    const before = refs.length;
    await editor.locator(".canvas-workspace").focus();
    await editor.keyboard.press("Shift+1");
    await card(editor, target.id).click({ position: { x: 20, y: 20 } });
    await expect.poll(() => refs.slice(before)).toContainEqual([originalMedia]);
    assert.ok(refs.slice(before).every((items) => !items.includes(nextMedia)));
    assert.equal(submissions, 0);
    console.log(
      "PASS unpriced relight draft stays bound to private result A after source history advances to result B and the canvas reloads",
    );
  } finally {
    await editor.unrouteAll({ behavior: "wait" });
    await editor.close();
  }
}
