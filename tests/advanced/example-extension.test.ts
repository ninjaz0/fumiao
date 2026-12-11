import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  contributesSchema,
  contributionProblems,
  packageContributions,
  programActionOutputSchema,
  viewSchema,
  type View,
} from "@fumiao/plugin-sdk/contributions.js";
import { manifestSchema } from "@fumiao/plugin-sdk/index.js";
import {
  loadProgram,
  programLimits,
  runProgram,
} from "@fumiao/platform/plugin-program.js";
import { hostLimits } from "@fumiao/platform/plugin-host.js";
import { DomainError } from "@fumiao/platform/security.js";
import { validator } from "@fumiao/plugin-sdk/json-schema.js";
import { validOriginalRemoteModels } from "@fumiao/platform/remote-provider/original.js";

const directory = new URL("../../plugins/example-extension/", import.meta.url);
const bytes = readFileSync(
  new URL("example-extension.fmplugin.json", directory),
);
const pkg = JSON.parse(bytes.toString("utf8"));
const contributions = packageContributions(pkg);
const settings = contributions.settings!;

function page(id: string) {
  const found = contributions.settingsPages.find((page) => page.id === id);
  assert.ok(found, id);
  return found;
}

test("the release digest, remote model and packaged contributions match their contracts", () => {
  const update = JSON.parse(
    readFileSync(new URL("update.json", directory), "utf8"),
  );
  assert.equal(update.package, "example-extension.fmplugin.json");
  assert.equal(update.id, pkg.id);
  assert.equal(update.version, pkg.version);
  assert.equal(update.sha256, createHash("sha256").update(bytes).digest("hex"));
  const manifest = manifestSchema.parse(pkg.remote.manifest);
  assert.equal(manifest.id, pkg.id);
  assert.equal(manifest.version, pkg.adapterVersion);
  assert.equal(manifest.mode, "request");
  assert.ok(validOriginalRemoteModels(manifest));
  assert.equal(pkg.settingsPage, undefined);
  assert.equal(pkg.adapterModule, undefined);
  const parsed = contributesSchema.parse(pkg.contributes);
  assert.deepEqual(
    contributionProblems(parsed, {
      mode: manifest.mode,
      hasProgram: !!pkg.program,
    }),
    [],
  );
  assert.deepEqual(contributions, parsed);
  assert.deepEqual(contributions.hostCapabilities, ["data"]);
  assert.deepEqual(
    contributions.settingsPages.map((page) => page.id),
    ["display", "overview", "notes"],
  );
});

type Note = { id: string; text: string; savedAt: string };

const collectionKey = "notes-v2";
const visibleLegacyLimit = programLimits.hostCalls - 2;
const migrationBatch = 14;
const noteSaved = { notice: "备注已保存" };
const noteRemoved = { notice: "备注已删除" };
const migrationNotice = "部分旧备注将在下次保存或删除备注时显示。";
const fullNotice = {
  notice: "备注存储空间已满（最多 256 KB），请先删除部分备注后再保存。",
};

function newNote(number: number, text: string): Note {
  return { id: `note/${String(number).padStart(6, "0")}`, text, savedAt: "" };
}

function legacyNotes(count: number): Note[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `notes/${String(i + 1).padStart(6, "0")}`,
    text: `old ${i + 1}`,
    savedAt: "2026-11-22",
  }));
}

function legacyEntries(notes: Note[]): [string, Omit<Note, "id">][] {
  return notes.map(({ id, ...value }) => [id, value]);
}

function valueBytes(value: unknown) {
  return Buffer.byteLength(JSON.stringify(value));
}

