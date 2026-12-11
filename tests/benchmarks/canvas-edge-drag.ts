import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseCanvasDocument } from "@fumiao/original-api/canvas-draft.js";
import {
  connectionError,
  newNode,
  type Doc,
} from "../../apps/web/canvas-editor/types.js";

const checkout = process.argv[2];
if (!checkout)
  throw new Error("Pass a dependency-installed 361df3f checkout path");
const baseline = (await import(
  pathToFileURL(resolve(checkout, "apps/web/canvas-editor/types.ts")).href
)) as { connectionError: typeof connectionError };

for (const [nodesCount, layout] of [
  [20, "chain"],
  [400, "chain"],
  [400, "short"],
  [400, "branched"],
  [400, "disconnected"],
] as const) {
  const nodes = Array.from({ length: nodesCount }, (_, i) => ({
    ...newNode("image", (i % 20) * 360, Math.floor(i / 20) * 300, i),
    id: "node-" + i,
  }));
  const doc = parseCanvasDocument({
    schemaVersion: 1,
    nodes,
    edges:
      layout === "disconnected"
        ? []
        : nodes.slice(1).map((node, i) => ({
            id: "edge-" + i,
            source: nodes[layout === "branched" ? i >> 1 : i].id,
            target: node.id,
          })),
  }) as Doc;
  const target = nodes[0].id,
    source = nodes[layout === "short" ? 1 : nodes.length - 1].id;
  const before = () => baseline.connectionError(doc, source, target);
  const after = () => connectionError(doc, source, target);
  assert.equal(before(), after());
  assert.equal(after(), layout === "disconnected" ? "" : "连线不能形成循环");
  if (process.env.BENCH_COUNTS === "1") {
    let reads = 0;
    doc.edges = doc.edges.map((e) => ({
      ...e,
      get source() {
        reads++;
        return e.source;
      },
      get target() {
        reads++;
        return e.target;
      },
    }));
    before();
    const old = reads;
    reads = 0;
    after();
    console.log(
      JSON.stringify({
        nodesCount,
        layout,
        edges: doc.edges.length,
        beforeEndpointReads: old,
        afterEndpointReads: reads,
      }),
    );
    continue;
  }
  const samples = 13,
    repetitions = 100,
    old = [],
    current = [];
  const measure = (call: typeof before) => {
    const start = performance.now();
    let result = 0;
    for (let j = 0; j < repetitions; j++) result += call().length;
    assert.equal(
      result,
      (layout === "disconnected" ? 0 : "连线不能形成循环".length) * repetitions,
    );
    return (performance.now() - start) / repetitions;
  };
  measure(before);
  measure(after);
  for (let i = 0; i < samples; i++) {
    if (i % 2 === 0) {
      old.push(measure(before));
      current.push(measure(after));
    } else {
      current.push(measure(after));
      old.push(measure(before));
    }
  }
  old.sort((a, b) => a - b);
  current.sort((a, b) => a - b);
  const beforeMs = old[samples >> 1],
    afterMs = current[samples >> 1];
  console.log(
    JSON.stringify({
      nodesCount,
      layout,
      edges: doc.edges.length,
      samples,
      repetitions,
      beforeMs,
      afterMs,
      ratio: beforeMs / afterMs,
    }),
  );
}
