import assert from "node:assert/strict";
import { expect, type Locator, type Page, type Route } from "@playwright/test";
import sharp from "sharp";
import type { CanvasNode, Project, Studio } from "../../apps/web/canvas-editor/types.js";
import { verifyPosterInput } from "./canvas-poster-input-path.js";

type QuoteItem = {
  kind: "image" | "video";
  model: string;
  params: Record<string, unknown>;
  refs: string[];
  count: number;
};
type BatchRequest = {
  expected_revision: number;
  node_ids: string[];
  stages: string[];
  precheck_token?: string;
  expected_total_credits?: string;
  price_revision?: number;
  executable_keys?: string[];
  uid?: string;
};

async function captureMarketingRequests(page: Page, read: () => Project) {
  let videoPriced = true;
  const imageCharge = "2.5";
  const videoCharge = "3.75";
  const priceRevision = 77;
  const quotes: QuoteItem[][] = [];
  const tickets: { request: BatchRequest; project: Project; token: string; total: string }[] = [];
  const batches: BatchRequest[] = [];
  const candidates: { nodeId: string; project: Project; body: Record<string, unknown> }[] = [];
  const quotePath = "**/api/quotes/batch*";
  const checkPath = "**/batch-precheck";
  const batchPath = "**/batch-runs";
  const candidatePath = "**/nodes/*/candidates*";
  const offer = (kind: string, resolution?: unknown) => ({
    exact_credits: kind === "video" ? videoCharge : resolution === "4K" ? "4.75" : imageCharge,
    route_revision: "marketing-" + kind + "-route",
    price_revision_id: "marketing-" + kind + "-price",
  });
  const quote = (route: Route) => {
    const items: QuoteItem[] = route.request().postDataJSON().items;
    quotes.push(items);
    return route.fulfill({
      json: {
        price_revision: priceRevision,
        items: items.map((item) =>
          item.kind === "video" && !videoPriced
            ? { allowed: false, priced: false, reason: "海报测试线路暂无报价" }
            : { allowed: true, priced: true, ...offer(item.kind, item.params?.resolution) },
        ),
      },
    });
  };
  const precheck = (route: Route) => {
    const request: BatchRequest = route.request().postDataJSON();
    const project = read();
    const token = "marketing-ticket-" + (tickets.length + 1);
    const ids = request.node_ids;
    const items = ids.map((id) => {
      const node = project.document.nodes.find(n => n.id === id)!;
      return {
        node_id: id, stage: "image", status: "ready", model: node.params.model, issues: [],
        ...offer("image", node.extra_params?.resolution),
      };
    });
    const total = String(items.reduce((sum, item) => sum + Number(item.exact_credits), 0));
    tickets.push({ request, project, token, total });
    return route.fulfill({
      json: {
        revision: project.revision,
        price_revision: priceRevision,
        precheck_token: token,
        executable_keys: ids.map((id) => id + ":image"),
        items,
        summary: {
          exact_total_credits: total,
          runnable: ids.length,
          sufficient: true,
          budget_blocked: false,
        },
      },
    });
  };
  const submit = (route: Route) => {
    const body: BatchRequest = route.request().postDataJSON();
    batches.push(body);
    return route.fulfill({ json: { submitted: body.node_ids.map((node) => ({ node })), skipped: [] } });
  };
  const candidate = (route: Route) => {
    candidates.push({
      nodeId: new URL(route.request().url()).pathname.split("/").at(-2)!,
      project: read(),
      body: route.request().postDataJSON(),
    });
    return route.fulfill({ json: {} });
  };
  await page.route(quotePath, quote);
  await page.route(checkPath, precheck);
  await page.route(batchPath, submit);
  await page.route(candidatePath, candidate);
  return {
    quotes,
    candidates,
    offer,
    priceRevision,
    suspendVideoQuotes() {
      videoPriced = false;
    },
    async submitImages(action: Locator, count: number) {
      const before = batches.length;
      await expect(action).toBeEnabled();
      await action.click();
      await expect.poll(() => batches.length).toBe(before + 1);
      const body = batches[before];
      const ticket = tickets.find((t) => t.token === body.precheck_token);
      assert.ok(ticket, "batch was submitted without the ticket quoted for its saved graph");
      const { project, request } = ticket;
      assert.equal(request.expected_revision, project.revision);
      assert.deepEqual(request.stages, ["image"]);
      assert.equal(new Set(request.node_ids).size, count);
      assert.equal(request.node_ids.length, count);
      assert.deepEqual(body.node_ids, request.node_ids);
      assert.deepEqual(body.stages, request.stages);
      assert.equal(body.expected_revision, project.revision);
      assert.equal(body.price_revision, priceRevision);
      assert.equal(body.expected_total_credits, ticket.total);
      assert.deepEqual(
        body.executable_keys,
        request.node_ids.map((id) => id + ":image"),
      );
      assert.ok(body.uid);
      const nodes = body.node_ids.map((id) => {
        const n = project.document.nodes.find((node) => node.id === id);
        assert.ok(n);
        assert.equal(n.type, "image");
        return n;
      });
      return { project, nodes };
    },
    async remove() {
      await page.unroute(candidatePath, candidate);
      await page.unroute(batchPath, submit);
      await page.unroute(checkPath, precheck);
      await page.unroute(quotePath, quote);
    },
  };
}

