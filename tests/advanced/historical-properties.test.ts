import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  firstCanvasView,
  keepCanvasInView,
} from "../../apps/web/canvas-editor/selection.js";
import { newNode, type Doc } from "../../apps/web/canvas-editor/types.js";
import {
  detectAmbiguousShotMatches,
  parseScriptBreakdown,
  syncScriptBreakdownToCanvas,
  syncScriptDraftToCanvas,
  type ScriptSyncOptions,
} from "../../apps/web/canvas-editor/script-fusion.js";
import { chatFreshness } from "../../apps/web/canvas-editor/chat/freshness.js";
import { formatStorageBytes } from "../../apps/web/studio/storage-size.js";
import {
  allAssetsSelected,
  selectAllAssets,
} from "../../apps/web/studio/library-selection.js";
import {
  mediaDownloadFilename,
  contentDisposition,
} from "../../packages/plugin-sdk/src/media-filename.js";
import { MAX_ASSET_SELECTION } from "@fumiao/original-api/asset-limits";

test("3f81aa4 & 3f6d3d5: opening a translated board leaves its content at the same screen position", () => {
  for (const width of [320, 760, 761, 960, 1920])
    for (const height of [520, 900])
      for (const gap of [180, 360, 1200, 30_000])
        for (const dx of [-30_000, 37, 1400]) {
          const dy = -dx / 2;
          const nodes = [newNode("text", 0, 0, 1), newNode("text", gap, 0, 2)];
          const view = firstCanvasView(nodes, width, height)!;
          for (const n of nodes) {
            n.x += dx;
            n.y += dy;
          }
          const translated = firstCanvasView(nodes, width, height)!;
          assert.equal(translated.zoom, view.zoom);
          assert.ok(Math.abs(translated.x + dx * view.zoom - view.x) < 1e-7);
          assert.ok(Math.abs(translated.y + dy * view.zoom - view.y) < 1e-7);
          if (width >= 960 && gap === 180)
            assert.deepEqual(view, { x: 200, y: 140, zoom: 1 });
          if (gap === 30_000) {
            assert.ok(view.zoom >= 0.45);
            assert.equal(view.x, width <= 760 ? 64 : 200);
          }
        }
});

test("31d368f & 4b30247: collapsed groups frame like their visible cover, regardless of hidden content", () => {
  for (const width of [320, 761, 1440])
    for (const delta of [-80_000, -30, 0, 500, 80_000]) {
      const camera = { x: -8_000, y: -8_000, zoom: 1 };
      const group = {
        ...newNode("group", delta, -delta, 1),
        stack_collapsed: true,
      };
      const child = {
        ...newNode("video", -delta * 3, delta * 2, 1),
        parent_id: group.id,
      };
      const cover = {
        ...newNode("text", group.x, group.y, 1),
        width: 300,
        height: 220,
      };
      const fixed = keepCanvasInView([group, child], camera, width, 900);
      assert.deepEqual(fixed, keepCanvasInView([cover], camera, width, 900));
      assert.deepEqual(
        keepCanvasInView([group, child], fixed, width, 900),
        fixed,
      );
    }
});

test("6f0bd71 & d62ef03: every short revision trace agrees with the per-chat max, deletion wins ties", () => {
  const events = [
    { id: "a", revision: 1, removed: false },
    { id: "a", revision: 1, removed: true },
    { id: "a", revision: 2, removed: false },
    { id: "a", revision: 2, removed: true },
    { id: "b", revision: 1, removed: false },
    { id: "b", revision: 1, removed: true },
  ];
  for (let trace = 0; trace < events.length ** 4; trace++) {
    let n = trace;
    const actual = chatFreshness();
    const prior: typeof events = [];
    for (let step = 0; step < 4; step++) {
      const e = events[n % events.length];
      n = Math.floor(n / events.length);
      const dominates = prior.some(
        (p) =>
          p.id === e.id &&
          (p.revision > e.revision ||
            (p.revision === e.revision && p.removed && !e.removed)),
      );
      assert.equal(
        e.removed ? actual.remove(e) : actual(e),
        !dominates,
        "trace=" + trace,
      );
      prior.push(e);
    }
  }
});

test("fa7e1b0: late incoming rows cannot hide or reorder unrelated post-request rows", () => {
  for (const n of [1, 2, 5, 12])
    for (let split = 0; split <= n; split++) {
      const rows = Array.from({ length: n }, (_, i) => ({
        id: String(i),
        revision: i + 1,
        updated: (i * 7) % 13,
      }));
      const tracker = chatFreshness();
      const epoch = tracker.startList();
      const local = rows.slice(0, split);
      for (const row of local) tracker(row);
      const merged = tracker.reconcile(
        rows.slice(split).reverse(),
        local,
        epoch,
      );
      assert.deepEqual(
        merged,
        rows.slice().sort((a, b) => b.updated - a.updated),
      );
    }
});

test("c331019: MP4 names preserve their suffix and round-trip through UTF-8 disposition", () => {
  for (const atom of ["a", "镜", "📷", "é镜", "a📷"])
    for (const length of [1, 49, 50, 51, 66, 67, 199, 200, 201])
      for (const oldExt of ["", ".MOV", ".webm", ".MP4"]) {
        const stem = atom.repeat(length);
        const name = mediaDownloadFilename(
          "abcdefgh",
          " Video/MP4; codecs=avc1",
          stem + oldExt,
        );
        assert.ok(name.endsWith(".mp4"));
        assert.ok(stem.startsWith(name.slice(0, -4)));
        assert.ok(Buffer.byteLength(name) <= 204);
        assert.equal(
          mediaDownloadFilename("abcdefgh", "video/mp4", name),
          name,
        );
        const header = contentDisposition(name);
        assert.equal(
          decodeURIComponent(header.split("filename*=UTF-8''")[1]),
          name,
        );
      }
});

