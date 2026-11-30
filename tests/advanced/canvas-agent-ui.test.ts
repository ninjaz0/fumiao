import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const read = (path: string) => readFile(join(process.cwd(), path), "utf8");

test("canvas AI dock styles the empty-state configure link as a button", async () => {
  const css = await read("apps/web/canvas-editor/canvas-overrides.css");
  assert.match(css, /\.fm-agent-chat-host \.fm-chat-compact a\.fm-chat-primary[\s\S]*?display:\s*inline-flex[\s\S]*?text-decoration:\s*none/);
  assert.match(css, /\.fm-floating-agent-chat:has\(\.fm-chat-empty-unavailable\) \.fm-agent-context-strip\s*\{\s*display:\s*none/);
});