function linkedInputs(project: Project, output: CanvasNode): CanvasNode[] {
  return project.document.edges
    .filter((edge) => edge.target === output.id)
    .map((edge) => {
      const input = project.document.nodes.find((n) => n.id === edge.source);
      assert.ok(input);
      return input;
    });
}

function expectReferenceQuote(quotes: QuoteItem[][], node: CanvasNode, refs: string[]) {
  assert.ok(
    quotes
      .flat()
      .some(
        (item) =>
          item.model === node.params.model &&
          item.kind === node.type &&
          item.count === 1 &&
          item.refs?.length === refs.length &&
          item.refs.every((id, i) => id === refs[i]) &&
          Object.entries(item.params).every(
            ([key, value]) =>
              (node.extra_params?.[key] ?? node.params[key as keyof CanvasNode["params"]]) === value,
          ),
      ),
    "no displayed quote matches the submitted model, its saved parameters and private references",
  );
}

async function openMarketing(page: Page, source: CanvasNode, name: string) {
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+1");
  await page.locator('.react-flow__node[data-id="' + source.id + '"]').click({
    position: { x: 20, y: 20 },
  });
  const toolbar = page.getByRole("toolbar", { name: "节点操作", exact: true });
  await toolbar.getByRole("button", { name: "营销", exact: true }).click();
  await toolbar.getByRole("button", { name, exact: true }).click();
  const panel = page.getByRole("dialog", { name, exact: true });
  await expect(panel).toBeVisible();
  const preview = panel.locator(".wb-commerce-source img, .wb-poster-source");
  await expect.poll(() => preview.evaluate((image: HTMLImageElement) =>
    image.complete && image.naturalWidth > 0 && image.getBoundingClientRect().height > 100,
  )).toBe(true);
  return panel;
}

const button = (panel: Locator, name: string) => panel.getByRole("button", { name, exact: true });
type MarketingCapture = Awaited<ReturnType<typeof captureMarketingRequests>>;