test("3ab1a22: displayed SI units preserve small nonzero usage and bound rounding error", () => {
  for (const [lo, hi, scale, unit] of [
    [0, 999, 1, "B"],
    [1000, 999999, 1000, "KB"],
    [1e6, 1e9 - 1, 1e6, "MB"],
    [1e9, 2e11, 1e9, "GB"],
  ] as const) {
    for (let i = 0; i <= 100; i++) {
      const bytes = lo + Math.floor(((hi - lo) * i) / 100);
      const [value, suffix] = formatStorageBytes(bytes).split(" ");
      assert.equal(suffix, unit);
      assert.ok(Math.abs(Number(value) * scale - bytes) <= scale * 0.05 + 1e-5);
      if (bytes) assert.ok(Number(value) > 0);
    }
  }
});

test("d37e1f6: select-all from an empty selection is capped, distinct, and reversible", () => {
  for (let size = 0; size <= MAX_ASSET_SELECTION + 3; size++) {
    const visible = Array.from({ length: size }, (_, i) => "asset:" + i);
    const wanted = visible.slice(0, MAX_ASSET_SELECTION);
    const selected = selectAllAssets([], visible);
    assert.deepEqual(selected, wanted);
    assert.equal(allAssetsSelected(selected, visible), size > 0);
    assert.deepEqual(selectAllAssets(selected, visible), []);
  }
});

test("94f37fd, 9f44087, 5db084d & c93a269: native undo/redo preserves same-label identities past both snapshot limits", async () => {
  const { createNativeDraftHistory, editChatDraft, restoreDraftSnapshot } =
    await import("../../apps/web/canvas-editor/chat/mentions.js");
  for (const token of ["@镜", "@📷"])
    for (const baseLength of [0, 11_000])
      for (const count of [4, 53, 60]) {
        const prefix = "p".repeat(baseLength);
        const initial = {
          text: prefix + token + token,
          mentions: ["a", "b"].map((id, i) => ({
            kind: "node" as const,
            id,
            label: token.slice(1),
            start: prefix.length + i * token.length,
          })),
        };
        let current: import("../../apps/web/canvas-editor/chat/mentions.js").ChatDraft =
          initial;
        const native = createNativeDraftHistory();
        const trace = [];
        for (let i = 0; i < count; i++) {
          const start = i % 3 === 1 ? 0 : current.text.length;
          const before = current.text;
          const add = i % 2 ? "x" : "🎨";
          const after = before.slice(0, start) + add + before.slice(start);
          current = editChatDraft(
            current,
            after,
            start + add.length,
            { selection: { start, end: start } },
            native,
          );
          trace.push({ before, after, start, end: start + add.length });
        }
        for (const { before, start, end } of [...trace].reverse()) {
          current = restoreDraftSnapshot(
            current,
            "undo",
            { start: end, end },
            native,
            { text: before, selection: { start, end: start } },
          )!.draft;
          assert.equal(current.text, before);
          assert.deepEqual(
            current.mentions.map((m) => [m.id, m.start]),
            ["a", "b"].map((id, i) => [
              id,
              before.indexOf(token) + i * token.length,
            ]),
          );
        }
        assert.deepEqual(current.mentions, initial.mentions);
        for (const { after, start, end } of trace) {
          current = restoreDraftSnapshot(
            current,
            "redo",
            { start, end: start },
            native,
            { text: after, selection: { start: end, end } },
          )!.draft;
          assert.equal(current.text, after);
          assert.deepEqual(
            current.mentions.map((m) => [m.id, m.start]),
            ["a", "b"].map((id, i) => [
              id,
              after.indexOf(token) + i * token.length,
            ]),
          );
        }
      }
});

test("d78db68: interleaving local calendar days preserves input order and distinct group keys", async () => {
  const { groupHistoryJobs } =
    await import("../../apps/web/studio/library-history.js");
  const now = new Date(2025, 0, 15, 12);
  const dates = [
    new Date(2024, 0, 15, 23),
    new Date(2025, 0, 15, 0),
    new Date(2025, 0, 15, 23),
    new Date(2025, 0, 16, 0),
  ];
  for (let trace = 0; trace < 4 ** 4; trace++) {
    const jobs = Array.from({ length: 4 }, (_, i) => ({
      id: i,
      created: +dates[Math.floor(trace / 4 ** i) % 4] / 1000,
    }));
    const groups = groupHistoryJobs(jobs, now);
    assert.deepEqual(
      groups.flatMap((g) => g.jobs),
      jobs,
    );
    assert.equal(new Set(groups.map((g) => g.key)).size, groups.length);
    for (const [i, group] of groups.entries()) {
      if (i) assert.notEqual(group.day, groups[i - 1].day);
      for (const job of group.jobs)
        assert.equal(new Date(job.created * 1000).toDateString(), group.day);
      assert.equal(group.label === "今天", group.day === now.toDateString());
    }
  }
});

test("77be2be: model settings guidance reflects the intersection of global and team enabled chat models", async () => {
  const { resolveChatConfigTarget } =
    await import("../../apps/web/canvas-editor/chat/guidance.js");
  for (let global = 0; global < 8; global++)
    for (let team = 0; team < 8; team++) {
      const ids = ["A", "B", "C"];
      const flags = (mask: number) => ({
        revision: 1,
        enabled: Object.fromEntries(
          ids.map((id, i) => [id, Boolean(mask & (1 << i))]),
        ),
      });
      const config = {
        studio_plugins: true,
        workspace_id: 4,
        model_groups: { chat: { kind: "chat", models: ids } },
        model_policy: flags(global),
        team_model_policies: { "4": flags(team) },
      };
      assert.equal(
        resolveChatConfigTarget(config),
        global & team ? "plugins" : "models",
      );
    }
});

