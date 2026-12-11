import assert from "node:assert/strict";
import test from "node:test";
import { MAX_ASSET_SELECTION } from "@fumiao/original-api/asset-limits";
import { identityBodies } from "@fumiao/original-api/contracts.js";
import { parseBody } from "@fumiao/original-api/validation.js";
import {
  allAssetsSelected,
  assetSelectionScope,
  selectAllAssets,
} from "../../apps/web/studio/library-selection.js";

const visible = Array.from({ length: 205 }, (_, i) => `asset:${i + 1}`);

test("select all caps existing selections outside the first 200", () => {
  const selected = selectAllAssets([visible[204]], visible);
  assert.equal(selected.length, 200);
  assert.ok(selected.includes(visible[204]));
});

test("select all over 200 is checked and toggles off", () => {
  const selected = selectAllAssets([], visible);
  assert.equal(selected.length, 200);
  assert.equal(allAssetsSelected(selected, visible), true);
  assert.deepEqual(selectAllAssets(selected, visible), []);
});

test("select all handles ordinary and empty lists", () => {
  const small = visible.slice(0, 3);
  assert.deepEqual(selectAllAssets([], small), small);
  assert.deepEqual(selectAllAssets(small, small), []);
  assert.deepEqual(selectAllAssets([], []), []);
  assert.equal(allAssetsSelected([], []), false);
});

test("bulk API accepts capped selections and rejects empty or oversized input", () => {
  const keys = selectAllAssets([visible[204]], visible);
  assert.deepEqual(parseBody({ keys }, identityBodies.assetKeys), { keys });
  for (const invalid of [[], visible]) {
    assert.throws(
      () => parseBody({ keys: invalid }, identityBodies.assetKeys),
      {
        status: 422,
      },
    );
  }
});

test("deselecting clears visible selections beyond the first 200", () => {
  const selected = selectAllAssets([visible[204]], visible);
  assert.equal(allAssetsSelected(selected, visible), true);
  assert.deepEqual(selectAllAssets(selected, visible), []);
});

test("scoped bulk toggle preserves hidden choices across the selection cap", () => {
  const cap = MAX_ASSET_SELECTION;
  for (const hiddenCount of [0, 1, 2, 99, 199, 200]) {
    const hidden = Array.from({ length: hiddenCount }, (_, index) => `hidden:${index}`);
    for (const size of [0, 1, 2, 199, 200, 201, 205]) {
      const scope = visible.slice(0, size);
      const filled = selectAllAssets(hidden, scope);
      const remaining = Math.min(cap - hiddenCount, size);
      assert.deepEqual(filled, [...hidden, ...scope.slice(0, remaining)]);
      assert.deepEqual(assetSelectionScope(hidden, scope), { count: 0, capacity: remaining, all: false });
      assert.deepEqual(assetSelectionScope(filled, scope), { count: remaining, capacity: remaining, all: remaining > 0 });
      assert.equal(allAssetsSelected(filled, scope), remaining > 0);
      assert.deepEqual(selectAllAssets(filled, scope), hidden);
    }
  }
});

test("select all after a refresh keeps hidden selections and can clear every visible selection it filled", () => {
  for (const hiddenCount of [1, 2, MAX_ASSET_SELECTION - 1, MAX_ASSET_SELECTION]) {
    const hidden = Array.from({ length: hiddenCount }, (_, i) => `asset:${1000 + i}`);
    const room = MAX_ASSET_SELECTION - hiddenCount;
    for (const size of new Set([0, 1, Math.max(0, room - 1), room, room + 1, visible.length])) {
      const category = visible.slice(0, size);
      const reachable = Math.min(room, size);
      for (const count of new Set([0, Math.floor(reachable / 2), reachable])) {
        const selected = category.slice(size - count);
        const initial = [...selected, ...hidden];
        const full = reachable > 0 && count === reachable;
        const message = JSON.stringify({ hiddenCount, size, count });
        assert.equal(allAssetsSelected(initial, category), full, message);
        const next = selectAllAssets(initial, category);
        if (full || reachable === 0) {
          assert.deepEqual(next, hidden, message);
        } else {
          assert.deepEqual(next, [...initial, ...category.slice(0, reachable - count)], message);
          assert.deepEqual(selectAllAssets(next, category), hidden, message);
        }
      }
    }
  }
});

test("bulk selection in a category preserves selected items, fills spare slots in order and toggles off", () => {
  for (const size of [1, 2, MAX_ASSET_SELECTION - 1, MAX_ASSET_SELECTION, MAX_ASSET_SELECTION + 1, visible.length]) {
    const category = visible.slice(0, size);
    for (const order of [category, [...category].reverse()]) {
      for (const count of [0, 1, Math.floor(size / 2), Math.min(MAX_ASSET_SELECTION, size)]) {
        const initial = order.slice(size - count);
        const selected = selectAllAssets(initial, order);
        if (count === Math.min(size, MAX_ASSET_SELECTION)) {
          assert.deepEqual(selected, []);
          continue;
        }
        assert.deepEqual(selected.slice(0, count), initial);
        assert.deepEqual(selected.slice(count), order.slice(0, Math.min(size, MAX_ASSET_SELECTION) - count));
        assert.deepEqual(parseBody({ keys: selected }, identityBodies.assetKeys), { keys: selected });
        assert.ok(allAssetsSelected(selected, order));
        assert.deepEqual(selectAllAssets(selected, order), []);
      }
    }
  }
});