async function verifyMainImage(page: Page, source: CanvasNode, capture: MarketingCapture) {
  const start = capture.quotes.length;
  const panel = await openMarketing(page, source, "电商主图");
  await expect(button(panel, "默认")).toHaveAttribute("aria-pressed", "true");
  await button(panel, "侧视").click();
  await expect(button(panel, "侧视")).toHaveAttribute("aria-pressed", "true");
  await button(panel, "尺寸").click();
  await expect(button(panel, "1:1")).toHaveAttribute("aria-pressed", "true");
  await button(panel, "3:4").click();
  await button(panel, "清晰度").click();
  await expect(button(panel, "高清 2K")).toHaveAttribute("aria-pressed", "true");
  await button(panel, "高清 2K").click();
  await expect(panel.getByText("✦ 2.5", { exact: true })).toBeVisible();
  const {
    project,
    nodes: [main],
  } = await capture.submitImages(button(panel, "生成商品主图"), 1);
  assert.match(main.prompt, /侧视/);
  assert.deepEqual(main.output_size, { width: 1728, height: 2304 });
  assert.deepEqual([main.params.ratio, main.params.resolution], ["3:4", "2K"]);
  assert.deepEqual(
    linkedInputs(project, main).map((n) => n.id),
    [source.id],
  );
  expectReferenceQuote(capture.quotes.slice(start), main, [source.media_id!]);
}

async function verifyProductSet(page: Page, source: CanvasNode, capture: MarketingCapture) {
  const start = capture.quotes.length;
  const panel = await openMarketing(page, source, "商品套图");
  const submit = button(panel, "生成商品套图");
  const templates = ["白底图", "细节特写"];
  await button(panel, "套图模板").click();
  await expect(panel.getByRole("checkbox", { name: "白底图", exact: true })).toBeChecked();
  for (const option of await panel.getByRole("checkbox").all()) {
    if (await option.isChecked()) await option.uncheck();
  }
  for (const name of templates) await panel.getByRole("checkbox", { name, exact: true }).check();
  await button(panel, "套图模板").click();
  await expect(submit).toBeDisabled();
  const platform = panel.getByLabel("电商平台");
  const language = panel.getByLabel("套图语言");
  const platformLabel = "亚马逊",
    languageLabel = "英语";
  await platform.selectOption(platformLabel);
  await language.selectOption(languageLabel);
  const goal = "展示薄荷色水杯的防滑杯底与哑光釉面";
  await panel.getByLabel("商品描述").fill(goal);
  await expect(panel.getByText("✦ 5", { exact: true })).toBeVisible();
  const { project, nodes } = await capture.submitImages(submit, 2);
  assert.equal(new Set(nodes.map((n) => n.prompt)).size, 2);
  for (const name of templates) {
    const node = nodes.find((n) => n.title.includes(name));
    assert.ok(node, name + " has an individually named output");
    assert.ok(node.prompt.includes(name) && node.prompt.includes(goal));
    assert.ok(node.prompt.includes(platformLabel) && node.prompt.includes(languageLabel));
    assert.deepEqual(
      linkedInputs(project, node).map((n) => n.id),
      [source.id],
    );
    expectReferenceQuote(capture.quotes.slice(start), node, [source.media_id!]);
  }
}

async function uploadReplacementReference(page: Page, label: string, name: string, width: number, height: number, color: string) {
  const buffer = await sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
  const uploading = page.waitForResponse(r =>
    new URL(r.url()).pathname === "/api/assets" && r.request().method() === "POST");
  await page.getByLabel(label, { exact: true }).setInputFiles({ name, mimeType: "image/png", buffer });
  const response = await uploading;
  assert.ok(response.ok(), await response.text());
  const { id } = await response.json();
  assert.equal(typeof id, "string");
  return id as string;
}

