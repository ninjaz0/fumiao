import assert from "node:assert/strict";
import test from "node:test";
import { retryFingerprint, retryUid, settleRetry } from "../../apps/web/studio/state.js";

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    values,
  };
}

test("a retry keeps its uid across reloads until the server accepts it", () => {
  const saved = storage();
  const space = { me: { id: 7 } as never, workspace_id: 3 };
  let created = 0;
  const create = () => `uid-${++created}`;
  const body = { prompt: "海浪", model: "m", params: { seconds: 8 }, uid: "x", price_revision: 2, max_charge: "1" };
  const fingerprint = retryFingerprint(body);
  // A lost response, then a reload: the next press sends the same uid.
  assert.equal(retryUid(saved, space, 41, fingerprint, create), "uid-1");
  assert.equal(retryUid(saved, space, 41, fingerprint, create), "uid-1");
  // A new quote for the same request is still the same submission.
  assert.equal(retryFingerprint({ ...body, price_revision: 3, max_charge: "2", uid: "y" }), fingerprint);
  // Another workspace or another version never shares it.
  assert.equal(retryUid(saved, { ...space, workspace_id: 4 }, 41, fingerprint, create), "uid-2");
  assert.equal(retryUid(saved, space, 42, fingerprint, create), "uid-3");
  // Changed inputs are a new submission.
  assert.equal(retryUid(saved, space, 41, retryFingerprint({ ...body, prompt: "山谷" }), create), "uid-4");
  // Once accepted, generating again starts a new one.
  settleRetry(saved, space, 41);
  assert.equal(retryUid(saved, space, 41, fingerprint, create), "uid-5");
});
