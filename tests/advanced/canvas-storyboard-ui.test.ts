import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { indexLinkedPromptTexts, newNode, type CanvasEdge, type CanvasNode } from "../../apps/web/canvas-editor/types.js";

const read = (path: string) => readFile(join(process.cwd(), path), "utf8");

test("the storyboard preserves input order, including distinct text ports from the same plugin", () => {
  const shot = { ...newNode("video", 0, 0, 1), id: "shot" };
  const script = { ...newNode("text", 0, 0, 2), id: "script", title: "S01-01 · 剧本提示词", text: "  老旧钨丝灯被黑色电线吊在密室正中  " };
  const blank = { ...newNode("text", 0, 0, 3), id: "blank", text: "   " };
  const image = { ...newNode("image", 0, 0, 4), id: "image" };
  const other = { ...newNode("video", 0, 0, 5), id: "other" };
  const plugin: CanvasNode = {
    ...newNode("plugin", 0, 0, 6), id: "writer", title: "场记",
    extension: {
      definition: {
        plugin: "writer", id: "notes", version: "1.0.0", title: "场记", fields: [], inputs: [],
        outputs: [{ id: "scene", kind: "text", title: "场景" }, { id: "light", kind: "text", title: "光线" }],
      },
      values: {}, result: { scene: "空镜", light: "\u001c晨光\u001f" },
    },
  };
  const nodes = new Map<string, CanvasNode>([shot, script, blank, image, other, plugin].map((node) => [node.id, node]));
  const edges: CanvasEdge[] = [
    { id: "e1", source: "script", target: "shot" },
    { id: "e2", source: "blank", target: "shot" },
    { id: "e3", source: "image", target: "shot" },
    { id: "e4", source: "script", target: "other" },
    { id: "e5", source: "missing", target: "shot" },
    { id: "e6", source: "writer", sourcePort: "light", target: "shot" },
    { id: "e7", source: "writer", sourcePort: "scene", target: "shot" },
  ];
  const byShot = indexLinkedPromptTexts(nodes, edges);
  assert.deepEqual(byShot.get("shot"), [
    { edgeId: "e1", nodeId: "script", title: script.title, text: "老旧钨丝灯被黑色电线吊在密室正中" },
    { edgeId: "e6", nodeId: "writer", title: plugin.title, text: "晨光" },
    { edgeId: "e7", nodeId: "writer", title: plugin.title, text: "空镜" },
  ]);
  assert.deepEqual(byShot.get("other")?.map((entry) => entry.nodeId), ["script"]);
  assert.equal(byShot.has("image"), false);
});

test("storyboard dock shows linked script text, thumbnails, status chips and syncs the canvas selection", async () => {
  const shotList = await read("apps/web/canvas-editor/ShotList.tsx");
  const workspace = await read("apps/web/canvas-editor/CanvasWorkspace.tsx");
  assert.match(shotList, /className="fm-shot-linked"/);
  assert.match(shotList, /aria-label=\{`定位关联文本 \$\{/);
  assert.match(shotList, /<VideoThumb mediaId=\{shot\.media\} \/>/);
  assert.match(shotList, /"fm-shot-status is-" \+ status\.tone/);
  assert.match(shotList, /aria-label="全选镜头"/);
  assert.match(shotList, /aria-current=\{isActive \|\| undefined\}/);
  assert.match(workspace, /<ShotList\s+docked\s+shots=\{shots\}\s+activeId=\{single\?\.id \?\? null\}/);
  assert.match(workspace, /<IconButton\s+icon=\{X\}\s+label="返回纯画布"/);
  assert.doesNotMatch(workspace, /分镜表 · 实时双向同步/);
});

test("composition leads with its primary action and replaces dead AI BGM controls with one hint", async () => {
  const composition = await read("apps/web/canvas-editor/Composition.tsx");
  const heading = composition.indexOf('className="composition-heading"');
  assert.ok(heading > 0 && heading < composition.indexOf('className="composition-mix-box"'));
  assert.doesNotMatch(composition, /<select\b/);
  assert.match(composition, /ariaLabel="背景音乐"/);
  assert.match(composition, /onGenerateBgm && \(bgmModels\.length \? \(/);
  assert.match(composition, /className="composition-bgm-hint"/);
  assert.match(composition, /bgmModels\.length > 1 && \(\s*<OptionSelect\s+ariaLabel="AI 配乐引擎"/);
});

test("director desk exposes per-shot progress, numbered steps and a single next action", async () => {
  const desk = await read("apps/web/canvas-editor/DirectorDesk.tsx");
  assert.match(desk, /className="fm-director-progress"\s+role="img"/);
  assert.match(desk, /<ol className="fm-director-steps" aria-label="本镜进度">/);
  assert.equal(desk.match(/>确认分镜</g)?.length ?? 0, 0, "the detail panel must not reuse 确认分镜 as its panel title");
  assert.match(desk, /stepHead\(1, "确认分镜"/);
  assert.match(desk, /className=\{actionClass\("story"\)\}/);
  assert.match(desk, /className=\{actionClass\("material"\)\}/);
  assert.match(desk, /<OptionSelect\s+ariaLabel="选择画布镜头"/);
  assert.doesNotMatch(desk, /<select\b/);
});

test("canvas AI dock styles the empty-state configure link as a button", async () => {
  const css = await read("apps/web/canvas-editor/canvas-overrides.css");
  assert.match(css, /\.fm-agent-chat-host \.fm-chat-compact a\.fm-chat-primary[\s\S]*?display:\s*inline-flex[\s\S]*?text-decoration:\s*none/);
  assert.match(css, /\.fm-floating-agent-chat:has\(\.fm-chat-empty-unavailable\) \.fm-agent-context-strip\s*\{\s*display:\s*none/);
});