async function verifyReplacement(page: Page, source: CanvasNode, capture: MarketingCapture) {
  const start = capture.quotes.length;
  const panel = await openMarketing(page, source, "商品替换");
  const submit = button(panel, "生成商品替换图");
  const quality = panel.getByRole("combobox", { name: "替换图清晰度" });
  await expect(quality).toHaveValue("2K");
  await expect(quality.getByRole("option")).toHaveText(["高清（2K）", "超清（4K）"]);
  await expect(submit).toBeDisabled();
  await expect(button(panel, "仅创建节点")).toBeDisabled();
  const scenePreview = panel.getByRole("img", { name: "场景原图", exact: true });
  const scenePath = () => scenePreview.evaluate((img: HTMLImageElement) => new URL(img.src).pathname);
  await expect.poll(scenePath).toBe("/media/" + source.media_id);
  await button(panel, "添加商品图").click();
  const gallery = page.getByRole("group", { name: "私有图片素材" });
  await expect(gallery).toBeAttached();
  await expect(gallery.locator('img[src^="/media/' + source.media_id + '"]')).toHaveCount(0);
  const product = await uploadReplacementReference(page, "上传商品参考图", "替换测试商品.png", 112, 96, "#d78451");
  assert.notEqual(product, source.media_id);
  await expect(panel.getByRole("status")).toHaveText("✦ 2.5");
  const twoKQuote = (scene: string) => capture.quotes.slice(start).flat().some(item =>
    item.kind === "image" && item.params?.resolution === "2K" &&
    item.refs?.length === 2 && item.refs[0] === scene && item.refs[1] === product);
  await expect.poll(() => twoKQuote(source.media_id!)).toBe(true);

  await button(panel, "更换场景原图").click();
  await expect(gallery).toBeAttached();
  await expect(gallery.locator('img[src^="/media/' + product + '"]')).toHaveCount(0);
  const scene = await uploadReplacementReference(page, "上传场景原图", "暖色竖版场景.png", 160, 240, "#327557");
  assert.equal(new Set([scene, product, source.media_id]).size, 3);
  await expect.poll(scenePath).toBe("/media/" + scene);
  await expect.poll(() => twoKQuote(scene)).toBe(true);
  const note = "保留场景左侧的文字，并让瓶身投影与窗光一致。";
  await panel.getByRole("textbox", { name: "补充要求" }).fill(note);
  await quality.selectOption("4K");
  await expect(panel.getByRole("status")).toHaveText("✦ 4.75");
  const { project, nodes: [output] } = await capture.submitImages(submit, 1);
  const refs = linkedInputs(project, output);
  assert.deepEqual(refs.map(n => n.media_id), [scene, product]);
  assert.ok(refs.every(n => n.use_media && n.id !== source.id));
  assert.ok(output.prompt.includes(note));
  assert.equal(output.params.resolution, "4K");
  assert.equal(output.extra_params?.resolution, "4K");
  assert.equal(Object.hasOwn(output, "output_size"), false);
  expectReferenceQuote(capture.quotes.slice(start).map(batch => batch.filter(item =>
    item.params?.resolution === "4K")), output, [scene, product]);
  return { product, model: output.params.model };
}

