import assert from "node:assert/strict";
import test from "node:test";
import {
  createNativeDraftHistory,
  editChatDraft,
  readChatDraft,
  restoreDraftSnapshot,
  storeChatDraft,
  type ChatDraft,
  type ChatReference,
  type DraftRange,
  type HistoryCommand,
} from "../../apps/web/canvas-editor/chat/mentions.js";

// The model represents an explicit picker binding as ownership of its UTF-16
// code units. Replacing text inserts unowned units, even if the spelling agrees.
type Unit = { char: string; owner?: ChatReference };
type History = ReturnType<typeof createNativeDraftHistory>;

function units(text: string, owner?: ChatReference): Unit[] {
  return text.split("").map((char) => ({ char, owner }));
}

function draftText(model: Unit[]) {
  return model.map(({ char }) => char).join("");
}

function modelMentions(model: Unit[]) {
  const owners = new Set(model.flatMap(({ owner }) => (owner ? [owner] : [])));
  return [...owners].flatMap((owner) => {
    const start = model.findIndex((unit) => unit.owner === owner);
    const length = owner.label.length + 1;
    const matching = model.slice(start, start + length);
    return matching.length === length &&
      matching.every((unit) => unit.owner === owner)
      ? [{ ...owner, start }]
      : [];
  });
}

function assertDraft(draft: ChatDraft, model: Unit[], witness: string) {
  assert.equal(draft.text, draftText(model), witness);
  assert.deepEqual(draft.mentions, modelMentions(model), witness);
}

function collapsed(at: number): DraftRange {
  return { start: at, end: at };
}

function replace(model: Unit[], { start, end }: DraftRange, insert: Unit[]) {
  const edited = [...model.slice(0, start), ...insert, ...model.slice(end)];
  const surviving = new Set(modelMentions(edited).map(({ id }) => id));
  return edited.map((unit) =>
    unit.owner && !surviving.has(unit.owner.id) ? { char: unit.char } : unit,
  );
}

function pick(draft: ChatDraft, reference: ChatReference, native: History) {
  const at = draft.text.length;
  const text = draft.text + "@" + reference.label + " ";
  return editChatDraft(
    draft,
    text,
    text.length,
    {
      selection: collapsed(at),
      picked: { ...reference, start: at },
    },
    native,
  );
}

function restore(
  draft: ChatDraft,
  native: History,
  command: HistoryCommand,
  model: Unit[],
  selection: DraftRange,
  witness: string,
) {
  const result = restoreDraftSnapshot(draft, command, collapsed(0), native, {
    text: draftText(model),
    selection,
  });
  assert.ok(result, witness);
  assertDraft(result.draft, model, witness);
  return result.draft;
}

function withSameLabel(label: string, prefix: string) {
  const native = createNativeDraftHistory();
  const a: ChatReference = { kind: "node", id: "A", label };
  const b: ChatReference = { kind: "script", id: "B", label };
  const draft = pick(
    pick({ text: prefix, mentions: [] }, a, native),
    b,
    native,
  );
  const model = [
    ...units(prefix),
    ...units("@" + label, a),
    ...units(" "),
    ...units("@" + label, b),
    ...units(" "),
  ];
  return { draft, model, native };
}

test("generated canvas splices keep only untouched picker bindings", () => {
  for (const label of ["x", "视频 2", "👋"]) {
    for (const prefix of ["", "🧪\n"]) {
      const { draft, model } = withSameLabel(label, prefix);
      for (let start = 0; start <= model.length; start++) {
        for (let end = start; end <= model.length; end++) {
          for (const insertion of [
            "",
            "y",
            "@" + label,
            draft.text.slice(start, end),
          ]) {
            const selection = { start, end };
            const expected = replace(model, selection, units(insertion));
            const witness = JSON.stringify({
              label,
              prefix,
              selection,
              insertion,
            });
            const next = editChatDraft(
              draft,
              draftText(expected),
              start + insertion.length,
              { selection },
            );
            assertDraft(next, expected, witness);
          }
        }
      }
    }
  }
});

test("generated canvas native undo restores intermediate typing states and picker IDs", () => {
  for (const label of ["x", "视频 2", "👋"]) {
    for (const prefix of ["", "🧪 "]) {
      for (const side of ["inside", "after"]) {
        const { draft, model, native } = withSameLabel(label, prefix);
        const at = side === "inside" ? prefix.length + 1 : model.length;
        const first = replace(model, collapsed(at), units("x"));
        const second = replace(first, collapsed(at + 1), units("y"));
        const intermediate = editChatDraft(
          draft,
          draftText(first),
          at + 1,
          { selection: collapsed(at) },
          native,
        );
        const edited = editChatDraft(
          intermediate,
          draftText(second),
          at + 2,
          {
            selection: collapsed(at + 1),
            coalesce: true,
          },
          native,
        );
        const witness = JSON.stringify({ label, prefix, side });

        // The browser may split two inputs that the app coalesced for persisted undo.
        const oneUndo = restore(
          edited,
          native,
          "undo",
          first,
          collapsed(at + 1),
          witness,
        );
        const twoUndos = restore(
          oneUndo,
          native,
          "undo",
          model,
          collapsed(at),
          witness,
        );
        const oneRedo = restore(
          twoUndos,
          native,
          "redo",
          first,
          collapsed(at + 1),
          witness,
        );
        restore(oneRedo, native, "redo", second, collapsed(at + 2), witness);
      }
    }
  }
});

