import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { one } from "@fumiao/platform/db.js";
import { chatsFixture } from "../../tests/helpers/chats.js";

const canvases = "/api/canvases";
const note = "editor-note";
const requireRejection = process.argv.includes("--require-stale-rejection");
const histories = [
  { title: "Storyboard", savedEdits: 1 },
  { title: "Product cards", savedEdits: 2 },
];

function edit(basis, title) {
  return {
    expected_revision: basis.revision,
    title,
    document: {
      ...basis.document,
      nodes: [
        ...basis.document.nodes.filter(({ id }) => id !== note),
        { id: note, type: "text", x: 360, y: 0, text: title },
      ],
    },
  };
}

function savedState({ title, revision, document }) {
  return { title, revision, document };
}

function assertSaved(project, title, revision) {
  assert.equal(project.revision, revision);
  assert.equal(project.title, title);
  assert.equal(
    project.document.nodes.find(({ id }) => id === note)?.text,
    title,
  );
}

function ok(response) {
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body;
}

const f = await chatsFixture();
try {
  await f.db.query(
    "INSERT INTO studio_plugin_profile(mode) VALUES('compatible') ON CONFLICT DO NOTHING",
  );
  const png = await sharp({
    create: { width: 47, height: 23, channels: 3, background: "#c13428" },
  })
    .png()
    .toBuffer();
  const asset = await f.p.upload(f.admin, f.workspace.id, png, "image/png");
  const media = await one(f.db, "SELECT public_id FROM assets WHERE id=$1", [
    asset.id,
  ]);

  const get = async (id) => ok(await f.request("GET", `${canvases}/${id}`));
  const put = (id, body) =>
    f.request("PUT", `${canvases}/${id}/document`, body);
  const launch = (body) => f.request("POST", canvases, body);
  const save = async (id, basis, title) => {
    const saved = ok(await put(id, edit(basis, title)));
    assertSaved(saved, title, basis.revision + 1);
    return saved;
  };

  let overwrites = 0;
  for (const { title, savedEdits } of histories) {
    const creation = {
      uid: randomUUID(),
      tool: "describe",
      document: {
        nodes: [
          {
            id: "source-1-1",
            type: "image",
            x: 0,
            y: 0,
            media_id: media.public_id,
            use_media: true,
          },
        ],
      },
    };
    const original = ok(await launch(creation));
    assert.equal(original.workspace, Number(f.workspace.public_id));
    assert.equal(original.owner, Number(f.admin.public_id));
    let basis = original;
    for (let i = 1; i <= savedEdits; i++) {
      basis = await save(original.id, basis, `${title} original edit ${i}`);
    }
    const heldDraft = edit(basis, `${title} old tab draft`);
    const winner = await save(original.id, basis, `${title} live winner`);
    const liveLoser = await put(original.id, heldDraft);
    assert.equal(liveLoser.status, 409, JSON.stringify(liveLoser.body));
    assert.deepEqual(savedState(await get(original.id)), savedState(winner));
    const liveReplay = ok(await launch(creation));
    assert.equal(liveReplay.id, original.id);
    assert.deepEqual(savedState(liveReplay), savedState(winner));

    assert.equal(
      ok(await f.request("DELETE", `${canvases}/${original.id}`)).ok,
      true,
    );
    assert.equal(
      (await f.request("GET", `${canvases}/${original.id}`)).status,
      404,
    );
    const postDeleteReplay = await launch(creation);
    const replacement = [404, 409, 410].includes(postDeleteReplay.status)
      ? ok(await launch({ ...creation, uid: randomUUID() }))
      : ok(postDeleteReplay);
    assert.equal(replacement.workspace, original.workspace);
    assert.equal(replacement.owner, original.owner);
    let replacementSave = replacement;
    for (let i = 1; i <= savedEdits; i++) {
      replacementSave = await save(
        replacement.id,
        replacementSave,
        `${title} replacement edit ${i}`,
      );
    }
    const before = await get(replacement.id);
    assert.deepEqual(savedState(before), savedState(replacementSave));
    const stale = await put(original.id, heldDraft);
    const after = await get(replacement.id);
    if (stale.status === 200) {
      assert.equal(replacement.id, original.id);
      assert.equal(before.revision, heldDraft.expected_revision);
      assertSaved(after, heldDraft.title, before.revision + 1);
      overwrites++;
    } else {
      assert.ok([404, 409, 410].includes(stale.status), JSON.stringify(stale));
      assert.deepEqual(savedState(after), savedState(before));
    }
    console.log(
      JSON.stringify({
        history: title,
        liveLoserStatus: liveLoser.status,
        postDeleteReplayStatus: postDeleteReplay.status,
        reusedKey: replacement.id === original.id,
        staleBasis: heldDraft.expected_revision,
        replacementBefore: { title: before.title, revision: before.revision },
        staleStatus: stale.status,
        replacementAfter: { title: after.title, revision: after.revision },
        outcome:
          stale.status === 200
            ? "post-delete overwrite"
            : "stale edit rejected",
      }),
    );
  }
  if (requireRejection && overwrites > 0) {
    console.error("A stale save overwrote the replacement canvas.");
    process.exitCode = 1;
  }
} finally {
  await f.cleanup();
}