function notesHost(entries: [string, unknown][] = []) {
  const program = page("notes").program;
  const store = new Map(entries);
  const read = ["data.get", "data.list"];
  const write = [...read, "data.put", "data.delete"];
  let calls = 0;
  let writes = 0;
  const host = async (name: string, [key, value]: unknown[]) => {
    calls++;
    assert.ok(typeof key === "string");
    switch (name) {
      case "data.get":
        return store.get(key) ?? null;
      case "data.list": {
        const keys = [...store.keys()]
          .filter((id) => id.startsWith(key))
          .sort();
        return {
          keys: keys.slice(0, hostLimits.dataListKeys),
          more: keys.length > hostLimits.dataListKeys,
        };
      }
      case "data.put":
        writes++;
        if (valueBytes(value) > hostLimits.dataValueBytes)
          throw new DomainError(413, "保存的值超过 256 KB");
        if (!store.has(key) && store.size >= hostLimits.dataPluginKeys)
          throw new DomainError(413, "插件数据超过容量上限");
        store.set(key, value);
        return true;
      case "data.delete":
        writes++;
        return store.delete(key);
      default:
        assert.fail(`Unexpected host call ${name}`);
    }
  };
  return {
    store,
    get calls() {
      return calls;
    },
    get writes() {
      return writes;
    },
    async view() {
      calls = 0;
      return viewSchema.parse(
        await runProgram(program, "view", [{}], read, host),
      );
    },
    async act(action: string, payload: object = {}) {
      calls = 0;
      return programActionOutputSchema.parse(
        await runProgram(program, "action", [action, payload, {}], write, host),
      );
    },
  };
}

function noteLists(view: View) {
  return view.blocks.flatMap((block) => block.type === "list" ? [block] : []);
}

function assertVisibleNotes(view: View, expected: Note[]) {
  const rows = noteLists(view).flatMap((block) => block.rows);
  assert.deepEqual(
    rows.map((row) => ({
      id: row.id,
      title: row.title,
      detail: row.detail,
      savedAt: row.status,
      remove: row.actions[0]?.action,
      payload: row.actions[0]?.payload,
      confirmation: row.actions[0]?.confirm?.summary,
    })),
    expected.map(({ id, text, savedAt }) => ({
      id,
      title: text.slice(0, 120),
      detail: text.length > 120 ? text : undefined,
      savedAt,
      remove: "remove-note",
      payload: { key: id },
      confirmation: text,
    })),
  );
  return rows;
}

test("the notes page keeps its own data through the host", async () => {
  const host = notesHost();
  assertVisibleNotes(await host.view(), []);
  assert.deepEqual(await host.act("add-note", { text: " 第一条 " }), noteSaved);
  await host.act("add-note", { text: "第二条" });
  const [first] = assertVisibleNotes(await host.view(), [
    newNote(1, "第一条"),
    newNote(2, "第二条"),
  ]);
  await host.act(first.actions[0].action, first.actions[0].payload);
  await host.act("add-note", { text: "第三条" });
  assertVisibleNotes(await host.view(), [
    newNote(2, "第二条"),
    newNote(3, "第三条"),
  ]);
  const before = structuredClone(host.store);
  await assert.rejects(host.act("add-note", { text: "  " }));
  assert.deepEqual(host.store, before);
  assert.deepEqual(
    page("notes").actions.map((action) => action.kind),
    ["program", "program"],
  );
});

