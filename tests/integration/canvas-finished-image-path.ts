import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { verifyImageTextEdit } from "./canvas-image-text-path.js";
import { dismissDuringUpload } from "./canvas-dismiss-upload.js";
import { verifyRelight } from "./canvas-relight-path.js";
import { verifyMarketingTools } from "./canvas-marketing-path.js";
import { verifyColorGrade } from "./canvas-color-grade-path.js";
import { verifyFusionBoard, verifyFusionDragConflict, verifyQuotedFusion } from "./canvas-fusion-board-path.js";
import { verifyPortraitTools } from "./canvas-portrait-path.js";
import { verifyLocalSizes, verifyQuotedSizes } from "./canvas-multi-size-path.js";
import { expect, type Page } from "@playwright/test";
import {
  newNode,
  type CanvasNode,
  type Project,
} from "../../apps/web/canvas-editor/types.js";

export async function verifyGuidedImage(
  page: Page,
  origin: string,
  workspace: number,
  projectId: string,
  source: CanvasNode,
) {
  const headers = { Origin: origin, "X-Workspace-Id": String(workspace) };
  const read = async (): Promise<Project> =>
    (await page.request.get("/api/canvases/" + projectId, { headers })).json();
  await page.setViewportSize({ width: 1494, height: 900 });
  await page.goto("/canvas/" + projectId + "?workspace=" + workspace);
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Shift+1");
  const picture = page.locator(
    '.react-flow__node[data-id="' + source.id + '"]',
  );
  await page.getByRole("button", { name: "资产管理", exact: true }).click();
  const manager = page.getByRole("complementary", { name: "资产管理" });
  const asset = manager.getByRole("button", {
    name: source.title,
    exact: true,
  });
  await asset.hover();
  await expect(page.locator(".wb-asset-peek img")).toHaveJSProperty(
    "naturalWidth",
    420,
  );
  await asset.click();
  await expect(page.locator(".wb-asset-peek")).toHaveCount(0);
  // The menu can open before the camera finishes centering the chosen asset.
  const tools = page.getByRole("toolbar", { name: "节点操作", exact: true });
  await tools.getByRole("button", { name: "营销", exact: true }).click();
  await tools.getByRole("button", { name: "电商主图", exact: true }).click();
  const hero = page.getByRole("dialog", { name: "电商主图", exact: true });
  await expect(hero).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(hero).toHaveCount(0);
  const divider = manager.getByRole("separator");
  await divider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(divider).toHaveAttribute("aria-valuenow", "332");
  const drawer = await manager.boundingBox();
  assert.ok(
    drawer && drawer.x === 0 && drawer.y === 0 && drawer.height === 900,
  );
  for (const selector of [".insert-toolbar", ".viewport-dock"]) {
    const bounds = await page.locator(selector).boundingBox();
    assert.ok(bounds && bounds.x >= drawer.x + drawer.width, selector);
  }
  await tools.getByRole("button", { name: "多角度", exact: true }).click();
  const angle = page.getByRole("dialog", { name: "多角度编辑" });
  const yaw = angle.getByRole("slider", { name: "水平" }),
    pitch = angle.getByRole("slider", { name: "垂直" });
  await expect(yaw).toHaveValue("315");
  await expect(pitch).toHaveValue("30");
  const editingBounds = await angle.boundingBox();
  assert.ok(editingBounds && editingBounds.x >= drawer.width);
  await angle.getByRole("button", { name: "重置参数" }).click();
  await expect(yaw).toHaveValue("0");
  await expect(
    angle.getByRole("button", { name: /^(生成|创建生成节点)$/ }),
  ).toBeDisabled();
  await angle.getByRole("button", { name: "左侧", exact: true }).click();
  await expect(yaw).toHaveValue("270");
  await angle.getByRole("button", { name: "上方", exact: true }).click();
  await expect(pitch).toHaveValue("60");
  await angle.getByRole("button", { name: "右下", exact: true }).click();
  await angle.getByRole("button", { name: "向右旋转 5°" }).click();
  await expect(yaw).toHaveValue("50");
  await expect(pitch).toHaveValue("-30");
  await angle.getByRole("button", { name: "远", exact: true }).click();
  await expect(angle.getByRole("slider", { name: "景别缩放" })).toHaveValue(
    "1",
  );
  const sphere = angle.getByRole("img", { name: "多角度编辑的参考图与摄像机" });
  await sphere.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(yaw).toHaveValue("45");
  const sphereBounds = (await sphere.boundingBox())!;
  await page.mouse.move(
    sphereBounds.x + sphereBounds.width / 2,
    sphereBounds.y + sphereBounds.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    sphereBounds.x + sphereBounds.width * 0.62,
    sphereBounds.y + sphereBounds.height * 0.42,
    { steps: 5 },
  );
  await page.mouse.up();
  await expect(yaw).not.toHaveValue("45");
  await page.keyboard.press("Escape");
  await expect(angle).toHaveCount(0);
  await manager.getByRole("button", { name: "关闭资产管理" }).click();
  const toolbar = page.getByRole("toolbar", { name: "节点操作", exact: true });
  const labels = await toolbar
    .locator(".wb-finished-trigger>button")
    .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  assert.deepEqual(labels, [
    "智能改图",
    "全景",
    "扩图",
    "超清",
    "抠图",
    "预设",
    "多角度",
    "图层分离",
    "营销",
    "更多工具",
    "AI 助手",
    "全屏",
    "下载",
  ]);
  const more = toolbar.getByRole("button", { name: "更多工具", exact: true });
  await more.click();
  await expect(toolbar.locator(".wb-finished-menu button")).toHaveText([
    "消除笔",
    "裁剪与旋转",
    "标注",
    "宫格切分",
    "多图融合",
    "智能多尺寸",
    "智能打光",
    "图片调色",
    "人像质感",
    "表情调节",
  ]);
  await verifyColorGrade(page, source, toolbar, read);
  const fusion = await verifyFusionBoard(page, source, read);
  await verifyLocalSizes(page, source, read);
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Shift+1");
  await picture.click({ position: { x: 20, y: 20 } });
  await toolbar.getByRole("button", { name: "超清", exact: true }).click();
  const upscale = page.getByRole("dialog", { name: "超清", exact: true });
  await upscale.getByRole("button", { name: "超清模式" }).click();
  await upscale.getByRole("button", { name: /基础超清/ }).click();
  await expect(upscale.getByText("✦ 0", { exact: true })).toBeVisible();
  await upscale.getByRole("button", { name: "确认", exact: true }).click();
  await expect
    .poll(async () =>
      (await read()).document.nodes.some(
        (n) => n.title.endsWith(" · 超清") && n.media_id,
      ),
    )
    .toBeTruthy();
  const basicGraph = (await read()).document;
  const basicNode = basicGraph.nodes.find((n) => n.title.endsWith(" · 超清"))!;
  assert.ok(
    basicGraph.edges.some(
      (e) => e.source === source.id && e.target === basicNode.id,
    ),
  );
  assert.deepEqual(
    await page.evaluate(async (id) => {
      const im = new Image();
      im.src = "/media/" + id;
      await im.decode();
      return [im.naturalWidth, im.naturalHeight];
    }, basicNode.media_id!),
    [840, 640],
  );
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Shift+1");
  await picture.click({ position: { x: 20, y: 20 } });

  await toolbar.getByRole("button", { name: "全景", exact: true }).click();
  const panorama = page.getByRole("dialog", { name: "全景取景" });
  await expect(
    panorama.getByRole("img", { name: "全景生成参考图" }),
  ).toBeVisible();
  const panoramaModel = panorama.getByLabel("全景模型");
  if (await panoramaModel.count()) await panoramaModel.selectOption("");
  await panorama.getByRole("button", { name: "创建全景节点" }).click();
  await expect
    .poll(async () =>
      (await read()).document.nodes.some(
        (n) => n.panoramic && n.title.endsWith("720°全景图"),
      ),
    )
    .toBeTruthy();
  const savedPanorama = (await read()).document;
  assert.ok(
    savedPanorama.edges.some(
      (e) =>
        e.source === source.id &&
        savedPanorama.nodes.some((n) => n.panoramic && n.id === e.target),
    ),
  );
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+1");
  await picture.click({ position: { x: 20, y: 20 } });
  await toolbar.getByRole("button", { name: "智能改图", exact: true }).click();
  const smart = page.getByRole("dialog", { name: "智能改图", exact: true });
  await expect(smart.getByLabel("描述你想如何调整图片")).toBeVisible();
  if (await smart.getByLabel("编辑模型").count())
    await smart.getByLabel("编辑模型").selectOption("");
  await expect(
    smart.getByRole("button", { name: "标记", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await smart.getByLabel("描述你想如何调整图片").fill("把灯光换成暖色");
  await expect(
    smart.getByRole("button", { name: "创建生成节点" }),
  ).toBeEnabled();
  await smart.getByLabel("涂抹修改区域").click({ position: { x: 48, y: 45 } });
  await smart.getByLabel("撤销笔画").click();
  await expect(smart.getByLabel("重做笔画")).toBeEnabled();
  await smart.getByLabel("重做笔画").click();
  await smart.getByRole("button", { name: "创建生成节点" }).click();
  await expect(smart).toHaveCount(0);
  await expect
    .poll(async () =>
      (await read()).document.nodes.some(
        (n) => n.prompt.includes("标记 1") && n.prompt.includes("暖色"),
      ),
    )
    .toBeTruthy();
  const markedIds = new Set((await read()).document.nodes.map((n) => n.id));
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+1");
  await picture.click({ position: { x: 30, y: 20 } });
  await toolbar.getByRole("button", { name: "扩图", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "扩图", exact: true });
  await expect(panel.getByLabel("扩图倍率")).toBeVisible();
  if (await panel.getByLabel("编辑模型").count())
    await panel.getByLabel("编辑模型").selectOption("");
  await panel.getByRole("button", { name: "1:1", exact: true }).click();
  await panel.getByLabel("扩图倍率").selectOption("2");
  await panel
    .getByLabel("描述希望如何修改选中区域")
    .fill("让咖啡桌的纹理向四周延续");
  await expect(
    panel.getByRole("button", { name: "创建生成节点" }),
  ).toBeEnabled();
  await panel.getByRole("button", { name: "创建生成节点" }).click();
  await expect(panel).toHaveCount(0);
  await expect
    .poll(async () =>
      (await read()).document.nodes.some(
        (n) => n.edit_template && !markedIds.has(n.id),
      ),
    )
    .toBeTruthy();
  const project = await read(),
    graph = project.document;
  const guide = graph.nodes.find(
    (n) => n.edit_template && !markedIds.has(n.id),
  )!;
  const target = graph.nodes.find((n) =>
    graph.edges.some((e) => e.source === guide.id && e.target === n.id),
  )!;
  assert.ok(
    target.prompt.includes("咖啡桌") &&
      guide.media_id &&
      graph.edges.some((e) => e.source === source.id && e.target === guide.id),
  );
  const dims = await page.evaluate(async (id) => {
    const img = new Image();
    img.src = "/media/" + id;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    return [
      img.width,
      img.height,
      g.getImageData(0, 0, 1, 1).data[3],
      g.getImageData(img.width / 2, img.height / 2, 1, 1).data[3],
    ];
  }, guide.media_id);
  assert.deepEqual(dims, [840, 840, 0, 255]);
  const repaint = await page.request.put(
    "/api/canvases/" + projectId + "/document",
    {
      headers,
      data: {
        expected_revision: project.revision,
        title: project.title,
        document: {
          ...graph,
          nodes: graph.nodes.map((n) =>
            n.id === target.id
              ? { ...n, media_id: source.media_id, use_media: true }
              : n,
          ),
        },
      },
    },
  );
  assert.ok(repaint.ok(), await repaint.text());
  await page.reload();
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Shift+1");
  await page
    .locator('.react-flow__node[data-id="' + target.id + '"]')
    .click({ button: "right", position: { x: 23, y: 20 } });
  await page.locator(".wb-context-media summary").click();
  await page.getByRole("button", { name: "应用重绘结果", exact: true }).click();
  await expect
    .poll(async () =>
      (await read()).document.nodes.some(
        (n) => n.title.endsWith(" · 合成") && n.media_id,
      ),
    )
    .toBeTruthy();
  const composite = (await read()).document.nodes.find((n) =>
    n.title.endsWith(" · 合成"),
  )!;
  const preserved = await page.evaluate(
    async ({ before, after }) => {
      const values: number[][] = [];
      let corner = 0;
      for (const id of [before, after]) {
        const img = new Image();
        img.src = "/media/" + id;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        values.push(
          Array.from(ctx.getImageData(c.width / 2, c.height / 2, 1, 1).data),
        );
        corner = ctx.getImageData(0, 0, 1, 1).data[3];
      }
      return [values[0], values[1], corner];
    },
    { before: source.media_id!, after: composite.media_id! },
  );
  assert.deepEqual(preserved[0], preserved[1]);
  assert.equal(preserved[2], 255);
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+1");
  await picture.click({ position: { x: 30, y: 18 } });
  await toolbar.getByRole("button", { name: "AI 助手", exact: true }).click();
  await toolbar
    .getByRole("button", { name: "提示词反推", exact: true })
    .click();
  await expect(
    page
      .locator(".fm-floating-agent")
      .getByRole("textbox", { name: "发送消息" }),
  ).toHaveValue(/分析选中图片[\s\S]*420 × 320[\s\S]*主色/, { timeout: 20000 });
  console.log(
    "PASS original finished-image toolbar, outpaint PNG geometry and alpha, protected-pixel compositing, and contextual assistant draft",
  );
  // Use an isolated browser price and intercept submission so this path never consumes provider credits.
  const routed = await page.context().newPage();
  try {
    let model = "";
    const initial = await read();
    let postedGraph: Project | undefined;
    await routed.route("**/api/state*", async (route) => {
      const response = await route.fetch();
      assert.equal(response.status(), 200, `成品图片测试读取工作区状态失败：HTTP ${response.status()}`);
      const state = await response.json();
      model =
        Object.keys(state.images.models).find(
          (id) => {
            const refs = state.model_forms[id]?.references;
            return refs && refs.max >= 2 && (refs.counts?.image ?? refs.max) >= 2;
          },
        ) ?? "";
      assert.ok(model);
      const poster = Object.keys(state.video_models).find(id => {
        const form = state.model_forms[id];
        return form?.canvas && form.fields.quality?.enum?.length && (form.references.counts?.image ?? form.references.max) >= 1;
      });
      assert.ok(poster);
      state.images.configured = true;
      const form = state.model_forms[model];
      state.model_forms[model] = {
        ...form,
        canvas: true,
        nativeResolution: false,
        fields: {
          ...form.fields,
          resolution: { type: "string", enum: ["1K", "2K", "4K"], default: "1K" },
        },
      };
      state.images.default_model = model;
      state.pricing.revision = 77;
      state.model_access = { ...state.model_access, [model]: true, [poster]: true };
      state.pricing.published = [
        ...(state.pricing.published || []).filter(
          (p: { model: string }) => p.model !== model && p.model !== poster,
        ),
        { model, price: { kind: "image" } },
        { model: poster, price: { kind: "video" } },
      ];
      state.credits = {
        ...state.credits,
        available: 100,
        exact: { ...state.credits.exact, available: "100" },
      };
      await route.fulfill({ response, json: state });
    });
    await routed.route("**/api/quotes/batch*", (route) =>
      route.fulfill({
        json: {
          price_revision: 77,
          items: route
            .request()
            .postDataJSON()
            .items.map((item: { params: { resolution?: string } }) => ({
              allowed: true,
              priced: true,
              exact_credits: item.params.resolution === "2K" ? "2.5" : "1",
              route_revision: "sample-route",
              price_revision_id: "sample-price",
            })),
        },
      }),
    );
    await routed.route("**/nodes/*/candidates*", (route) =>
      route.fulfill({ json: {} }),
    );
    await routed.route("**/canvases/*/document*", async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      const draft = route.request().postDataJSON();
      assert.equal(
        draft.expected_revision,
        postedGraph?.revision ?? initial.revision,
      );
      postedGraph = {
        ...initial,
        title: draft.title,
        document: draft.document,
        revision: draft.expected_revision + 1,
      };
      await route.fulfill({ json: postedGraph });
    });
    await routed.setViewportSize({ width: 1494, height: 900 });
    await routed.goto("/canvas/" + projectId + "?workspace=" + workspace);
    await routed.locator(".canvas-workspace").focus();
    await routed.keyboard.press("Shift+1");
    await routed
      .locator('.react-flow__node[data-id="' + source.id + '"]')
      .click({ position: { x: 20, y: 20 } });
    await routed.getByRole("button", { name: "扩图", exact: true }).click();
    const outpaint = routed.getByRole("dialog", { name: "扩图", exact: true });
    await outpaint.getByLabel("编辑模型").selectOption(model);
    await expect(outpaint.getByText("✦ 1", { exact: true })).toBeVisible();
    await dismissDuringUpload(routed, "扩图", "生成图片");
    assert.equal(postedGraph?.revision ?? initial.revision, initial.revision);
    await routed.getByRole("button", { name: "智能改图", exact: true }).click();
    const editing = routed.getByRole("dialog", {
      name: "智能改图",
      exact: true,
    });
    await editing.getByLabel("编辑模型").selectOption(model);
    await expect(editing.getByText("✦ 1", { exact: true })).toBeVisible();
    await editing.getByLabel("分辨率", { exact: true }).selectOption("2K");
    await editing.getByLabel("描述你想如何调整图片").fill("整幅画面变成傍晚");
    await expect(editing.getByText("✦ 2.5")).toBeVisible();
    const posted = routed.waitForRequest(
      (r) =>
        new URL(r.url()).pathname.endsWith("/candidates") &&
        r.method() === "POST",
      { timeout: 10000 },
    );
    await editing
      .getByRole("button", { name: "生成图片", exact: true })
      .click();
    const req = await posted,
      body = req.postDataJSON();
    assert.ok(postedGraph);
    const doc = postedGraph,
      node = doc.document.nodes.find(
        (n) => n.id === new URL(req.url()).pathname.split("/").at(-2),
      );
    assert.ok(
      node &&
        node.prompt.includes("整幅画面") &&
        doc.document.edges.some(
          (e) => e.source === source.id && e.target === node.id,
        ),
    );
    assert.equal(node.params.resolution, "2K");
    assert.equal(node.extra_params?.resolution, "2K");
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
      [1, doc.revision, 77, "2.5", "sample-route", "sample-price"],
    );
    await routed.locator(".canvas-workspace").focus();
    await routed.keyboard.press("Escape");
    await routed.keyboard.press("Shift+1");
    await routed
      .locator('.react-flow__node[data-id="' + source.id + '"]')
      .click({ position: { x: 20, y: 20 } });
    await routed.getByRole("button", { name: "多角度", exact: true }).click();
    const orbit = routed.getByRole("dialog", { name: "多角度编辑" });
    await orbit.getByRole("button", { name: "右下", exact: true }).click();
    await orbit.getByRole("button", { name: "远", exact: true }).click();
    const job = routed.waitForRequest(
      (r) =>
        new URL(r.url()).pathname.endsWith("/candidates") &&
        r.method() === "POST",
    );
    await orbit.getByRole("button", { name: "生成", exact: true }).click();
    const sent = await job,
      generated = postedGraph!.document.nodes.find(
        (n) => n.id === new URL(sent.url()).pathname.split("/").at(-2),
      );
    assert.ok(
      generated &&
        generated.prompt.includes("右侧 45 度") &&
        generated.prompt.includes("仰拍 30 度") &&
        generated.prompt.includes("远景"),
    );
    assert.ok(
      postedGraph!.document.edges.some(
        (e) => e.source === source.id && e.target === generated.id,
      ),
    );
    assert.equal(sent.postDataJSON().max_charge, "1");
    assert.equal(sent.postDataJSON().expected_revision, postedGraph!.revision);
    await routed.locator(".canvas-workspace").focus();
    await routed.keyboard.press("Escape");
    await routed.keyboard.press("Shift+1");
    await routed
      .locator('.react-flow__node[data-id="' + source.id + '"]')
      .click({ position: { x: 20, y: 20 } });
    await routed.getByRole("button", { name: "全景", exact: true }).click();
    const pano = routed.getByRole("dialog", { name: "全景取景" });
    await expect(
      pano.getByRole("button", { name: "生成全景图", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    const panoJob = routed.waitForRequest(
      (r) =>
        new URL(r.url()).pathname.endsWith("/candidates") &&
        r.method() === "POST",
    );
    await pano
      .getByRole("button", { name: "生成720°全景图", exact: true })
      .click();
    const panoRequest = await panoJob,
      panoNode = postedGraph!.document.nodes.find(
        (n) => n.id === new URL(panoRequest.url()).pathname.split("/").at(-2),
      );
    assert.ok(
      panoNode?.panoramic &&
        panoNode.prompt.includes("equirectangular") &&
        postedGraph!.document.edges.some(
          (e) => e.source === source.id && e.target === panoNode.id,
        ),
    );
    await routed.locator(".canvas-workspace").focus();
    await routed.keyboard.press("Escape");
    await routed.keyboard.press("Shift+1");
    await routed
      .locator('.react-flow__node[data-id="' + source.id + '"]')
      .click({ position: { x: 20, y: 20 } });
    await routed.getByRole("button", { name: "超清", exact: true }).click();
    const upscale = routed.getByRole("dialog", { name: "超清", exact: true });
    await expect(
      upscale.getByRole("button", { name: "超清分辨率 4K" }),
    ).toBeVisible();
    await upscale.getByRole("button", { name: "细节生成程度" }).click();
    const detail = upscale.getByRole("slider", { name: "细节生成程度" });
    await expect(detail).toHaveValue("50");
    await detail.fill("78");
    await upscale.getByRole("button", { name: "细节生成程度" }).click();
    await upscale.getByRole("button", { name: "超清分辨率 4K" }).click();
    await expect(
      upscale.getByRole("button", { name: "8K", exact: true }),
    ).toBeDisabled();
    await upscale.getByRole("button", { name: "2K", exact: true }).click();
    await expect(upscale.getByText("✦ 2.5", { exact: true })).toBeVisible();
    const next = routed.waitForRequest(
      (r) =>
        new URL(r.url()).pathname.endsWith("/candidates") &&
        r.method() === "POST",
    );
    await upscale.getByRole("button", { name: "生成", exact: true }).click();
    const smart = await next;
    const enhanced = postedGraph!.document.nodes.find(
      (n) => n.id === new URL(smart.url()).pathname.split("/").at(-2),
    );
    assert.ok(
      enhanced?.prompt.includes("78/100") &&
        enhanced.params.resolution === "2K" &&
        postedGraph!.document.edges.some(
          (e) => e.source === source.id && e.target === enhanced.id,
        ),
    );
    assert.equal(smart.postDataJSON().max_charge, "2.5");
    assert.equal(smart.postDataJSON().expected_revision, postedGraph!.revision);
    await verifyPortraitTools(routed, source, () => postedGraph!);
    await verifyQuotedFusion(routed, fusion, () => postedGraph!);
    await verifyImageTextEdit(routed, () => postedGraph!);
    await verifyRelight(routed, source, () => postedGraph!);
    await verifyMarketingTools(routed, source, () => postedGraph!);
    await verifyQuotedSizes(routed, source, () => postedGraph!);
    await routed.unroute("**/canvases/*/document*");

    const photo = await sharp({
      create: { width: 6000, height: 4000, channels: 3, background: "#cd801a" },
    }).jpeg().toBuffer();
    const upload = await routed.request.post("/api/assets", {
      headers: { ...headers, "Content-Type": "image/jpeg" },
      data: photo,
    });
    assert.equal(upload.status(), 200);
    const imported = await upload.json();
    assert.deepEqual([imported.w, imported.h], [6000, 4000]);
    const largeSource = { ...newNode("image", 0, 0, 1), media_id: imported.id, use_media: true };
    const created = await routed.request.post("/api/canvases", { headers, data: { title: "大图智能改图" } });
    assert.equal(created.status(), 200);
    const largeProject: Project = await created.json();
    const largePath = "/api/canvases/" + largeProject.id;
    const saved = await routed.request.put(largePath + "/document", {
      headers,
      data: {
        title: largeProject.title,
        expected_revision: largeProject.revision,
        document: { schemaVersion: 1, nodes: [largeSource], edges: [] },
      },
    });
    assert.equal(saved.status(), 200);
    await routed.goto("/canvas/" + largeProject.id + "?workspace=" + workspace);
    await routed.locator(".canvas-workspace").focus();
    await routed.keyboard.press("Shift+1");
    await routed.locator(`[data-id="${largeSource.id}"] img`).first().click({ position: { x: 20, y: 20 } });
    await routed.getByRole("button", { name: "智能改图", exact: true }).click();
    await editing.getByLabel("编辑模型").selectOption(model);
    await editing.getByLabel("描述你想如何调整图片").fill("整幅画面变成清晨");
    await expect(editing.getByText("✦ 1", { exact: true })).toBeVisible();
    const [largeRequest] = await Promise.all([
      routed.waitForRequest(r => r.method() === "POST" && new URL(r.url()).pathname.endsWith("/candidates"), { timeout: 60000 }),
      editing.getByRole("button", { name: "生成图片", exact: true }).click(),
    ]);
    const request = largeRequest.postDataJSON();
    const [referenceId] = request.expected_refs;
    assert.notEqual(referenceId, imported.id, "oversized prompt-only edit must submit a compact reference");
    const reference = await routed.request.get("/media/" + referenceId, {
      headers: { ...headers, Range: "bytes=0-23" },
    });
    assert.equal(reference.status(), 206);
    assert.match(reference.headers()["content-type"], /^image\/png/);
    const png = await reference.body();
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [4096, 2731]);
    const submitted = await routed.request.get(largePath, { headers });
    assert.equal(submitted.status(), 200);
    const submittedGraph: Project = await submitted.json();
    assert.equal(request.expected_revision, submittedGraph.revision);
    const edited = new URL(largeRequest.url()).pathname.split("/").at(-2);
    const referenceNode = submittedGraph.document.nodes.find(n => n.media_id === referenceId);
    assert.ok(referenceNode && !referenceNode.edit_template);
    assert.ok(submittedGraph.document.edges.some(e => e.source === referenceNode.id && e.target === edited));
    assert.equal(submittedGraph.document.nodes.find(n => n.id === largeSource.id)?.media_id, imported.id);
    console.log("PASS prompt-only 6000×4000 smart edit submits a private 4096×2731 reference and keeps the original node");

    console.log(
      "PASS free 2× image upscale, requested detail and exact provider resolution, priced and revision-bound smart generation",
    );
    console.log(
      "PASS flat image converted into a referenced, quoted 720-degree panorama job",
    );
    console.log(
      "PASS multi-angle sphere, pointer and keyboard controls, camera prompts, signed generation and docked asset manager",
    );
    console.log(
      "PASS prompt-only full-image edit, direct one-click generation request and price/revision enforcement",
    );
  } finally {
    await routed.unrouteAll({ behavior: "wait" });
    await routed.close();
  }
  await verifyFusionDragConflict(page, source, origin, workspace);
}

export async function verifyBasicUpscalePixelLimit(page: Page, origin: string, workspace: number) {
  const api = page.request;
  const headers = { Origin: origin, "X-Workspace-Id": String(workspace) };
  const width = 4000, height = 3000;
  const sources = [
    await sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } }).jpeg({ quality: 78 }).toBuffer(),
    await sharp({ create: { width, height, channels: 3, background: "#cd801a" } }).jpeg().toBuffer(),
  ];
  const nodes: CanvasNode[] = [];
  for (const [index, image] of sources.entries()) {
    const upload = await api.post("/api/assets", {
      headers: { ...headers, "Content-Type": "image/jpeg" }, data: image,
    });
    assert.equal(upload.status(), 200, await upload.text());
    const asset = await upload.json();
    assert.deepEqual([asset.w, asset.h], [width, height]);
    nodes.push({
      ...newNode("image", index * 460, 100, index + 1),
      id: "upscale-source-" + index,
      title: "超清测试 " + index,
      media_id: asset.id,
      use_media: true,
    });
  }
  const created = await api.post("/api/canvases", { headers, data: { title: "基础超清尺寸 " + Date.now() } });
  assert.equal(created.status(), 200);
  const project: Project = await created.json();
  const path = "/api/canvases/" + project.id;
  const written = await api.put(path + "/document", { headers, data: {
    title: project.title, expected_revision: project.revision, document: { schemaVersion: 1, nodes, edges: [] },
  } });
  assert.equal(written.status(), 200, await written.text());
  await page.setViewportSize({ width: 1494, height: 900 });
  await page.goto("/studio");
  await page.locator('nav [data-nav="canvas"]').click();
  await page.locator('a[href*="/canvas/' + project.id + '"]').first().click();
  for (const [index, node] of nodes.entries()) {
    await page.locator(".canvas-workspace").focus();
    await page.keyboard.press("Shift+1");
    await page.locator(`[data-id="${node.id}"] img`).first().click({ position: { x: 20, y: 20 } });
    await page.getByRole("toolbar", { name: "节点操作", exact: true }).getByRole("button", { name: "超清", exact: true }).click();
    const upscale = page.getByRole("dialog", { name: "超清", exact: true });
    await upscale.getByRole("button", { name: "超清模式" }).click();
    await upscale.getByRole("button", { name: /基础超清/ }).click();
    const confirm = upscale.getByRole("button", { name: "确认", exact: true });
    await expect(confirm).toBeEnabled();
    const shown = await upscale.locator(".wb-upscale-note").textContent();
    const upload = page.waitForResponse((response) => response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/assets", { timeout: 60000 });
    await confirm.click();
    const finished = await upload;
    assert.equal(finished.status(), 200);
    assert.equal(new URL(finished.url()).searchParams.get("kind"), index === 0 ? "canvas-png" : null);
    assert.equal(shown, "6531 × 4898");
    await expect(upscale).toHaveCount(0);
    let media: string | null | undefined;
    await expect.poll(async () => {
      const saved: Project = await (await api.get(path, { headers })).json();
      const target = saved.document.edges.find((edge) => edge.source === node.id)?.target;
      media = saved.document.nodes.find((candidate) => candidate.id === target)?.media_id;
      return media;
    }).toBeTruthy();
    const bytes = await api.get("/media/" + media, { headers: { ...headers, Range: "bytes=0-23" } });
    assert.equal(bytes.status(), 206);
    const pngHeader = await bytes.body();
    assert.deepEqual([pngHeader.readUInt32BE(16), pngHeader.readUInt32BE(20)], [6531, 4898]);
  }
  console.log("PASS basic upscale saves the same displayed geometry under 32 megapixels for detailed and flat images");
}