test("5f5209b: reordering or dropping unique script lines keeps previously recorded takes with their exact text", async () => {
  const { parseScriptBreakdown, syncScriptBreakdownToCanvas } =
    await import("../../apps/web/canvas-editor/script-fusion.js");
  const lines = Array.from({ length: 4 }, (_, i) => ({
    id: "line" + i,
    speaker: "乘客",
    text: "台词" + i + "。",
    voice_id: "voice" + i,
    audio_job: i + 1,
  }));
  const shot = {
    ...newNode("video", 0, 0, 1),
    id: "shot",
    dialogue_lines: lines,
    extra_params: {
      script_doc_id: "script",
      script_shot_id: "sh_train",
      script_anchor: "S01-01",
    },
  };
  for (const a of lines)
    for (const b of lines) {
      // The parser intentionally starts a new shot after two dialogue turns.
      const order = [...new Set([a, b])];
      const text = [
        "△列车进站。 <!-- fm-shot:sh_train -->",
        ...order.map((l) => l.speaker + "：" + l.text),
      ].join("\n");
      const breakdown = parseScriptBreakdown(text, { docId: "script" });
      const result = syncScriptBreakdownToCanvas(
        { schemaVersion: 1, nodes: [shot], edges: [], shots: [shot.id] },
        breakdown,
        { includeAssets: false },
      );
      assert.deepEqual(
        result.document.nodes.find((n) => n.id === shot.id)?.dialogue_lines,
        order,
      );
    }
});

test("198681c0: copied shot markers keep the bound shot's ID in either marker position", async (t) => {
  const { parseScriptBreakdown, stampScriptShotIds } =
    await import("../../apps/web/canvas-editor/script-fusion.js");
  const marker = "<!--\tfm-shot:sh_train -->";
  const copies = [`  △列车进站。  ${marker}\t`, `  ${marker}\t\n▲乘客下车。`];
  const scene = "### S01 车站 夜 外";
  const fresh1 = "<!-- fm-shot:sh_00000001ab -->";
  const fresh2 = "<!-- fm-shot:sh_00000002ab -->";
  let draws = 0;
  t.mock.method(crypto, "randomUUID", () => `${String(++draws).padStart(8, "0")}-ab00-4000-8000-000000000000`);

  for (const first of copies) for (const second of copies) {
    const script = [scene, first, second].join("\n");
    const shots = parseScriptBreakdown(script).shots;
    assert.equal(shots.length, 2);
    for (const [preferred, firstMarker, secondMarker] of [
      [undefined, fresh1, fresh2],
      [{ sh_train: shots[0].lineStart }, marker, fresh1],
      [{ sh_train: shots[1].lineStart }, fresh1, marker],
    ] as const) {
      draws = 0;
      const result = stampScriptShotIds(script.replaceAll("\n", "\r\n"), preferred);
      const markdown = [scene, first.replace(marker, firstMarker), second.replace(marker, secondMarker)].join("\n");
      assert.deepEqual(result, { markdown, changed: true });
      assert.deepEqual(stampScriptShotIds(markdown.replaceAll("\n", "\r\n"), preferred), { markdown, changed: false });
      assert.equal(draws, preferred ? 1 : 2);
    }
  }

  draws = 0;
  const lines = [
    marker, "", "△等车。", "▲车门打开。", "<!-- fm-shot:sh_old -->",
    "### S02 车厢 夜 内", "△入座。  ", `▲发车。 ${marker}`,
  ];
  const result = stampScriptShotIds(lines.join("\n"), { sh_train: 1, sh_door: 4, sh_old: 7 });
  lines[3] = "▲车门打开。 <!-- fm-shot:sh_door -->";
  lines[6] = `△入座。   ${fresh1}`;
  lines[7] = `▲发车。 ${fresh2}`;
  assert.deepEqual(result, { markdown: lines.join("\n"), changed: true });
});

function mockShotIdDraws(t: TestContext, ...draws: ReturnType<typeof crypto.randomUUID>[]) {
  return t.mock.method(crypto, "randomUUID", () => {
    const draw = draws.shift();
    assert.ok(draw, "Unexpected UUID draw");
    return draw;
  });
}

const firstShotDraw = "01020304-ab00-4000-8000-000000000001";
const collidingShotDraw = "01020304-ab11-4000-8000-000000000002";
const secondShotDraw = "05060708-cd00-4000-8000-000000000003";
const thirdShotDraw = "09101112-ef00-4000-8000-000000000004";

for (const [name, draws] of [
  ["keep noncolliding draws in line order", [firstShotDraw, secondShotDraw]],
  ["retry when two UUIDs have the same marker prefix", [firstShotDraw, collidingShotDraw, secondShotDraw]],
] as const) {
  test(`script shot markers ${name}`, async (t) => {
    const { stampScriptShotIds } = await import("../../apps/web/canvas-editor/script-fusion.js");
    mockShotIdDraws(t, ...draws);
    const draft = "△列车进站。\n▲乘客下车。";
    const markdown = [
      "△列车进站。 <!-- fm-shot:sh_01020304ab -->",
      "▲乘客下车。 <!-- fm-shot:sh_05060708cd -->",
    ].join("\n");
    const stamped = stampScriptShotIds(draft);
    assert.deepEqual(stamped, { markdown, changed: true });
    assert.deepEqual(stampScriptShotIds(stamped.markdown), { markdown, changed: false });
  });
}