for (const legacyCount of [0, 40, 60, 220]) {
  test(`notes remain usable with ${legacyCount} legacy notes and 60 new notes`, async () => {
    const legacy = legacyNotes(legacyCount);
    const host = notesHost(legacyEntries(legacy));
    const initial = await host.view();
    assert.equal(initial.primary, undefined);
    assert.equal(
      initial.description,
      legacyCount > visibleLegacyLimit ? migrationNotice : undefined,
    );
    assertVisibleNotes(initial, legacy.slice(0, visibleLegacyLimit));

    if (legacyCount) {
      const temporary = newNote(1, "during migration");
      assert.deepEqual(
        await host.act("add-note", { text: temporary.text }),
        noteSaved,
      );
      const rows = assertVisibleNotes(await host.view(), [
        ...legacy.slice(0, visibleLegacyLimit + migrationBatch),
        temporary,
      ]);
      const remove = rows.at(-1)?.actions[0];
      assert.ok(remove);
      assert.deepEqual(
        await host.act(remove.action, remove.payload),
        noteRemoved,
      );
      assertVisibleNotes(
        await host.view(),
        legacy.slice(0, visibleLegacyLimit + 2 * migrationBatch),
      );
    }

    const added = [];
    for (let i = 1; i <= 60; i++) {
      const note = newNote(i + Number(legacyCount > 0), `new ${i}`);
      added.push(note);
      assert.deepEqual(
        await host.act("add-note", { text: note.text }),
        noteSaved,
      );
      if ((legacyCount === 60 && i === 3) || [32, 40, 60].includes(i)) {
        const complete = await host.view();
        assert.equal(complete.description, undefined);
        assertVisibleNotes(complete, [...legacy, ...added]);
        assert.deepEqual([...host.store.keys()], [collectionKey]);
      }
    }

    const expected = [...legacy, ...added];
    const rows = assertVisibleNotes(await host.view(), expected);
    for (const row of [rows[0], rows[rows.length - 1]]) {
      const remove = row.actions[0];
      assert.deepEqual(
        await host.act(remove.action, remove.payload),
        noteRemoved,
      );
    }
    const before = structuredClone(host.store);
    await assert.rejects(host.act("add-note", { text: " " }));
    await assert.rejects(host.act("unknown"));
    assert.deepEqual(host.store, before);
    assertVisibleNotes(await host.view(), expected.slice(1, -1));
  });
}

for (const [legacyCount, savedCount, listSizes] of [
  [29, 170, [199]],
  [30, 170, [200]],
  [31, 171, [200, 1]],
] as const) {
  test(`the notes view handles ${legacyCount} legacy keys and list sizes ${listSizes.join("+")}`, async () => {
    const legacy = legacyNotes(legacyCount);
    const visibleLegacy = legacy.slice(0, visibleLegacyLimit);
    const notes = Array.from({ length: savedCount }, (_, i) =>
      newNote(i + 1, `saved ${i + 1}`),
    );
    const host = notesHost([
      ...legacyEntries(legacy),
      [collectionKey, { next: savedCount + 1, notes }],
    ]);
    const view = await host.view();
    assert.equal(
      view.description,
      legacyCount === 31 ? migrationNotice : undefined,
    );
    assert.deepEqual(
      noteLists(view).map((block) => block.rows.length),
      listSizes,
    );
    assertVisibleNotes(view, [...visibleLegacy, ...notes]);
    assert.equal(host.writes, 0);
  });
}

for (const [keyCount, legacyCount, removeNumber, migratedCount] of [
  [hostLimits.dataPluginKeys - 1, 13, null, 13],
  [hostLimits.dataPluginKeys, 14, null, 14],
  [hostLimits.dataPluginKeys, 1, 1, 0],
  [hostLimits.dataPluginKeys, 15, 14, 14],
  [hostLimits.dataPluginKeys, hostLimits.dataPluginKeys, null, 14],
  [
    hostLimits.dataPluginKeys,
    hostLimits.dataPluginKeys,
    hostLimits.dataPluginKeys,
    14,
  ],
] as const) {
  const action = removeNumber === null ? "add-note" : "remove-note";
  test(`${action} creates the collection with ${keyCount} keys and ${legacyCount} legacy notes`, async () => {
    const legacy = legacyNotes(legacyCount);
    const unrelated: [string, unknown][] = Array.from(
      { length: keyCount - legacyCount },
      (_, i) => [`other/${i}`, { text: `unrelated ${i}` }],
    );
    const host = notesHost([...unrelated, ...legacyEntries(legacy)]);
    const target = removeNumber === null ? undefined : legacy[removeNumber - 1];
    const added = target ? [] : [newNote(1, "new")];
    const eligible = legacy.filter((note) => note.id !== target?.id);
    const migrated = eligible.slice(0, migratedCount);
    const remaining = eligible.slice(migratedCount);

    if (target) {
      assert.deepEqual(await host.act(action, { key: target.id }), noteRemoved);
      if (migratedCount === migrationBatch)
        assert.equal(host.calls, programLimits.hostCalls);
    } else {
      assert.deepEqual(
        await host.act(action, { text: added[0].text }),
        noteSaved,
      );
    }
    assert.deepEqual(
      host.store,
      new Map<string, unknown>([
        ...unrelated,
        ...legacyEntries(remaining),
        [
          collectionKey,
          { next: added.length + 1, notes: [...added, ...migrated] },
        ],
      ]),
    );
    assertVisibleNotes(await host.view(), [
      ...migrated,
      ...remaining.slice(0, visibleLegacyLimit),
      ...added,
    ]);
  });
}

