import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import type { Project } from "../../apps/web/canvas-editor/types.js";

const fixture = fileURLToPath(
  new URL("../fixtures/canvas-image-text.png", import.meta.url),
);

export async function verifyImageTextEdit(page: Page, read: () => Project) {
  await page.setViewportSize({ width: 1494, height: 900 });
  const fileChooser = page.waitForEvent("filechooser");
  await page
    .getByRole("complementary", { name: "添加节点" })
    .getByRole("button", { name: "上传素材", exact: true })
    .click();
  await (await fileChooser).setFiles(fixture);
  const original = () =>
    read().document.nodes.find((n) => n.title === "canvas-image-text.png");
  await expect.poll(() => original()?.media_id).toBeTruthy();
  const source = original()!;
  const tools = page.getByRole("toolbar", { name: "节点操作", exact: true });
  await tools.getByRole("button", { name: "营销" }).click();
  await tools.getByRole("button", { name: "编辑文字" }).click();
  const panel = page.getByRole("dialog", { name: "编辑文字", exact: true });
  const chinese = panel.getByRole("textbox", { name: "文字 1", exact: true });
  const english = panel.getByRole("textbox", { name: "文字 2", exact: true });
  await expect(chinese).toHaveValue("春天的故事", { timeout: 45000 });
  await expect(english).toHaveValue("STUDIO 2026");
  const generate = panel.getByRole("button", { name: "生成", exact: true });
  await expect(generate).toBeDisabled();
  await panel.getByRole("button", { name: "选中文字 2", exact: true }).click();
  await expect(english).toBeFocused();
  await panel.getByRole("button", { name: "删除文字 2", exact: true }).click();
  await expect(english).toHaveValue("");
  await expect(generate).toBeEnabled();
  await panel.getByRole("button", { name: "重置文字 2", exact: true }).click();
  await expect(english).toHaveValue("STUDIO 2026");
  await expect(generate).toBeDisabled();
  await chinese.fill("冬天的故事");
  await english.focus();
  await panel.getByRole("button", { name: "删除文字 2", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 740 });
  const bounds = await generate.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390);
  const next = page.waitForRequest(
    (r) =>
      r.method() === "POST" &&
      new URL(r.url()).pathname.endsWith("/candidates"),
  );
  await generate.click();
  const submission = await next,
    id = new URL(submission.url()).pathname.split("/").at(-2);
  const graph = read(),
    target = graph.document.nodes.find((n) => n.id === id);
  assert.ok(target);
  assert.ok(
    target.prompt.includes("冬天的故事") &&
      target.prompt.includes("春天的故事") &&
      target.prompt.includes("STUDIO 2026"),
  );
  assert.ok(
    target.prompt.includes("删除") &&
      graph.document.edges.some(
        (e) => e.source === source.id && e.target === id,
      ),
  );
  assert.equal(original()?.media_id, source.media_id);
  assert.deepEqual(submission.postDataJSON().expected_refs, [source.media_id]);
  assert.equal(submission.postDataJSON().expected_revision, graph.revision);
  assert.equal(submission.postDataJSON().max_charge, "1");
  await page.setViewportSize({ width: 1494, height: 900 });
  console.log(
    "PASS private bilingual image text recognition, located edits, reset, deletion, responsive UI and signed referenced generation",
  );
}