test("script shot markers retry copied IDs and distinct markers on later lines", async (t) => {
  const { stampScriptShotIds } = await import("../../apps/web/canvas-editor/script-fusion.js");
  mockShotIdDraws(t, firstShotDraw, secondShotDraw, thirdShotDraw);
  const draft = [
    "△乘客等车。 <!-- fm-shot:sh_01020304ab -->",
    "▲列车进站。 <!-- fm-shot:sh_01020304ab -->",
    "△车门打开。 <!-- fm-shot:sh_05060708cd -->",
  ];
  const preferred = { sh_01020304ab: 2 };
  const markdown = ["△乘客等车。 <!-- fm-shot:sh_09101112ef -->", ...draft.slice(1)].join("\n");
  const stamped = stampScriptShotIds(draft.join("\n"), preferred);
  assert.deepEqual(stamped, { markdown, changed: true });
  assert.deepEqual(stampScriptShotIds(stamped.markdown, preferred), { markdown, changed: false });
});

test("script shot markers reserve an unwritten binding for a later shot during sync", async (t) => {
  const {
    parseScriptBreakdown,
    resolvePreferredShotIdLines,
    stampScriptShotIds,
    syncScriptBreakdownToCanvas,
  } = await import("../../apps/web/canvas-editor/script-fusion.js");
  const docId = "train-script";
  const draft = "△列车进站。\n▲乘客下车。";
  const breakdown = parseScriptBreakdown(draft, { docId });
  const video = {
    ...newNode("video", 0, 0, 1),
    id: "passenger-shot",
    media_id: "c".repeat(32),
    extra_params: {
      script_doc_id: docId,
      script_shot_id: "sh_01020304ab",
      script_anchor: "S01-02",
      script_fingerprint: breakdown.shots[1].fingerprint,
    },
  };
  const doc = { schemaVersion: 1 as const, nodes: [video], edges: [], shots: [video.id] };
  const preferred = resolvePreferredShotIdLines(doc, breakdown);
  assert.deepEqual(preferred, { sh_01020304ab: 2 });

  const draw = mockShotIdDraws(t, firstShotDraw, secondShotDraw);
  const stamped = stampScriptShotIds(draft, preferred);
  const markdown = [
    "△列车进站。 <!-- fm-shot:sh_05060708cd -->",
    "▲乘客下车。 <!-- fm-shot:sh_01020304ab -->",
  ].join("\n");
  assert.deepEqual(stamped, { markdown, changed: true });
  assert.deepEqual(stampScriptShotIds(stamped.markdown, preferred), { markdown, changed: false });
  draw.mock.restore();

  const reviewed = parseScriptBreakdown(stamped.markdown, { docId });
  const synced = syncScriptBreakdownToCanvas(doc, reviewed, { includeAssets: false });
  assert.equal(synced.anchorToNodeId["S01-02"], video.id);
  assert.equal(synced.document.nodes.find((node) => node.id === video.id)?.media_id, video.media_id);
  const syncedShotIds = synced.shotNodeIds.map((id) =>
    synced.document.nodes.find((node) => node.id === id)?.extra_params?.script_shot_id,
  );
  assert.deepEqual(syncedShotIds, ["sh_05060708cd", "sh_01020304ab"]);
});

test("script shot markers reserve both saved IDs when two bindings name the same line", async (t) => {
  const { stampScriptShotIds } = await import("../../apps/web/canvas-editor/script-fusion.js");
  const preferred = { sh_01020304ab: 2, sh_05060708cd: 2 };
  mockShotIdDraws(t, firstShotDraw, secondShotDraw, thirdShotDraw);
  const stamped = stampScriptShotIds("△列车进站。\n▲乘客下车。", preferred);
  const [first, second] = stamped.markdown.split("\n");
  assert.equal(first, "△列车进站。 <!-- fm-shot:sh_09101112ef -->");
  assert.match(second, /fm-shot:sh_(01020304ab|05060708cd) -->$/u);
  assert.deepEqual(stampScriptShotIds(stamped.markdown, preferred), { markdown: stamped.markdown, changed: false });
});

test("script shot markers preserve a later table row's script or canvas ID during sync", async (t) => {
  const { parseScriptBreakdown, resolvePreferredShotIdLines, stampScriptShotIds, syncScriptBreakdownToCanvas } =
    await import("../../apps/web/canvas-editor/script-fusion.js");
  const docId = "train-table";
  const savedId = "sh_01020304ab";
  for (const binding of ["script", "canvas"]) {
    const storedInScript = binding === "script";
    const marker = storedInScript ? ` <!-- fm-shot:${savedId} -->` : "";
    const draft = `| 01 | S01 | 远景 | 5s | 列车进站 |\n| 02 | S01 | 中景 | 5s | 乘客下车${marker} |`;
    const parsed = parseScriptBreakdown(draft, { docId });
    assert.equal(parsed.shots.length, 2);
    const video = {
      ...newNode("video", 0, 0, 1),
      id: "saved-passenger",
      media_id: "c".repeat(32),
      extra_params: {
        script_doc_id: docId,
        script_shot_id: savedId,
        script_anchor: "S01-02",
        script_fingerprint: parsed.shots[1].fingerprint,
      },
    };
    const doc = {
      schemaVersion: 1 as const,
      nodes: storedInScript ? [] : [video],
      edges: [],
      shots: storedInScript ? [] : [video.id],
    };
    const preferred = resolvePreferredShotIdLines(doc, parsed);
    const stamped = stampScriptShotIds(draft, preferred);
    const reviewed = parseScriptBreakdown(stamped.markdown, { docId });
    for (const selectedAnchors of [undefined, [reviewed.shots[0].anchor]]) {
      const draws = t.mock.method(crypto, "randomUUID");
      draws.mock.mockImplementationOnce(() => firstShotDraw, 0);
      draws.mock.mockImplementationOnce(() => secondShotDraw, 1);
      const { document } = syncScriptBreakdownToCanvas(doc, reviewed, { includeAssets: false, selectedAnchors });
      draws.mock.restore();
      const shots = document.shots!.map(id => document.nodes.find(n => n.id === id));
      const ids = shots.map(n => n?.extra_params?.script_shot_id);
      const includesLaterShot = !selectedAnchors || !storedInScript;
      assert.deepEqual(ids, includesLaterShot ? ["sh_05060708cd", savedId] : ["sh_05060708cd"], binding);
      if (!storedInScript) {
        assert.equal(shots[1]?.id, video.id);
        assert.equal(shots[1]?.media_id, video.media_id);
      }
    }
  }
});

