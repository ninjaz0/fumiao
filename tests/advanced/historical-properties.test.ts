import assert from "node:assert/strict";
import test from "node:test";
import {
  firstCanvasView,
  keepCanvasInView,
} from "../../apps/web/canvas-editor/selection.js";
import { newNode } from "../../apps/web/canvas-editor/types.js";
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
