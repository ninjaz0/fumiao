import test from "node:test";
import assert from "node:assert/strict";
import {
  createClipboardSnapshot,
  newNode,
  type Doc,
} from "../../apps/web/canvas-editor/types.js";
import {
  cloneSelection,
  collapsedStackOwners,
  keepCanvasInView,
  layoutSelection,
  moveNodes,
} from "../../apps/web/canvas-editor/selection.js";
import { parseCanvasDocument } from "@fumiao/original-api/canvas-draft.js";

test("a narrow viewport opens on visible nodes, preserves a usable view and skips hidden stack members", () => {
  const first = newNode("image", 4100, 600, 1);
  const second = newNode("video", 4520, 600, 2);
  const initial = { x: 200, y: 140, zoom: 1 };
  const fits = (node: typeof first, view: typeof initial) => {
    const x = view.x + (node.x + node.width / 2) * view.zoom;
    const y = view.y + (node.y + node.height / 2) * view.zoom;
    return x > 48 && x < 320 && y > 92 && y < 740;
  };
  const overview = keepCanvasInView([first, second], initial, 320, 812);
  assert.ok(fits(first, overview) && fits(second, overview));
  assert.equal(keepCanvasInView([first, second], overview, 320, 812), overview);
  const distant = { ...second, x: 100_000 };
  assert.ok(fits(first, keepCanvasInView([first, distant], initial, 320, 812)));
  const stack = { ...newNode("group", 4090, 590, 1), stack_collapsed: true };
  assert.deepEqual(
    keepCanvasInView([stack, { ...distant, parent_id: stack.id }], initial, 320, 812),
    keepCanvasInView([stack], initial, 320, 812),
  );
});

const group = {
  ...newNode("group", 10, 10, 1),
  id: "group",
  stack_collapsed: true,
};
const child = {
  ...newNode("text", 40, 50, 1),
  id: "text",
  parent_id: group.id,
};
const image = {
  ...newNode("image", 410, 90, 1),
  id: "image",
  parent_id: group.id,
};
const other = { ...newNode("video", 810, 120, 1), id: "other" };
const doc: Doc = {
  schemaVersion: 1,
  nodes: [group, child, image, other],
  edges: [
    { id: "in", source: child.id, target: image.id },
    { id: "out", source: image.id, target: other.id },
  ],
};

test("moving a group applies its translation exactly once to every member, including multi-drag", () => {
  const nodes = moveNodes(
    doc.nodes,
    new Map([
      [group.id, { x: 60, y: 30 }],
      [image.id, { x: 460, y: 110 }],
    ]),
  );
  assert.deepEqual(
    nodes.map((n) => [n.x, n.y]),
    [
      [60, 30],
      [90, 70],
      [460, 110],
      [810, 120],
    ],
  );
  assert.equal(nodes[3], other);
  const row = layoutSelection(nodes, [group.id, child.id, other.id], "row");
  assert.equal(row[3].y, row[0].y);
  assert.equal(row[1].x - row[0].x, 30);
  assert.equal(row[1].y - row[0].y, 40);
});

test("copying a collapsed group includes descendants, rewires internal edges and preserves the source graph", () => {
  const source = createClipboardSnapshot(doc, [group.id, child.id])!;
  assert.equal(source.nodes.length, 3);
  const copy = cloneSelection(source, [], { x: 70, y: 40 }, true);
  assert.deepEqual(
    copy.nodes.map((n) => n.parent_id),
    [null, copy.nodes[0].id, copy.nodes[0].id],
  );
  assert.deepEqual(
    copy.edges.map((e) => [e.source, e.target]),
    [[copy.nodes[1].id, copy.nodes[2].id]],
  );
  assert.equal(doc.edges[1].target, other.id);
  const persisted = parseCanvasDocument({
    schemaVersion: 1,
    nodes: copy.nodes,
    edges: copy.edges,
  });
  assert.equal(persisted.nodes[0].stack_collapsed, true);
  assert.equal(collapsedStackOwners(doc.nodes).get(child.id), group.id);
  assert.equal(
    collapsedStackOwners([{ ...group, stack_collapsed: false }, image]).size,
    0,
  );
  const loose = cloneSelection(
    createClipboardSnapshot(doc, [child.id])!,
    [],
    { x: 0, y: 0 },
    true,
  );
  assert.equal(loose.nodes[0].parent_id, null);
});

test("moving the top-left resize handle of a group preserves its members' absolute positions", () => {
  const result = moveNodes(
    doc.nodes,
    new Map([[group.id, { x: 4, y: 5 }]]),
    new Set([group.id]),
  );
  assert.deepEqual(result.slice(1), doc.nodes.slice(1));
  assert.equal(result[0].x, 4);
});

test("horizontal distribution keeps the first and last edges fixed for different sized nodes", () => {
  const middle = { ...image, x: 320, width: 100 };
  const list = [
    { ...child, x: 10, width: 110 },
    middle,
    { ...other, x: 745, width: 260 },
  ];
  const result = layoutSelection(
    list,
    list.map((n) => n.id),
    "across",
  );
  assert.equal(result[0].x, 10);
  assert.equal(result[2].x, 745);
  assert.equal(result[1].x - 120, 745 - result[1].x - result[1].width);
});

test("a duplicate keeps dialogue text while releasing voice jobs owned by the original node", () => {
  const video = {
    ...other,
    narration_job: 12,
    narration_pending: 13,
    dialogue_lines: [
      {
        id: "voice",
        speaker: "甲",
        text: "好久不见",
        audio_job: 15,
        audio_pending: 16,
        audio_stale: [14],
      },
    ],
  };
  const snapshot = createClipboardSnapshot(
    { ...doc, nodes: [video], edges: [] },
    [video.id],
  )!;
  for (const portable of [false, true]) {
    const result = cloneSelection(snapshot, [], { x: 0, y: 0 }, portable)
      .nodes[0];
    assert.equal(result.narration_job, undefined);
    assert.equal(result.narration_pending, undefined);
    assert.deepEqual(result.dialogue_lines, [
      { id: "voice", speaker: "甲", text: "好久不见" },
    ]);
  }
});