function canvasShotClaims(doc: Doc) {
  return doc.shots?.map((id) => {
    const node = doc.nodes.find((candidate) => candidate.id === id);
    return [id, node?.media_id, node?.extra_params?.script_shot_id];
  });
}

for (const requestedId of ["sh_keep2", "sh_fresh"]) {
  test(`script shot markers resolve an explicit request for ${requestedId} without disturbing the other video`, async () => {
    const { parseScriptBreakdown, resolvePreferredShotIdLines, stampScriptShotIds, syncScriptBreakdownToCanvas } =
      await import("../../apps/web/canvas-editor/script-fusion.js");
    const meta = { docId: "explicit-table-binding" };
    const first = "| 01 | S01 | 远景 | 5s | 列车进站";
    const second = "| 02 | S01 | 中景 | 5s | 乘客下车";
    const saved = parseScriptBreakdown(`${first} <!-- fm-shot:sh_keep1 --> |\n${second} <!-- fm-shot:sh_keep2 --> |`, meta);
    const options = { includeAssets: false };
    const { document } = syncScriptBreakdownToCanvas({ schemaVersion: 1, nodes: [], edges: [] }, saved, options);
    const [firstVideoId, secondVideoId] = document.shots!;
    const withMedia = {
      ...document,
      nodes: document.nodes.map((node) =>
        node.id === firstVideoId ? { ...node, media_id: "a".repeat(32) } :
        node.id === secondVideoId ? { ...node, media_id: "b".repeat(32) } : node),
    };
    for (const selectedAnchors of [["S01-01"], undefined]) {
      const explicitNodeBindings = { "S01-01": firstVideoId };
      let doc = withMedia;
      let markdown = `${first} <!-- fm-shot:${requestedId} --> |\n${second} |`;
      for (let pass = 0; pass < 2; pass++) {
        const parsed = parseScriptBreakdown(markdown, meta);
        const preferred = resolvePreferredShotIdLines(doc, parsed, explicitNodeBindings);
        assert.equal(preferred.sh_keep2, 2);
        markdown = stampScriptShotIds(markdown, preferred).markdown;
        const synced = syncScriptBreakdownToCanvas(doc, parseScriptBreakdown(markdown, meta), {
          ...options, selectedAnchors, explicitNodeBindings,
        });
        assert.equal(synced.anchorToNodeId["S01-01"], firstVideoId);
        assert.deepEqual(synced.createdNodeIds, []);
        assert.deepEqual(canvasShotClaims(synced.document), [
          [firstVideoId, "a".repeat(32), requestedId === "sh_keep2" ? "sh_keep1" : requestedId],
          [secondVideoId, "b".repeat(32), "sh_keep2"],
        ]);
        doc = synced.document;
      }
    }
  });
}

test("script shot markers do not let an inline table marker claim the following beat", async () => {
  const { parseScriptBreakdown, resolvePreferredShotIdLines, stampScriptShotIds, syncScriptBreakdownToCanvas } =
    await import("../../apps/web/canvas-editor/script-fusion.js");
  const meta = { docId: "table-then-action" };
  const row = "| 01 | S01 | 远景 | 5s | 列车进站 <!-- fm-shot:sh_train --> |";
  const action = "△乘客下车。";
  const saved = `${row}\n${action} <!-- fm-shot:sh_passenger -->`;
  const options = { includeAssets: false };
  const { document } = syncScriptBreakdownToCanvas(
    { schemaVersion: 1, nodes: [], edges: [] }, parseScriptBreakdown(saved, meta), options,
  );
  const [firstVideoId, secondVideoId] = document.shots!;
  const withMedia = {
    ...document,
    nodes: document.nodes.map((node) =>
      node.id === secondVideoId ? { ...node, media_id: "b".repeat(32) } : node),
  };
  for (const selectedAnchors of [undefined, ["S01-02"]]) {
    let doc = withMedia;
    let markdown = `${row}\n${action}`;
    for (let pass = 0; pass < 2; pass++) {
      const parsed = parseScriptBreakdown(markdown, meta);
      const preferred = resolvePreferredShotIdLines(doc, parsed);
      const stamped = stampScriptShotIds(markdown, preferred);
      markdown = stamped.markdown;
      const synced = syncScriptBreakdownToCanvas(doc, parseScriptBreakdown(markdown, meta), {
        ...options, selectedAnchors,
      });
      assert.deepEqual(stamped, { markdown: saved, changed: pass === 0 });
      assert.equal(synced.anchorToNodeId["S01-02"], secondVideoId);
      assert.deepEqual(synced.createdNodeIds, []);
      assert.deepEqual(canvasShotClaims(synced.document), [
        [firstVideoId, null, "sh_train"],
        [secondVideoId, "b".repeat(32), "sh_passenger"],
      ]);
      doc = synced.document;
    }
  }
});

