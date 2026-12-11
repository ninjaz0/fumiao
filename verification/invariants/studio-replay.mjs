// Compare observed TS results to closed terms in the same SMT definitions used by prove.py.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { allAssetsSelected, assetSelectionScope, selectAllAssets } from "../../apps/web/studio/library-selection.ts";
import { chatFreshness } from "../../apps/web/canvas-editor/chat/freshness.ts";
import { firstCanvasView } from "../../apps/web/canvas-editor/selection.ts";
import { newNode } from "../../apps/web/canvas-editor/types.ts";
import {
  buildPersistedScriptDraftForSession, reconcileLoadedScriptDraft,
  reconcileRenamedOpenScriptSession, scriptDraftEditStatus,
} from "../../apps/web/canvas-editor/script-drafts.ts";
import { MAX_ASSET_SELECTION } from "../../packages/original-api/src/asset-limits.ts";
import { tokenCost } from "../../packages/platform/src/credit-amount.ts";

function assetSelection(check) {
  const cap = MAX_ASSET_SELECTION;
  for (const hiddenCount of [0, 1, cap - 1, cap]) {
    const hidden = Array.from({ length: hiddenCount }, (_, i) => 'hidden-' + i);
    for (const size of [0, 1, 2, cap - 1, cap, cap + 1]) {
      const visible = Array.from({ length: size }, (_, i) => 'visible-' + i);
      const available = Math.min(size, cap - hiddenCount);
      for (const count of new Set([0, Math.floor(available / 2), available])) {
        const selected = [...visible.slice(size - count), ...hidden];
        const scope = assetSelectionScope(selected, visible);
        const next = selectAllAssets(selected, visible);
        const twice = selectAllAssets(next, visible);
        const visibleCount = keys => keys.filter(key => visible.includes(key)).length;
        const label = { hiddenCount, size, count };
        for (const result of [next, twice]) {
          assert.deepEqual(result.filter(key => !visible.includes(key)), hidden, JSON.stringify(label));
          assert.equal(new Set(result).size, result.length, JSON.stringify(label));
        }
        const args = `${cap} ${hiddenCount} ${size}`;
        const toggle = `(toggle ${args} ${count})`;
        check(label,
          `(= ${scope.count} ${count})`, `(= ${scope.capacity} (capacity ${args}))`,
          `(= ${scope.all} ${allAssetsSelected(selected, visible)} (checked ${args} ${count}))`,
          `(= ${visibleCount(next)} ${toggle})`, `(= ${visibleCount(twice)} (toggle ${args} ${toggle}))`);
      }
    }
  }
}

function chatRevisions(check) {
  const events = [1, 2, 2147483647].flatMap(revision => [false, true].map(deleted => ({ revision, deleted })));
  for (const a of events) for (const b of events) for (const c of events) {
    const freshness = chatFreshness();
    const observed = [];
    let state = "unseen";
    for (const { revision, deleted } of [a, b, c]) {
      const event = { id: "synthetic-chat", revision };
      const accepted = deleted ? freshness.remove(event) : freshness(event);
      const args = `${state} ${revision} ${deleted}`;
      observed.push(`(= ${accepted} (accept ${args}))`);
      state = `(record ${args})`;
    }
    check([a, b, c], ...observed);
  }
}

function real(n) {
  assert.ok(Number.isFinite(n));
  return n < 0 ? `(- ${-n})` : String(n);
}

