import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { setImmediate } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { A, B, C, cap, crowded, checkSelectionModel, navigationModel, selectionModel } from "./favorites-model.mjs";

const require = createRequire(import.meta.url);
const ts = require(process.env.FUMIAO_TYPESCRIPT || "typescript");
const revision = process.argv[2] || "fe8d2dca0c6b097b7beebe7a3e33fb9ee32b6f25";
const keepBatchFailure = process.argv.includes("--batch-failure");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const commit = git("rev-parse", "--verify", `${revision}^{commit}`);
console.log(`Favorites source: ${commit}`);

function source(path) {
  return ts.createSourceFile(path, git("show", `${commit}:${path}`), ts.ScriptTarget.Latest, true);
}

function named(statements, name) {
  const matches = statements.filter((node) => node.name?.getText() === name || (
    ts.isVariableStatement(node) && node.declarationList.declarations.some(({ name: binding }) => (
      binding.getText() === name || (ts.isArrayBindingPattern(binding) && binding.elements[0].getText() === name)
    ))
  ));
  assert.equal(matches.length, 1, `Expected one declaration for ${name} at ${commit}`);
  return matches[0];
}

function pick(statements, names) {
  return names.split(" ").map((name) => named(statements, name).getText()).join("\n");
}

function findOne(root, predicate, label) {
  const matches = [];
  function visit(node) {
    if (predicate(node)) matches.push(node);
    ts.forEachChild(node, visit);
  }
  visit(root);
  assert.equal(matches.length, 1, `Expected one ${label} at ${commit}`);
  return matches[0];
}

function compileReplay() {
  const library = source("apps/web/studio/Library.tsx");
  const selection = source("apps/web/studio/library-selection.ts");
  const limits = source("packages/original-api/src/asset-limits.ts");
  const workspace = source("apps/web/workspace-api.ts");
  const api = source("apps/web/studio/api.ts");
  const studio = source("apps/web/studio/Studio.tsx");
  const body = named(studio.statements, "Studio").body;
  const batch = findOne(body, (node) => ts.isPropertyAssignment(node) && node.name.getText() === "batchFavorite", "batch action");
  const undo = findOne(body, (node) => ts.isJsxOpeningElement(node) && node.attributes.properties.some((prop) => (
    ts.isJsxAttribute(prop) && prop.name.getText() === "className" && prop.initializer?.getText() === '"toast-undo"'
  )), "undo button");
  const undoClick = undo.attributes.properties.find((prop) => prop.name?.getText() === "onClick");
  let undoGuard = undo.parent;
  while (undoGuard && !ts.isBinaryExpression(undoGuard)) undoGuard = undoGuard.parent;
  assert.equal(undoGuard?.operatorToken.kind, ts.SyntaxKind.AmpersandAmpersandToken);
  const leave = body.statements.some((node) => node.name?.getText() === "changeSession") ? " changeSession" : "";
  const program = `
    ${pick(limits.statements, "MAX_ASSET_SELECTION")}
    ${pick(selection.statements, "assetSelectionScope selectAllAssets")}
    ${pick(library.statements, "jobKind uploadKind filters newestTab isOwner canSelect useLibrary")}
    ${pick(workspace.statements, "workspaceURL ApiError")}
    ${pick(api.statements, "fieldLabels issueField formatIssue errorDetail api")}
    ${pick(studio.statements, "sameSpace")}
    export function render() {
      ${pick(body.statements, "serverState favoriteChanges favoriteWrites userId spaceId pendingFavorites state page detail referencePicking dialog toast toastVisible favoriteUndo toastTimer busy active currentDraft stateRead leaving scrollAfterRender notify library")}
      ${pick(body.statements, `leaveStudio openCanvas navigate mutate saveFavorites favorite${leave}`)}
      const mobileDrawerOpen = false;
      return {
        library, toast, favorite, cap: MAX_ASSET_SELECTION,
        batch: ${batch.initializer.getText()},
        undo: (${undoGuard.left.getText()}) ? ${undoClick.initializer.expression.getText()} : null,
        navigate,
        receive(next) { active.current = next; setState(next); },
        enterLibrary() { setPage("library"); },
      };
    }
  `;
  const { outputText, diagnostics } = ts.transpileModule(program, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
  });
  assert.deepEqual(diagnostics.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")), []);
  return (bindings) => {
    const exports = {};
    new Function("exports", ...Object.keys(bindings), outputText)(exports, ...Object.values(bindings));
    return exports.render;
  };
}