function collectionBeforeSaving(
  text: string,
  migrated: Note[] = [],
  headroomOffset = 0,
) {
  const notes = Array.from({ length: 600 }, (_, i) =>
    newNote(i + 1, "中😀".repeat(50)),
  );
  const saved = { next: notes.length + 1, notes };
  const added = newNote(saved.next, text);
  const afterSave = {
    next: saved.next + 1,
    notes: [...notes, added, ...migrated],
  };
  const target = hostLimits.dataValueBytes - headroomOffset;
  let padding = target - valueBytes(afterSave);
  for (const note of notes) {
    const count = Math.min(200 - note.text.length, padding);
    note.text += "a".repeat(count);
    padding -= count;
    if (padding === 0) break;
  }
  assert.equal(valueBytes(afterSave), target);
  return { saved, added };
}

for (const headroomOffset of [-1, 0, 1]) {
  test(`adding a note with byte headroom offset ${headroomOffset}`, async () => {
    const text = '中😀é\\"'.repeat(24);
    const { saved, added } = collectionBeforeSaving(text, [], headroomOffset);
    const host = notesHost([[collectionKey, saved]]);
    let remaining = saved.notes;
    if (headroomOffset < 0) {
      const before = structuredClone(host.store);
      assert.deepEqual(await host.act("add-note", { text }), fullNotice);
      assert.equal(host.writes, 0);
      assert.deepEqual(host.store, before);
      const [first] = assertVisibleNotes(await host.view(), saved.notes);
      const remove = first.actions[0];
      assert.deepEqual(
        await host.act(remove.action, remove.payload),
        noteRemoved,
      );
      remaining = saved.notes.slice(1);
    }
    assert.deepEqual(await host.act("add-note", { text }), noteSaved);
    const expected = { next: saved.next + 1, notes: [...remaining, added] };
    assert.deepEqual(host.store, new Map([[collectionKey, expected]]));
    if (headroomOffset >= 0)
      assert.equal(
        valueBytes(host.store.get(collectionKey)),
        hostLimits.dataValueBytes - headroomOffset,
      );
    assertVisibleNotes(await host.view(), expected.notes);
  });
}

test("migration fills the last available collection bytes and keeps the next legacy note", async () => {
  const legacy = legacyNotes(2);
  const [first, second] = legacy;
  const { saved, added } = collectionBeforeSaving("保存😀", [first]);
  const host = notesHost([...legacyEntries(legacy), [collectionKey, saved]]);
  assert.deepEqual(await host.act("add-note", { text: added.text }), noteSaved);
  assert.deepEqual(
    host.store,
    new Map<string, unknown>([
      ...legacyEntries([second]),
      [
        collectionKey,
        { next: saved.next + 1, notes: [...saved.notes, added, first] },
      ],
    ]),
  );
  assert.equal(
    valueBytes(host.store.get(collectionKey)),
    hostLimits.dataValueBytes,
  );
  const rows = assertVisibleNotes(await host.view(), [
    ...legacy,
    ...saved.notes,
    added,
  ]);
  const remove = rows[legacy.length].actions[0];
  assert.deepEqual(await host.act(remove.action, remove.payload), noteRemoved);
  assert.deepEqual(
    host.store,
    new Map([
      [
        collectionKey,
        {
          next: saved.next + 1,
          notes: [...saved.notes.slice(1), added, first, second],
        },
      ],
    ]),
  );
  assertVisibleNotes(await host.view(), [
    ...legacy,
    ...saved.notes.slice(1),
    added,
  ]);
});

