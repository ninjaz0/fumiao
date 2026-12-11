import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import sharp from "sharp";
import { newNode, type Studio } from "../../apps/web/canvas-editor/types.js";

const harness = spawn(process.execPath, ["--import", "tsx", "tests/integration/smoke-studio-nest.ts", "--serve"], {
  env: process.env, stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
const exited = once(harness, "exit");
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
const evidence = process.env.REFERENCE_PICKER_EVIDENCE;
try {
  const login = await new Promise<RegExpMatchArray>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Studio harness startup timed out\n${output}`)), 180_000);
    const collect = (chunk: Buffer) => {
      output += chunk.toString();
      const match = output.match(/Isolated Studio (http:\/\/[^\s]+)\/studio\nSynthetic login ([^\s]+) \/ ([^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match); }
    };
    harness.stdout.on("data", collect);
    harness.stderr.on("data", collect);
    harness.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Studio harness exited: ${code}\n${output}`)); });
  });
  const [, origin, user, password] = login;
  if (evidence) await mkdir(evidence, { recursive: true });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    baseURL: origin, viewport: { width: 1440, height: 1000 },
    ...(evidence ? { recordVideo: { dir: evidence, size: { width: 1440, height: 1000 } } } : {}),
  });
  const page = await context.newPage();
  try {
    await page.goto("/studio");
    await page.locator('[name="user"]').fill(user);
    await page.locator('[name="pw"]').fill(password);
    await page.locator('.auth-form [type="submit"]').click();
    await expect(page.locator(".shell")).toBeVisible();
    const state = await (await context.request.get("/api/state")).json();
    const bytes = await sharp({ create: { width: 320, height: 240, channels: 3, background: "#79a8cc" } }).png().toBuffer();
    const upload = await context.request.post("/api/assets", {
      headers: { Origin: origin, "X-Workspace-Id": String(state.workspace_id), "Content-Type": "image/png" },
      data: bytes,
    });
    assert.equal(upload.status(), 200, await upload.text());
    const asset = await upload.json();
    await page.reload();
    await expect(page.getByRole("button", { name: "选择模型，当前MiniMax H3" })).toBeVisible();
    await page.getByRole("button", { name: "添加参考内容" }).click();
    await page.getByRole("button", { name: "从资产选择", exact: true }).click();
    const image = page.locator(`.asset-preview[data-key="${asset.id}"]`);
    await expect(image).toHaveAttribute("aria-pressed", "false");
    const count = page.locator(".reference-pick-toolbar [role=status]");
    await expect(count).toHaveText("已添加 0 张图片");
    await image.click();
    await expect(image).toHaveAttribute("aria-pressed", "true");
    await expect(count).toHaveText("已添加 1 张图片");
    await image.click();
    await page.mouse.move(10, 10);
    if (evidence) await page.screenshot({ path: `${evidence}/reference-picker-${process.env.REFERENCE_PICKER_LABEL || "after"}.png` });
    await expect(image).toHaveAttribute("aria-pressed", "false");
    await expect(count).toHaveText("已添加 0 张图片");
    console.log("Reference picker: second click deselects individual image and decrements count to 0: passed");
    await page.getByRole("button", { name: "完成选择", exact: true }).click();
    await page.getByRole("button", { name: "添加参考内容" }).click();
    await expect(page.getByRole("button", { name: /素材包/ })).toHaveCount(0);

    // Reopen a tab saved by the previous release with a mounted reference.
    const pack = { id: "historical-pack", name: "旧场景", revision: 1, media: [asset.id] };
    await page.route("**/api/asset-packs", route => route.fulfill({ json: { packs: [pack] } }));
    await page.evaluate(({ key, pack }) => {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? "{}");
      sessionStorage.setItem(key, JSON.stringify({ ...saved, draft: { ...saved.draft, packs: [pack] } }));
    }, { key: `fm-draft-${state.me.id}-workspace-${state.workspace_id}`, pack });
    await page.reload();
    await expect(page.locator(".reference-deck-count")).toHaveText("1");
    await page.locator('.composer [data-act="reference"]').click();
    await page.getByRole("button", { name: "从资产选择", exact: true }).click();
    await expect(image).toHaveAttribute("aria-pressed", "true");
    await image.click();
    await image.click();
    await expect(image).toHaveAttribute("aria-pressed", "true");
    await expect(count).toHaveText("已添加 1 张图片");
    await page.getByRole("button", { name: "完成选择", exact: true }).click();
    await page.locator('.composer [data-act="reference"]').click();
    await page.getByRole("button", { name: "移除历史参考 旧场景" }).click();
    await expect(page.locator(".reference-deck-count")).toHaveCount(0);
    await page.unroute("**/api/asset-packs");

    const headers = { Origin: origin, "X-Workspace-Id": String(state.workspace_id) };
    const created = await context.request.post("/api/canvases", { headers, data: { title: "生成按钮布局" } });
    assert.equal(created.status(), 200);
    const canvas = await created.json();
    const shot = { ...newNode("video", 100, 100, 1), id: "shot", prompt: "守塔人推开窗。" };
    const put = await context.request.put(`/api/canvases/${canvas.id}/document`, {
      headers, data: { expected_revision: canvas.revision, title: canvas.title,
        document: { schemaVersion: 1, nodes: [shot], edges: [], shots: [shot.id] } },
    });
    assert.equal(put.status(), 200, await put.text());
    // The layout needs the Flow model catalog, but no external provider or paid job.
    await page.route("**/api/state", async route => {
      const response = await route.fetch();
      const state = await response.json() as Studio;
      const items = state.pricing.items.map(item => ({ ...item, amount: item.amount ?? 1 }));
      return route.fulfill({ response, json: {
        ...state, flow: { ...state.flow, configured: true }, pricing: { ...state.pricing, items },
      } });
    });
    const packRequests: string[] = [];
    page.on("request", req => {
      if (new URL(req.url()).pathname === "/api/asset-packs") packRequests.push(req.method());
    });
    await page.goto(`/canvas/${canvas.id}?workspace=${state.workspace_id}`);
    await page.locator('.react-flow__node[data-id="shot"]').click();
    const model = page.getByRole("button", { name: "选择模型", exact: true });
    const send = page.getByRole("button", { name: "生成", exact: true });
    const countButton = page.getByRole("button", { name: "候选数量" });
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
      for (const label of ["MiniMax H3", "Veo 3.1 Quality"]) {
        await model.click();
        await page.getByRole("option", { name: label, exact: true }).click();
        await expect(model).toHaveText(label);
        await expect(page.locator(".save-state")).toHaveText("已保存");
        const [m, s, c] = await Promise.all([model.boundingBox(), send.boundingBox(), page.locator(".canvas-credit").boundingBox()]);
        assert.ok(m && s && c);
        const center = (box: { y: number; height: number }) => box.y + box.height / 2;
        assert.ok(Math.abs(center(m) - center(s)) <= 2 && Math.abs(center(c) - center(s)) <= 2, label + " " + width);
        assert.ok(m.x + m.width <= c.x && c.x + c.width <= s.x && s.x + s.width <= width);
        await expect(page.getByRole("button", { name: /素材包/ })).toHaveCount(0);
        await countButton.click();
        await page.getByRole("button", { name: "2 个候选" }).click();
        await send.click();
        const confirmation = page.getByRole("dialog", { name: "生成两个候选" });
        await expect(confirmation).toBeVisible();
        await confirmation.getByRole("button", { name: "取消" }).click();
        await countButton.click();
        await page.getByRole("button", { name: "1 个候选" }).click();
      }
    }
    await expect(page.locator(".save-state")).toHaveText("已保存");
    const projectPath = `/api/canvases/${canvas.id}`;
    const submitted: string[] = [];
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route("**" + projectPath + "/nodes/shot/candidates", async route => {
      submitted.push(route.request().postDataJSON().uid);
      if (submitted.length === 1) {
        await held;
        await route.fulfill({ status: 503, json: { detail: "候选提交暂时失败" } });
      } else await route.fulfill({ json: { ids: [1, 2], count: 2 } });
    });
    await countButton.click();
    await page.getByRole("button", { name: "2 个候选" }).click();
    await send.click();
    const candidates = page.getByRole("dialog", { name: "生成两个候选" });
    const confirm = candidates.getByRole("button", { name: /确认生成/ });
    await confirm.click();
    try {
      await expect(candidates.getByRole("button", { name: "正在提交…" })).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(candidates).toBeVisible();
      await expect.poll(() => submitted.length).toBe(1);
    } finally { release(); }
    await expect(candidates.getByRole("alert")).toHaveText("候选提交暂时失败");
    await confirm.click();
    await expect(candidates).toBeHidden();
    assert.equal(submitted.length, 2);
    assert.equal(submitted[0], submitted[1]);
    const project = await (await context.request.get(projectPath, { headers })).json();
    const source = { ...newNode("image", -300, 100, 1), id: "source", media_id: asset.id, use_media: true };
    const linked = await context.request.put(projectPath + "/document", { headers, data: {
      expected_revision: project.revision, title: project.title,
      document: { ...project.document, nodes: [...project.document.nodes, source],
        edges: [{ id: "ref", source: source.id, target: shot.id }] },
    } });
    assert.equal(linked.status(), 200, await linked.text());
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await page.locator('.react-flow__node[data-id="shot"]').click();
    for (const label of ["MiniMax H3", "Veo 3.1 Quality"]) {
      await model.click();
      await page.getByRole("option", { name: label, exact: true }).click();
      await page.getByRole("button", { name: /^分镜生成链路/ }).click();
      await page.getByRole("option", { name: "全能参考" }).click();
      const prompt = page.getByRole("textbox", { name: "生成提示词" });
      await prompt.fill(label + " @");
      await expect(page.getByRole("listbox", { name: "引用参考图" }).getByRole("option")).toHaveText(["@图1"]);
      await prompt.press("Enter");
      await prompt.blur();
      await expect(page.locator(".save-state")).toHaveText("已保存");
      await expect.poll(async () => {
        const doc = await (await context.request.get(projectPath, { headers })).json();
        return doc.document.nodes.find((node: { id: string }) => node.id === shot.id).prompt.trim();
      }).toBe(label + " <Picture 1>");
    }
    await page.reload();
    await page.locator('.react-flow__node[data-id="shot"]').click();
    await expect(model).toHaveText("Veo 3.1 Quality");
    await expect(page.getByRole("textbox", { name: "生成提示词" })).toHaveValue(/^Veo 3\.1 Quality <Picture 1>\s*$/);
    assert.deepEqual(packRequests, []);
    console.log("Studio references and Canvas MiniMax/Veo generation controls passed at 1440, 390 and 320px.");
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await context.close();
  }
} finally {
  await browser?.close();
  harness.kill("SIGTERM");
  await exited;
}