// State writes queue until the next render. Passive effects run after each commit.
function hooks() {
  const slots = [];
  const updates = [];
  const effects = [];
  let index = 0;
  function slot(initialize) {
    const current = index++;
    return slots[current] ??= initialize();
  }
  function useMemo(make, deps) {
    const entry = slot(() => ({}));
    if (entry.deps?.length !== deps.length || deps.some((dep, i) => !Object.is(dep, entry.deps[i]))) {
      entry.value = make();
      entry.deps = deps;
    }
    return entry.value;
  }
  return {
    bindings: {
      useState(initial) {
        const state = slot(() => {
          const entry = { value: typeof initial === "function" ? initial() : initial };
          entry.set = (next) => updates.push(() => {
            entry.value = typeof next === "function" ? next(entry.value) : next;
          });
          return entry;
        });
        return [state.value, state.set];
      },
      useRef: (initial) => slot(() => ({ current: initial })),
      useMemo,
      useCallback: (callback, deps) => useMemo(() => callback, deps),
      useEffect: (effect, deps) => useMemo(() => effects.push(effect), deps),
    },
    render(make) {
      let result;
      do {
        for (const update of updates.splice(0)) update();
        index = 0;
        result = make();
        for (const effect of effects.splice(0)) effect();
      } while (updates.length);
      return result;
    },
  };
}

const createRender = compileReplay();

function fixture(keys) {
  const state = {
    me: { id: 1, role: "admin" }, workspace_id: 1, jobs: [],
    assets: keys.map((key) => ({ id: key.slice("asset:".length), owner: 1, kind: "ref" })),
    favorites: keys,
  };
  const favoriteKeys = new Set(keys);
  const requests = [];
  const destinations = [];
  let head = 0;
  const hook = hooks();
  const render = createRender({
    ...hook.bindings,
    fetch(path, options) {
      assert.equal(path, "/api/favorites");
      assert.equal(options.method, "PUT");
      assert.equal(options.headers["X-Workspace-Id"], "1");
      const { keys, favorite } = JSON.parse(options.body);
      assert.equal(keys.length, 1);
      const [key] = keys;
      assert(key === A || key === B);
      assert.equal(typeof favorite, "boolean");
      const { promise, resolve } = Promise.withResolvers();
      requests.push({ key, favorite, resolve });
      return promise;
    },
    location: { origin: "https://studio.test", search: "", assign(path) { destinations.push(path); } },
    document: { activeElement: null },
    window: { setTimeout: () => 0 },
    noticeDuration: 0,
    refresh: async () => {},
  });
  const view = () => hook.render(render);
  view().receive(state);
  view().enterLibrary();
  view().library.choose({ tab: "images", scope: "favorites" });
  assert.equal(view().cap, cap);
  return {
    view,
    edit(action) {
      const { library } = view();
      if (action === "all") library.selectAll();
      else library.toggle(action);
    },
    hide(key) {
      favoriteKeys.delete(key);
      view().receive({ ...state, favorites: [...favoriteKeys] });
    },
    async reply(ok) {
      const request = requests[head];
      if (!request) return;
      head++;
      if (ok) {
        if (request.favorite) favoriteKeys.add(request.key);
        else favoriteKeys.delete(request.key);
      }
      request.resolve(Response.json(ok ? { favorites: [...favoriteKeys] } : { detail: "Synthetic 503" }, {
        status: ok ? 200 : 503,
      }));
      await setImmediate();
    },
    selection() {
      const { library } = view();
      return { keys: [...library.keys].sort(), visible: library.visibleAssets.map((asset) => `asset:${asset.id}`) };
    },
    navigation() {
      for (const path of destinations) assert.equal(path, "/canvas?workspace=1");
      assert(destinations.length <= 1);
      return {
        writes: requests.map(({ key, favorite }) => ({ key, favorite })),
        saved: [...favoriteKeys].sort(),
        canvas: destinations.length === 1,
      };
    },
  };
}

test("selection model preserves pending identity, later edits and the cap", () => {
  console.log(`Selection model histories: ${checkSelectionModel()}`);
});