function firstView(check) {
  const origins = [[0, 10000], [10000, 0]];
  for (const [width, height] of [[156, 288], [390, 844], [760, 288], [761, 256], [1440, 900]]) {
    const phone = width <= 760;
    const room = width - (phone ? 76 : 128);
    const layouts = [origins, [...origins].reverse(), [...origins, [10, 10]], [[10000, 10000], [0, 0]]];
    // At zoom 1 the third rectangle has exactly 40 x 32 pixels in view.
    // Moving it one pixel along either axis makes the first rectangle the fallback.
    if (width === 390 || width === 1440) {
      const dx = width - (phone ? 12 + 64 : 32 + 200) - 40;
      const dy = height - (phone ? 96 + 112 : 88 + 140) - 32;
      layouts.push(...[[dx, dy], [dx + 1, dy], [dx, dy + 1]].map(point => [...origins, point]));
    }
    for (const positions of layouts) for (const nodeWidth of [160, room * 2, room * 3]) {
      const nodes = positions.map(([x, y], i) => ({
        ...newNode("text", x, y, i + 1), id: 'note-' + i, width: nodeWidth, height: 100,
      }));
      const label = { width, height, positions, nodeWidth };
      const view = firstCanvasView(nodes, width, height);
      assert.ok(view, JSON.stringify(label));
      const z = view.zoom;
      assert.ok(z >= 0.45 && z <= 1, JSON.stringify(label));
      const minX = Math.min(...nodes.map(n => n.x)), minY = Math.min(...nodes.map(n => n.y));
      const vp = `${width} ${height}`;
      const corners = nodes.map(n =>
        `(near-corner ${vp} ${real((n.x - minX) * z)} ${real((n.y - minY) * z)})`);
      const visible = nodes.map(n => {
        const screen = [view.x + n.x * z, view.y + n.y * z, n.width * z, n.height * z];
        return `(readable ${vp} ${screen.map(real).join(" ")})`;
      });
      // These fixtures use integral world coordinates and zooms 1, 0.5 or 0.45.
      const anchorX = `(ite corner ${real(view.x + minX * z)} ${real(view.x + nodes[0].x * z)})`;
      const anchorY = `(ite corner ${real(view.y + minY * z)} ${real(view.y + nodes[0].y * z)})`;
      check(label, `(or ${visible.join(" ")})`,
        `(let ((corner (or ${corners.join(" ")}))) (and (= ${anchorX} (x ${width})) (= ${anchorY} (y ${vp}))))`);
    }
  }
}

// The synthetic texts contain no SMT escapes. Error messages and timestamps are outside these terms.
const quote = s => '"' + s.replaceAll('"', '""') + '"';
const session = s => `(session ${quote(s.draftBody)} ${quote(s.savedBody)} ${s.baseRevision} ${s.revision} ${s.status})`;
const backup = b => b ? `(backup ${quote(b.draftBody)} ${quote(b.savedBody)} ${b.baseRevision} ${!!b.conflicted})` : "absent";

function scriptRecovery(check) {
  const texts = ["", "local", "other"];
  function editAndReopen(s, model, edit, server) {
    const status = scriptDraftEditStatus(s, edit);
    const record = buildPersistedScriptDraftForSession({ ...s, draftBody: edit, status }, 100);
    const opened = reconcileLoadedScriptDraft(server, record);
    return `(let ((s ${model}) (e ${quote(edit)}))
      (and (= ${status} (edit-status s e)) (= ${backup(record)} (close-draft s e))
           (= ${session(opened)} (reopen (close-draft s e) ${quote(server.body_md)} ${server.revision}))))`;
  }
  for (const baseRevision of [1, 2147483645]) {
    const records = [null];
    for (const draftBody of texts) for (const savedBody of texts) for (const conflicted of [false, true]) {
      records.push({ draftBody, savedBody, baseRevision, conflicted, updatedAt: 1 });
    }
    for (const prior of records) for (const body_md of texts) for (const revision of [baseRevision, baseRevision + 1]) {
      const opened = reconcileLoadedScriptDraft({ body_md, revision }, prior);
      const inputs = `${backup(prior)} ${quote(body_md)} ${revision}`;
      const model = `(reopen ${inputs})`;
      check({ prior, body_md, revision }, `(= ${session(opened)} ${model})`,
        `(= ${opened.storageAction} (load-action ${inputs}))`,
        `(= ${backup(opened.nextPersisted)} (next-backup ${backup(prior)} (load-action ${inputs})))`,
        ...texts.map(edit => editAndReopen(opened, model, edit, { body_md: edit, revision: revision + 1 })));
    }
  }
  for (const status of ["saved", "dirty", "saving", "error", "conflict"]) {
    for (const draftBody of texts) for (const savedBody of texts) for (const body_md of texts) {
      for (const [baseRevision, revision, remoteRevision] of [[1, 1, 2], [1, 2, 4], [2147483644, 2147483645, 2147483646]]) {
        const error = status === "error" || status === "conflict" ? "previous error" : "";
        const open = { status, draftBody, savedBody, baseRevision, revision, error };
        const renamed = reconcileRenamedOpenScriptSession(open, { revision: remoteRevision, body_md });
        const model = `(rename ${session(open)} ${quote(body_md)} ${remoteRevision})`;
        check({ open, body_md, remoteRevision }, `(= ${session(renamed)} ${model})`,
          ...texts.map(edit => editAndReopen(renamed, model, edit, { body_md, revision: remoteRevision + 1 })));
      }
    }
  }
}

