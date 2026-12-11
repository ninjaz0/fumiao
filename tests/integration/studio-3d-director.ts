import assert from "node:assert/strict";
import { expect, type Page } from "@playwright/test";
import type { Project } from "../../apps/web/canvas-editor/types.js";
import { sampleStage } from "../../apps/web/canvas-editor/workbench/stage-animation.js";

const prompt = "让男性角色沿折线走位，镜头跟拍四秒";
const explanation = "主角向右转弯，镜头跟随";

export function directorFixtureReply(body: { messages?: { role: string; content: string }[] }) {
  const input = body.messages?.at(-1)?.content;
  if (!input?.endsWith(prompt) || !body.messages?.[0]?.content.includes("director-plan")) return;
  const context = input.match(/<director_stage>\n(.*?)\n<\/director_stage>/)?.[1];
  if (!context) return;
  const stage = JSON.parse(context) as { objects: { id: string; name: string }[] };
  const actor = stage.objects.find(({ name }) => name === "男性 · 标准" || name === "演员");
  if (!actor) return;
  const plan = {
    duration: actor.name === "演员" ? 15 : 4,
    objects: [{ id: actor.id, yaw: 90, pose: "walking", route: [
      { time: 0, position: [0, 0, 0] },
      { time: 2, position: [2, 0, 0], yaw: 0 },
      { time: 4, position: [2, 0, 2], yaw: 0, pose: "standing" },
    ] }],
    camera: [
      { time: 0, eye: [0, 1.8, 6], target: [0, 1, 0], lens: 35 },
      { time: 4, eye: [2, 1.8, 5], target: [2, 1, 2], lens: 50 },
    ],
  };
  const content = explanation + "\n\n```director-plan\n" + JSON.stringify(plan) + "\n```";
  return [
    "data: " + JSON.stringify({ choices: [{ delta: { content } }] }),
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"total_tokens":20}}',
    "data: [DONE]",
    "",
  ].join("\n\n");
}

export async function verify3DDirector(page: Page, readCanvas: () => Promise<Project>) {
  const director = page.getByRole("dialog", { name: "3D 导演台", exact: true });
  const save = director.getByRole("button", { name: "保存场景" });
  const ask = director.getByRole("button", { name: "描述场景、角色走位和运镜" });
  const agent = director.getByRole("complementary", { name: "AI 创作助手" });
  const male = director.getByRole("button", { name: "男性 · 标准", exact: true });
  const workbench = async () => (await readCanvas()).document.nodes.find((node) => node.workbench?.kind === "director")?.workbench;
  await page.getByRole("button", { name: "3D 导演台", exact: true }).click();
  await page.getByRole("button", { name: "进入导演台" }).click();
  await director.getByRole("button", { name: "知道了" }).click();
  await male.click();
  await ask.click();
  await agent.getByRole("textbox", { name: "发送消息" }).fill(prompt);
  await agent.getByRole("button", { name: "发送", exact: true }).click();
  await expect(agent.getByText(explanation, { exact: true })).toBeVisible({ timeout: 20_000 });
  const apply = agent.getByRole("button", { name: "应用到动态预演" });
  await expect(apply).toBeEnabled();
  assert.equal((await workbench())?.rehearsal, undefined);

  // A proposal from an earlier scene cannot overwrite a newer layout.
  const closeAgent = agent.getByRole("button", { name: "收起 AI 创作助手" });
  await closeAgent.click();
  await director.getByRole("button", { name: "女性 · 标准", exact: true }).click();
  await ask.click();
  await apply.click();
  await expect(agent.getByRole("alert")).toContainText("预演场景已修改");
  assert.equal((await workbench())?.rehearsal, undefined);
  await closeAgent.click();
  await director.getByRole("button", { name: "撤销场景操作" }).click();
  await ask.click();
  await apply.click();
  await expect(director.getByRole("tab", { name: "动态预演" })).toHaveAttribute("aria-selected", "true");
  await expect(agent).toBeHidden();
  const key = director.getByRole("button", { name: "男性 · 标准 2 秒关键帧" });
  await expect(key).toBeVisible();
  await key.press("Enter");
  const playhead = director.getByLabel("预演时间");
  await expect(playhead).toHaveValue("2");
  const applied = (await workbench())!;
  assert.equal(applied.scene!.frames, undefined);
  assert.deepEqual(applied.scene!.objects[0].position, [0, 0, 0]);
  assert.deepEqual(sampleStage(applied.rehearsal!, 4).objects[0].position, [2, 0, 2]);
  assert.equal(sampleStage(applied.rehearsal!, 4).lens, 50);

  await director.getByRole("button", { name: "撤销场景操作" }).click();
  await expect(key).toHaveCount(0);
  await director.getByRole("button", { name: "重做场景操作" }).click();
  await expect(key).toBeVisible();
  await save.click();
  await expect(save).toHaveText("已保存");
  await director.getByRole("button", { name: "返回画布" }).click();
  await page.reload();
  await page.getByRole("button", { name: "进入导演台" }).click();
  await expect(key).toBeVisible();

  await director.getByRole("button", { name: "导出视频" }).click();
  await director.getByRole("button", { name: "保存到镜头素材" }).click();
  const take = director.getByRole("button", { name: /发送.*录像到画布/ });
  await expect(take).toBeVisible({ timeout: 30_000 });
  const video = director.locator(".wb-take video");
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.duration)).toBeGreaterThan(3);
  await take.click();
  await expect(director).toHaveCount(0);
  await expect.poll(async () => (await readCanvas()).document.nodes.some((node) => node.type === "video" && node.media_id)).toBe(true);
  console.log("Verified the 3D director Agent scene, stale-plan guard, route playback, undo/redo and recorded take");
}

export async function verifyStandaloneDirector(page: Page) {
  await page.goto("/studio?page=tools&tool=stage");
  await page.getByLabel("起始场景").selectOption("人物运镜示例");
  await page.getByRole("button", { name: "进入编辑器" }).click();
  const director = page.getByRole("dialog", { name: "3D 导演台", exact: true });
  await expect(director).toBeVisible();
  const help = director.getByRole("button", { name: "知道了" });
  if (await help.isVisible()) await help.click();
  await expect(director.getByRole("tab", { name: "动态预演" })).toHaveAttribute("aria-selected", "true");
  const ending = director.getByRole("button", { name: "机位 15 秒关键帧" });
  await expect(ending).toBeVisible();
  await director.getByRole("button", { name: "描述场景、角色走位和运镜" }).click();
  const agent = director.getByRole("complementary", { name: "AI 创作助手" });
  await agent.getByRole("textbox", { name: "发送消息" }).fill(prompt);
  await agent.getByRole("button", { name: "发送", exact: true }).click();
  await agent.getByRole("button", { name: "应用到动态预演" }).click({ timeout: 20_000 });
  const properties = director.getByRole("button", { name: "展开对象与属性面板" });
  if (await properties.isVisible()) await properties.click();
  await director.getByRole("button", { name: "演员", exact: true }).click();
  await director.getByRole("button", { name: "演员 0 秒关键帧" }).press("Enter");
  await expect(director.getByLabel("旋转Y", { exact: true })).toHaveValue("90");
  await expect(director.getByRole("combobox", { name: "姿势", exact: true })).toHaveValue("walking");
  await expect(director.getByRole("button", { name: "演员 2 秒关键帧" })).toBeVisible();
  await expect(ending).toBeVisible();
  await expect(agent).toBeHidden();
  console.log("Verified the standalone 15-second preset and its director Agent on a workspace chat model");
}