async function verifyUnavailableReplacement4K(page: Page, source: CanvasNode, model: string) {
  const studio: Studio = await page.evaluate(async () => {
    const response = await fetch("/api/state" + location.search);
    if (!response.ok) throw new Error("无法读取测试工作区");
    return response.json();
  });
  // A single priced model accepts two references and can return only 1K or 2K.
  const form = studio.model_forms[model];
  assert.ok(form?.fields.resolution?.enum?.includes("4K"));
  const limited = {
    ...form, fields: { ...form.fields,
      resolution: { ...form.fields.resolution, enum: ["1K", "2K"], default: "1K" },
      ...(form.fields.size && { size: { ...form.fields.size, enum: ["1024x1024", "2048x2048"], default: "1024x1024" } }),
    },
  };
  const editor = await page.context().newPage();
  const imageQuotes: QuoteItem[] = [];
  let submissions = 0;
  try {
    await editor.route("**/api/state*", route => route.fulfill({ json: {
      ...studio, images: { ...studio.images, default_model: model, models: { [model]: studio.images.models[model] } },
      model_forms: { ...studio.model_forms, [model]: limited },
    } }));
    await editor.route("**/api/quotes/batch*", route => {
      const { items }: { items: QuoteItem[] } = route.request().postDataJSON();
      imageQuotes.push(...items.filter(item => item.kind === "image" && item.refs?.length === 2));
      return route.fulfill({ json: {
        price_revision: studio.pricing.revision,
        items: items.map(() => ({ allowed: true, priced: true, exact_credits: "2.5", route_revision: "image-route", price_revision_id: "image-price" })),
      } });
    });
    await editor.route(url => /\/(batch-precheck|batch-runs|candidates)$/.test(url.pathname), route => {
      submissions++;
      return route.fulfill({ json: {} });
    });
    await editor.setViewportSize({ width: 1494, height: 900 });
    await editor.goto(page.url());
    const panel = await openMarketing(editor, source, "商品替换");
    await button(panel, "添加商品图").click();
    const product = await uploadReplacementReference(editor, "上传商品参考图", "2K线路测试商品.png", 96, 96, "#e5bd91");
    const quality = panel.getByRole("combobox", { name: "替换图清晰度" });
    const pay = button(panel, "生成商品替换图");
    await expect(quality).toHaveValue("2K");
    await expect(pay).toBeEnabled();
    assert.ok(imageQuotes.some(item => item.model === model && item.params.resolution === "2K" &&
      item.refs[0] === source.media_id && item.refs[1] === product));
    await quality.selectOption("4K");
    await expect(quality).toHaveValue("4K");
    await expect(panel.getByRole("status")).toContainText("不支持超清（4K）");
    await expect(pay).toBeDisabled();
    await expect(button(panel, "仅创建节点")).toBeDisabled();
    await quality.selectOption("2K");
    await expect(pay).toBeEnabled();
    await expect(button(panel, "仅创建节点")).toBeEnabled();
    await button(panel, "取消").click();
    await expect(panel).toHaveCount(0);
    assert.equal(submissions, 0);
  } finally {
    await editor.close();
  }
}

