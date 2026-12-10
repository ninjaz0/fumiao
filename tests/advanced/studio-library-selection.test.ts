import assert from "node:assert/strict";
import test from "node:test";
import { identityBodies } from "@fumiao/original-api/contracts.js";
import { parseBody } from "@fumiao/original-api/validation.js";
import { MAX_ASSET_SELECTION } from "@fumiao/original-api/asset-limits";
import {
  allAssetsSelected,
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
