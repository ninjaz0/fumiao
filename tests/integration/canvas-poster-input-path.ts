import assert from "node:assert/strict";
import { expect, type Locator, type Page } from "@playwright/test";
import {
  newNode,
  type CanvasNode,
  type Project,
  type Studio,
} from "../../apps/web/canvas-editor/types.js";

export async function verifyPosterInput(
  page: Page,
  originalMedia: string,
  nextMedia: string,
  model: string,
  openMarketing: (editor: Page, node: CanvasNode, name: string) => Promise<Locator>,
) {
  const url = new URL(page.url());
  const workspace = url.searchParams.get("workspace")!;
  const headers = { Origin: url.origin, "X-Workspace-Id": workspace };
  const api = page.context().request;
  const created = await api.post("/api/canvases", {
    headers,
    data: { title: "海报私有原图快照" },
  });
  assert.ok(created.ok(), await created.text());
  const project: Project = await created.json();
  const path = "/api/canvases/" + project.id;
  const read = async (): Promise<Project> => {
    const res = await api.get(path, { headers });
    assert.ok(res.ok(), await res.text());
    return res.json();
  };
  async function put(base: Project, nodes: CanvasNode[]) {
    const res = await api.put(path + "/document", {
      headers,
      data: {
        expected_revision: base.revision,
        title: base.title,
        document: { ...base.document, nodes },
      },
    });
    assert.ok(res.ok(), await res.text());
  }
  // Older uploads can have a media_id while still following the latest result.
  const source = {
    ...newNode("image", 100, 120, 1),
    media_id: originalMedia,
    title: "历史商品原图",
  };
  const subject: CanvasNode = {
    ...newNode("image", 100, 500, 2),
    media_id: nextMedia,
    use_media: true,
    workbench: { kind: "subject" },
    title: "带描述的商品主体",
    prompt: "始终保留模特的墨绿色围巾。",
  };
  await put(project, [source, subject]);

  // Reuse the model catalogue of the marketing fixture in a tab backed by a real canvas document.
  const studio: Studio = await page.evaluate(async (id) => {
    const res = await fetch("/api/state?workspace=" + encodeURIComponent(id));
    if (!res.ok) throw new Error("无法取得测试工作区");
    return res.json();
  }, workspace);
  const editor = await page.context().newPage();
  const videoRefs: string[][] = [];
  let submissions = 0;
  try {
    // The product draft is deliberately unpriced and its document is validated by the live API.
    await editor.route("**/api/state*", (route) =>
      route.fulfill({
        json: {
          ...studio,
          images: { ...studio.images, models: {}, default_model: "" },
        },
      }),
    );
    await editor.route("**/api/quotes/batch*", (route) => {
      const items: { kind: string; refs: string[] }[] = route.request().postDataJSON().items;
      videoRefs.push(...items.filter((item) => item.kind === "video").map((item) => item.refs));
      return route.fulfill({
        json: {
          price_revision: studio.pricing.revision,
          items: items.map(() => ({
            allowed: false,
            priced: false,
            reason: "海报草稿测试暂无报价",
          })),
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
    const panel = await openMarketing(editor, source, "动态海报");
    await panel.getByLabel("选择模型", { exact: true }).selectOption(model);
    const sourceImage = panel.getByRole("img", { name: "动态海报原图" });
    await expect(sourceImage).toHaveAttribute("src", "/media/" + originalMedia);
    await expect
      .poll(() => sourceImage.evaluate((img: HTMLImageElement) => img.naturalHeight))
      .toBeGreaterThan(0);
    const aspect = await sourceImage.evaluate(
      (img: HTMLImageElement) => img.naturalWidth / img.naturalHeight,
    );
    await panel.getByLabel("描述动态海报效果").fill("保留原图布局，让杯口水汽轻轻飘动。");
    await panel.getByRole("button", { name: "仅创建节点", exact: true }).click();
    await expect
      .poll(async () => (await read()).document.nodes.some((n) => n.animated_poster))
      .toBe(true);
    const draft = (await read()).document.nodes.find((n) => n.animated_poster)!;

    // A gallery image can also appear on a subject card. A file-only reference must not inherit that subject's prompt.
    const replace = await openMarketing(editor, source, "商品替换");
    await replace.getByRole("button", { name: "添加商品参考图" }).click();
    await replace
      .getByRole("group", { name: "私有图片素材" })
      .getByRole("button", { name: subject.title, exact: true })
      .click();
    const note = "替换杯身并保留原图光线。";
    await replace.getByLabel("替换说明").fill(note);
    await replace.getByRole("button", { name: "仅创建节点", exact: true }).click();
    await expect
      .poll(async () => (await read()).document.nodes.some((n) => n.prompt.includes(note)))
      .toBe(true);
    const prepared = await read();
    const product = prepared.document.nodes.find((n) => n.prompt.includes(note))!;
    const refsOf = (p: Project, id: string) =>
      p.document.edges
        .filter((e) => e.target === id)
        .map((e) => p.document.nodes.find((n) => n.id === e.source)!);
    const productInputs = refsOf(prepared, product.id);
    assert.deepEqual(
      productInputs.map((n) => n.media_id),
      [originalMedia, nextMedia],
    );
    assert.ok(productInputs[1].use_media && !productInputs[1].workbench && !productInputs[1].prompt);
    assert.notEqual(productInputs[1].id, subject.id, "product reference inherited a subject prompt");

    await put(
      prepared,
      prepared.document.nodes.map((n) => (n.id === source.id ? { ...n, media_id: nextMedia } : n)),
    );
    await editor.reload();
    await editor.locator(".canvas-workspace").focus();
    await editor.keyboard.press("Shift+1");
    const sourceCard = editor.locator('.react-flow__node[data-id="' + source.id + '"]');
    const changed = sourceCard.getByRole("img", {
      name: source.title,
      exact: true,
    });
    await expect
      .poll(() => changed.evaluate((img: HTMLImageElement) => new URL(img.src).pathname))
      .toBe("/media/" + nextMedia);
    await expect
      .poll(() => changed.evaluate((img: HTMLImageElement) => img.naturalHeight))
      .toBeGreaterThan(0);
    assert.notEqual(
      await changed.evaluate((img: HTMLImageElement) => img.naturalWidth / img.naturalHeight),
      aspect,
    );

    const saved = await read();
    const poster = saved.document.nodes.find((n) => n.id === draft.id)!;
    assert.equal(poster.poster_ratio, aspect);
    const inputs = refsOf(saved, poster.id);
    assert.deepEqual(
      inputs.map((n) => n.media_id),
      [originalMedia],
    );
    assert.ok(inputs[0].use_media && !inputs[0].workbench);
    assert.notEqual(inputs[0].id, source.id);
    assert.ok(saved.document.edges.some((e) => e.source === source.id && e.target === inputs[0].id));
    const before = videoRefs.length;
    await editor
      .locator('.react-flow__node[data-id="' + poster.id + '"]')
      .click({ position: { x: 20, y: 20 } });
    await expect.poll(() => videoRefs.slice(before)).toContainEqual([originalMedia]);
    assert.ok(videoRefs.slice(before).every((refs) => !refs.includes(nextMedia)));
    assert.equal(submissions, 0);
    console.log(
      "PASS reloaded poster draft keeps its private source and ratio after the source changes, and product references omit subject prompts",
    );
  } finally {
    await editor.unrouteAll({ behavior: "wait" });
    await editor.close();
  }
}