test("script shot markers preserve a matched video's ID even when an earlier copy reaches sync", async () => {
  const { parseScriptBreakdown, resolvePreferredShotIdLines, stampScriptShotIds, syncScriptBreakdownToCanvas } =
    await import("../../apps/web/canvas-editor/script-fusion.js");
  const meta = { docId: "copied-table-row" };
  const later = "| 02 | S01 | 中景 | 5s | 乘客下车 <!-- fm-shot:sh_keep2 --> |";
  const draft = `| 01 | S01 | 远景 | 5s | 列车进站 <!-- fm-shot:sh_keep2 --> |\n${later}`;
  const options = { includeAssets: false };
  const { document } = syncScriptBreakdownToCanvas(
    { schemaVersion: 1, nodes: [], edges: [] }, parseScriptBreakdown(later, meta), options,
  );
  const [savedVideoId] = document.shots!;
  const withMedia = {
    ...document,
    nodes: document.nodes.map((node) =>
      node.id === savedVideoId ? { ...node, media_id: "b".repeat(32) } : node),
  };
  const parsed = parseScriptBreakdown(draft, meta);
  const preferred = resolvePreferredShotIdLines(withMedia, parsed);
  const stamped = stampScriptShotIds(draft, preferred);
  for (const markdown of [draft, stamped.markdown]) {
    const reviewed = parseScriptBreakdown(markdown, meta);
    for (const selectedAnchors of [undefined, ["S01-01"]]) {
      const synced = syncScriptBreakdownToCanvas(withMedia, reviewed, { ...options, selectedAnchors });
      const copyId = synced.anchorToNodeId["S01-01"];
      const copy = synced.document.nodes.find((node) => node.id === copyId);
      assert.ok(copy);
      assert.notEqual(copy.id, savedVideoId);
      assert.equal(copy.media_id, null);
      const copyShotId = copy.extra_params?.script_shot_id;
      assert.match(String(copyShotId), /^sh_[0-9a-f]{10}$/);
      assert.deepEqual(canvasShotClaims(synced.document), [
        [copyId, null, copyShotId],
        [savedVideoId, "b".repeat(32), "sh_keep2"],
      ]);
      const replay = syncScriptBreakdownToCanvas(synced.document, reviewed, { ...options, selectedAnchors });
      assert.deepEqual(replay.createdNodeIds, []);
      assert.deepEqual(canvasShotClaims(replay.document), canvasShotClaims(synced.document));
    }
  }
  assert.equal(stamped.markdown.split("\n")[1], later);
});

test("script shot markers rekey selected legacy duplicates with their original grids and media", async () => {
  const { parseScriptBreakdown, resolvePreferredShotIdLines, stampScriptShotIds, syncScriptBreakdownToCanvas } =
    await import("../../apps/web/canvas-editor/script-fusion.js");
  const meta = { docId: "legacy-duplicate-claims" };
  const rows = ["| 01 | S01 | 远景 | 5s | 列车进站", "| 02 | S01 | 中景 | 5s | 乘客下车"];
  const draft = rows.map((row) => `${row} |`).join("\n");
  const saved = rows.map((row, index) => `${row} <!-- fm-shot:sh_saved${index} --> |`).join("\n");
  const options = { includeAssets: false, generationMode: "grid_preview" } as const;
  const { document } = syncScriptBreakdownToCanvas(
    { schemaVersion: 1, nodes: [], edges: [] }, parseScriptBreakdown(saved, meta), options,
  );
  const legacy: Doc = {
    ...document,
    nodes: document.nodes.map((node, index) => ({
      ...node,
      media_id: node.type === "text" ? null : String(index).repeat(32),
      extra_params: { ...node.extra_params, script_shot_id: "sh_shared" },
    })),
  };
  for (const selectedAnchors of [undefined, [], ["S01-02"]]) {
    let doc = legacy;
    for (let pass = 0; pass < 2; pass++) {
      const parsed = parseScriptBreakdown(draft, meta);
      const preferred = resolvePreferredShotIdLines(doc, parsed);
      const stamped = stampScriptShotIds(draft, preferred);
      const synced = syncScriptBreakdownToCanvas(doc, parseScriptBreakdown(stamped.markdown, meta), {
        ...options, selectedAnchors,
      });
      assert.deepEqual(synced.createdNodeIds, []);
      assert.deepEqual(synced.document.shots, legacy.shots);
      assert.deepEqual(synced.document.edges, legacy.edges);
      for (const video of legacy.nodes.filter((node) => node.type === "video")) {
        const anchor = String(video.extra_params?.script_anchor);
        const active = !selectedAnchors || selectedAnchors.includes(anchor);
        const current = synced.document.nodes.find((node) => node.id === video.id);
        const claim = current?.extra_params?.script_shot_id;
        if (active) {
          assert.match(String(claim), /^sh_[0-9a-f]{10}$/);
          assert.equal(synced.anchorToNodeId[anchor], video.id);
          assert.equal(synced.document.nodes.filter((node) =>
            node.type === "video" && node.extra_params?.script_shot_id === claim).length, 1);
        } else {
          assert.equal(claim, "sh_shared");
        }
        for (const prior of legacy.nodes.filter((node) => node.extra_params?.script_anchor === anchor)) {
          const after = synced.document.nodes.find((node) => node.id === prior.id);
          assert.equal(after?.media_id, prior.media_id);
          assert.equal(after?.extra_params?.script_shot_id, claim);
          if (pass === 1) assert.deepEqual(after, doc.nodes.find((node) => node.id === prior.id));
        }
      }
      doc = synced.document;
    }
  }
});

