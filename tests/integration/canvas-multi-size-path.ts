import assert from "node:assert/strict";
import { expect, type Page } from "@playwright/test";
import { canvasConflict } from "@fumiao/web-compat/director.js";
import type {
  CanvasNode,
  Project,
} from "../../apps/web/canvas-editor/types.js";

export async function openSizes(page: Page, source: CanvasNode) {
  await page.locator(".canvas-workspace").focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+1");
  await page
    .locator('.react-flow__node[data-id="' + source.id + '"]')
    .click({ position: { x: 20, y: 20 } });
  const toolbar = page.getByRole("toolbar", { name: "节点操作", exact: true });
  await toolbar.getByRole("button", { name: "更多工具", exact: true }).click();
  await toolbar
    .getByRole("button", { name: "智能多尺寸", exact: true })
    .click();
  return page.getByRole("dialog", { name: "智能多尺寸", exact: true });
}
export async function verifyLocalSizes(
  page: Page,
  source: CanvasNode,
  read: () => Promise<Project>,
) {
  const panel = await openSizes(page, source);
  await expect(panel.getByRole("checkbox")).toHaveCount(8);
  await expect(
    panel.getByRole("button", { name: "生成", exact: true }),
  ).toBeDisabled();
  const form = panel.getByRole("dialog", { name: "新增自定义尺寸" });
  await panel.getByRole("button", { name: "新增自定义尺寸" }).click();
  await form.getByLabel("尺寸名称").fill("双版验收");
  await form.getByLabel("宽度").fill("1200");
  await form.getByLabel("宽度").blur();
  await form.getByLabel("高度").fill("1600");
  await form.getByLabel("高度").blur();
  await form.getByRole("button", { name: "约束比例" }).click();
  await form.getByLabel("宽度").fill("1350");
  await form.getByLabel("宽度").blur();
  await expect(form.getByLabel("高度")).toHaveValue("1800");
  await form.getByRole("button", { name: "保存" }).click();
  await expect(panel.getByRole("checkbox", { name: "双版验收" })).toBeChecked();
  await panel.getByRole("checkbox", { name: "电商主图 1:1" }).check();
  await panel.getByRole("button", { name: /^生成方式与积分/ }).click();
  await panel.getByRole("button", { name: /按原图适配/ }).click();
  await expect(
    panel.getByRole("button", { name: "生成方式与积分 ✦ 0" }),
  ).toBeVisible();
  await panel.getByRole("button", { name: "生成", exact: true }).click();
  const suffixes = [" · 电商主图 1:1", " · 双版验收"];
  await expect
    .poll(
      async () =>
        (await read()).document.nodes.filter(
          (n) => suffixes.some((s) => n.title.endsWith(s)) && n.media_id,
        ).length,
    )
    .toBe(2);
  const doc = (await read()).document;
  for (const [i, s] of suffixes.entries()) {
    const out = doc.nodes.find((n) => n.title.endsWith(s))!;
    assert.ok(
      doc.edges.some((e) => e.source === source.id && e.target === out.id),
    );
    const pixels = await page.evaluate(async (id) => {
      const im = new Image();
      im.src = "/media/" + id;
      await im.decode();
      return [im.naturalWidth, im.naturalHeight];
    }, out.media_id!);
    assert.deepEqual(pixels, i ? [1350, 1800] : [1200, 1200]);
  }
  await page.reload();
  const again = await openSizes(page, source);
  const preset = again.getByRole("checkbox", { name: "双版验收" });
  await expect(preset).not.toBeChecked();
  await preset.hover();
  await again.getByRole("button", { name: "删除 双版验收" }).click();
  await expect(preset).toHaveCount(0);
  await page.keyboard.press("Escape");
  console.log(
    "PASS multi-size exact private PNGs, source edges, proportional custom dimensions and saved presets",
  );
}
export async function verifyQuotedSizes(
  page: Page,
  source: CanvasNode,
  read: () => Project,
) {
  const panel = await openSizes(page, source);
  await panel.getByRole("checkbox", { name: "竖屏视频封面 9:16" }).check();
  await panel.getByRole("checkbox", { name: "电商主图 1:1" }).check();
  await expect(
    panel.getByRole("button", { name: "生成方式与积分 ✦ 5" }),
  ).toBeVisible();
  let savedRevision = 0;
  let checks = 0;
  let submissions = 0;
  let unitPrice = "2.5";
  await page.route("**/batch-precheck", (route) => {
    const requested = route.request().postDataJSON(),
      doc = read();
    checks++;
    savedRevision = doc.revision;
    assert.equal(requested.expected_revision, doc.revision);
    assert.deepEqual(requested.stages, ["image"]);
    const ids = requested.node_ids as string[];
    assert.ok(ids.length === 1 || ids.length === 2);
    const targets = ids.map((id) =>
      doc.document.nodes.find((n) => n.id === id)!,
    );
    assert.deepEqual(
      targets.map((n) => n.output_size),
      [
        { width: 1200, height: 1200 },
        { width: 1080, height: 1920 },
      ].slice(0, ids.length),
    );
    assert.ok(
      targets.every((n) =>
        doc.document.edges.some(
          (e) => e.source === source.id && e.target === n.id,
        ),
      ),
    );
    return route.fulfill({
      json: {
        revision: doc.revision,
        price_revision: 77,
        precheck_token: "size-ticket",
        executable_keys: ids.map((id) => id + ":image"),
        items: targets.map((n) => ({
          node_id: n.id,
          stage: "image",
          model: n.params.model,
          status: "ready",
          exact_credits: unitPrice,
          issues: [],
          route_revision: "sample-route",
          price_revision_id: "sample-price",
        })),
        summary: {
          exact_total_credits: String(Number(unitPrice) * ids.length),
          runnable: ids.length,
          sufficient: true,
          budget_blocked: false,
        },
      },
    });
  });
  await page.route("**/batch-runs", (route) => {
    submissions++;
    return route.fulfill({
      json: {
        submitted: route
          .request()
          .postDataJSON()
          .node_ids.map((node: string) => ({ node })),
        skipped: [],
      },
    });
  });
  const submitted = page.waitForRequest((r) =>
    new URL(r.url()).pathname.endsWith("/batch-runs"),
  );
  await panel.getByRole("button", { name: "生成", exact: true }).click();
  const body = (await submitted).postDataJSON();
  assert.equal(body.expected_total_credits, "5");
  assert.equal(body.precheck_token, "size-ticket");
  assert.equal(body.expected_revision, savedRevision);
  unitPrice = "3";
  const changedPrice = await openSizes(page, source);
  await changedPrice.getByRole("checkbox", { name: "电商主图 1:1" }).check();
  await expect(
    changedPrice.getByRole("button", { name: "生成方式与积分 ✦ 2.5" }),
  ).toBeVisible();
  await changedPrice.getByRole("button", { name: "生成", exact: true }).click();
  const reprice = page.getByRole("dialog", { name: "多尺寸生成" });
  await expect(
    reprice.getByRole("button", { name: /确认冻结 3 积分/ }),
  ).toBeEnabled();
  assert.equal(submissions, 1);
  await reprice.getByRole("button", { name: "取消" }).click();
  const checkedBeforeConflict = checks;
  let pending: CanvasNode[] = [];
  await page.route("**/canvases/*/document*", (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    pending = route.request().postDataJSON().document.nodes;
    return route.fulfill({ status: 409, json: { detail: canvasConflict } });
  });
  const failedSave = await openSizes(page, source);
  await failedSave.getByRole("checkbox", { name: "横屏视频封面 16:9" }).check();
  await expect(
    failedSave.getByRole("button", { name: "生成方式与积分 ✦ 2.5" }),
  ).toBeVisible();
  await failedSave.getByRole("button", { name: "生成", exact: true }).click();
  await expect(page.getByText(/多尺寸节点尚未保存/)).toBeVisible();
  const unsaved = pending.find(
    (n) =>
      n.output_size?.width === 1920 &&
      !read().document.nodes.some((saved) => saved.id === n.id),
  );
  assert.ok(unsaved);
  await expect(
    page.locator('.react-flow__node[data-id="' + unsaved.id + '"]'),
  ).toBeAttached();
  assert.equal(checks, checkedBeforeConflict);
  assert.equal(submissions, 1);
  console.log(
    "PASS per-size signed batch, changed-price review and preserved unsaved nodes without submission on conflict",
  );
}
