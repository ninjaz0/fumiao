import assert from "node:assert/strict";
import { test } from "node:test";
import { chatFreshness } from "../../apps/web/canvas-editor/chat/freshness.js";

test("chat freshness accepts initial snapshots and rejects delayed older revisions", () => {
  const accept = chatFreshness();
  assert.equal(accept({ id: "chat", revision: 2 }), true);
  assert.equal(accept({ id: "chat", revision: 3 }), true);
  assert.equal(accept({ id: "chat", revision: 2 }), false);
  assert.equal(accept({ id: "chat", revision: 1 }), false);
  assert.equal(accept({ id: "chat", revision: 3 }), true);
});

test("equal revisions allow streaming messages and conversations have independent watermarks", () => {
  const accept = chatFreshness();
  assert.equal(accept({ id: "first", revision: 5 }), true);
  assert.equal(accept({ id: "first", revision: 5 }), true);
  assert.equal(accept({ id: "second", revision: 1 }), true);
  assert.equal(chatFreshness()({ id: "first", revision: 1 }), true);
});

test("a deleted revision rejects stale list entries and snapshots until a newer restore", () => {
  const accept = chatFreshness();
  const original = { id: "chat", revision: 1, updated: 1 };
  accept(original);
  const started = accept.startList();
  assert.equal(accept.remove({ id: "chat", revision: 2 }), true);
  assert.deepEqual(accept.reconcile([original], [], started), []);
  assert.equal(accept(original), false);
  assert.equal(accept({ id: "chat", revision: 2 }), false);
  const restored = { id: "chat", revision: 3, updated: 1 };
  assert.equal(accept(restored), true);
  assert.equal(accept.remove({ id: "chat", revision: 2 }), false);
  assert.deepEqual(accept.reconcile([original], [restored], started), [restored]);
});

test("a list predating restore cannot remove it, but a later empty list can", () => {
  const accept = chatFreshness();
  accept.remove({ id: "chat", revision: 2 });
  const started = accept.startList();
  const restored = { id: "chat", revision: 3, updated: 1 };
  accept(restored);
  assert.deepEqual(accept.reconcile([], [restored], started), [restored]);
  assert.deepEqual(accept.reconcile([restored], [restored], accept.startList()), [restored]);
  assert.deepEqual(accept.reconcile([], [restored], accept.startList()), []);
});

test("list reconciliation discovers remote chats and drops genuinely absent chats", () => {
  const accept = chatFreshness();
  const old = { id: "old", revision: 1, updated: 1 };
  const remote = { id: "remote", revision: 1, updated: 1 };
  accept(old);
  assert.deepEqual(accept.reconcile([remote], [old], accept.startList()), [remote]);
  assert.deepEqual(accept.reconcile([], [remote], accept.startList()), []);
});

test("a stale list retains newer known metadata without affecting other entries", () => {
  const accept = chatFreshness();
  const newer = { id: "chat", revision: 4, updated: 4 };
  accept(newer);
  assert.deepEqual(accept.reconcile([{ id: "chat", revision: 1, updated: 1 }], [newer], accept.startList()), [newer]);
  assert.deepEqual(accept.reconcile([], [], accept.startList()), []);
});

test("reconciliation sorts retained chats and incoming chats by updated descending", () => {
  const accept = chatFreshness();
  const started = accept.startList();
  const retained = { id: "retained", revision: 3, updated: 30 };
  const older = { id: "older", revision: 1, updated: 10 };
  const newest = { id: "newest", revision: 1, updated: 40 };
  accept(retained);
  assert.deepEqual(accept.reconcile([newest, older], [retained], started), [newest, retained, older]);
});

test("every three-event history keeps the greatest revision per chat, with deletion winning ties", () => {
  const events = ["first", "second"].flatMap(id =>
    [1, 2, 2_147_483_647].flatMap(revision =>
      [false, true].map(deleted => ({ id, revision, deleted }))));
  for (const first of events) {
    for (const second of events) {
      for (const third of events) {
        const accept = chatFreshness();
        const greatest = new Map<string, number>();
        for (const event of [first, second, third]) {
          const rank = 2 * event.revision + Number(event.deleted);
          const previous = greatest.get(event.id) ?? -1;
          const observed = event.deleted ? accept.remove(event) : accept(event);
          assert.equal(observed, rank >= previous, JSON.stringify({ first, second, third, event }));
          greatest.set(event.id, Math.max(previous, rank));
        }
      }
    }
  }
});

test("a history poll merges fresh, retained and deleted chats in descending update order", () => {
  for (const retainedTime of [1, 3, 5]) {
    for (const remoteTime of [2, 4, 6]) {
      for (const remoteFirst of [false, true]) {
        for (const includeStale of [false, true]) {
          const accept = chatFreshness();
          const start = accept.startList();
          const retained = { id: "local", revision: 3, updated: retainedTime };
          const remote = { id: "remote", revision: 1, updated: remoteTime };
          const removed = { id: "removed", revision: 2, updated: 7 };
          accept(retained);
          accept.remove(removed);
          const list = [removed, remote];
          if (includeStale) list.push({ ...retained, revision: 2, updated: 0 });
          if (remoteFirst) list.reverse();
          const expected = retainedTime > remoteTime ? [retained, remote] : [remote, retained];
          assert.deepEqual(accept.reconcile(list, [retained], start), expected);
        }
      }
    }
  }
});
