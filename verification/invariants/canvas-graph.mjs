// node --import tsx verification/invariants/canvas-graph.mjs [--require-parent-forest]
import assert from "node:assert/strict";
import { parseCanvasDocument } from "@fumiao/original-api/canvas-draft.js";
import { validateCanvasDocument } from "@fumiao/original-api/canvas-validation.js";
import { DomainError } from "@fumiao/platform/security.js";

// No assets, providers, database, or model configuration. Fail if these
// graph-only fixtures unexpectedly touch any resource.
const resources = new Proxy({}, {
  get(_target, key) { throw new Error(`Unexpected resource call: ${String(key)}`); },
});
const models = { validate() {} };
const ids = ["a", "b", "c", "d"];
const makeNode = (id, kind, extra = {}) => ({ id, type: kind, x: 0, y: 0, ...extra });

async function validate(raw) {
  const parsed = parseCanvasDocument(raw);
  try {
    assert.deepEqual(await validateCanvasDocument(parsed, models, resources), []);
    return null;
  } catch (error) {
    if (!(error instanceof DomainError && error.status === 400)) throw error;
    return error.message;
  }
}

// Independent oracle: count nodes removed in an indegree (Kahn) topological
// sort. The implementation instead uses DFS with an active recursion stack.
function isAcyclic(nodes, edges) {
  const incoming = new Map(nodes.map(id => [id, 0]));
  for (const { target } of edges) incoming.set(target, incoming.get(target) + 1);
  const open = nodes.filter(id => incoming.get(id) === 0);
  let removed = 0;
  while (open.length) {
    const id = open.pop();
    removed++;
    for (const { source, target } of edges) {
      if (source !== id) continue;
      incoming.set(target, incoming.get(target) - 1);
      if (incoming.get(target) === 0) open.push(target);
    }
  }
  return removed === nodes.length;
}

const pairs = ids.flatMap(source => ids.filter(target => target !== source)
  .map(target => ({id: `${source}-${target}`, source, target})));
const images = ids.map(id => makeNode(id, "image"));
let dagCount = 0;
const graphCount = 2 ** pairs.length;
for (let mask = 0; mask < graphCount; mask++) {
  const edges = pairs.filter((_, index) => ((mask >> index) & 1) !== 0);
  const expected = isAcyclic(ids, edges) ? null : "参考连线不能形成循环";
  assert.equal(await validate({ nodes: images, edges }), expected, `edge set ${mask}`);
  assert.equal(await validate({ nodes: images.toReversed(), edges: edges.toReversed() }),
    expected, `edge set ${mask}, reversed order`);
  if (expected === null) dagCount++;
}
assert.equal(dagCount, 543, "independent check on generated four-vertex DAG count");

const base = ids.length + 1;
const mappingCount = base ** ids.length;
let forestCount = 0, allowedCycles = 0, rejectedCycles = 0, selfLinks = 0;
for (let mapping = 0; mapping < mappingCount; mapping++) {
  const parent = ids.map((_, i) => ids[Math.floor(mapping / base ** i) % base - 1] ?? null);
  const nodes = ids.map((id, i) => makeNode(id, "group", {parent_id: parent[i]}));
  const edges = ids.flatMap((source, i) => parent[i] ? [{source, target: parent[i]}] : []);
  const error = await validate({nodes});
  if (isAcyclic(ids, edges)) {
    assert.equal(error, null, `forest mapping ${mapping}`);
    forestCount++;
  } else if (ids.some((id, i) => id === parent[i])) {
    assert.equal(error, "工作流组父节点无效", `self-parent mapping ${mapping}`);
    selfLinks++;
  } else if (error === null) allowedCycles++;
  else rejectedCycles++;
}

const minimum = [
  makeNode("a", "group", {parent_id:"b"}),
  makeNode("b", "group", {parent_id:"a"}),
];
const minimalCycleAccepted = (await validate({nodes: minimum})) === null;
console.log(JSON.stringify({
  references:{graphCount, orderingsPerGraph:2, dagCount, rejectedCyclicGraphs:graphCount-dagCount},
  groupParents:{mappingCount, forestCount, selfLinks, allowedCycles, rejectedCycles, minimalCycleAccepted},
}, null, 2));
// Default is diagnostic because malformed imported legacy groups are known.
// A corrected validator can remove the counterexample without turning this red.
if (process.argv.includes("--require-parent-forest") && (allowedCycles || minimalCycleAccepted)) {
  process.exitCode = 1;
}