test("generated canvas picker history survives a reload and keeps equal labels distinct", (t) => {
  const previous = Object.getOwnPropertyDescriptor(
    globalThis,
    "sessionStorage",
  );
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });

  for (const label of ["x", "视频 2", "👋"]) {
    const native = createNativeDraftHistory();
    const unbound = units("@" + label + " ");
    for (const kind of ["node", "script"] as const) {
      const owner: ChatReference = { kind, id: kind, label };
      const bound = [...units("@" + label, owner), ...units(" ")];
      const selection = { start: 0, end: unbound.length };
      const plain = editChatDraft(
        { text: "", mentions: [] },
        draftText(unbound),
        unbound.length,
        {
          selection: collapsed(0),
        },
        native,
      );
      const picked = editChatDraft(
        plain,
        draftText(bound),
        bound.length,
        {
          selection,
          picked: { ...owner, start: 0 },
        },
        native,
      );
      storeChatDraft("property", picked);
      const remount = createNativeDraftHistory();
      const restored = readChatDraft("property");
      const witness = JSON.stringify({ label, kind });
      assertDraft(restored, bound, witness);
      const undoPick = restoreDraftSnapshot(
        restored,
        "undo",
        collapsed(bound.length),
        remount,
      );
      assert.ok(undoPick, witness);
      assertDraft(undoPick.draft, unbound, witness);
      const undoTyping = restoreDraftSnapshot(
        undoPick.draft,
        "undo",
        selection,
        remount,
      );
      assert.ok(undoTyping, witness);
      assertDraft(undoTyping.draft, [], witness);
      const redoTyping = restoreDraftSnapshot(
        undoTyping.draft,
        "redo",
        collapsed(0),
        remount,
      );
      assert.ok(redoTyping, witness);
      const redoPick = restoreDraftSnapshot(
        redoTyping.draft,
        "redo",
        selection,
        remount,
      );
      assert.ok(redoPick, witness);
      assertDraft(redoPick.draft, bound, witness);
    }
  }
});

test("generated canvas native history keeps untouched bindings past both snapshot budgets", () => {
  for (const label of ["x", "视频 2", "👋"]) {
    for (const [prefixLength, count] of [
      [0, 49],
      [0, 50],
      [0, 52],
      [11_000, 7],
      [11_000, 9],
    ]) {
      for (const order of ["tail then head", "head then tail"]) {
        const prefix = "p".repeat(prefixLength);
        let { draft, model, native } = withSameLabel(label, prefix);
        const steps: {
          before: Unit[];
          after: Unit[];
          at: number;
          length: number;
        }[] = [];
        for (let i = 0; i < count; i++) {
          const atHead =
            order === "tail then head" ? i === count - 2 : i === count - 1;
          const at = atHead ? prefix.length : model.length;
          const insertion = i % 2 ? "@" + label + " " : "z";
          const before = model;
          model = replace(before, collapsed(at), units(insertion));
          draft = editChatDraft(
            draft,
            draftText(model),
            at + insertion.length,
            {
              selection: collapsed(at),
            },
            native,
          );
          steps.push({ before, after: model, at, length: insertion.length });
        }

        const witness = JSON.stringify({ label, prefixLength, count, order });
        for (const [i, step] of Array.from(steps.entries()).reverse()) {
          draft = restore(
            draft,
            native,
            "undo",
            step.before,
            collapsed(step.at),
            `${witness} undo ${i}`,
          );
        }
        for (const [i, step] of steps.entries()) {
          draft = restore(
            draft,
            native,
            "redo",
            step.after,
            collapsed(step.at + step.length),
            `${witness} redo ${i}`,
          );
        }
      }
    }
  }
});

test("generated canvas native undo never rebinds an edited label after snapshot eviction", () => {
  for (const label of ["x", "视频 2", "👋"]) {
    for (const count of [7, 9]) {
      const prefix = "p".repeat(11_000);
      const { draft, model, native } = withSameLabel(label, prefix);
      const at = prefix.length + 1;
      const changed = replace(model, collapsed(at), units("x"));
      let edited = editChatDraft(
        draft,
        draftText(changed),
        at + 1,
        { selection: collapsed(at) },
        native,
      );
      for (let i = 0; i < count; i++) {
        edited = editChatDraft(
          edited,
          edited.text + "z",
          edited.text.length + 1,
          {
            selection: collapsed(edited.text.length),
          },
          native,
        );
      }
      const witness = JSON.stringify({ label, count });
      for (let i = count - 1; i >= 0; i--) {
        edited = restore(
          edited,
          native,
          "undo",
          [...changed, ...units("z".repeat(i))],
          collapsed(changed.length + i),
          `${witness} undo tail ${i}`,
        );
      }
      const plain = model.map((unit) =>
        unit.owner?.id === "A" ? { char: unit.char } : unit,
      );
      restore(
        edited,
        native,
        "undo",
        plain,
        collapsed(at),
        `${witness} undo inside mention`,
      );
    }
  }
});
