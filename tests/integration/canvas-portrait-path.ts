import assert from "node:assert/strict";
import { expect, type Page } from "@playwright/test";
import type {
  CanvasNode,
  Project,
} from "../../apps/web/canvas-editor/types.js";

export async function verifyPortraitTools(
  page: Page,
  source: CanvasNode,
  read: () => Project,
) {
  for (const tool of ["人像质感", "表情调节"] as const) {
    await page.locator(".canvas-workspace").focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Shift+1");
    await page
      .locator('.react-flow__node[data-id="' + source.id + '"]')
      .click({ position: { x: 20, y: 20 } });
    const toolbar = page.getByRole("toolbar", {
      name: "节点操作",
      exact: true,
    });
    await toolbar
      .getByRole("button", { name: "更多工具", exact: true })
      .click();
    await toolbar.getByRole("button", { name: tool, exact: true }).click();
    const panel = page.getByRole("dialog", { name: tool, exact: true });
    await expect(panel.getByRole("img", { name: "编辑参考图" })).toBeVisible();
    if (tool === "人像质感") {
      await expect(
        panel.getByRole("group", { name: "预设" }).getByRole("button"),
      ).toHaveCount(6);
      await expect(
        panel.getByRole("button", { name: "标准", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await panel.getByRole("button", { name: /电影柔润/ }).click();
      await panel.getByRole("button", { name: "增强", exact: true }).click();
      await expect(
        panel.getByRole("img", { name: /电影柔润.*增强/ }),
      ).toBeVisible();
    } else {
      await expect(
        panel.getByRole("button", { name: /强度 [1-5]$/ }),
      ).toHaveCount(25);
      await expect(
        panel.getByRole("button", { name: "喜 强度 1", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await panel
        .getByRole("button", { name: "悲伤 强度 5", exact: true })
        .click();
      await expect(
        panel.getByRole("button", { name: "喜 强度 1", exact: true }),
      ).toHaveAttribute("aria-pressed", "false");
      await expect(panel.getByRole("img", { name: /悲伤.*5/ })).toBeVisible();
      await panel.getByRole("button", { name: "困惑", exact: true }).click();
      await expect(
        panel.getByRole("button", { name: "困惑 强度 5" }),
      ).toHaveAttribute("aria-pressed", "true");
      await panel.getByRole("button", { name: "悲伤", exact: true }).click();
      await page.setViewportSize({ width: 390, height: 760 });
      const geometry = await panel.locator(".wb-portrait-panel").boundingBox();
      assert.ok(
        geometry && geometry.x >= 0 && geometry.x + geometry.width <= 391,
      );
      await expect(
        panel.getByRole("button", { name: "生成", exact: true }),
      ).toBeInViewport();
      await page.setViewportSize({ width: 1494, height: 900 });
    }
    const size = panel.getByLabel("清晰度");
    await expect(size).toHaveValue("2K");
    await size.selectOption("1K");
    await expect(panel.getByText("✦ 1", { exact: true })).toBeVisible();
    const job = page.waitForRequest(
      (r) =>
        new URL(r.url()).pathname.endsWith("/candidates") &&
        r.method() === "POST",
    );
    await panel.getByRole("button", { name: "生成", exact: true }).click();
    const request = await job;
    const graph = read();
    const target = graph.document.nodes.find(
      (n) => n.id === new URL(request.url()).pathname.split("/").at(-2),
    );
    assert.ok(
      target &&
        graph.document.edges.some(
          (e) => e.source === source.id && e.target === target.id,
        ),
    );
    assert.equal(target.params.resolution, "1K");
    assert.match(
      target.prompt,
      tool === "人像质感" ? /电影柔润.*增强/s : /悲伤.*5\/5/s,
    );
    assert.equal(request.postDataJSON().max_charge, "1");
    assert.equal(request.postDataJSON().expected_revision, graph.revision);
  }
  console.log(
    "PASS portrait texture and expression presets, exclusive intensity, narrow layout and revision-bound referenced jobs",
  );
}