async function verifyPoster(
  page: Page,
  source: CanvasNode,
  capture: MarketingCapture,
  read: () => Project,
) {
  const start = capture.quotes.length;
  const panel = await openMarketing(page, source, "动态海报");
  const model = panel.getByLabel("选择模型", { exact: true });
  const catalog = await page.evaluate(async () => {
    const query = new URL(location.href).searchParams;
    const url = new URL("/api/state", location.origin);
    if (query.has("workspace")) url.searchParams.set("workspace", query.get("workspace")!);
    const response = await fetch(url);
    if (!response.ok) throw new Error("无法读取测试工作区的模型");
    const studio: Studio = await response.json();
    return Object.keys(studio.video_models).map((id) => {
      const form = studio.model_forms[id];
      const refs = form?.references;
      const permitted =
        (studio.model_access ?? studio.model_policy.enabled)[id] &&
        form?.canvas &&
        (studio.model_catalog[id]?.provider !== "flow" || studio.flow?.configured);
      return {
        id,
        usable: !!(
          permitted &&
          refs &&
          refs.min <= 1 &&
          (refs.counts?.image ?? refs.max) >= 1 &&
          refs.max >= 1
        ),
        quality: form?.fields.quality?.enum?.map(Number) ?? [],
        ratios: (form?.fields.ratio?.enum ?? studio.ratios).map(String),
        published: studio.pricing.published?.some(
          (item) => item.model === id && item.price.kind === "video",
        ),
      };
    });
  });
  const visibleIds = await model
    .locator("option")
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
  assert.ok(
    visibleIds.every((id) => catalog.find((item) => item.id === id)?.usable),
    "every poster model must accept one source image",
  );
  const selected = catalog.find((item) => item.published && item.usable && item.quality.length >= 2);
  assert.ok(
    selected,
    "a published image-to-video model must expose a selectable resolution for this fixture",
  );
  await model.selectOption(selected.id);
  const resolution = panel.getByLabel("分辨率", { exact: true });
  const qualities = await resolution
    .locator("option")
    .evaluateAll((options) => options.map((option) => Number((option as HTMLOptionElement).value)));
  assert.deepEqual(qualities, selected.quality);
  const high = Math.max(...selected.quality);
  await resolution.selectOption(String(high));
  const motion = "保持杯身文字清晰，让杯口的蒸汽慢慢向右飘动";
  await panel.getByLabel("描述动态海报效果").fill(motion);
  await expect(panel.getByRole("status")).toHaveText("✦ 3.75");
  const sourceImage = panel.getByRole("img", { name: "动态海报原图" });
  const origin = await sourceImage.evaluate((element) => {
    const image = element as HTMLImageElement;
    return {
      width: image.naturalWidth,
      height: image.naturalHeight,
      path: new URL(image.src).pathname,
    };
  });
  assert.equal(origin.path, "/media/" + source.media_id);
  assert.ok(origin.width && origin.height);
  const aspect = origin.width / origin.height;
  const closest = selected.ratios
    .filter((ratio) => /^\d+:\d+$/.test(ratio))
    .map((ratio) => {
      const [width, height] = ratio.split(":").map(Number);
      return { ratio, distance: Math.abs(Math.log(width / height / aspect)) };
    })
    .sort((a, b) => a.distance - b.distance)[0];
  assert.ok(closest);
  const before = capture.candidates.length;
  await button(panel, "生成动态海报").click();
  await expect.poll(() => capture.candidates.length).toBe(before + 1);
  const { nodeId, body, project } = capture.candidates[before];
  const video = project.document.nodes.find((n) => n.id === nodeId);
  assert.ok(video && video.type === "video" && video.prompt.includes(motion));
  assert.equal(video.animated_poster, true);
  assert.equal(video.poster_ratio, aspect);
  assert.equal(video.params.model, selected.id);
  assert.equal(video.params.quality, high);
  assert.equal(video.params.ratio, closest.ratio);
  assert.deepEqual(
    linkedInputs(project, video).map((n) => n.id),
    [source.id],
  );
  const offer = capture.offer("video");
  assert.deepEqual(
    [
      body.count,
      body.expected_revision,
      body.price_revision,
      body.route_revision,
      body.price_revision_id,
      body.max_charge,
      body.expected_refs,
    ],
    [
      1,
      project.revision,
      capture.priceRevision,
      offer.route_revision,
      offer.price_revision_id,
      offer.exact_credits,
      [source.media_id],
    ],
  );
  expectReferenceQuote(capture.quotes.slice(start), video, [source.media_id!]);

  capture.suspendVideoQuotes();
  const unavailable = await openMarketing(page, source, "动态海报");
  await unavailable.getByLabel("选择模型", { exact: true }).selectOption(selected.id);
  await expect(unavailable.getByRole("status")).toHaveText("海报测试线路暂无报价");
  await expect(button(unavailable, "生成动态海报")).toBeDisabled();
  const draftEffect = "仅保留晨雾淡入的创意";
  await unavailable.getByLabel("描述动态海报效果").fill(draftEffect);
  await button(unavailable, "仅创建节点").click();
  await expect
    .poll(() => read().document.nodes.some((n) => n.type === "video" && n.prompt.includes(draftEffect)))
    .toBe(true);
  assert.equal(capture.candidates.length, before + 1);
  return selected.id;
}

export async function verifyMarketingTools(page: Page, source: CanvasNode, read: () => Project) {
  assert.ok(source.media_id);
  const original = read().document.nodes.find((node) => node.id === source.id);
  assert.ok(original && original.media_id === source.media_id);
  const capture = await captureMarketingRequests(page, read);
  try {
    await verifyMainImage(page, source, capture);
    await verifyProductSet(page, source, capture);
    const replacement = await verifyReplacement(page, source, capture);
    await verifyUnavailableReplacement4K(page, source, replacement.model);
    const model = await verifyPoster(page, source, capture, read);
    await verifyPosterInput(page, source.media_id, replacement.product, model, openMarketing);
    assert.deepEqual(
      read().document.nodes.find((node) => node.id === source.id),
      original,
    );
    console.log(
      "PASS marketing image geometry, template pricing, native 4K replacement with ordered private inputs, 2K-only charge blocking, and quoted video posters",
    );
  } finally {
    await capture.remove();
  }
}