test("the global form shows schema defaults and saves the displayed revision", async () => {
  const display = page("display");
  const run = await loadProgram(display.program);
  for (const [values, revision] of [
    [{}, 0],
    [{ labelMode: "id" }, 7],
  ] as const) {
    assert.ok(validator.validate(settings.global!, values));
    const view = viewSchema.parse(
      run("view", { settings: { global: { values, revision } } }),
    );
    const form = view.blocks[0];
    assert.equal(form.type, "form");
    assert.equal(form.revision, revision);
    assert.deepEqual(display.actions, [
      { id: form.submit.action, kind: "settings", scope: "global" },
    ]);
    const [field] = form.fields;
    assert.equal(field.name, "labelMode");
    assert.equal(field.value, revision === 0 ? "name" : "id");
    for (const option of field.options!) {
      assert.ok(
        validator.validate(settings.global!, { [field.name]: option.value }),
      );
    }
  }
});

test("the overview toggle changes only the workspace filter, including from an empty list", async () => {
  const overview = page("overview");
  const run = await loadProgram(overview.program);
  const workspace = {};
  assert.ok(validator.validate(settings.workspace!, workspace));
  assert.deepEqual(workspace, { showDisabled: true });
  const input = {
    models: [
      {
        id: "example-extension-image",
        label: "示例色卡",
        kind: "image",
        enabled: false,
      },
    ],
    settings: {
      global: { values: { labelMode: "name" }, revision: 5 },
      workspace: { values: workspace, revision: 2 },
    },
  };
  for (const showDisabled of [true, false]) {
    const view = viewSchema.parse(run("view", input));
    const list = view.blocks[0];
    assert.equal(list.type, "list");
    assert.deepEqual(
      list.rows.map((row) => row.title),
      showDisabled ? ["示例色卡"] : [],
    );
    assert.ok(list.empty);
    const button = view.primary!;
    assert.ok(button.confirm);
    assert.deepEqual(overview.actions, [
      { id: button.action, kind: "program" },
    ]);
    const result = programActionOutputSchema.parse(
      run("action", button.action, {}, input),
    );
    assert.deepEqual(result.settings, {
      workspace: { showDisabled: !showDisabled },
    });
    assert.ok(
      validator.validate(settings.workspace!, result.settings!.workspace),
    );
    input.settings.workspace.values = result.settings!.workspace!;
    input.settings.workspace.revision++;
  }
  input.settings.global.values.labelMode = "id";
  input.models[0].enabled = true;
  input.settings.workspace.values = { showDisabled: false };
  const [list] = viewSchema.parse(run("view", input)).blocks;
  assert.equal(list.type, "list");
  assert.equal(list.rows[0].title, input.models[0].id);
});

test("migration carries old preferences into the new schemas and preserves current values", async () => {
  const run = await loadProgram("({migrate:" + settings.migrate + "\n})");
  for (const [scope, old, expected] of [
    ["global", { useModelIds: true }, { labelMode: "id" }],
    ["global", { useModelIds: false }, { labelMode: "name" }],
    ["workspace", { includeDisabled: false }, { showDisabled: false }],
    ["workspace", { includeDisabled: true }, { showDisabled: true }],
  ] as const) {
    const migrated = run("migrate", old, {
      scope,
      from: "1.0.0",
      to: pkg.version,
    });
    assert.deepEqual(migrated, expected);
    assert.ok(validator.validate(settings[scope]!, migrated));
    assert.deepEqual(
      run("migrate", migrated, { scope, from: pkg.version, to: "1.2.0" }),
      expected,
    );
  }
});