const trainSource = { docId: "legacy-train" };
const trainBeats = ["△列车进站。", "△乘客下车。"];
const trainRows = ["| 01 | S01 |  | 5s | 列车进站。", "| 02 | S01 |  | 5s | 乘客下车。"];
const trainAnchors = ["S01-01", "S01-02"];
const sharedTrainMarker = "<!-- fm-shot:sh_shared -->";
const trainMedia: Record<string, string> = {
  v1: "a".repeat(32), v2: "b".repeat(32), g1: "c".repeat(32), g2: "d".repeat(32),
};

function legacyTrainCanvas(withGrids = false): Doc {
  const saved = trainBeats.map((beat, index) => `${beat} <!-- fm-shot:sh_train_${index} -->`).join("\n");
  const { document } = syncScriptBreakdownToCanvas(
    { schemaVersion: 1, nodes: [], edges: [] },
    parseScriptBreakdown(saved, trainSource),
    { generationMode: withGrids ? "grid_preview" : "omni_ref" },
  );
  const ids = new Map(document.nodes.map((node) => {
    const number = node.extra_params?.script_anchor === "S01-01" ? 1 : 2;
    const prefix = node.type === "video" ? "v" : node.type === "image" ? "g" : "t";
    return [node.id, `${prefix}${number}`];
  }));
  return {
    ...document,
    // Put g2 first so a lookup by the legacy ID alone would give v1 the wrong grid.
    nodes: [...document.nodes].reverse().map((node) => ({
      ...node,
      id: ids.get(node.id)!,
      media_id: trainMedia[ids.get(node.id)!] ?? null,
      extra_params: {
        ...node.extra_params,
        script_shot_id: "sh_shared",
        ...(typeof node.extra_params?.script_managed_edges === "string" ? {
          script_managed_edges: node.extra_params.script_managed_edges.replace(
            /[^>|]+/g, (id) => ids.get(id) ?? id,
          ),
        } : {}),
      },
    })),
    edges: document.edges.map((edge) => ({
      ...edge, source: ids.get(edge.source)!, target: ids.get(edge.target)!,
    })),
    shots: ["v1", "v2"],
  };
}

function submitTrainSync(doc: Doc, markdown: string, overrides: ScriptSyncOptions = {}) {
  const breakdown = parseScriptBreakdown(markdown, trainSource);
  const options: ScriptSyncOptions = {
    generationMode: "omni_ref",
    ratio: "9:16",
    selectedAnchors: breakdown.shots.map((shot) => shot.anchor),
    explicitNodeBindings: {},
    ...overrides,
  };
  return syncScriptDraftToCanvas(doc, markdown, breakdown, options);
}

function assertTrainMarkers(result: ReturnType<typeof submitTrainSync>) {
  const reopened = parseScriptBreakdown(result.markdown, trainSource);
  for (const shot of reopened.shots) {
    const video = result.document.nodes.find((node) => node.id === result.anchorToNodeId[shot.anchor]);
    if (!video) continue;
    assert.match(shot.shotId, /^sh_[a-z0-9_]+$/);
    assert.equal(shot.shotId, video.extra_params?.script_shot_id);
  }
}

for (const [format, draft, selectedAnchors] of [
  ["plain action beats", trainBeats.join("\n"), trainAnchors],
  ["two marked action beats", trainBeats.map((beat) => `${beat} ${sharedTrainMarker}`).join("\n"), trainAnchors],
  ["two marked table rows", trainRows.map((row) => `${row} ${sharedTrainMarker} |`).join("\n"), trainAnchors],
  ["standalone markers with CRLF line endings", trainBeats.flatMap((beat) => [sharedTrainMarker, "", beat]).join("\r\n"), trainAnchors],
  ["a mixed table with only row two selected", `${trainRows[0]} |\n${trainRows[1]} ${sharedTrainMarker} |`, ["S01-02"]],
] as const) {
  test(`script shot markers keep both legacy videos after reopening ${format}`, () => {
    const legacy = legacyTrainCanvas();
    const first = submitTrainSync(legacy, draft, { selectedAnchors: [...selectedAnchors] });
    const reopened = submitTrainSync(first.document, first.markdown);
    assert.deepEqual(
      [first, reopened].map(({ shotNodeIds }) => shotNodeIds.map((id) => legacy.shots?.includes(id) ? id : "new")),
      [selectedAnchors.map((anchor) => anchor === "S01-01" ? "v1" : "v2"), ["v1", "v2"]],
    );
    assertTrainMarkers(first);
    assertTrainMarkers(reopened);
    if (draft.includes("\r\n")) {
      assert.equal(first.markdown.replaceAll(/<!--[^\n]*-->/g, ""), draft.replaceAll(sharedTrainMarker, ""));
    }
    const claims = canvasShotClaims(reopened.document)!;
    assert.deepEqual(claims.map(([id, media]) => [id, media]), [["v1", trainMedia.v1], ["v2", trainMedia.v2]]);
    assert.equal(new Set(claims.map((claim) => claim[2])).size, 2);
    assert.deepEqual(reopened.createdNodeIds, []);
    const restamped = submitTrainSync(reopened.document, reopened.markdown);
    assert.equal(restamped.markdown, reopened.markdown);
    assert.deepEqual(restamped.document, reopened.document);
  });
}