function tokenCosts(check) {
  for (const whole of ["0", "007", "12345678901234567890"]) {
    for (const digits of ["", "0", "1", "01", "001", "0001", "00001", "000001", "100000", "999999"]) {
      const price = whole + (digits ? "." + digits : "");
      const micros = BigInt(digits.padEnd(6, "0"));
      for (const first of [0n, 1n, 10n ** 20n]) for (const second of [0n, 3n]) {
        const args = `${BigInt(whole)} ${micros}`;
        const observations = [first, second, first + second].map(tokens =>
          `(= ${tokenCost(tokens, price)} (charge ${args} ${tokens}))`);
        check({ price, first: String(first), second: String(second) }, ...observations);
      }
    }
  }
  for (const [tokens, price] of [[-1n, "1"], [1n, "-1"], [1n, "1.0000001"], [1n, "1e3"]]) {
    assert.throws(() => tokenCost(tokens, price), RangeError, `tokens=${tokens}, price=${price}`);
  }
}

const sample = {
  "asset-selection": assetSelection,
  "chat-revisions": chatRevisions,
  "first-canvas-view": firstView,
  "script-draft-recovery": scriptRecovery,
  "token-cost": tokenCosts,
};
const root = new URL("../../", import.meta.url);
const scope = JSON.parse(readFileSync(new URL("verification/invariants/scope.json", root), "utf8"));
const args = process.argv.slice(2);
assert.ok(args.length <= 1 && (!args.length || Object.hasOwn(sample, args[0])), "Expected one optional Studio model name");
const commands = [], cases = [], counts = {};
for (const { id, file } of scope.studioModels.models) {
  if (args.length && id !== args[0]) continue;
  const model = readFileSync(new URL(file, root), "utf8").split("; Symbolic obligations");
  assert.equal(model.length, 2, file);
  commands.push("(reset)", model[0]);
  counts[id] = 0;
  sample[id]((input, ...observations) => {
    const term = `(and ${observations.join(" ")})`;
    commands.push(`(simplify ${term})`);
    cases.push({ id, input, term });
    counts[id]++;
  });
  assert.ok(counts[id] > 0, id);
}
assert.deepEqual(Object.keys(counts).sort(), (args.length ? args : Object.keys(sample)).sort());
const result = spawnSync("z3", ["-in"], { input: commands.join("\n"), encoding: "utf8" });
if (result.error) throw result.error;
if (result.status !== 0) {
  const errors = result.stdout.split("\n").filter(s => s.includes("error")).slice(0, 5);
  throw new Error(result.stderr || errors.join("\n") || `Z3 exited with ${result.signal ?? result.status}`);
}
const verdicts = result.stdout.trim().split(/\s+/);
assert.equal(verdicts.length, cases.length, "Expected one Z3 simplification per input");
for (const [i, verdict] of verdicts.entries()) {
  if (verdict !== "true") throw new Error(`Studio model disagrees with TypeScript: ${JSON.stringify(cases[i])}, result=${verdict}`);
}
console.log(JSON.stringify({ matchedCases: counts }));