const last = crowded.at(-1);
for (const { title, assets, edits, hidden = false, ok = false } of [
  { title: "503 after selecting B", assets: [A, B, C], edits: [B] },
  { title: "503 after select-all at cap", assets: crowded, edits: ["all", last] },
  { title: "503 with a hidden selection at cap", assets: crowded, edits: ["all", last], hidden: true },
  { title: "503 after toggling select-all twice", assets: crowded, edits: ["all", "all"] },
  { title: "successful removal after selecting B", assets: [A, B, C], edits: [B], ok: true },
]) {
  test(title, async () => {
    const actual = fixture(assets);
    const model = selectionModel(assets);
    const checkpoints = [];
    const capture = (step) => checkpoints.push({ step, actual: actual.selection(), expected: model.snapshot() });
    actual.edit(A);
    model.edit(A);
    actual.view().batch();
    model.beginRemoval();
    await setImmediate();
    assert.deepEqual(actual.navigation().writes, [{ key: A, favorite: false }]);
    capture("before later selection");
    if (hidden) {
      actual.edit(B);
      model.edit(B);
      actual.hide(B);
      model.hide(B);
      capture("after hiding B via a state update");
    }
    for (const edit of edits) {
      actual.edit(edit);
      model.edit(edit);
      capture(`after ${edit}`);
    }
    await actual.reply(ok);
    model.finishRemoval(ok);
    if (!ok) assert.equal(actual.view().toast, "Synthetic 503");
    capture("after removal reply");
    const summary = ({ keys, visible }) => ({
      count: keys.length, A: keys.includes(A), B: keys.includes(B), last: keys.includes(last),
      visibleA: visible.includes(A), visibleB: visible.includes(B),
    });
    const differences = checkpoints.filter(({ actual, expected }) => !isDeepStrictEqual(actual, expected));
    assert.deepEqual(differences.map(({ step, actual, expected }) => ({ step, actual: summary(actual), expected: summary(expected) })), []);
  });
}

async function replayNavigation({ removeOk, undoOk, laterWrite = false, leaveAfter = 0, retryA = false }) {
  const keys = laterWrite ? [A, B] : [A];
  const actual = fixture(keys);
  const model = navigationModel(keys, keepBatchFailure);
  actual.edit(A);
  actual.view().batch();
  model.click(A, false);
  await setImmediate();
  assert(actual.view().undo);
  actual.view().undo({ currentTarget: { matches: () => false } });
  model.click(A, true);
  if (laterWrite) {
    actual.view().library.reset();
    actual.view().favorite(B, false);
    model.click(B, false);
  }
  const replies = laterWrite ? [removeOk, undoOk, true] : [removeOk, undoOk];
  for (const [index, ok] of replies.entries()) {
    if (index === leaveAfter) {
      actual.view().navigate("canvas");
      model.leave();
    }
    assert.deepEqual(actual.navigation(), model.snapshot());
    await actual.reply(ok);
    model.reply(ok);
  }
  assert.deepEqual(actual.navigation(), model.snapshot());
  if (keepBatchFailure && replies.includes(false)) {
    assert.equal(actual.view().toast, "Synthetic 503");
    assert.equal(actual.navigation().canvas, false);
    if (retryA) {
      actual.view().favorite(A, true);
      model.click(A, true);
      await setImmediate();
      await actual.reply(true);
      model.reply(true);
      assert.deepEqual(actual.navigation(), model.snapshot());
      assert.equal(actual.navigation().canvas, false);
    }
    actual.view().navigate("canvas");
    model.leave();
    await setImmediate();
    assert.deepEqual(actual.navigation(), model.snapshot());
    assert.equal(actual.navigation().canvas, true);
  }
}

for (const removeOk of [true, false]) {
  for (const undoOk of [true, false]) {
    const title = `undo then canvas with remove ${removeOk ? "200" : "503"} and undo ${undoOk ? "200" : "503"}`;
    test(title, () => replayNavigation({ removeOk, undoOk }));
  }
}

test("canvas opens after successful undo and later write for B", () => (
  replayNavigation({ removeOk: true, undoOk: true, laterWrite: true })
));
test("later success for B cannot mask failed undo for A", () => (
  replayNavigation({ removeOk: true, undoOk: false, laterWrite: true })
));

if (keepBatchFailure) {
  test("leave after the failed removal while the undo of the same asset is pending", () => (
    replayNavigation({ removeOk: false, undoOk: true, leaveAfter: 1 })
  ));
  test("leave after the failed undo while B is pending, then retry A and leave", () => (
    replayNavigation({ removeOk: true, undoOk: false, laterWrite: true, leaveAfter: 2, retryA: true })
  ));
}