test("script shot markers remember a one-time explicit legacy binding when the other video stays separate", () => {
  const legacy = legacyTrainCanvas();
  const draft = "△广播响起。";
  const first = submitTrainSync(legacy, draft, { explicitNodeBindings: { "S01-01": "v1" } });
  const reopened = submitTrainSync(first.document, first.markdown);
  assert.deepEqual([first.shotNodeIds, reopened.shotNodeIds], [["v1"], ["v1"]]);
  assertTrainMarkers(first);
  assert.equal(reopened.markdown, first.markdown);
  assert.deepEqual(reopened.document, first.document);
  assert.deepEqual(reopened.document.nodes.find((node) => node.id === "v2"), legacy.nodes.find((node) => node.id === "v2"));
  const decisions = detectAmbiguousShotMatches(first.document, parseScriptBreakdown(first.markdown, trainSource), ["S01-01"]);
  assert.deepEqual(decisions.map(({ existingVideoNodeId, candidateAnchors }) => [existingVideoNodeId, candidateAnchors]), [["v2", []]]);
});

test("script shot markers keep a partially synced video addressable when the unselected beat is an identical copy", () => {
  const draft = Array(2).fill(`${trainBeats[0]} ${sharedTrainMarker}`).join("\n");
  const first = submitTrainSync({ schemaVersion: 1, nodes: [], edges: [] }, draft, { selectedAnchors: ["S01-01"] });
  const [videoId] = first.shotNodeIds;
  const video = first.document.nodes.find((node) => node.id === videoId)!;
  video.media_id = trainMedia.v1;
  const reopened = submitTrainSync(first.document, first.markdown);
  assert.equal(reopened.anchorToNodeId["S01-01"], videoId);
  assert.equal(reopened.document.nodes.find((node) => node.id === videoId)?.media_id, trainMedia.v1);
  assert.equal(reopened.document.nodes.find((node) => node.id === reopened.anchorToNodeId["S01-02"])?.media_id, null);
  assertTrainMarkers(reopened);
});

for (const selectedAnchors of [trainAnchors, ["S01-02"]]) {
  test(`script shot markers keep retained grids with their videos after ${selectedAnchors.length === 1 ? "partial" : "full"} omni_ref sync`, () => {
    const legacy = legacyTrainCanvas(true);
    const draft = trainRows.map((row) => `${row} |`).join("\n");
    const omni = submitTrainSync(legacy, draft, { selectedAnchors });
    if (selectedAnchors.length === 1) {
      for (const id of ["v1", "g1", "t1"]) {
        assert.deepEqual(omni.document.nodes.find((node) => node.id === id), legacy.nodes.find((node) => node.id === id));
      }
    }
    const reopened = submitTrainSync(omni.document, omni.markdown, { generationMode: "grid_preview" });
    assert.deepEqual(reopened.shotNodeIds, ["v1", "v2"]);
    assert.deepEqual(reopened.document.edges.filter(({ source }) => source.startsWith("g"))
      .map(({ source, target }) => `${source}>${target}`).sort(), ["g1>v1", "g2>v2"]);
    assert.deepEqual(reopened.createdNodeIds, []);
    for (const number of [1, 2]) {
      const grid = reopened.document.nodes.find((node) => node.id === `g${number}`)!;
      const video = reopened.document.nodes.find((node) => node.id === `v${number}`)!;
      assert.equal(grid.media_id, trainMedia[grid.id]);
      assert.equal(grid.extra_params?.script_shot_id, video.extra_params?.script_shot_id);
      const input = legacy.edges.find(({ source, target }) => source === `t${number}` && target === grid.id);
      assert.ok(input);
      assert.deepEqual(reopened.document.edges.find(({ id }) => id === input.id), input);
    }
  });
}

test("b700337: script sync may keep, but never discard, a concurrently edited reviewed canvas node", async () => {
  const { preservesReviewedCanvasEdits } =
    await import("../../apps/web/canvas-editor/script-fusion.js");
  const nodes = Array.from({ length: 4 }, (_, i) => ({
    ...newNode("text", i, 0, i + 1),
    id: "node" + i,
  }));
  const original = { schemaVersion: 1 as const, nodes, edges: [] };
  for (let writer = 0; writer < 16; writer++)
    for (let sync = 0; sync < 16; sync++) {
      const edit = (mask: number) => ({
        ...original,
        nodes: nodes.map((n, i) =>
          mask & (1 << i) ? { ...n, x: n.x + 1 } : n,
        ),
      });
      assert.equal(
        preservesReviewedCanvasEdits(original, edit(writer), edit(sync)),
        (writer & sync) === writer,
      );
    }
});

test("65e67c2: arbitrary intervening dialog edits don't change the identity of a retried credit adjustment", async () => {
  const { createCreditAdjustmentSession } =
    await import("../../apps/web/studio/settings-credits-helpers.js");
  for (const workspace of [1, 2, 99])
    for (const rawAmount of ["1", "5", "1000"]) {
      const editor = createCreditAdjustmentSession(workspace);
      const initial = {
        rawAmount,
        rawNote: "更正",
        account: { available: 10000 },
        direction: 1 as const,
      };
      const first = editor.prepare(initial);
      assert.ok(first.ok);
      for (const amount of ["", "x", "3", rawAmount])
        for (const direction of [1, -1] as const) {
          const changed = editor.prepare({
            ...initial,
            rawAmount: amount,
            direction,
          });
          if (changed.ok) assert.equal(changed.payload.uid, first.payload.uid);
        }
      assert.deepEqual(editor.prepare(initial), first);
      const nextDialog =
        createCreditAdjustmentSession(workspace).prepare(initial);
      assert.ok(nextDialog.ok);
      assert.notEqual(nextDialog.payload.uid, first.payload.uid);
    }
});
