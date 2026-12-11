import { parseCanvasDocument } from "@fumiao/original-api/canvas-draft.js";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { acceptsCanvasEdge } from "@fumiao/plugin-sdk/canvas-ports";
import {
  newNode,
  referenceOptions,
  type CanvasNode,
  type Doc,
} from "../../apps/web/canvas-editor/types.js";

// Pass a clean, dependency-installed checkout of the baseline as the first argument.
// Run: node --import tsx tests/benchmarks/reference-picker.ts /path/to/baseline
const base = process.argv[2];
if (!base) throw new Error("Expected baseline checkout path");
const before = (await import(
  pathToFileURL(resolve(base, "apps/web/canvas-editor/types.ts")).href
)) as Pick<
  typeof import("../../apps/web/canvas-editor/types.js"),
  "connectionError"
>;

function baseline(doc: Doc, target: CanvasNode) {
  return doc.nodes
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
      reason: before.connectionError(doc, node.id, target.id),
    }));
}
for (const [size, layout] of [
  [12, "chain"],
  [80, "chain"],
  [400, "chain"],
  [400, "branched"],
  [400, "disconnected"],
] as const) {
  const nodes = Array.from({ length: size }, (_, i) => ({
    ...newNode("image", (i % 20) * 360, Math.floor(i / 20) * 300, i),
    id: "node-" + i,
  }));
  const doc: Doc = { schemaVersion: 1, nodes, edges: [] };
  for (let i = 1; i < size; i++) {
    if (layout === "disconnected" || i % 5 === 0) continue;
    const parent =
      layout === "branched" ? (i - 1) >> 1 : i - (i % 5 === 1 && i > 1 ? 2 : 1);
    doc.edges.push({
      id: "edge-" + i,
      source: nodes[parent].id,
      target: nodes[i].id,
    });
  }
  parseCanvasDocument(doc); // Reject synthetic inputs that production would reject.
  const a = () => baseline(doc, nodes[0]);
  const b = () => referenceOptions(doc, nodes[0]);
  assert.deepEqual(a(), b());
  if (process.env.BENCH_COUNTS === "1") {
    let endpointReads = 0;
    doc.edges = doc.edges.map((e) => ({
      ...e,
      get source() {
        endpointReads++;
        return e.source;
      },
      get target() {
        endpointReads++;
        return e.target;
      },
    }));
    const oldRows = a(),
      beforeEndpointReads = endpointReads;
    endpointReads = 0;
    const newRows = b(),
      afterEndpointReads = endpointReads;
    assert.deepEqual(oldRows, newRows);
    console.log(
      JSON.stringify({
        size,
        layout,
        candidates: newRows.length,
        beforeEndpointReads,
        afterEndpointReads,
      }),
    );
    continue;
  }
  const repeats = size < 100 ? 20 : 1;
  function timed(f: typeof b) {
    const start = performance.now();
    let n = 0;
    for (let j = 0; j < repeats; j++) n += f().length;
    assert.equal(n, (size - 1) * repeats);
    return (performance.now() - start) / repeats;
  }
  timed(a);
  timed(b);
  const old: number[] = [],
    improved: number[] = [];
  for (let k = 0; k < 11; k++) {
    if (k % 2) {
      improved.push(timed(b));
      old.push(timed(a));
    } else {
      old.push(timed(a));
      improved.push(timed(b));
    }
  }
  const med = (x: number[]) => [...x].sort((l, r) => l - r)[5];
  console.log(
    JSON.stringify({
      size,
      layout,
      edgeCount: doc.edges.length,
      samples: 11,
      callsPerSample: repeats,
      beforeMs: med(old),
      afterMs: med(improved),
      ratio: med(old) / med(improved),
    }),
  );
}
