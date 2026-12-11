import assert from "node:assert/strict";
import test from "node:test";
import { acceptsCanvasEdge } from "@fumiao/plugin-sdk/canvas-ports";
import { canvasEdgeLimit } from "@fumiao/plugin-sdk/canvas-limits";
import {
  connectionError,
  referenceOptions,
  newNode,
  type CanvasNode,
  type Doc,
} from "../../apps/web/canvas-editor/types.js";

function check(doc: Doc, target: CanvasNode) {
  const expected = doc.nodes
    .filter(
      (n) =>
        n.id !== target.id &&
        acceptsCanvasEdge(n, target) &&
        !doc.edges.some(
          (e) =>
            e.source === n.id &&
            e.target === target.id &&
            !e.sourcePort &&
            !e.targetPort,
        ),
    )
    .map((node) => ({
      node,
      reason: connectionError(doc, node.id, target.id),
    }));
  assert.deepEqual(referenceOptions(doc, target), expected);
}

test("reference picker matches single-edge validation across directed graphs", () => {
  let seed = 1439221;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  for (let k = 0; k < 40; k++) {
    const nodes = Array.from({ length: 15 }, (_, i) =>
      newNode(
        (["image", "text", "video", "audio", "sticky"] as const)[i % 5],
        0,
        0,
        i,
      ),
    );
    const edges = Array.from({ length: 40 }, (_, i) => ({
      id: String(i),
      source: nodes[next() % nodes.length].id,
      target: nodes[next() % nodes.length].id,
      ...(next() % 5 === 0 && { sourcePort: "capturedFrame" }),
    }));
    for (const target of nodes)
      check({ schemaVersion: 1, nodes, edges }, target);
  }
});

test("reference picker preserves cycle, reference limit and global limit precedence", () => {
  const nodes = Array.from({ length: 12 }, (_, i) => newNode("image", 0, 0, i));
  const [target, source] = nodes;
  const edges = nodes
    .slice(2, 11)
    .map((node, i) => ({ id: String(i), source: node.id, target: target.id }));
  edges.push({ id: "cycle", source: target.id, target: source.id });
  const doc: Doc = { schemaVersion: 1, nodes, edges };
  const reason = () =>
    referenceOptions(doc, target).find((row) => row.node.id === source.id)
      ?.reason;
  assert.equal(reason(), "最多连接 9 张参考图片");
  check(doc, target);
  edges.shift();
  assert.equal(reason(), "连线不能形成循环");
  check(doc, target);
  while (edges.length < canvasEdgeLimit)
    edges.push({ ...edges[0], id: String(edges.length) });
  assert.equal(reason(), `每张画布最多 ${canvasEdgeLimit} 条参考连线`);
  check(doc, target);
});

test("picker does not rescan a target's reachable subgraph for each candidate", () => {
  const nodes = Array.from({ length: 200 }, (_, i) => ({
    ...newNode("image", i, 0, i),
    id: String(i),
  }));
  let reads = 0;
  const edges = nodes.slice(1).map((node, i) => ({
    id: "e" + i,
    get source() {
      reads++;
      return nodes[i].id;
    },
    get target() {
      reads++;
      return node.id;
    },
  }));
  const rows = referenceOptions({ schemaVersion: 1, nodes, edges }, nodes[0]);
  assert.equal(rows.length, nodes.length - 1);
  assert.ok(rows.every((r) => r.reason === "连线不能形成循环"));
  assert.ok(
    reads <= 8 * edges.length,
    `expected linear endpoint reads, saw ${reads}`,
  );
});
