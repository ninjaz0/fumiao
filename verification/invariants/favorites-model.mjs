import assert from "node:assert/strict";

export const cap = 200;
export const A = "asset:a";
export const B = "asset:b";
export const C = "asset:c";
export const crowded = [A, B, C, ...Array.from({ length: 198 }, (_, i) => `asset:extra-${i}`)];

// Single selection session and one removal.
export function selectionModel(assets) {
  const selected = new Set();
  const favorites = new Set(assets);
  let pending = false;
  const visible = () => assets.filter((key) => favorites.has(key) && !(key === A && pending));

  return {
    edit(action) {
      if (action === "all") {
        const shown = visible();
        const slots = cap - [...selected].filter((key) => !shown.includes(key)).length;
        const count = shown.filter((key) => selected.has(key)).length;
        if (count > 0 && count === Math.min(slots, shown.length)) {
          for (const key of shown) selected.delete(key);
        } else {
          for (const key of shown) {
            if (selected.size === cap) break;
            selected.add(key);
          }
        }
      } else if (visible().includes(action)) {
        if (selected.has(action)) selected.delete(action);
        else if (selected.size < cap) selected.add(action);
      }
    },
    beginRemoval() { pending = true; },
    hide(key) { favorites.delete(key); },
    finishRemoval(ok) {
      pending = false;
      if (ok) {
        selected.delete(A);
        favorites.delete(A);
      }
    },
    snapshot() {
      return { keys: [...selected].filter((key) => !(key === A && pending)).sort(), visible: visible() };
    },
  };
}

export function checkSelectionModel() {
  let histories = 0;
  for (const assets of [[A, B, C], crowded]) {
    for (const hidden of [false, true]) {
      const actions = [...new Set([A, B, C, assets.at(-1), "all"])];
      const edits = [[], ...actions.map((x) => [x]), ...actions.flatMap((x) => actions.map((y) => [x, y]))];
      for (const sequence of edits) {
        for (const ok of [false, true]) {
          const model = selectionModel(assets);
          model.edit(A);
          model.beginRemoval();
          if (hidden) {
            model.edit(B);
            model.hide(B);
          }
          for (const action of sequence) {
            model.edit(action);
            const { keys, visible } = model.snapshot();
            assert(!visible.includes(A) && !keys.includes(A));
            assert(keys.length < cap);
            if (hidden) assert(!visible.includes(B) && keys.includes(B));
          }
          const during = model.snapshot().keys;
          assert(during.length < cap);
          model.finishRemoval(ok);
          assert.deepEqual(model.snapshot(), {
            keys: (ok ? during : [A, ...during]).sort(),
            visible: assets.filter((key) => !(ok && key === A) && !(hidden && key === B)),
          });
          histories++;
        }
      }
    }
  }
  return histories;
}

export function navigationModel(initialFavorites, keepBatchFailure = false) {
  const outstanding = [];
  const writes = [];
  const saved = new Set(initialFavorites);
  const failed = new Set();
  let leaveRequested = false;
  let canvas = false;
  return {
    click(key, favorite) {
      const write = { key, favorite };
      if (!outstanding.length) {
        failed.clear();
        writes.push(write);
      }
      outstanding.push(write);
    },
    leave() {
      if (outstanding.length) leaveRequested = true;
      else canvas = true;
    },
    reply(ok) {
      const { key, favorite } = outstanding.shift();
      if (ok) {
        if (favorite) saved.add(key);
        else saved.delete(key);
        if (!keepBatchFailure) failed.delete(key);
      } else {
        failed.add(key);
      }
      if (outstanding.length) {
        writes.push(outstanding[0]);
      } else {
        if (leaveRequested && !failed.size) canvas = true;
        leaveRequested = false;
      }
    },
    snapshot: () => ({ writes: [...writes], saved: [...saved].sort(), canvas }),
  };
}
