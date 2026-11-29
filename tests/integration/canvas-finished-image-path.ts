import assert from "node:assert/strict";
import { expect, type Page } from "@playwright/test";
import type {
  CanvasNode,
  Project,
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
  await page.getByRole("button",{name:"资产管理",exact:true}).click();
  const manager=page.getByRole("complementary",{name:"资产管理"});
  const asset=manager.getByRole("button",{name:source.title,exact:true});
  await asset.hover();
  await expect(page.locator(".wb-asset-peek img")).toHaveJSProperty("naturalWidth",420);
  await asset.click();
  await expect(page.locator(".wb-asset-peek")).toHaveCount(0);
  await manager.getByRole("button",{name:"关闭资产管理"}).click();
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
  const more=toolbar.getByRole("button",{name:"更多工具",exact:true});
  await more.click();
  await expect(toolbar.locator(".wb-finished-menu button")).toHaveText(["消除笔","裁剪与旋转","标注","宫格切分","多图融合","智能多尺寸","智能打光","图片调色","人像质感","表情调节"]);
  await more.click();
  await toolbar.getByRole("button", { name: "智能改图", exact: true }).click();
  const smart = page.getByRole("dialog", { name: "智能改图", exact: true });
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
    .click({ button:"right", position: { x: 23, y: 20 } });
  await page.locator(".wb-context-media summary").click();
  await page
    .getByRole("button", { name: "应用重绘结果", exact: true })
    .click();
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
}
