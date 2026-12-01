import assert from "node:assert/strict";
import { expect, type Page } from "@playwright/test";
import { choices, type ModelForm } from "@fumiao/plugin-sdk/model-form";
import { newNode, type CanvasNode, type Project, type Studio } from "../../apps/web/canvas-editor/types.js";

export async function verifyLegacyModelSelection(page: Page, project: Project, asset: string) {
  const path = "/api/canvases/" + project.id;
  const image = newNode("image", 0, 40, 1);
  image.title = "历史图片";
  image.prompt = "测试保留旧画布配置";
  image.params = { ...image.params, model: "", flow_source_job: null, ratio: "21:9", resolution: "2K", image_quality: "high", seed: 77 };
  const ref = { ...newNode("image", 0, 360, 2), title: "私有源图", media_id: asset, use_media: true };
  const video = newNode("video", 460, 40, 1);
  video.title = "历史视频";
  video.prompt = "保留单张参考";
  video.params = { ...video.params, model: "MiniMax H3", h3: null };
  const attached = newNode("video", 460, 360, 2);
  attached.title = "旧首帧引用";
  attached.params = {
    ...attached.params, model: "", h3_refs: [asset],
    h3: { mode: "frames", first_frame: asset, last_frame: null, video_audio: [] },
  };
  const edge = { id: "linked-frame", source: ref.id, target: video.id };
  const before = { ...project, document: {
    ...project.document, nodes: [image, ref, video, attached], edges: [edge],
  } };
  let saved = before;
  const savedNode = (saved: Project, id: string) => saved.document.nodes.find(n => n.id === id)!;
  const initialImage = savedNode(before, image.id).params;
  const initialVideo = savedNode(before, video.id).params;

  const muse = "muse-image", gpt = "gpt-image-2.6-sunburst", museVideo = "muse-video", h3 = "MiniMax H3";
  const imageForm: ModelForm = {
    canvas: true, fields: { ratio: choices(["16:9", "1:1"], "16:9") }, references: { min: 0, max: 9 },
    tiers: [{ tier: "wide", when: { ratio: ["16:9"] } }, { tier: "square", when: { ratio: ["1:1"] } }],
  };
  const otherForm: ModelForm = { ...imageForm, fields: { ...imageForm.fields,
    resolution: choices(["1K", "2K"], "1K"), image_quality: choices(["medium", "high"], "medium"),
  } };
  const tab = await page.context().newPage();
  try {
    // Only this tab sees the synthetic policy and its matching document revisions.
    await tab.route(url => url.pathname === path || url.pathname === path + "/changes", route => route.fulfill({ json: saved }));
    await tab.route(url => url.pathname === path + "/document", async route => {
      const { expected_revision, title, document } = route.request().postDataJSON();
      if (expected_revision !== saved.revision) return route.fulfill({ status: 409, json: { detail: "画布版本不一致" } });
      saved = { ...saved, title, document, revision: saved.revision + 1 };
      await route.fulfill({ json: saved });
    });
    await tab.route("**/api/state", async route => {
      const state = await (await route.fetch()).json() as Studio;
      state.images = { ...state.images, configured: true, enabled: true, default_model: muse, models: { [muse]: "Muse", [gpt]: "备选图片模型" } };
      state.video_models = { [museVideo]: "Muse 视频", [h3]: h3 };
      state.model_catalog = { [muse]: { kind: "image", label: "Muse" }, [gpt]: { kind: "image", label: "备选图片模型" }, [museVideo]: { kind: "video", label: "Muse 视频" }, [h3]: { kind: "video", label: h3 } };
      state.model_forms = { [muse]: imageForm, [gpt]: otherForm, [museVideo]: imageForm, [h3]: { ...imageForm, referenceModes: ["reference", "frames"] } };
      state.model_access = { [muse]: true, [gpt]: true, [museVideo]: true, [h3]: true };
      state.pricing = { ...state.pricing, published: [], items: Object.keys(state.model_forms).flatMap(model => [
        { key: model + "|wide", amount: 3 }, { key: model + "|square", amount: 7 },
      ]) };
      state.credits = { available: 100, reserved: 0 };
      await route.fulfill({ json: state });
    });
    const submissions: { id: string; revision: number; node: CanvasNode }[] = [];
    await tab.route("**/nodes/*/candidates", async route => {
      const id = new URL(route.request().url()).pathname.split("/").at(-2)!;
      assert.equal(route.request().postDataJSON().expected_revision, saved.revision);
      submissions.push({ id, revision: saved.revision, node: savedNode(saved, id) });
      await route.fulfill({ json: {} });
    });
    await tab.setViewportSize({ width: 1494, height: 900 });
    await tab.goto("/canvas/" + project.id + "?workspace=" + project.workspace);
    async function select(id: string) {
      await tab.locator(".canvas-workspace").focus();
      await tab.keyboard.press("Escape");
      await tab.keyboard.press("Shift+1");
      await tab.locator('.react-flow__node[data-id="' + id + '"] .node-content').click({ position: { x: 18, y: 25 } });
    }
    const panel = tab.locator(".node-composer:visible");
    const model = panel.getByRole("button", { name: "选择模型", exact: true });
    const format = panel.getByRole("button", { name: "选择比例和分辨率" });
    const generate = panel.getByRole("button", { name: "生成", exact: true });
    await select(image.id);
    await expect(model).toHaveText("Muse");
    await expect(format).toContainText("16:9");
    await expect(panel.locator(".canvas-credit")).toHaveAccessibleName("3 积分");
    await select(attached.id);
    await expect(model).toHaveText("Muse 视频");
    await select(video.id);
    await expect(model).toHaveText(h3);
    // Save an unrelated edit so an eager selection write would appear in its saved revision.
    const rename = tab.getByLabel("节点名称 " + video.title, { exact: true });
    await rename.fill("改名后的视频");
    await tab.getByLabel("节点名称 改名后的视频", { exact: true }).blur();
    await expect.poll(() => savedNode(saved, video.id).title).toBe("改名后的视频");
    const viewed = saved;
    assert.deepEqual(savedNode(viewed, image.id).params, initialImage, "选中旧图片、切换节点后仍须保留原参数");
    assert.deepEqual(savedNode(viewed, video.id).params, initialVideo, "查看 H3 应保留原视频参数");
    assert.deepEqual(savedNode(viewed, attached.id).params, attached.params, "查看旧模型节点应保留其内嵌参考图");
    assert.deepEqual(viewed.document.edges, before.document.edges);
    assert.equal(submissions.length, 0);

    await generate.click();
    await expect.poll(() => submissions.length).toBe(1);
    assert.equal(submissions[0].id, video.id);
    assert.equal(submissions[0].node.params.h3?.mode, "frames");
    assert.equal(submissions[0].node.params.h3?.first_frame, asset);
    await select(image.id);
    await generate.click();
    await expect.poll(() => submissions.length).toBe(2);
    assert.equal(submissions[1].id, image.id);
    assert.deepEqual(submissions[1].node.params, { ...initialImage, model: muse, ratio: "16:9" });
    await model.click();
    await panel.getByRole("option", { name: "备选图片模型", exact: true }).click();
    await expect.poll(() => savedNode(saved, image.id).params.model).toBe(gpt);
    await format.click();
    await panel.getByRole("button", { name: "1:1", exact: true }).click();
    await expect(panel.locator(".canvas-credit")).toHaveAccessibleName("7 积分");
    await expect.poll(() => savedNode(saved, image.id).params.ratio).toBe("1:1");
    assert.deepEqual(savedNode(saved, image.id).params, { ...initialImage, model: gpt, ratio: "1:1" });
    await select(attached.id);
    await model.click();
    await panel.getByRole("option", { name: "Muse 视频", exact: true }).click();
    await expect.poll(() => savedNode(saved, attached.id).params.model).toBe(museVideo);
    const migrated = savedNode(saved, attached.id);
    assert.deepEqual(migrated.params.h3_refs, []);
    assert.equal(migrated.params.h3?.first_frame, null);
    assert.deepEqual(saved.document.edges.filter(e => e.target === attached.id).map(e => e.source), [ref.id]);
    console.log("PASS legacy canvas model selection preserves historical parameters, shows effective pricing, and saves explicit generation and configuration");
  } finally {
    await tab.close();
  }
}
