import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { editChatDraft, type DraftMention } from "../../apps/web/canvas-editor/chat/mentions.js";

const read = (path: string) => readFile(join(process.cwd(), path), "utf8");

test("canvas AI dock styles the empty-state configure link as a button", async () => {
  const css = await read("apps/web/canvas-editor/canvas-overrides.css");
  assert.match(css, /\.fm-agent-chat-host \.fm-chat-compact a\.fm-chat-primary[\s\S]*?display:\s*inline-flex[\s\S]*?text-decoration:\s*none/);
});

test("相同名称的两个 @ 引用按光标位置关联各自的节点", () => {
  const first: DraftMention = { kind: "node", id: "first", label: "陶杯", start: 0 };
  const second = { ...first, id: "second" };
  const draft = editChatDraft({ text: "@陶杯 ", mentions: [first] }, "@陶杯 @陶杯 ", 4, { picked: second });
  assert.deepEqual(draft.mentions, [second, { ...first, start: 4 }]);
  assert.deepEqual(editChatDraft(draft, "@陶杯 ", 0).mentions, [first]);
  assert.deepEqual(editChatDraft(draft, "@陶杯 @茶杯 ", 6).mentions, [second]);
});
