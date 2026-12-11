import assert from "node:assert/strict";
import test from "node:test";
import { parseCanvasDocument } from "@fumiao/original-api/canvas-draft.js";
import {
  connectionError,
  newNode,
  referenceOptions,
  type Doc,
} from "../../apps/web/canvas-editor/types.js";

test("legacy duplicate source IDs resolve to the first node, as single-edge validation does", () => {
  const text = { ...newNode("text", 0, 0, 0), id: "same" };
  const image = { ...newNode("image", 0, 0, 0), id: "same" };
  const target = { ...newNode("audio", 0, 0, 0), id: "target" };
  const doc = parseCanvasDocument({
    schemaVersion: 1,
    nodes: [image, text, target],
    edges: [],
  }) as Doc;
  const rows = referenceOptions(doc, doc.nodes[2]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].node.type, "text");
  assert.equal(connectionError(doc, "same", "target"), "这两个节点不能连接");
  assert.equal(rows[0].reason, connectionError(doc, "same", "target"));
});

test("the image cutoff uses the first occurrence of a loaded duplicate ID", () => {
  const old = Array.from({ length: 9 }, (_, i) => ({
    ...newNode("image", 0, 0, i),
    id: "image-" + i,
  }));
  const shadow = { ...newNode("text", 0, 0, 0), id: old[0].id };
  const target = { ...newNode("video", 0, 0, 0), id: "target" };
  const external = { ...newNode("image", 0, 0, 0), id: "external" };
  const doc = parseCanvasDocument({
    schemaVersion: 1,
    nodes: [...old, shadow, target, external],
    edges: old.map((n, i) => ({
      id: "e-" + i,
      source: n.id,
      target: target.id,
    })),
  }) as Doc;
  assert.equal(
    referenceOptions(doc, doc.nodes[10]).find(
      (row) => row.node.id === "external",
    )?.reason,
    "最多连接 9 张参考图片",
  );
});

test("edge drag validation does linear edge work near the supported graph cap", () => {
  const nodes = Array.from({ length: 400 }, (_, i) => ({
    ...newNode("image", 0, 0, i),
    id: "node-" + i,
  }));
  let reads = 0;
  const edges = nodes.slice(1).map((node, i) => ({
    id: "e-" + i,
    get source() {
      reads++;
      return nodes[i].id;
    },
    get target() {
      reads++;
      return node.id;
    },
  }));
  assert.equal(
    connectionError(
      { schemaVersion: 1, nodes, edges },
      nodes.at(-1)!.id,
      nodes[0].id,
    ),
    "连线不能形成循环",
  );
  assert.ok(
    reads <= 5 * edges.length,
    `expected linear edge reads, got ${reads}`,
  );
});

test("a direct reverse edge resolves without indexing unrelated edges", () => {
  const nodes = Array.from({ length: 400 }, (_, i) => ({
    ...newNode("image", 0, 0, i),
    id: "node-" + i,
  }));
  let sourceReads = 0;
  const edges = nodes.slice(1).map((node, i) => ({
    id: "e-" + i,
    get source() {
      sourceReads++;
      return nodes[i].id;
    },
    target: node.id,
  }));
  assert.equal(
    connectionError(
      { schemaVersion: 1, nodes, edges },
      nodes[1].id,
      nodes[0].id,
    ),
    "连线不能形成循环",
  );
  assert.equal(sourceReads, 1);
});
