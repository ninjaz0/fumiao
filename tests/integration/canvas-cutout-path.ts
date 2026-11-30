import assert from "node:assert/strict";
import {verifyGuidedImage} from "./canvas-finished-image-path.js";
import { verifyLargeColorGrade } from "./canvas-color-grade-path.js";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { newNode, type Project } from "../../apps/web/canvas-editor/types.js";

export async function verifyCanvasCutout(
  context: BrowserContext,
  page: Page,
  origin: string,
  workspace: number,
) {
  const headers = { Origin: origin, "X-Workspace-Id": String(workspace) };
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 420;
    canvas.height = 320;
    const ctx = canvas.getContext("2d")!;
    const bg = ctx.createLinearGradient(0, 0, 420, 320);
    bg.addColorStop(0, "#eceddf");
    bg.addColorStop(1, "#b4c9bc");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 420, 320);
    ctx.fillStyle = "#81908a";
    ctx.beginPath();
    ctx.ellipse(218, 247, 88, 12, 0, 0, 2 * Math.PI);
    ctx.fill();
    ctx.strokeStyle = "#b44630";
    ctx.lineWidth = 15;
    ctx.beginPath();
    ctx.ellipse(277, 171, 29, 32, 0, 0, 2 * Math.PI);
    ctx.stroke();
    const body = ctx.createLinearGradient(136, 0, 274, 0);
    body.addColorStop(0, "#993c34");
    body.addColorStop(0.3, "#e57c58");
    body.addColorStop(1, "#ae4540");
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.roundRect(135, 119, 140, 125, [6, 6, 30, 30]);
    ctx.fill();
    ctx.fillStyle = "#e6bfb4";
    ctx.beginPath();
    ctx.ellipse(205, 121, 70, 13, 0, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = "#563428";
    ctx.beginPath();
    ctx.ellipse(205, 122, 62, 8, 0, 0, 2 * Math.PI);
    ctx.fill();
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const request = context.request;
  const up = await request.post("/api/assets", {
    headers: {
      ...headers,
      "Content-Type": "image/png",
      "X-File-Name": "cup.png",
    },
    data: Buffer.from(base64, "base64"),
  });
  assert.equal(up.status(), 200);
  const { id: media } = await up.json();
  const title = "图层分离 " + Date.now(),
    p: Project = await (
      await request.post("/api/canvases", { headers, data: { title } })
    ).json();
  const source = {
    ...newNode("image", 400, 160, 1),
    title: "桌上的陶杯",
    media_id: media,
    use_media: true,
  };
  const saved = await request.put("/api/canvases/" + p.id + "/document", {
    headers,
    data: {
      title,
      expected_revision: p.revision,
      document: { schemaVersion: 1, nodes: [source], edges: [] },
    },
  });
  assert.equal(saved.status(), 200);
  await page.goto("/studio");
  await page.locator('nav [data-nav="canvas"]').click();
  await page
    .locator('a[href*="/canvas/' + p.id + '"]')
    .first()
    .click();
  await page
    .locator('.react-flow__node[data-id="' + source.id + '"]')
    .click({ position: { x: 25, y: 25 } });
  await page.getByRole("button", { name: "图层分离", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "图层分离" }),
    mask = edit.getByLabel("主体选区"),
    exportLayers = edit.getByRole("button", { name: "保存主体与背景图层" });
  await expect
    .poll(() => mask.evaluate((el) => (el as HTMLCanvasElement).width))
    .toBe(420);
  const box = await mask.boundingBox();
  assert.ok(box);
  await mask.click({ position: { x: box.width * 0.48, y: box.height * 0.55 } });
  await expect(exportLayers).toBeEnabled({ timeout: 60000 });
  await exportLayers.click();
  const layers = page.getByRole("dialog", { name: "图层编辑", exact: true });
  await expect(layers).toBeVisible({ timeout: 30000 });
  await layers.getByRole("button", { name: "返回画布", exact: true }).click();
  const read = async (): Promise<Project> =>
    (await request.get("/api/canvases/" + p.id, { headers })).json();
  await expect.poll(async () => (await read()).document.nodes.length).toBe(4);
  const { document: graph } = await read();
  const tool = graph.nodes.find((n) => n.workbench?.kind === "layers")!;
  const items = tool.workbench!.items!;
  assert.deepEqual(
    items.map((i) => i.name),
    ["背景", "主体"],
  );
  assert.equal(graph.edges.length, 4);
  const alpha = await page.evaluate(
    async (ids) =>
      Promise.all(
        ids.map(async (id) => {
          const im = new Image();
          im.src = "/media/" + id;
          await im.decode();
          const c = window.document.createElement("canvas");
          c.width = im.width;
          c.height = im.height;
          const ctx = c.getContext("2d")!;
          ctx.drawImage(im, 0, 0);
          return [
            [200, 175],
            [18, 18],
          ].map(([x, y]) => ctx.getImageData(x, y, 1, 1).data[3]);
        }),
      ),
    items.map((i) => i.media),
  );
  assert.ok(
    alpha[1][0] > 200 && alpha[1][1] < 55,
    "主体像素 " + JSON.stringify(alpha),
  );
  assert.ok(alpha[0][0] < 55 && alpha[0][1] > 200);
  console.log(
    "PASS local point segmentation, foreground transparency, complementary background, layer editor and persisted reference graph",
  );
  await verifyGuidedImage(page, origin, workspace, p.id, source);
  await verifyLargeColorGrade(page, origin, workspace);
}
