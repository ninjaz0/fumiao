import assert from "node:assert/strict";
import test from "node:test";
import {
  createReferenceToken,
  paintPrompt,
  readPrompt,
  reindexPrompt,
} from "../../apps/web/studio/prompt.js";
import {
  activeReferences,
  addImages,
  assignFrame,
  changeCreation,
  changeH3Mode,
  checkImages,
  chooseModel,
  composerFeedback,
  generationRequest,
  estimateBody,
  H3,
  hasDraftPacks,
  imageToVideoDraft,
  isH3,
  loadJob,
  modelForm,
  normalizeParams,
  packReferences,
  pruneDraftPacks,
  pruneDraftAssets,
  readDraft,
  readDraftBackup,
  referenceType,
  removeDraftPack,
  referenceIssue,
  seedError,
  submittedDraft,
  syncDraftReferences,
  writeDraft,
  writeDraftBackup,
  type DraftSession,
  type Job,
  type StudioState,
} from "../../apps/web/studio/state.js";

// Minimal DOM & sessionStorage shim for pure unit tests of prompt.ts and state.ts.
class FakeNode {
  static readonly ELEMENT_NODE = 1;
  static readonly TEXT_NODE = 3;
  static readonly DOCUMENT_FRAGMENT_NODE = 11;

  readonly nodeType: number;
  childNodes: FakeNode[] = [];
  textContent: string | null = null;

  constructor(nodeType: number) {
    this.nodeType = nodeType;
  }

  append(...items: (FakeNode | string)[]) {
    for (const item of items) {
      if (typeof item === "string") {
        this.childNodes.push(new FakeText(item));
      } else if (item.nodeType === FakeNode.DOCUMENT_FRAGMENT_NODE) {
        this.childNodes.push(...item.childNodes);
        item.childNodes = [];
      } else {
        this.childNodes.push(item);
      }
    }
  }

  normalize() {
    const merged: FakeNode[] = [];
    for (const child of this.childNodes) {
      if (child.nodeType === FakeNode.TEXT_NODE) {
        if (!child.textContent) continue;
        const prev = merged[merged.length - 1];
        if (prev && prev.nodeType === FakeNode.TEXT_NODE) {
          prev.textContent = (prev.textContent || "") + child.textContent;
        } else {
          merged.push(child);
        }
      } else {
        child.normalize();
        merged.push(child);
      }
    }
    this.childNodes = merged;
  }

  replaceChildren(...items: (FakeNode | string)[]) {
    this.childNodes = [];
    this.append(...items);
  }
}

class FakeText extends FakeNode {
  constructor(text: string) {
    super(FakeNode.TEXT_NODE);
    this.textContent = text;
  }
}

class FakeHTMLElement extends FakeNode {
  readonly tagName: string;
  className = "";
  contentEditable = "";
  dataset: Record<string, string | undefined> = {};
  attributes = new Map<string, string>();
  src = "";
  alt = "";
  preload = "";
  playsInline = false;

  constructor(tagName: string) {
    super(FakeNode.ELEMENT_NODE);
    this.tagName = tagName.toUpperCase();
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
    if (name === "class") this.className = value;
  }

  querySelectorAll(selector: string): FakeHTMLElement[] {
    const matches: FakeHTMLElement[] = [];
    const walk = (node: FakeNode) => {
      for (const child of node.childNodes) {
        if (child instanceof FakeHTMLElement) {
          if (
            (selector === ".reference-token" &&
              child.className.split(/\s+/).includes("reference-token")) ||
            (selector === "[data-refid]" && child.dataset.refid !== undefined)
          ) {
            matches.push(child);
          }
          walk(child);
        }
      }
    };
    walk(this);
    return matches;
  }
}

class FakeDocumentFragment extends FakeNode {
  constructor() {
    super(FakeNode.DOCUMENT_FRAGMENT_NODE);
  }
}

function installFakeEnv() {
  const previous = {
    Node: globalThis.Node,
    HTMLElement: globalThis.HTMLElement,
    document: globalThis.document,
    sessionStorage: globalThis.sessionStorage,
  };
  const storage = new Map<string, string>();
  const fakeDocument = {
    createDocumentFragment: () => new FakeDocumentFragment(),
    createElement: (tag: string) => new FakeHTMLElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeHTMLElement(tag),
    createTextNode: (text: string) => new FakeText(text),
  };
  const fakeStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, String(value));
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
    clear: () => {
      storage.clear();
    },
    key: (index: number) => Array.from(storage.keys())[index] ?? null,
    get length() {
      return storage.size;
    },
  };
  Object.assign(globalThis, {
    Node: FakeNode,
    HTMLElement: FakeHTMLElement,
    document: fakeDocument,
    sessionStorage: fakeStorage,
  });
  return {
    storage,
    el(
      tag: string,
      children: (FakeNode | string)[] = [],
      dataset?: Record<string, string>,
    ) {
      const node = new FakeHTMLElement(tag);
      if (dataset) node.dataset = { ...dataset };
      node.append(...children);
      return node;
    },
    restore() {
      Object.assign(globalThis, previous);
    },
  };
}

test("image to video assigns the first frame in frame mode", (t) => {
  t.after(installFakeEnv().restore);
  const state = makeState();
  const previous = readDraft(state);
  previous.draft.kind = "video";
  previous.draft.videoModel = H3;
  previous.draft.h3 = { mode: "frames" };
  const next = imageToVideoDraft(state, previous, "img1");
  assert.equal(next.draft.h3?.first_frame, "img1");
  assert.deepEqual(next.refs, []);
  assert.equal(previous.draft.h3.first_frame, undefined);
  previous.draft.h3 = {
    mode: "frames",
    first_frame: "img2",
    last_frame: "img2",
  };
  const replacement = imageToVideoDraft(state, previous, "img1");
  assert.equal(replacement.draft.h3?.first_frame, "img1");
  assert.equal(replacement.draft.h3?.last_frame, "img2");
});

test("image to video retains references outside frame mode", (t) => {
  t.after(installFakeEnv().restore);
  const state = makeState();
  const previous = readDraft(state);
  previous.draft.h3 = { mode: "reference" };
  const next = imageToVideoDraft(state, previous, "img1");
  assert.deepEqual(next.refs, ["img1"]);
  assert.equal(next.draft.kind, "video");
  assert.equal(next.draft.prompt, "");
  assert.equal(next.parent, null);
  assert.equal(next.retainedSeed, null);
});

test("image to video preserves the unsent audio script and clears stale media", (t) => {
  t.after(installFakeEnv().restore);
  const state = makeState();
  for (const prompt of ["", "这段语音草稿还没有发送。", "下一站🚉\n<Audio 1>"]) {
    for (const voice of ["", "温柔自然，语速舒缓"]) {
      for (const images of [["img1", "img2"], ["img2", "img1"]]) {
        const media = readDraft(state);
        media.draft.prompt = "旧视频草稿";
        const audio = changeCreation(state, media, "audio");
        audio.draft.prompt = prompt;
        audio.draft.voiceDescription = voice;
        const video = imageToVideoDraft(state, audio, images[0]);
        const next = imageToVideoDraft(state, video, images[1]);
        for (const handoff of [video, next]) {
          assert.equal(handoff.suspendedMediaDraft, null);
          assert.equal(handoff.draft.prompt, "");
          assert.equal(handoff.suspendedAudioDraft?.draft.prompt, prompt);
          const restored = changeCreation(state, handoff, "audio");
          assert.equal(restored.draft.prompt, prompt);
          assert.equal(restored.draft.voiceDescription, voice);
        }
        assert.deepEqual(next.suspendedAudioDraft, video.suspendedAudioDraft);
      }
    }
  }
});

test("image to video validates frame images", (t) => {
  t.after(installFakeEnv().restore);
  const state = makeState();
  const previous = readDraft(state);
  previous.draft.kind = "video";
  previous.draft.videoModel = H3;
  previous.draft.h3 = { mode: "frames" };
  assert.throws(() => imageToVideoDraft(state, previous, "vid1"), /只接收图片/);
  previous.draft.h3.last_frame = "img2";
  state.assets.find((asset) => asset.id === "img2")!.w = 200;
  assert.throws(() => imageToVideoDraft(state, previous, "img1"), /比例相同/);
});

function makeState(overrides: Partial<StudioState> = {}): StudioState {
  return {
    model_forms: {
      [H3]: {
        fields: {
          ratio: {
            type: "string",
            enum: ["16:9", "9:16", "1:1"],
            default: "16:9",
          },
          quality: { type: "integer", enum: [480, 768], default: 480 },
          seconds: { type: "integer", enum: [5, 10, 15], default: 5 },
          sampling_steps: {
            type: "integer",
            enum: [4, 16, 20, 32, 50],
            default: 20,
          },
          seed: { type: "integer", minimum: 0, maximum: 9007199254740991 },
        },
        tiers: [],
        references: {
          min: 0,
          max: 9,
          counts: { image: 9, video: 3, audio: 3 },
          minSeconds: 2,
          maxSeconds: 15,
        },
        referenceModes: ["reference", "frames"],
        fastSteps: 4,
      },
      "breeze-tts-2": {
        fields: {
          instruction: { type: "string", maxLength: 300 },
          seed: { type: "integer", minimum: 0, maximum: 4294967295 },
        },
        tiers: [],
        references: { min: 0, max: 0 },
      },
      "gpt-image-2.6-sunburst": {
        fields: {
          ratio: {
            type: "string",
            enum: ["16:9", "1:1"],
            default: "16:9",
          },
          resolution: { type: "string", enum: ["1K", "2K"], default: "1K" },
          image_quality: {
            type: "string",
            enum: ["low", "medium", "high"],
            default: "medium",
          },
        },
        tiers: [],
        references: { min: 0, max: 4 },
      },
    },
    me: { id: 1, name: "tester", role: "user" },
    avatars: [],
    workspaces: [{ id: 1, name: "个人", kind: "personal", member_count: 1, revision: 1 }],
    workspace_id: 1,
    legacy_workspace_id: 1,
    jobs: [
      {
        id: 10,
        author: "tester",
        owner: 1,
        kind: "video",
        model: H3,
        prompt: "历史视频",
        status: "done",
        refs: ["img1"],
        seconds: 5,
        created: 1,
        ratio: "16:9",
        quality: 480,
        seed: 777,
      },
    ],
    nodes: [],
    assets: [
      { id: "img1", owner: 1, kind: "ref", w: 100, h: 100 },
      { id: "img2", owner: 1, kind: "ref", w: 100, h: 100 },
      { id: "vid1", owner: 1, kind: "ref_video", w: 100, h: 100, seconds: 5, has_audio: true },
      { id: "aud1", owner: 1, kind: "ref_audio", w: 0, h: 0, seconds: 4 },
    ],
    favorites: [],
    ratios: ["16:9", "9:16", "1:1"],
    sizes: { "16:9": [832, 480, 1280, 720] },
    video_models: { [H3]: H3 },
    audio_models: { "breeze-tts-2": "Breeze TTS 2" },
    model_policy: {
      revision: 1,
      enabled: {
        [H3]: true,
        "breeze-tts-2": true,
        "gpt-image-2.6-sunburst": true,
      },
    },
    model_groups: {},
    model_catalog: {
      [H3]: { provider: "gpu", label: H3 },
      "breeze-tts-2": { provider: "gpu", label: "Breeze TTS 2" },
      "gpt-image-2.6-sunburst": { provider: "images", label: "Sunburst" },
    },
    images: {
      enabled: true,
      configured: true,
      models: { "gpt-image-2.6-sunburst": "Sunburst" },
      default_model: "gpt-image-2.6-sunburst",
      sizes: { "16:9": [1024, 576, 2048, 1152] },
    },
    flow: { configured: false },
    pricing: { items: [], revision: 1 },
    credits: { available: 100, reserved: 0 },
    credit_history: [],
    ...overrides,
  };
}

test("#47 readPrompt preserves line breaks across contentEditable blocks and stays idempotent after paintPrompt", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState();
  const refs = ["img1"];

  const cases: { name: string; build: () => FakeHTMLElement; expected: string }[] = [
    {
      name: "text followed by div",
      build: () => env.el("div", ["第一行", env.el("div", ["第二行"])]),
      expected: "第一行\n第二行",
    },
    {
      name: "text followed by multiple divs",
      build: () =>
        env.el("div", ["第一行", env.el("div", ["第二行"]), env.el("div", ["第三行"])]),
      expected: "第一行\n第二行\n第三行",
    },
    {
      name: "blank line via div>br between lines",
      build: () =>
        env.el("div", [
          "第一行",
          env.el("div", [env.el("br")]),
          env.el("div", ["第三行"]),
        ]),
      expected: "第一行\n\n第三行",
    },
    {
      name: "two consecutive blank lines via div>br",
      build: () =>
        env.el("div", [
          "第一行",
          env.el("div", [env.el("br")]),
          env.el("div", [env.el("br")]),
          env.el("div", ["第四行"]),
        ]),
      expected: "第一行\n\n\n第四行",
    },
    {
      name: "leading empty div>br before second line",
      build: () =>
        env.el("div", [env.el("div", [env.el("br")]), env.el("div", ["第二行"])]),
      expected: "\n第二行",
    },
    {
      name: "empty div without br",
      build: () =>
        env.el("div", ["第一行", env.el("div"), env.el("div", ["第三行"])]),
      expected: "第一行\n\n第三行",
    },
    {
      name: "paragraph blocks with empty paragraph",
      build: () =>
        env.el("div", [
          env.el("p", ["第一行"]),
          env.el("p", [env.el("br")]),
          env.el("p", ["第三行"]),
        ]),
      expected: "第一行\n\n第三行",
    },
    {
      name: "trailing blank line div>br is trimmed",
      build: () =>
        env.el("div", ["第一行", env.el("div", [env.el("br")])]),
      expected: "第一行",
    },
    {
      name: "placeholder trailing br inside divs does not double newlines",
      build: () =>
        env.el("div", [
          env.el("div", ["第一行", env.el("br")]),
          env.el("div", ["第二行", env.el("br")]),
        ]),
      expected: "第一行\n第二行",
    },
    {
      name: "reference token before block element",
      build: () =>
        env.el("div", [
          env.el("span", ["图片1"], { refid: "img1" }),
          env.el("div", ["第二行"]),
        ]),
      expected: "<Picture 1>\n第二行",
    },
    {
      name: "CRLF text normalized to LF",
      build: () => env.el("div", ["第一行\r\n第二行"]),
      expected: "第一行\n第二行",
    },
  ];

  for (const item of cases) {
    const editor = item.build() as unknown as HTMLElement;
    const saved = readPrompt(editor, state, refs);
    assert.equal(saved, item.expected, item.name);

    // Save -> restore (paintPrompt) -> read again must be strictly idempotent.
    const restored = env.el("div") as unknown as HTMLElement;
    paintPrompt(restored, state, refs, saved, false);
    assert.equal(
      readPrompt(restored, state, refs),
      item.expected,
      `${item.name} (after restore)`,
    );
  }

  // Re-editing after restore: append a new <div> line to br-restored DOM.
  const reedited = env.el("div");
  paintPrompt(reedited as unknown as HTMLElement, state, refs, "第一行\n第二行", false);
  reedited.append(env.el("div", ["第三行"]));
  assert.equal(
    readPrompt(reedited as unknown as HTMLElement, state, refs),
    "第一行\n第二行\n第三行",
  );
});

test("#47 multiline prompts preserve both blank-line runs through serialization and repaint", (t) => {
  t.after(installFakeEnv().restore);
  const state = makeState();
  for (const before of [0, 1, 2]) {
    for (const after of [0, 1, 2]) {
      const first = "  分镜🎬";
      const lines = [
        first,
        ...Array<string>(before).fill(""),
        "混音",
        ...Array<string>(after).fill(""),
        "片尾  ",
      ];
      const expected = lines.join("\n");
      for (const input of ["div", "p", "\n", "\r\n", "\r"]) {
        const editor = document.createElement("div");
        if (input === "div" || input === "p") {
          editor.append(first);
          for (const line of lines.slice(1)) {
            const block = document.createElement(input);
            block.append(line || document.createElement("br"));
            editor.append(block);
          }
        } else {
          editor.append(lines.join(input));
        }
        const witness = JSON.stringify({ before, after, input });
        const saved = readPrompt(editor, state, []);
        assert.equal(saved, expected, witness);
        const repainted = document.createElement("div");
        paintPrompt(repainted, state, [], saved, false);
        assert.equal(readPrompt(repainted, state, []), expected, witness);
      }
    }
  }
});

test("#51 readPrompt only converts @图片N when a matching picture ref exists", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState();

  const editor = env.el("div", ["保持 @图片1 和 @图片2 以及 @图片0 和 @图片01"]) as unknown as HTMLElement;

  // No refs at all -> preserve literal @图片N.
  assert.equal(
    readPrompt(editor, state, []),
    "保持 @图片1 和 @图片2 以及 @图片0 和 @图片01",
  );

  // Only non-picture refs -> preserve literal @图片N.
  assert.equal(
    readPrompt(editor, state, ["vid1", "aud1"]),
    "保持 @图片1 和 @图片2 以及 @图片0 和 @图片01",
  );

  // 1 picture ref mixed with video -> only @图片1 becomes <Picture 1>.
  assert.equal(
    readPrompt(editor, state, ["vid1", "img1"]),
    "保持 <Picture 1> 和 @图片2 以及 @图片0 和 @图片01",
  );

  // 2 picture refs -> @图片1 and @图片2 become <Picture 1>/<Picture 2>, @图片0/@图片01 stay literal.
  assert.equal(
    readPrompt(editor, state, ["img1", "vid1", "img2"]),
    "保持 <Picture 1> 和 <Picture 2> 以及 @图片0 和 @图片01",
  );

  // Plain mode (audio or frames) -> never convert @图片N even when refs contain pictures.
  assert.equal(
    readPrompt(editor, state, ["img1", "img2"], true),
    "保持 @图片1 和 @图片2 以及 @图片0 和 @图片01",
  );
});

test("#88 plain mode prevents rendering/reading media chips in audio mode", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState();
  const refs = ["img1", "vid1", "aud1"];

  const editor = env.el("div");
  paintPrompt(
    editor as unknown as HTMLElement,
    state,
    refs,
    "<Picture 1> <Video 1> <Audio 1> 你好",
    false,
  );
  assert.equal(editor.querySelectorAll(".reference-token").length, 3);

  // In plain (audio / frames) mode, no .reference-token chips are rendered.
  paintPrompt(
    editor as unknown as HTMLElement,
    state,
    refs,
    "<Picture 1> <Video 1> <Audio 1> 你好",
    true,
  );
  assert.equal(editor.querySelectorAll(".reference-token").length, 0);
  assert.equal(
    readPrompt(editor as unknown as HTMLElement, state, refs, true),
    "<Picture 1> <Video 1> <Audio 1> 你好",
  );

  // Stale chip elements are ignored when readPrompt runs in plain mode.
  const stale = env.el("div", [
    env.el("span", ["图片1"], { refid: "img1" }),
    " 朗读文本",
  ]);
  assert.equal(
    readPrompt(stale as unknown as HTMLElement, state, refs, true),
    " 朗读文本",
  );
});

test("deleted assets are removed from restored H3 frames and saved references", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState();
  const base = readDraft(state);
  const snapshot = {
    ...base,
    draft: {
      ...base.draft,
      kind: "video" as const,
      videoModel: H3,
      h3: {
        mode: "frames" as const,
        first_frame: "img1",
        last_frame: "img2",
        video_audio: ["vid1", "aud1"],
      },
      h3ReferenceDraft: {
        refs: ["img1", "img2", "vid1"],
        prompt: "<Picture 1> <Picture 2> <Video 1>",
        packs: [],
        video_audio: ["vid1", "aud1"],
      },
    },
  };
  writeDraft(state, { ...snapshot, suspendedMediaDraft: snapshot });
  assert.equal(pruneDraftAssets(state, snapshot), snapshot);
  const refreshedState = { ...state, assets: [] };
  const refreshed = pruneDraftAssets(refreshedState, snapshot, (id) =>
    referenceType(state, id),
  );
  assert.deepEqual(activeReferences(refreshed), []);
  assert.equal(refreshed.draft.h3ReferenceDraft?.prompt, "  ");
  assert.equal(referenceIssue(refreshedState, refreshed), "");
  const request = generationRequest(refreshedState, refreshed);
  for (const id of ["img1", "img2", "vid1", "aud1"])
    assert.equal(JSON.stringify(request.body).includes(JSON.stringify(id)), false);
  assert.equal(referenceIssue(state, snapshot), "");
  const restored = readDraft({
    ...state,
    assets: state.assets.filter((a) => ["img2", "aud1"].includes(a.id)),
  });
  for (const draft of [restored.draft, restored.suspendedMediaDraft!.draft]) {
    assert.equal(draft.h3?.first_frame, null);
    assert.equal(draft.h3?.last_frame, "img2");
    assert.deepEqual(draft.h3?.video_audio, ["aud1"]);
    assert.deepEqual(draft.h3ReferenceDraft?.refs, ["img2"]);
    assert.equal(draft.h3ReferenceDraft?.prompt, " <Picture 1> ");
    assert.deepEqual(draft.h3ReferenceDraft?.video_audio, ["aud1"]);
  }
  const empty = readDraft({ ...state, assets: [] });
  assert.deepEqual(activeReferences(empty), []);
  assert.equal(empty.draft.h3?.last_frame, null);
  assert.deepEqual(empty.draft.h3?.video_audio, []);
});

test("switching away from H3 keeps both frame slots for the return to H3", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState();
  const muse = "muse-video";
  state.model_forms[muse] = {
    fields: {},
    tiers: [],
    references: { min: 0, max: 3, counts: { image: 3, video: 0, audio: 0 } },
  };
  const select = (session: DraftSession, model: string) => ({
    ...session,
    draft: normalizeParams(state, chooseModel(session.draft, model)),
  });
  let session = readDraft(state);
  session.draft.prompt = "科幻街景";
  session = changeH3Mode(state, session, "frames");
  session = assignFrame(state, session, "img1", "first_frame");
  session = assignFrame(state, session, "img2", "last_frame");
  const expected = session.draft.h3;

  assert.deepEqual(select(session, H3).draft.h3, expected);

  const other = select(session, muse);
  assert.equal(other.draft.h3, undefined);
  assert.deepEqual(activeReferences(other), []);
  const request = generationRequest(state, other);
  assert.equal("h3" in request.body, false);
  assert.doesNotMatch(JSON.stringify(request.body), /img[12]/);

  writeDraft(state, other);
  const restored = select(readDraft(state), H3);
  assert.deepEqual(restored.draft.h3, expected);
  assert.deepEqual(activeReferences(restored), ["img1", "img2"]);
  assert.equal(restored.draft.prompt, "科幻街景");

  // Removing the last frame while Muse is active must not restore its stale ID.
  state.assets = state.assets.filter(({ id }) => id !== "img2");
  const refreshedOther = pruneDraftAssets(state, other);
  assert.equal(refreshedOther.draft.suspendedH3Frames?.last_frame, null);
  assert.equal(other.draft.suspendedH3Frames?.last_frame, "img2");
  assert.deepEqual(select(other, H3).draft.h3, { ...expected, last_frame: null });
  const afterDeletion = select(readDraft(state), H3);
  assert.deepEqual(afterDeletion.draft.h3, { ...expected, last_frame: null });
  assert.deepEqual(activeReferences(afterDeletion), ["img1"]);
});

test("#88 changeCreation isolates audio draft from video/image drafts and restores seamlessly", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState();

  const base = readDraft(state);
  const videoSession: DraftSession = {
    ...base,
    refs: ["img1", "vid1"],
    parent: 10,
    retainedSeed: 777,
    draft: {
      ...base.draft,
      kind: "video",
      prompt: "<Picture 1> <Video 1> 科幻街景",
      packs: [{ id: "pack-1", revision: 1, media: ["img2"] }],
      seed: "99999999999",
      h3: {
        mode: "reference",
        first_frame: null,
        last_frame: null,
        video_audio: ["vid1"],
      },
    },
  };

  // Video -> Audio: suspend media draft and give audio a clean prompt/refs/packs/seed.
  const audioSession = changeCreation(state, videoSession, "audio");
  assert.equal(audioSession.draft.kind, "audio");
  assert.equal(audioSession.draft.prompt, "");
  assert.deepEqual(audioSession.refs, []);
  assert.deepEqual(activeReferences(audioSession), []);
  assert.deepEqual(packReferences(audioSession), []);
  assert.equal(audioSession.draft.seed, "");
  assert.equal(audioSession.parent, null);
  assert.equal(audioSession.retainedSeed, null);
  assert.equal(audioSession.suspendedAudioDraft, null);
  assert.equal(audioSession.suspendedMediaDraft?.draft.prompt, "<Picture 1> <Video 1> 科幻街景");
  assert.deepEqual(audioSession.suspendedMediaDraft?.refs, ["img1", "vid1"]);
  assert.equal(audioSession.suspendedMediaDraft?.draft.packs?.length, 1);

  // Clicking the same kind is a no-op.
  assert.equal(changeCreation(state, audioSession, "audio"), audioSession);

  // Edit audio prompt, voice description, and seed, then persist and reload.
  const editedAudio: DraftSession = {
    ...audioSession,
    draft: {
      ...audioSession.draft,
      prompt: "欢迎使用弗淼语音生成",
      voiceDescription: "温柔女声",
      seed: "4294967295",
    },
  };
  writeDraft(state, editedAudio);
  const reloadedAudio = readDraft(state);
  assert.equal(reloadedAudio.draft.kind, "audio");
  assert.equal(reloadedAudio.draft.prompt, "欢迎使用弗淼语音生成");
  assert.equal(reloadedAudio.draft.voiceDescription, "温柔女声");
  assert.equal(reloadedAudio.draft.seed, "4294967295");
  assert.equal(reloadedAudio.suspendedMediaDraft?.draft.prompt, "<Picture 1> <Video 1> 科幻街景");

  // Audio -> Video: restore full video draft & suspend audio draft.
  const backToVideo = changeCreation(state, reloadedAudio, "video");
  assert.equal(backToVideo.draft.kind, "video");
  assert.equal(backToVideo.draft.prompt, "<Picture 1> <Video 1> 科幻街景");
  assert.deepEqual(backToVideo.refs, ["img1", "vid1"]);
  assert.equal(backToVideo.draft.packs?.[0]?.id, "pack-1");
  assert.equal(backToVideo.draft.seed, "99999999999");
  assert.equal(backToVideo.parent, 10);
  assert.equal(backToVideo.retainedSeed, 777);
  assert.deepEqual(backToVideo.draft.h3?.video_audio, ["vid1"]);
  assert.equal(backToVideo.suspendedMediaDraft, null);
  assert.equal(backToVideo.suspendedAudioDraft?.draft.prompt, "欢迎使用弗淼语音生成");
  assert.equal(backToVideo.suspendedAudioDraft?.draft.voiceDescription, "温柔女声");
  assert.equal(backToVideo.suspendedAudioDraft?.draft.seed, "4294967295");

  // Snapshots must not nest suspended* properties.
  assert.equal("suspendedMediaDraft" in (backToVideo.suspendedAudioDraft as object), false);
  assert.equal("suspendedAudioDraft" in (backToVideo.suspendedAudioDraft as object), false);

  // Video -> Audio again: restores the saved audio draft.
  const backToAudio = changeCreation(state, backToVideo, "audio");
  assert.equal(backToAudio.draft.kind, "audio");
  assert.equal(backToAudio.draft.prompt, "欢迎使用弗淼语音生成");
  assert.equal(backToAudio.draft.voiceDescription, "温柔女声");
  assert.equal(backToAudio.draft.seed, "4294967295");
  assert.deepEqual(backToAudio.refs, []);

  // Audio -> Image: restores media prompt/refs into image mode and clears parent/retainedSeed.
  const toImage = changeCreation(state, backToAudio, "image");
  assert.equal(toImage.draft.kind, "image");
  assert.equal(toImage.draft.prompt, "<Picture 1> <Video 1> 科幻街景");
  assert.deepEqual(toImage.refs, ["img1", "vid1"]);
  assert.equal(toImage.parent, null);
  assert.equal(toImage.retainedSeed, null);
  assert.equal(toImage.suspendedAudioDraft?.draft.prompt, "欢迎使用弗淼语音生成");

  // Audio without suspendedMediaDraft -> Video: starts with clean prompt/refs/seed.
  const standaloneAudio: DraftSession = {
    ...editedAudio,
    suspendedMediaDraft: null,
  };
  const freshVideo = changeCreation(state, standaloneAudio, "video");
  assert.equal(freshVideo.draft.kind, "video");
  assert.equal(freshVideo.draft.prompt, "");
  assert.deepEqual(freshVideo.refs, []);
  assert.equal(freshVideo.draft.seed, "");
  assert.equal(freshVideo.suspendedAudioDraft?.draft.prompt, "欢迎使用弗淼语音生成");
});

test("#88 image and video drafts keep their own edits across audio switches and reloads", (t) => {
  t.after(installFakeEnv().restore);
  const state = makeState();
  const base = readDraft(state);
  const fields = ({ draft, refs }: DraftSession) => ({
    kind: draft.kind,
    prompt: draft.prompt,
    seed: draft.seed,
    refs,
    packs: draft.packs ?? [],
  });
  const reload = (session: DraftSession, persisted: boolean) => {
    if (!persisted) return session;
    writeDraft(state, session);
    return readDraft(state);
  };
  const emptyAudio = {
    kind: "audio", prompt: "", seed: "", refs: [], packs: [],
  };
  for (const kind of ["image", "video"] as const) {
    const mediaFields = {
      kind,
      prompt: `<Picture 1> ${kind}\n第二行 <Picture 2>`,
      seed: "76543",
      refs: ["img1"],
      packs: [{ id: "pack-1", revision: 1, media: ["img2"] }],
    };
    const media: DraftSession = {
      ...base,
      refs: mediaFields.refs,
      draft: {
        ...base.draft,
        kind,
        model: state.images.default_model,
        prompt: mediaFields.prompt,
        seed: mediaFields.seed,
        packs: mediaFields.packs,
      },
    };
    for (const [reloadAudio, reloadMedia] of [
      [false, false], [true, false], [false, true], [true, true],
    ]) {
      const witness = `${kind}, reload audio ${reloadAudio}, reload media ${reloadMedia}`;
      const audio = changeCreation(state, structuredClone(media), "audio");
      assert.deepEqual(fields(audio), emptyAudio, witness);

      const prompt = `旁白 ${kind}\n保留 @图片1`;
      const seed = "321";
      const voiceDescription = `voice-${kind}`;
      const editedAudio = {
        ...audio,
        draft: { ...audio.draft, prompt, seed, voiceDescription },
      };
      const resumed = changeCreation(state, reload(editedAudio, reloadAudio), kind);
      assert.deepEqual(fields(resumed), mediaFields, witness);

      const revisedPrompt = mediaFields.prompt + "\n片尾";
      const editedMedia = { ...resumed, draft: { ...resumed.draft, prompt: revisedPrompt } };
      const revisited = changeCreation(state, reload(editedMedia, reloadMedia), "audio");
      assert.deepEqual(fields(revisited), { ...emptyAudio, prompt, seed }, witness);
      assert.equal(revisited.draft.voiceDescription, voiceDescription, witness);
      assert.deepEqual(
        fields(changeCreation(state, revisited, kind)),
        { ...mediaFields, prompt: revisedPrompt },
        witness,
      );
    }
  }
});

test("restoring a saved reference draft removes deleted image tokens and renumbers survivors", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState();
  const session = readDraft(state);
  // Existing drafts have only the ordered IDs, without saved media types.
  sessionStorage.setItem(
    "fm-draft-1-workspace-1",
    JSON.stringify({
      ...session,
      refs: ["img1", "img2"],
      draft: {
        ...session.draft,
        prompt: "Start <Picture 1>; end <Picture 2>.",
      },
    }),
  );

  const next = makeState({ assets: state.assets.filter(({ id }) => id !== "img1") });
  const restored = readDraft(next);
  assert.deepEqual(restored.refs, ["img2"]);
  assert.equal(restored.draft.prompt, "Start ; end <Picture 1>.");
  assert.equal(generationRequest(next, restored).body.prompt, restored.draft.prompt);

  writeDraft(next, restored);
  assert.equal(readDraft(next).draft.prompt, restored.draft.prompt);
});

test("returning to H3 reference mode after reload restores corrected tokens", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState();
  const session = readDraft(state);
  const frames = changeH3Mode(
    state,
    {
      ...session,
      refs: ["img1", "img2"],
      draft: { ...session.draft, prompt: "Start <Picture 1>; end <Picture 2>." },
    },
    "frames",
  );
  writeDraft(state, frames);

  const next = makeState({ assets: state.assets.filter(({ id }) => id !== "img1") });
  const restoredFrames = readDraft(next);
  assert.equal(restoredFrames.draft.prompt, frames.draft.prompt);
  assert.equal(restoredFrames.draft.h3?.first_frame, null);
  assert.equal(restoredFrames.draft.h3?.last_frame, "img2");
  const restored = changeH3Mode(next, restoredFrames, "reference");
  assert.deepEqual(restored.refs, ["img2"]);
  assert.equal(restored.draft.prompt, "Start ; end <Picture 1>.");
});

test("returning to H3 reference mode keeps pack tokens bound when frame order changes", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState();
  const session = readDraft(state);
  const frames = changeH3Mode(
    state,
    {
      ...session,
      draft: {
        ...session.draft,
        prompt: "<Picture 1> and <Picture 2>",
        packs: [{ id: "pack-1", revision: 1, media: ["img1", "img2"] }],
      },
    },
    "frames",
  );
  const swapped = assignFrame(state, frames, "img2", "first_frame");
  const restored = changeH3Mode(state, swapped, "reference");
  assert.deepEqual(packReferences(restored), ["img2", "img1"]);
  assert.equal(restored.draft.prompt, "<Picture 2> and <Picture 1>");
  const edited = changeH3Mode(state, {
    ...swapped,
    draft: { ...swapped.draft, prompt: "新帧提示词" },
  }, "reference");
  assert.equal(edited.draft.prompt, "新帧提示词");
});

test("restoring a saved draft uses the deleted reference's original media type", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState();
  const session = readDraft(state);
  writeDraft(state, {
    ...session,
    refs: ["vid1", "img1", "aud1"],
    draft: {
      ...session.draft,
      prompt: "<Picture 1> with <Video 1> and <Audio 1>",
    },
  });

  const next = makeState({ assets: state.assets.filter(({ id }) => id === "img1") });
  const restored = readDraft(next);
  assert.deepEqual(restored.refs, ["img1"]);
  assert.equal(restored.draft.prompt, "<Picture 1> with  and ");
});

test("saving an audio edit preserves reference types for a suspended video draft", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState();
  const session = readDraft(state);
  const audio = changeCreation(
    state,
    {
      ...session,
      refs: ["vid1", "img1"],
      draft: { ...session.draft, prompt: "<Picture 1> with <Video 1>" },
    },
    "audio",
  );
  writeDraft(state, audio);

  const next = makeState({ assets: state.assets.filter(({ id }) => id !== "vid1") });
  writeDraft(next, {
    ...audio,
    draft: { ...audio.draft, voiceDescription: "旁白" },
  });

  const restoredAudio = readDraft(next);
  assert.equal(restoredAudio.draft.voiceDescription, "旁白");
  const restoredVideo = changeCreation(next, restoredAudio, "video");
  assert.deepEqual(restoredVideo.refs, ["img1"]);
  assert.equal(restoredVideo.draft.prompt, "<Picture 1> with ");
});

test("#88 readDraft stays compatible with legacy storage drafts and loadJob isolates audio/media", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState();

  // Legacy video draft without suspendedAudioDraft / suspendedMediaDraft fields.
  sessionStorage.setItem(
    "fm-draft-1-workspace-1",
    JSON.stringify({
      draft: { kind: "video", videoModel: H3, prompt: "旧草稿\n第二行", seed: "42" },
      refs: ["img1", "deleted-asset"],
      parent: null,
      retainedSeed: null,
      suspendedImageDraft: null,
      submitId: "legacy-1",
    }),
  );
  const legacyVideo = readDraft(state);
  assert.equal(legacyVideo.draft.prompt, "旧草稿\n第二行");
  assert.deepEqual(legacyVideo.refs, ["img1"]);
  assert.equal(legacyVideo.suspendedAudioDraft, null);
  assert.equal(legacyVideo.suspendedMediaDraft, null);

  // Legacy audio draft that previously leaked refs/packs before the fix.
  sessionStorage.setItem(
    "fm-draft-1-workspace-1",
    JSON.stringify({
      draft: {
        kind: "audio",
        audioModel: "breeze-tts-2",
        prompt: "旧语音",
        packs: [{ id: "pack-1", revision: 1, media: ["img1"] }],
      },
      refs: ["img1"],
      submitId: "legacy-2",
    }),
  );
  const legacyAudio = readDraft(state);
  assert.equal(legacyAudio.draft.kind, "audio");
  assert.equal(legacyAudio.draft.prompt, "旧语音");
  assert.deepEqual(legacyAudio.refs, []);
  assert.deepEqual(legacyAudio.draft.packs, []);
  assert.equal(legacyAudio.suspendedAudioDraft, null);
  assert.equal(legacyAudio.suspendedMediaDraft, null);

  // loadJob switching from video draft to an audio job preserves video draft in suspendedMediaDraft.
  const audioJob: Job = {
    id: 20,
    author: "tester",
    owner: 1,
    kind: "audio",
    model: "breeze-tts-2",
    prompt: "历史语音",
    status: "done",
    refs: ["img1"],
    seconds: 0,
    created: 2,
    ratio: "16:9",
    quality: 480,
    seed: 123,
    audio_settings: { instruction: "沉稳男声" },
  };
  const loadedAudio = loadJob(state, legacyVideo, audioJob);
  assert.equal(loadedAudio.draft.kind, "audio");
  assert.deepEqual(loadedAudio.refs, []);
  assert.equal(loadedAudio.suspendedMediaDraft?.draft.prompt, "旧草稿\n第二行");
  assert.deepEqual(loadedAudio.suspendedMediaDraft?.refs, ["img1"]);
});

test("#90 seedError and normalizeParams enforce model seed minimum and maximum bounds consistently", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState();

  const audioDraft = { ...readDraft(state).draft, kind: "audio" as const, audioModel: "breeze-tts-2" };
  const audioForm = modelForm(state, audioDraft);

  assert.equal(seedError(audioForm, ""), "");
  assert.equal(seedError(audioForm, "0"), "");
  assert.equal(seedError(audioForm, "4294967295"), "");
  assert.equal(seedError(audioForm, "4294967296"), "随机种子需为 0–4294967295 之间的整数");
  assert.equal(
    seedError(audioForm, "99999999999999999999"),
    "随机种子需为 0–4294967295 之间的整数",
  );
  assert.equal(seedError(audioForm, "-1"), "请输入有效的非负整数");
  assert.equal(seedError(audioForm, "12.3"), "请输入有效的非负整数");
  assert.equal(seedError(audioForm, "abc"), "请输入有效的非负整数");

  assert.equal(
    normalizeParams(state, { ...audioDraft, seed: "4294967295" }).seed,
    "4294967295",
  );
  assert.equal(
    normalizeParams(state, { ...audioDraft, seed: "4294967296" }).seed,
    "",
  );
  assert.equal(
    normalizeParams(state, { ...audioDraft, seed: "abc" }).seed,
    "",
  );

  // MiniMax H3 allows up to MAX_SAFE_INTEGER.
  const h3Form = modelForm(state, readDraft(state).draft);
  assert.equal(seedError(h3Form, "9007199254740991"), "");
  assert.equal(
    seedError(h3Form, "9007199254740992"),
    "随机种子需为 0–9007199254740991 之间的整数",
  );

  // Custom minimum/maximum bounds.
  const customForm = {
    fields: { seed: { type: "integer" as const, minimum: 1, maximum: 100 } },
    tiers: [],
    references: { min: 0, max: 0 },
  };
  assert.equal(seedError(customForm, "0"), "随机种子需为 1–100 之间的整数");
  assert.equal(seedError(customForm, "1"), "");
  assert.equal(seedError(customForm, "100"), "");
  assert.equal(seedError(customForm, "101"), "随机种子需为 1–100 之间的整数");

  // Unbounded integer seed (e.g. remote plugin) checks safe non-negative integer.
  const unboundedForm = {
    fields: { seed: { type: "integer" as const } },
    tiers: [],
    references: { min: 0, max: 0 },
  };
  assert.equal(seedError(unboundedForm, "0"), "");
  assert.equal(seedError(unboundedForm, "4294967296"), "");
  assert.equal(seedError(unboundedForm, "9007199254740992"), "请输入有效的非负整数");
});

test("#90 seed validation and draft normalization agree on each configured inclusive interval", (t) => {
  t.after(installFakeEnv().restore);
  const base = makeState();
  const draft = readDraft(base).draft;
  for (const [minimum, maximum] of [
    [1, 1],
    [2, 7],
    [17, 22],
    [4_294_967_291, 4_294_967_295],
    [Number.MAX_SAFE_INTEGER - 3, Number.MAX_SAFE_INTEGER],
  ]) {
    const state: StudioState = {
      ...base,
      model_forms: {
        ...base.model_forms,
        [H3]: {
          ...base.model_forms[H3],
          fields: {
            ...base.model_forms[H3].fields,
            seed: { type: "integer", minimum, maximum },
          },
        },
      },
    };
    const form = modelForm(state, draft);
    for (let seed = minimum; seed <= maximum; seed++) {
      const input = ` ${seed} `;
      const witness = `${seed} within ${minimum}–${maximum}`;
      assert.equal(seedError(form, input), "", witness);
      assert.equal(
        normalizeParams(state, { ...draft, seed: input }).seed,
        String(seed),
        witness,
      );
    }
    for (const seed of [minimum - 1, maximum + 1]) {
      const input = String(seed);
      const witness = `${seed} outside ${minimum}–${maximum}`;
      assert.equal(
        seedError(form, input),
        `随机种子需为 ${minimum}–${maximum} 之间的整数`,
        witness,
      );
      assert.equal(normalizeParams(state, { ...draft, seed: input }).seed, "", witness);
    }
  }
});

test("#86 packReferences aligns prompt chips, @图片N conversion, and reindexing with backend expansion order", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState({
    assets: [
      { id: "img1", owner: 1, kind: "ref", w: 100, h: 100 },
      { id: "img2", owner: 1, kind: "ref", w: 100, h: 100 },
      { id: "img3", owner: 1, kind: "ref", w: 100, h: 100 },
      { id: "vid1", owner: 1, kind: "ref_video", w: 100, h: 100, seconds: 5, has_audio: true },
    ],
  });

  const base = readDraft(state);
  const packOnlySession: DraftSession = {
    ...base,
    refs: [],
    draft: {
      ...base.draft,
      kind: "video",
      packs: [{ id: "pack-a", name: "主角 A", revision: 1, media: ["img1", "img2"] }],
      prompt: "让 <Picture 1> 和 <Picture 2> 同框",
    },
  };

  const refs = packReferences(packOnlySession);
  assert.deepEqual(refs, ["img1", "img2"]);

  // Painting & reading with packReferences renders chips for pack-only references.
  const editor = env.el("div");
  paintPrompt(
    editor as unknown as HTMLElement,
    state,
    refs,
    packOnlySession.draft.prompt,
    false,
  );
  const tokens = editor.querySelectorAll(".reference-token");
  assert.equal(tokens.length, 2);
  assert.equal(tokens[0].dataset.refid, "img1");
  assert.equal(tokens[1].dataset.refid, "img2");
  assert.equal(readPrompt(editor as unknown as HTMLElement, state, refs, false), "让 <Picture 1> 和 <Picture 2> 同框");

  // Creating a token for a pack image labels it with its effective picture index.
  const created = createReferenceToken(state, refs, "img2") as unknown as FakeHTMLElement;
  assert.equal(created.dataset.refid, "img2");
  assert.equal(created.childNodes[created.childNodes.length - 1]?.textContent, "图片2");

  // Literal @图片N matches against packReferences count (converts 1 & 2, keeps 3 literal).
  const literalEditor = env.el("div", ["参考 @图片1 @图片2 @图片3"]);
  assert.equal(
    readPrompt(literalEditor as unknown as HTMLElement, state, refs, false),
    "参考 <Picture 1> <Picture 2> @图片3",
  );

  // Mixing direct video + direct image + overlapping pack matches generation.ts expansion order.
  const mixedSession: DraftSession = {
    ...packOnlySession,
    refs: ["vid1", "img3"],
    draft: {
      ...packOnlySession.draft,
      packs: [
        { id: "pack-a", name: "主角 A", revision: 1, media: ["img3", "img1"] },
        { id: "pack-b", name: "场景 B", revision: 1, media: ["img2"] },
      ],
    },
  };
  assert.deepEqual(packReferences(mixedSession), ["vid1", "img3", "img1", "img2"]);

  // Adding a direct image while a pack is imported shifts existing pack <Picture N> tags.
  const shiftedSession = syncDraftReferences(
    state,
    state,
    packOnlySession,
    { ...packOnlySession, refs: ["img3"] },
  );
  assert.deepEqual(packReferences(shiftedSession), ["img3", "img1", "img2"]);
  assert.equal(shiftedSession.draft.prompt, "让 <Picture 2> 和 <Picture 3> 同框");

  // Removing the direct ref shifts pack references back cleanly.
  const unshifted = syncDraftReferences(
    state,
    state,
    shiftedSession,
    { ...shiftedSession, refs: [] },
  );
  assert.equal(unshifted.draft.prompt, "让 <Picture 1> 和 <Picture 2> 同框");
});

test("#84 removeDraftPack and pruneDraftPacks clean deleted packs, reindex prompts, and tolerate refresh edge cases", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState({
    assets: [
      { id: "img1", owner: 1, kind: "ref", w: 100, h: 100 },
      { id: "img2", owner: 1, kind: "ref", w: 100, h: 100 },
      { id: "img3", owner: 1, kind: "ref", w: 100, h: 100 },
    ],
  });

  const base = readDraft(state);
  const session: DraftSession = {
    ...base,
    refs: ["img1"],
    draft: {
      ...base.draft,
      kind: "video",
      prompt: "<Picture 1> 和 <Picture 2> 在 <Picture 3> 中",
      packs: [
        { id: "pack-1", revision: 1, media: ["img2"] },
        { id: "pack-2", name: "场景 B", revision: 2, media: ["img3"] },
      ],
      h3ReferenceDraft: {
        refs: [],
        prompt: "镜头 <Picture 1> 到 <Picture 2>",
        packs: [
          { id: "pack-1", revision: 1, media: ["img2"] },
          { id: "pack-2", name: "场景 B", revision: 2, media: ["img3"] },
        ],
        video_audio: [],
      },
    },
    suspendedMediaDraft: {
      draft: {
        ...base.draft,
        kind: "video",
        prompt: "挂起 <Picture 1> 和 <Picture 2>",
        packs: [
          { id: "pack-1", revision: 1, media: ["img2"] },
          { id: "pack-2", name: "场景 B", revision: 2, media: ["img3"] },
        ],
      },
      refs: [],
      parent: null,
      retainedSeed: null,
      submitId: "media-1",
    },
  };

  assert.equal(hasDraftPacks(session), true);

  // Direct removal from references popover removes only from active draft and reindexes prompt.
  const removedActiveOnly = removeDraftPack(state, session, "pack-1");
  assert.deepEqual(
    removedActiveOnly.draft.packs?.map((p) => p.id),
    ["pack-2"],
  );
  assert.equal(removedActiveOnly.draft.prompt, "<Picture 1> 和  在 <Picture 2> 中");
  assert.equal(removedActiveOnly.suspendedMediaDraft?.draft.packs?.length, 2);

  // Server-side pack deletion (allSnapshots: true) scrubs active, h3ReferenceDraft, and suspended drafts.
  const deletedEverywhere = removeDraftPack(state, session, "pack-1", {
    allSnapshots: true,
  });
  assert.deepEqual(
    deletedEverywhere.draft.packs?.map((p) => p.id),
    ["pack-2"],
  );
  assert.equal(deletedEverywhere.draft.prompt, "<Picture 1> 和  在 <Picture 2> 中");
  assert.deepEqual(
    deletedEverywhere.draft.h3ReferenceDraft?.packs.map((p) => p.id),
    ["pack-2"],
  );
  assert.equal(deletedEverywhere.draft.h3ReferenceDraft?.prompt, "镜头  到 <Picture 1>");
  assert.deepEqual(
    deletedEverywhere.suspendedMediaDraft?.draft.packs?.map((p) => p.id),
    ["pack-2"],
  );
  assert.equal(deletedEverywhere.suspendedMediaDraft?.draft.prompt, "挂起  和 <Picture 1>");

  // pruneDraftPacks (refresh validation) removes missing packs, hydrates missing name, and preserves revision.
  const liveAfterDelete = new Map([
    ["pack-2", { id: "pack-2", name: "场景 B（已更新）" }],
  ]);
  const pruned = pruneDraftPacks(state, state, session, liveAfterDelete);
  assert.deepEqual(
    pruned.draft.packs?.map((p) => ({ id: p.id, revision: p.revision, name: p.name })),
    [{ id: "pack-2", revision: 2, name: "场景 B" }],
  );
  assert.equal(pruned.draft.prompt, "<Picture 1> 和  在 <Picture 2> 中");
  assert.equal(pruned.suspendedMediaDraft?.draft.prompt, "挂起  和 <Picture 1>");

  // Hydrates missing name on a legacy pack while leaving revision/prompt untouched.
  const liveAll = new Map([
    ["pack-1", { id: "pack-1", name: "主角 A" }],
    ["pack-2", { id: "pack-2", name: "场景 B" }],
  ]);
  const hydrated = pruneDraftPacks(state, state, session, liveAll);
  assert.equal(hydrated.draft.packs?.[0]?.name, "主角 A");
  assert.equal(hydrated.draft.packs?.[0]?.revision, 1);
  assert.equal(hydrated.draft.prompt, session.draft.prompt);

  // Second prune with no changes returns the exact same session reference (no unnecessary persist).
  assert.equal(pruneDraftPacks(state, state, hydrated, liveAll), hydrated);

  // Removing a pack whose image also exists in direct refs preserves the direct ref tag.
  const overlapping: DraftSession = {
    ...base,
    refs: ["img1"],
    draft: {
      ...base.draft,
      prompt: "<Picture 1> 主体",
      packs: [{ id: "pack-overlap", name: "重叠包", revision: 1, media: ["img1"] }],
    },
  };
  const afterOverlapRemove = removeDraftPack(state, overlapping, "pack-overlap");
  assert.deepEqual(afterOverlapRemove.draft.packs, []);
  assert.equal(afterOverlapRemove.draft.prompt, "<Picture 1> 主体");

  // reindexPrompt preserves non-matching literal tags and plain mode text.
  assert.equal(
    reindexPrompt(state, state, "<Picture 1> <Picture 9> <Picture 01>", ["img1"], [], false),
    " <Picture 9> <Picture 01>",
  );
  assert.equal(
    reindexPrompt(state, state, "<Picture 1> 朗读", ["img1"], [], true),
    "<Picture 1> 朗读",
  );
});

test("#94 checkImages and addImages return clear guidance in audio mode and zero-reference models", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState({
    model_forms: {
      ...makeState().model_forms,
      "flow-t2v": {
        fields: { ratio: { type: "string", enum: ["16:9"], default: "16:9" } },
        tiers: [],
        references: { min: 0, max: 0 },
      },
      "no-pic-model": {
        fields: { ratio: { type: "string", enum: ["16:9"], default: "16:9" } },
        tiers: [],
        references: { min: 0, max: 3, counts: { image: 0, video: 3, audio: 0 } },
      },
    },
    video_models: {
      ...makeState().video_models,
      "flow-t2v": "Flow T2V",
      "no-pic-model": "No Pic",
    },
    model_policy: {
      revision: 1,
      enabled: {
        [H3]: true,
        "breeze-tts-2": true,
        "gpt-image-2.6-sunburst": true,
        "flow-t2v": true,
        "no-pic-model": true,
      },
    },
    model_catalog: {
      ...makeState().model_catalog,
      "flow-t2v": { provider: "gpu", label: "Flow T2V" },
      "no-pic-model": { provider: "gpu", label: "No Pic" },
    },
  });

  const base = readDraft(state);

  // Audio generation mode: clear actionable guidance, never "最多选择 0 张参考图片".
  const audioSession = changeCreation(state, base, "audio");
  assert.throws(
    () => checkImages(state, audioSession, ["img1"]),
    { message: "当前语音生成不支持参考图片，请先切换为视频生成或图片生成" },
  );
  assert.throws(
    () => addImages(state, audioSession, ["img1"]),
    { message: "当前语音生成不支持参考图片，请先切换为视频生成或图片生成" },
  );

  // Non-audio model with references.max === 0.
  const zeroMaxSession: DraftSession = {
    ...base,
    draft: { ...base.draft, kind: "video", videoModel: "flow-t2v", h3: undefined },
  };
  assert.throws(
    () => checkImages(state, zeroMaxSession, ["img1"]),
    { message: "当前模型不支持参考图片，请先切换支持参考图的模型" },
  );

  // Non-audio model with counts.image === 0.
  const zeroPicSession: DraftSession = {
    ...base,
    draft: { ...base.draft, kind: "video", videoModel: "no-pic-model", h3: undefined },
  };
  assert.throws(
    () => checkImages(state, zeroPicSession, ["img1"]),
    { message: "当前模型不支持参考图片，请先切换支持参考图的模型" },
  );

  // Model supporting references still adds valid images and reports positive limit when exceeded.
  const imageSession = changeCreation(state, base, "image");
  const added = addImages(state, imageSession, ["img1"]);
  assert.deepEqual(added.refs, ["img1"]);
  assert.throws(
    () =>
      checkImages(state, imageSession, ["img2"], [
        "img1",
        "img-a",
        "img-b",
        "img-c",
      ]),
    { message: "最多选择 4 张参考图片，请先移除部分图片" },
  );
});

test("submittedDraft keeps an image-only video model out of H3 reference mode", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const base = makeState();
  const state = makeState({
    model_forms: {
      ...base.model_forms,
      "muse-video": {
        fields: { ratio: { type: "string", enum: ["16:9", "9:16"], default: "16:9" } },
        tiers: [],
        references: { min: 0, max: 9 },
      },
    },
    video_models: { ...base.video_models, "muse-video": "Muse" },
    model_policy: {
      revision: 1,
      enabled: { ...base.model_policy.enabled, "muse-video": true },
    },
    model_catalog: {
      ...base.model_catalog,
      "muse-video": { provider: "muse", label: "Muse" },
    },
  });
  const session = readDraft(state);

  for (const mode of [undefined, "reference", "frames"] as const) {
    const draft = mode
      ? changeH3Mode(state, session, mode).draft
      : normalizeParams(state, chooseModel(session.draft, "muse-video"));
    assert.equal(isH3(draft), mode !== undefined);
    for (const refs of [[], ["img1"], ["img2", "img1"]]) {
      for (const prompt of ["", "Muse 视频", "<Picture 1>\n下一镜"]) {
        const reset = submittedDraft({ ...session, refs, draft: { ...draft, prompt } });
        assert.deepEqual(reset.refs, []);
        assert.equal(reset.draft.prompt, "");
        assert.equal(reset.draft.videoModel, mode ? H3 : "muse-video");
        assert.equal(reset.draft.h3?.mode, mode);
        if (mode) {
          assert.equal(reset.draft.h3?.first_frame, null);
          assert.equal(reset.draft.h3?.last_frame, null);
        } else {
          assert.equal(reset.draft.h3, undefined);
        }
        assert.equal(isH3(reset.draft), mode !== undefined);
        assert.deepEqual(submittedDraft(reset), reset);
      }
    }
  }
});

test("#53 composerFeedback surfaces visible status and button reason for insufficient credits, unpriced specs, and limits", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const base = makeState();
  const state = makeState({
    model_forms: {
      ...base.model_forms,
      [H3]: {
        ...base.model_forms[H3],
        tiers: [
          { tier: "480|5", when: { quality: [480], seconds: [5] } },
          { tier: "768|10", when: { quality: [768], seconds: [10] } },
        ],
      },
      "breeze-tts-2": {
        ...base.model_forms["breeze-tts-2"],
        tiers: [{ tier: "standard", when: {} }],
      },
      "gpt-image-2.6-sunburst": {
        ...base.model_forms["gpt-image-2.6-sunburst"],
        tiers: [
          { tier: "1K|medium", when: { resolution: ["1K"], image_quality: ["medium"] } },
          { tier: "2K|high", when: { resolution: ["2K"], image_quality: ["high"] } },
        ],
      },
    },
    pricing: {
      revision: 1,
      items: [
        { key: `${H3}|480|5`, model: H3, kind: "video", label: "480P 5s", amount: 5 },
        { key: `${H3}|768|10`, model: H3, kind: "video", label: "768P 10s", amount: null },
        { key: "breeze-tts-2|standard", model: "breeze-tts-2", kind: "audio", label: "语音生成", amount: 1 },
        { key: "gpt-image-2.6-sunburst|1K|medium", model: "gpt-image-2.6-sunburst", kind: "image", label: "1K 标准", amount: 7 },
        { key: "gpt-image-2.6-sunburst|2K|high", model: "gpt-image-2.6-sunburst", kind: "image", label: "2K 高清", amount: null },
      ],
    },
    credits: { available: 0, reserved: 0 },
  });

  // Audio generation with 0 credits: both empty and non-empty prompts surface visible reason.
  const audioEmpty = changeCreation(state, readDraft(state), "audio");
  assert.deepEqual(composerFeedback(state, audioEmpty), {
    status: "当前空间积分不足",
    submitReason: "当前空间积分不足",
    priceReason: "当前空间积分不足",
  });
  const audioFilled: DraftSession = {
    ...audioEmpty,
    draft: { ...audioEmpty.draft, prompt: "你好，欢迎使用弗淼" },
  };
  assert.deepEqual(composerFeedback(state, audioFilled), {
    status: "当前空间积分不足",
    submitReason: "当前空间积分不足",
    priceReason: "当前空间积分不足",
  });

  // Video and Image generation with insufficient credits behave consistently.
  const videoFilled: DraftSession = {
    ...readDraft(state),
    draft: { ...readDraft(state).draft, prompt: "清晨海面日出" },
  };
  assert.deepEqual(composerFeedback(state, videoFilled), {
    status: "当前空间积分不足",
    submitReason: "当前空间积分不足",
    priceReason: "当前空间积分不足",
  });
  const imageFilled: DraftSession = {
    ...changeCreation(state, readDraft(state), "image"),
    draft: { ...changeCreation(state, readDraft(state), "image").draft, prompt: "雪山湖泊" },
  };
  assert.deepEqual(composerFeedback({ ...state, credits: { available: 6, reserved: 0 } }, imageFilled), {
    status: "当前空间积分不足",
    submitReason: "当前空间积分不足",
    priceReason: "当前空间积分不足",
  });

  // Sufficient credits: empty prompt keeps status quiet and explains button state; non-empty enables submit.
  const funded = { ...state, credits: { available: 10, reserved: 0 } };
  assert.deepEqual(composerFeedback(funded, audioEmpty), {
    status: "",
    submitReason: "请输入要朗读的文字",
    priceReason: "",
  });
  assert.deepEqual(composerFeedback(funded, readDraft(funded)), {
    status: "",
    submitReason: "请输入提示词",
    priceReason: "",
  });
  assert.deepEqual(composerFeedback(funded, audioFilled), {
    status: "",
    submitReason: "",
    priceReason: "",
  });

  // Free tier (0 credits required) with 0 available credits is allowed.
  const freeAudioState: StudioState = {
    ...state,
    pricing: {
      revision: 2,
      items: [{ key: "breeze-tts-2|standard", model: "breeze-tts-2", kind: "audio", label: "语音生成", amount: 0 }],
    },
  };
  assert.deepEqual(composerFeedback(freeAudioState, audioFilled), {
    status: "",
    submitReason: "",
    priceReason: "",
  });

  // Unpriced single-tier model vs unpriced multi-tier spec.
  const unpricedAudioState: StudioState = {
    ...funded,
    pricing: {
      revision: 3,
      items: [{ key: "breeze-tts-2|standard", model: "breeze-tts-2", kind: "audio", label: "语音生成", amount: null }],
    },
  };
  assert.deepEqual(composerFeedback(unpricedAudioState, audioFilled), {
    status: "当前模型尚未定价",
    submitReason: "当前模型尚未定价",
    priceReason: "当前模型尚未定价",
  });
  const unpricedImageSpec: DraftSession = {
    ...imageFilled,
    draft: { ...imageFilled.draft, resolution: "2K", imageQuality: "high" },
  };
  assert.deepEqual(composerFeedback(funded, unpricedImageSpec), {
    status: "当前规格尚未定价",
    submitReason: "当前规格尚未定价",
    priceReason: "当前规格尚未定价",
  });

  // Over character limit takes precedence over credit hint while editing.
  const overLimitAudio: DraftSession = {
    ...audioFilled,
    draft: { ...audioFilled.draft, prompt: "字".repeat(301) },
  };
  assert.deepEqual(composerFeedback(state, overLimitAudio), {
    status: "超出字数限制：301 / 300 字",
    submitReason: "超出字数限制：301 / 300 字",
    priceReason: "当前空间积分不足",
  });

  // Submitting replaces the transient credit hint with request feedback.
  assert.deepEqual(composerFeedback(state, audioFilled, { submitting: true }), {
    status: "正在提交…",
    submitReason: "提交中",
    priceReason: "当前空间积分不足",
  });
  assert.deepEqual(composerFeedback(state, audioFilled, { uploading: true }), {
    status: "上传中",
    submitReason: "上传中",
    priceReason: "当前空间积分不足",
  });

  // Unavailable model vs zero-plugin state.
  const disabledModelState: StudioState = {
    ...funded,
    model_policy: { revision: 2, enabled: { ...funded.model_policy.enabled, "breeze-tts-2": false } },
  };
  assert.deepEqual(composerFeedback(disabledModelState, audioFilled), {
    status: "当前模型暂不可用",
    submitReason: "当前模型暂不可用",
    priceReason: "",
  });
  const noModelSession: DraftSession = {
    ...audioEmpty,
    draft: { ...audioEmpty.draft, audioModel: "", prompt: "" },
  };
  assert.deepEqual(composerFeedback(funded, noModelSession), {
    status: "",
    submitReason: "暂无可用模型",
    priceReason: "当前模型尚未定价",
  });
});

test("有效线路报价失败时沿用网关原因，保留已保存的创作参数", (t) => {
  t.after(installFakeEnv().restore);
  const model = "native-video";
  const state = makeState({ studio_plugins: true, video_models: { [model]: model },
    model_access: { [model]: true }, pricing: {revision: 2, items: [], published: [{model, price: { kind: "video", unit: "4" }}]},
    model_forms: { [model]: { canvas: true, parameterObject: true, fields: {seconds: {type: "integer", default: 4, enum: [4]}}, tiers: [], references: {min:0, max:0} } },
  });
  const session = readDraft(state);
  session.draft.videoModel = model;
  session.draft.kind = "video";
  session.draft.params = { seconds: 8 };
  session.draft.prompt = "历史镜头";
  writeDraft(state, session);
  const restored = readDraft(state);
  assert.equal(restored.draft.params?.seconds, 8);
  assert.equal(restored.draft.prompt, "历史镜头");
  assert.match(composerFeedback(state, restored, { quoteError: "当前线路可选 4 秒" }).submitReason, /4 秒/);
});

test("原生图片草稿恢复和历史重发以字符串质量报价", (t) => {
  t.after(installFakeEnv().restore);
  const base = makeState(), model = "native-image";
  const state = makeState({ studio_plugins: true, model_access: { [model]: true },
    images: { ...base.images, models: { [model]: model }, default_model: model },
    pricing: { revision: 8, items: [], published: [{model, price:{kind:"image", unit:"0.25"}}] },
    model_forms: { [model]: { parameterObject:true, fields:{ quality:{ type:"string", enum:["high"]} }, tiers:[], references:{min:0,max:1} } },
  });
  const session = readDraft(state);
  session.draft = { ...session.draft, kind:"image", model, prompt:"保留画质", params:{quality:"high"} };
  writeDraft(state, session);
  const restored = readDraft(state);
  const history = loadJob(state, restored, { id:8, kind:"image", model, params:{quality:"high"}, prompt:"保留画质", refs:[] } as unknown as Job);
  for (const source of [restored, history]) {
    assert.deepEqual(JSON.parse(JSON.stringify(estimateBody(state, source))), {kind:"image", model, params:{quality:"high"}, refs:[]});
  }
});

test("图片历史和旧草稿只恢复当前原生表单仍支持的等价格式", (t) => {
  t.after(installFakeEnv().restore);
  const base = makeState(),
    model = "custom-image";
  const form = {
    parameterObject: true,
    fields: {
      output_format: {
        title: "输出格式",
        type: "string" as const,
        enum: ["webp", "jpeg"],
        default: "webp",
      },
    },
    tiers: [],
    references: { min: 0, max: 0 },
  };
  const state = makeState({
    studio_plugins: true,
    model_access: { [model]: true },
    images: {
      ...base.images,
      models: { [model]: model },
      default_model: model,
    },
    pricing: {
      revision: 8,
      items: [],
      published: [{ model, price: { kind: "image", unit: "0.25" } }],
    },
    model_forms: { [model]: form },
  });
  const session = readDraft(state);
  for (const output_format of [
    "JPG",
    "image/jpeg",
    "IMAGE/JPG",
    "gif",
    "svg",
    "image/png",
  ]) {
    const job = {
      id: 8,
      kind: "image",
      model,
      prompt: "旧作品",
      refs: [],
      params: { output_format },
    } as unknown as Job;
    session.draft = {
      ...session.draft,
      kind: "image",
      model,
      params: { output_format },
    };
    writeDraft(state, session);
    const expected = ["JPG", "image/jpeg", "IMAGE/JPG"].includes(output_format)
      ? "jpeg"
      : output_format;
    for (const source of [readDraft(state), loadJob(state, session, job)]) {
      assert.equal(source.draft.params?.output_format, expected);
      assert.equal(estimateBody(state, source).params?.output_format, expected);
      assert.equal(
        referenceIssue(state, source),
        expected === "jpeg" ? "" : "输出格式的值无效",
      );
    }
    assert.equal(
      referenceIssue(state, session, job),
      expected === "jpeg" ? "" : "输出格式的值无效",
    );
    const body = generationRequest(state, session, job).body;
    assert.ok("params" in body);
    assert.deepEqual(body.params, { output_format: expected });
    assert.deepEqual(job.params, { output_format });
  }
  const plugin = {
    ...state,
    pricing: { ...state.pricing, published: [] },
    model_forms: {
      [model]: {
        ...form,
        fields: {
          output_format: {
            ...form.fields.output_format,
            enum: ["JPG", "jpeg"],
          },
        },
      },
    },
  };
  const job = {
    id: 9,
    kind: "image",
    model,
    prompt: "插件历史",
    refs: [],
    params: { output_format: "JPG" },
  } as unknown as Job;
  assert.equal(
    loadJob(plugin, session, job).draft.params?.output_format,
    "JPG",
  );
  const body = generationRequest(plugin, session, job).body;
  assert.ok("params" in body);
  assert.deepEqual(body.params, job.params);
});

test("从语音和视频恢复挂起的原生图片时保留原格式、模型和作品", (t) => {
  t.after(installFakeEnv().restore);
  const base = makeState(),
    model = "custom-image";
  const state = makeState({
    studio_plugins: true,
    images: {
      ...base.images,
      models: { ...base.images.models, [model]: model },
    },
    model_access: { ...base.model_policy.enabled, [model]: true },
    pricing: {
      ...base.pricing,
      published: [{ model, price: { kind: "image", unit: "0.25" } }],
    },
    model_forms: {
      ...base.model_forms,
      [model]: {
        parameterObject: true,
        fields: {
          output_format: {
            type: "string",
            title: "输出格式",
            default: "webp",
            enum: ["webp", "jpeg"],
          },
        },
        tiers: [],
        references: { min: 0, max: 1 },
      },
    },
  });
  const job = {
    ...base.jobs[0],
    kind: "image" as const,
    model,
    prompt: "<Picture 1> 旧作品",
    params: { output_format: "image/jpeg" },
  };
  state.jobs = [job];
  const edited = loadJob(state, readDraft(state), job);
  // An already-suspended draft written by the original client still has the wire spelling.
  const historical = {
    ...edited,
    draft: { ...edited.draft, params: job.params },
    submitId: crypto.randomUUID(),
  };
  const snapshot = {
    draft: historical.draft,
    refs: historical.refs,
    parent: historical.parent,
    retainedSeed: historical.retainedSeed,
    submitId: historical.submitId,
  };
  const audio = {
    ...changeCreation(state, historical, "audio"),
    submitId: crypto.randomUUID(),
  };
  const video = {
    ...changeCreation(state, audio, "video"),
    submitId: crypto.randomUUID(),
  };
  for (const [suspended, slot] of [
    [audio, "suspendedMediaDraft"],
    [
      { ...audio, suspendedMediaDraft: null, suspendedImageDraft: snapshot },
      "suspendedImageDraft",
    ],
    [{ ...video, suspendedImageDraft: snapshot }, "suspendedImageDraft"],
  ] as const) {
    for (const mode of [
      "supported",
      "narrowed",
      "offline",
      "unlisted",
    ] as const) {
      const current = structuredClone(state);
      if (mode === "narrowed")
        current.model_forms[model].fields.output_format.enum = ["webp"];
      if (mode === "offline" || mode === "unlisted") {
        current.model_access![model] = false;
        delete current.model_forms[model];
      }
      if (mode === "unlisted") {
        delete current.studio_plugins;
        delete current.images.models[model];
      }
      writeDraft(state, suspended);
      const stored = readDraft(current);
      const expected = mode === "supported" ? "jpeg" : "image/jpeg";
      const restored = changeCreation(current, stored, "image");
      assert.equal(
        restored.draft.params?.output_format,
        expected,
        slot + "/" + mode,
      );
      assert.equal(stored[slot]?.draft.params?.output_format, expected);
      assert.equal(restored.draft.model, model);
      assert.equal(restored.draft.prompt, job.prompt);
      assert.deepEqual(restored.refs, ["img1"]);
      assert.equal(restored.parent, job.id);
      assert.equal(restored.submitId, historical.submitId);
      assert.equal(
        estimateBody(current, restored).params?.output_format,
        expected,
      );
      if (mode === "narrowed")
        assert.equal(referenceIssue(current, restored), "输出格式的值无效");
      if (mode === "offline" || mode === "unlisted") {
        assert.equal(
          composerFeedback(current, restored).submitReason,
          "当前模型暂不可用",
        );
        writeDraft(current, restored);
        assert.equal(readDraft(current).draft.model, model);
      }
    }
    for (const lost of ["parent", "reference"]) {
      const current = structuredClone(state);
      if (lost === "parent") current.jobs = [];
      else
        current.assets = current.assets.filter((asset) => asset.id !== "img1");
      writeDraft(state, suspended);
      const stored = readDraft(current);
      const restored = changeCreation(current, stored, "image");
      assert.equal(restored.parent, lost === "parent" ? null : job.id);
      assert.deepEqual(restored.refs, lost === "reference" ? [] : ["img1"]);
      assert.equal(
        restored.draft.prompt,
        lost === "reference" ? " 旧作品" : job.prompt,
      );
      assert.equal(restored.submitId, stored[slot]!.submitId);
      assert.notEqual(restored.submitId, historical.submitId);
      if (lost === "reference") {
        const refreshed = pruneDraftAssets(current, suspended);
        const resumed = changeCreation(current, refreshed, "image");
        assert.equal(resumed.draft.prompt, restored.draft.prompt);
        assert.deepEqual(resumed.refs, restored.refs);
        assert.equal(resumed.submitId, refreshed[slot]?.submitId);
        assert.notEqual(resumed.submitId, historical.submitId);
      }
    }
  }
  const freshState = {
    ...state,
    images: { ...state.images, models: { [model]: model } },
  };
  const fresh = changeCreation(
    freshState,
    { ...audio, suspendedMediaDraft: null, suspendedImageDraft: null },
    "image",
  );
  assert.equal(fresh.draft.params?.output_format, "webp");
  assert.equal(fresh.parent, null);
  assert.notEqual(fresh.submitId, audio.submitId);
  const pack = { id: "pack", revision: 1, media: ["img2"] };
  const packed = {
    ...audio,
    suspendedMediaDraft: {
      ...snapshot,
      draft: { ...snapshot.draft, packs: [pack] },
    },
  };
  const renamed = pruneDraftPacks(
    state,
    state,
    packed,
    new Map([[pack.id, { ...pack, name: "素材包" }]]),
  );
  assert.equal(
    changeCreation(state, renamed, "image").submitId,
    historical.submitId,
  );
  const removed = pruneDraftPacks(state, state, packed, new Map());
  assert.notEqual(
    changeCreation(state, removed, "image").submitId,
    historical.submitId,
  );
  const old = {
    ...snapshot,
    draft: { ...snapshot.draft, prompt: "更早的图片草稿" },
    parent: null,
    submitId: crypto.randomUUID(),
  };
  const newest = changeCreation(
    state,
    { ...historical, suspendedImageDraft: old },
    "audio",
  );
  writeDraft(state, newest);
  const latest = changeCreation(state, readDraft(state), "image");
  assert.equal(latest.draft.prompt, job.prompt);
  assert.equal(latest.parent, job.id);
  assert.equal(latest.submitId, historical.submitId);
});

function historicalReferenceCases(state: StudioState) {
  const refs = ["vid1", "img1", "aud1", "img2"];
  const tags = ["Video", "Picture", "Audio", "Picture"];
  const token = (i: number, before: number[]) =>
    `<${tags[i]} ${before.filter((j) => tags[j] === tags[i]).length}>`;
  const all = refs.map((_, i) => i);
  const compose = (kept: number[]) =>
    all
      .map(
        (i) =>
          `item-${i}:[${
            kept.includes(i)
              ? token(
                  i,
                  kept.filter((j) => j <= i),
                )
              : ""
          }]`,
      )
      .join("|");
  return Array.from({ length: 1 << all.length }, (_, mask) => {
    const kept = all.filter((i) => mask & (1 << i));
    const keptRefs = kept.map((i) => refs[i]);
    const next = makeState({
      assets: state.assets.filter(
        ({ id }) => !refs.includes(id) || keptRefs.includes(id),
      ),
    });
    return {
      refs,
      prompt: compose(all),
      next,
      keptRefs,
      expected: compose(kept),
    };
  });
}

test("1a56dc2: restoring a saved draft retains the original reference identity over every asset deletion subset", (t) => {
  const env = installFakeEnv();
  t.after(env.restore);
  const state = makeState();
  for (const {
    refs,
    prompt,
    next,
    keptRefs,
    expected,
  } of historicalReferenceCases(state)) {
    env.storage.clear();
    const original = readDraft(state);
    writeDraft(state, {
      ...original,
      refs,
      draft: { ...original.draft, prompt },
    });
    const restored = readDraft(next);
    assert.deepEqual(restored.refs, keptRefs);
    assert.equal(restored.draft.prompt, expected);
    writeDraft(next, restored);
    assert.deepEqual(readDraft(next), restored);
  }
});

test("b3223f7: re-saving edited audio after assets disappear preserves the identities in the suspended video draft", (t) => {
  const env = installFakeEnv();
  t.after(env.restore);
  const state = makeState();
  for (const {
    refs,
    prompt,
    next,
    keptRefs,
    expected,
  } of historicalReferenceCases(state)) {
    env.storage.clear();
    const original = readDraft(state);
    const video = {
      ...original,
      refs,
      draft: { ...original.draft, kind: "video" as const, prompt },
    };
    const audio = changeCreation(state, video, "audio");
    writeDraft(state, audio);
    writeDraft(next, {
      ...audio,
      draft: { ...audio.draft, prompt: "没有提交的旁白" },
    });
    const loaded = readDraft(next);
    assert.equal(loaded.draft.prompt, "没有提交的旁白");
    const restored = changeCreation(next, loaded, "video");
    assert.deepEqual(restored.refs, keptRefs);
    assert.equal(restored.draft.prompt, expected);
  }
});

test("a2db1c0 & 017b847: after losing frame assets, the saved reference-mode draft follows the surviving picture identities", (t) => {
  const env = installFakeEnv();
  t.after(env.restore);
  const state = makeState();
  const refs = ["img1", "img2"];
  for (const reverse of [false, true])
    for (let mask = 0; mask < 4; mask++) {
      env.storage.clear();
      const pictures = reverse ? [...refs].reverse() : refs;
      const current = readDraft(state);
      const prompt = "[<Picture 1>]|[<Picture 2>]";
      const frames = changeH3Mode(
        state,
        { ...current, refs: pictures, draft: { ...current.draft, prompt } },
        "frames",
      );
      writeDraft(state, frames);
      const kept = pictures.filter((_, i) => mask & (1 << i));
      const next = makeState({
        assets: state.assets.filter(
          ({ id }) => !refs.includes(id) || kept.includes(id),
        ),
      });
      const hydrated = readDraft(next);
      const restored = changeH3Mode(next, hydrated, "reference");
      assert.deepEqual(restored.refs, kept);
      const tokens = pictures.map((id) =>
        kept.includes(id) ? `<Picture ${kept.indexOf(id) + 1}>` : "",
      );
      assert.equal(
        restored.draft.prompt,
        `[${tokens[0]}]|[${tokens[1]}]`,
        JSON.stringify({
          reverse,
          mask,
          frames: frames.draft.h3ReferenceDraft,
          hydrated: hydrated.draft.h3ReferenceDraft,
        }),
      );
    }
});
test("refresh pruning and all-snapshot pack removal agree without changing active-only or audio scope", (t) => {
  const env = installFakeEnv();
  t.after(() => env.restore());
  const state = makeState({ assets: [
    { id: "one", owner: 1, kind: "ref", w: 100, h: 100 },
    { id: "two", owner: 1, kind: "ref", w: 100, h: 100 },
  ] });
  const base = readDraft(state);
  const target = { id: "remove", revision: 1, name: "One", media: ["one"] };
  const keep = { id: "keep", revision: 2, name: "Two", media: ["two"] };
  const original = new Map([[target.id, target], [keep.id, keep]]);
  const survivors = new Map([[keep.id, keep]]);
  for (let mask = 0; mask < 32; mask++) {
    const packs = (bit: number) => mask & bit ? [target, keep] : [keep];
    const withPacks = (bit: number) => ({
      draft: { ...base.draft, kind: "video" as const, packs: packs(bit), prompt: "Place <Picture 1> beside <Picture 2>" },
      refs: [], parent: null, retainedSeed: null, submitId: "fixture",
    });
    const session: DraftSession = {
      ...withPacks(1),
      draft: {
        ...withPacks(1).draft,
        h3ReferenceDraft: { refs: [], video_audio: [], prompt: "<Picture 1>", packs: packs(2) },
      },
      suspendedImageDraft: withPacks(4),
      suspendedMediaDraft: withPacks(8),
      suspendedAudioDraft: withPacks(16),
    };
    const before = structuredClone(session);
    const all = removeDraftPack(state, session, target.id, { allSnapshots: true });
    assert.deepEqual(all, pruneDraftPacks(state, state, session, survivors), `mask ${mask}`);
    for (const affected of [all, all.suspendedImageDraft, all.suspendedMediaDraft])
      assert.deepEqual(affected?.draft.packs, [keep], `mask ${mask}`);
    assert.deepEqual(all.draft.h3ReferenceDraft?.packs, [keep]);
    assert.equal(all.suspendedAudioDraft, session.suspendedAudioDraft);

    const active = removeDraftPack(state, session, target.id);
    assert.deepEqual(active.draft.packs, [keep]);
    assert.equal(active.draft.h3ReferenceDraft, session.draft.h3ReferenceDraft);
    assert.equal(active.suspendedImageDraft, session.suspendedImageDraft);
    assert.equal(active.suspendedMediaDraft, session.suspendedMediaDraft);
    assert.equal(pruneDraftPacks(state, state, session, original), session);
    assert.deepEqual(session, before);
  }
});

const referenceKinds = {
  Picture: "ref",
  Video: "ref_video",
  Audio: "ref_audio",
} as const;

type PromptReference = {
  id: string;
  type: keyof typeof referenceKinds;
};
type PromptPart = string | PromptReference;

const propertyReferences: PromptReference[] = [
  { id: "v1", type: "Video" },
  { id: "p1", type: "Picture" },
  { id: "a1", type: "Audio" },
  { id: "v2", type: "Video" },
  { id: "p2", type: "Picture" },
  { id: "a2", type: "Audio" },
];

function referenceState(refs: PromptReference[]) {
  return makeState({
    assets: refs.map(({ id, type }) => ({
      id,
      kind: referenceKinds[type],
      owner: 1,
      w: 100,
      h: 100,
      seconds: 5,
    })),
  });
}

function* referenceOrders(refs: PromptReference[]) {
  for (let offset = 0; offset < refs.length; offset++) {
    const rotated = [...refs.slice(offset), ...refs.slice(0, offset)];
    yield rotated;
    yield [...rotated].reverse();
  }
}

function* survivingReferences(refs: PromptReference[]) {
  for (let mask = 0; mask < 2 ** refs.length; mask++) {
    yield refs.filter((_, index) => (mask & (1 << index)) !== 0);
  }
}

function promptFromParts(parts: PromptPart[], order: PromptReference[]) {
  const counters = { Picture: 0, Video: 0, Audio: 0 };
  const tokens = new Map(
    order.map(({ id, type }) => [id, `<${type} ${++counters[type]}>`]),
  );
  return parts
    .map((part) =>
      typeof part === "string" ? part : (tokens.get(part.id) ?? ""),
    )
    .join("");
}

function referencePromptParts(order: PromptReference[]): PromptPart[] {
  return ["开场🎬\n", ...order.flatMap((ref) => [ref, " / "]), order[0], "。"];
}

function referenceIds(refs: PromptReference[]) {
  return refs.map(({ id }) => id);
}

test("#51 picture mentions resolve only canonical ordinals among attached pictures", (t) => {
  t.after(installFakeEnv().restore);
  const pictures: PromptReference[] = Array.from(
    { length: 10 },
    (_, index) => ({ id: `picture-${index + 1}`, type: "Picture" }),
  );
  const video: PromptReference = { id: "video", type: "Video" };
  const audio: PromptReference = { id: "audio", type: "Audio" };
  const state = referenceState([video, ...pictures, audio]);
  const mentions = [
    ...pictures.map((_, index) => `@图片${index + 1}`),
    "@图片11",
    "@图片0",
    "@图片01",
    "@图片010",
    "@图片9007199254740993",
  ];
  const literal = mentions.join(" / ");
  for (let count = 0; count <= pictures.length; count++) {
    const attached = pictures.slice(0, count);
    const refs = referenceIds([video, ...attached, audio]);
    const expected = [
      ...attached.map((_, index) => `<Picture ${index + 1}>`),
      ...mentions.slice(count),
    ].join(" / ");
    const witness = `${count} attached pictures`;
    const editor = document.createElement("div");
    editor.append(literal);
    assert.equal(readPrompt(editor, state, refs, true), literal, witness);
    const saved = readPrompt(editor, state, refs);
    assert.equal(saved, expected, witness);
    paintPrompt(editor, state, refs, saved, false);
    assert.equal(readPrompt(editor, state, refs), expected, witness);
    const chips = editor.querySelectorAll<HTMLElement>("[data-refid]");
    assert.deepEqual(
      Array.from(chips, (chip) => chip.dataset.refid),
      referenceIds(attached),
      witness,
    );
  }
});

test("generated Studio draft hydration keeps typed tokens bound through deletion and resave", (t) => {
  const { restore } = installFakeEnv();
  t.after(restore);
  const state = referenceState(propertyReferences);
  const base = readDraft(state);

  for (const order of referenceOrders(propertyReferences)) {
    const parts = referencePromptParts(order);
    const session = {
      ...base,
      refs: referenceIds(order),
      draft: { ...base.draft, prompt: promptFromParts(parts, order) },
    };
    for (const survivors of survivingReferences(order)) {
      const next = referenceState(survivors);
      const expected = promptFromParts(parts, survivors);
      const witness = JSON.stringify({
        order: session.refs,
        survivors: referenceIds(survivors),
      });

      writeDraft(state, session);
      writeDraftBackup(state, session);
      const restored = readDraft(next);
      assert.deepEqual(restored.refs, referenceIds(survivors), witness);
      assert.equal(restored.draft.prompt, expected, witness);
      assert.equal(readDraftBackup(next)?.draft.prompt, expected, witness);
      assert.equal(
        generationRequest(next, restored).body.prompt,
        expected,
        witness,
      );
      writeDraft(next, restored);
      assert.equal(readDraft(next).draft.prompt, expected, witness);

      const audio = changeCreation(state, session, "audio");
      writeDraft(state, audio);
      const editedAudio = {
        ...audio,
        draft: { ...audio.draft, prompt: "旁白 <Video 1>" },
      };
      writeDraft(next, editedAudio);
      const restoredAudio = readDraft(next);
      assert.equal(
        restoredAudio.draft.prompt,
        editedAudio.draft.prompt,
        witness,
      );
      const resumed = changeCreation(next, restoredAudio, "video");
      assert.deepEqual(resumed.refs, referenceIds(survivors), witness);
      assert.equal(resumed.draft.prompt, expected, witness);
    }
  }
});

test("generated Studio live refresh keeps suspended prompt tokens bound before a reload", (t) => {
  t.after(installFakeEnv().restore);
  const state = referenceState(propertyReferences);
  const base = readDraft(state);
  const pictures = propertyReferences.filter(({ type }) => type === "Picture");
  for (const order of [pictures, ...referenceOrders(propertyReferences)]) {
    const parts = order.length === 2 ? [order[0]] : referencePromptParts(order);
    const session = {
      ...base,
      refs: referenceIds(order),
      draft: { ...base.draft, prompt: promptFromParts(parts, order) },
    };
    const audio = changeCreation(state, session, "audio");
    for (const survivors of [...survivingReferences(order)].reverse()) {
      const next = referenceState(survivors);
      const refreshed = pruneDraftAssets(next, audio, (id) =>
        referenceType(state, id),
      );
      const resumed = changeCreation(next, refreshed, "video");
      const witness = JSON.stringify({
        order: session.refs,
        survivors: referenceIds(survivors),
      });
      assert.deepEqual(resumed.refs, referenceIds(survivors), witness);
      assert.equal(
        resumed.draft.prompt,
        promptFromParts(parts, survivors),
        witness,
      );
      assert.equal(
        pruneDraftAssets(next, refreshed, (id) => referenceType(next, id)),
        refreshed,
        witness,
      );
    }
  }
});

test("generated H3 frame hydration keeps surviving slots and restores the parked prompt by ID", (t) => {
  t.after(installFakeEnv().restore);
  const state = referenceState(propertyReferences);
  const base = readDraft(state);
  for (const order of referenceOrders(propertyReferences)) {
    const parts = [...referencePromptParts(order), " <Picture 01>"];
    const session = {
      ...base,
      refs: referenceIds(order),
      draft: {
        ...base.draft,
        prompt: promptFromParts(parts, order),
        h3: {
          mode: "reference" as const,
          video_audio: referenceIds(
            order.filter(({ type }) => type === "Video"),
          ),
        },
      },
    };
    const [first, last] = order.filter(({ type }) => type === "Picture");
    const parked = changeH3Mode(state, session, "frames");
    const framePrompt = parts
      .map((part) => {
        if (typeof part === "string") return part;
        if (part.id === first.id) return "首帧";
        return part.id === last.id ? "尾帧" : "";
      })
      .join("");
    for (const survivors of survivingReferences(order)) {
      const next = referenceState(survivors);
      const ids = referenceIds(survivors);

      for (const suspend of [false, true]) {
        const witness = JSON.stringify({
          order: session.refs,
          survivors: ids,
          suspend,
        });
        // A stored frame draft can carry its reference list only in the parked draft.
        const frameDraft = suspend ? { ...parked, refs: [] } : parked;
        writeDraft(
          state,
          suspend ? changeCreation(state, frameDraft, "audio") : frameDraft,
        );
        const restored = readDraft(next);
        const frame = suspend
          ? changeCreation(next, restored, "video")
          : restored;
        const expectedSlots = {
          mode: "frames",
          first_frame: ids.includes(first.id) ? first.id : null,
          last_frame: ids.includes(last.id) ? last.id : null,
          video_audio: [],
        };
        assert.deepEqual(frame.draft.h3, expectedSlots, witness);
        assert.deepEqual(
          activeReferences(frame),
          [first.id, last.id].filter((id) => ids.includes(id)),
          witness,
        );
        assert.equal(frame.draft.prompt, framePrompt, witness);
        const request = generationRequest(next, frame);
        assert.ok("h3" in request.body, witness);
        assert.deepEqual(request.body.h3, expectedSlots, witness);

        const resumed = changeH3Mode(next, frame, "reference");
        assert.deepEqual(resumed.refs, ids, witness);
        assert.deepEqual(
          resumed.draft.h3?.video_audio,
          referenceIds(survivors.filter(({ type }) => type === "Video")),
          witness,
        );
        assert.equal(
          resumed.draft.prompt,
          promptFromParts(parts, survivors),
          witness,
        );
        const edited = {
          ...frame,
          draft: { ...frame.draft, prompt: "另写一行\n🎬" },
        };
        assert.equal(
          changeH3Mode(next, edited, "reference").draft.prompt,
          edited.draft.prompt,
          witness,
        );
      }
    }
  }
});

test("generated H3 frame promotion reindexes tokens from legacy packs", (t) => {
  t.after(installFakeEnv().restore);
  const state = referenceState(propertyReferences);
  const base = readDraft(state);
  for (const order of referenceOrders(propertyReferences)) {
    const parts = referencePromptParts(order);
    const pictures = order.filter(({ type }) => type === "Picture");
    for (const first of pictures) {
      const session = {
        ...base,
        refs: [],
        draft: {
          ...base.draft,
          packs: [{ id: "legacy", revision: 1, media: referenceIds(order) }],
          prompt: promptFromParts(parts, order),
        },
      };
      const parked = changeH3Mode(state, session, "frames");
      const promoted = assignFrame(state, parked, first.id, "first_frame");
      const resumed = changeH3Mode(state, promoted, "reference");
      const expected = [
        first,
        ...pictures.slice(1).filter(({ id }) => id !== first.id),
      ];
      const expanded = [
        ...expected,
        ...order.filter((ref) => !expected.includes(ref)),
      ];
      const witness = JSON.stringify({
        order: referenceIds(order),
        first: first.id,
      });
      assert.deepEqual(
        packReferences(resumed),
        referenceIds(expanded),
        witness,
      );
      assert.equal(
        resumed.draft.prompt,
        promptFromParts(parts, expanded),
        witness,
      );
    }
  }
});

test("generated Studio prompt rendering preserves literal noncanonical tokens", (t) => {
  const env = installFakeEnv();
  t.after(env.restore);
  const state = referenceState(propertyReferences);
  const names = { Picture: "图片", Video: "视频", Audio: "音频" };
  for (const order of referenceOrders(propertyReferences)) {
    for (const survivors of survivingReferences(order)) {
      const ids = referenceIds(survivors);
      const node = env.el("div");
      const editor = node as unknown as HTMLElement;
      const parts = referencePromptParts(order);
      const canonical = promptFromParts(parts, survivors);
      const witness = JSON.stringify(ids);
      for (const [type, name] of Object.entries(names)) {
        const count = survivors.filter((ref) => ref.type === type).length;
        const raw = `@${name}1 @${name}01 @${name}0 @${name}3`;
        editor.replaceChildren(raw);
        assert.equal(
          readPrompt(editor, state, ids),
          count ? `<${type} 1>` + raw.slice(name.length + 2) : raw,
          witness,
        );
      }
      const expectedChips = parts.flatMap((part) =>
        typeof part !== "string" && ids.includes(part.id) ? [part.id] : [],
      );
      for (const type of Object.keys(names)) {
        for (const digits of ["01", "02", "0", "3", "9007199254740992"]) {
          const literal = `<${type} ${digits}>`;
          paintPrompt(editor, state, ids, canonical + literal, false);
          assert.equal(
            readPrompt(editor, state, ids),
            canonical + literal,
            `${witness} ${literal}`,
          );
          assert.deepEqual(
            node
              .querySelectorAll("[data-refid]")
              .map((chip) => chip.dataset.refid),
            expectedChips,
            `${witness} ${literal}`,
          );
        }
      }
    }
  }
});

test("generated legacy Studio drafts preserve image identity without saved type metadata", (t) => {
  t.after(installFakeEnv().restore);
  const pictures = propertyReferences.filter(({ type }) => type === "Picture");
  const state = referenceState(pictures);
  const base = readDraft(state);
  for (const order of referenceOrders(pictures)) {
    const parts = referencePromptParts(order);
    const session = {
      ...base,
      refs: referenceIds(order),
      draft: { ...base.draft, prompt: promptFromParts(parts, order) },
    };
    for (const survivors of survivingReferences(order)) {
      sessionStorage.setItem("fm-draft-1-workspace-1", JSON.stringify(session));
      const restored = readDraft(referenceState(survivors));
      const witness = JSON.stringify({
        order: session.refs,
        survivors: referenceIds(survivors),
      });
      assert.deepEqual(restored.refs, referenceIds(survivors), witness);
      assert.equal(
        restored.draft.prompt,
        promptFromParts(parts, survivors),
        witness,
      );
    }
  }
});

test("generated H3 model switches retain slot order and skip deleted frames", (t) => {
  t.after(installFakeEnv().restore);
  const pictures = propertyReferences.filter(({ type }) => type === "Picture");
  const state = referenceState(pictures);
  const otherModel = "image-only-video";
  state.model_forms[otherModel] = {
    fields: {},
    tiers: [],
    references: { min: 0, max: 2, counts: { image: 2, video: 0, audio: 0 } },
  };
  const switchModel = (
    state: StudioState,
    session: DraftSession,
    model: string,
  ) => ({
    ...session,
    draft: normalizeParams(state, chooseModel(session.draft, model)),
  });
  const base = readDraft(state);
  for (const [first, last] of referenceOrders(pictures)) {
    const start = changeH3Mode(state, base, "frames");
    const framed = assignFrame(
      state,
      assignFrame(state, start, first.id, "first_frame"),
      last.id,
      "last_frame",
    );
    const suspended = switchModel(state, framed, otherModel);
    assert.equal("h3" in generationRequest(state, suspended).body, false);
    for (const survivors of survivingReferences([first, last])) {
      const ids = referenceIds(survivors);
      const next = {
        ...state,
        assets: state.assets.filter(({ id }) => ids.includes(id)),
      };
      const resumed = switchModel(next, suspended, H3);
      const witness = JSON.stringify({
        first: first.id,
        last: last.id,
        survivors: ids,
      });
      assert.deepEqual(
        resumed.draft.h3,
        {
          mode: "frames",
          first_frame: ids.includes(first.id) ? first.id : null,
          last_frame: ids.includes(last.id) ? last.id : null,
          video_audio: [],
        },
        witness,
      );
    }
  }
});

test("generated image-to-video handoffs put the result in the first frame slot", (t) => {
  t.after(installFakeEnv().restore);
  const result: PromptReference = { id: "result", type: "Picture" };
  const pictures = propertyReferences.filter(({ type }) => type === "Picture");
  const state = referenceState([...pictures, result]);
  const start = changeH3Mode(state, readDraft(state), "frames");
  for (const [first, last] of referenceOrders(pictures)) {
    for (const survivors of survivingReferences([first, last])) {
      const firstFrame = survivors.includes(first);
      const lastFrame = survivors.includes(last);
      const initial = firstFrame
        ? assignFrame(state, start, first.id, "first_frame")
        : start;
      const before = lastFrame
        ? assignFrame(state, initial, last.id, "last_frame")
        : initial;
      const request = generationRequest(
        state,
        imageToVideoDraft(state, before, result.id),
      );
      const witness = JSON.stringify({
        first: firstFrame ? first.id : null,
        last: lastFrame ? last.id : null,
      });
      assert.ok("h3" in request.body, witness);
      assert.deepEqual(
        request.body.h3,
        {
          mode: "frames",
          first_frame: result.id,
          last_frame: lastFrame ? last.id : null,
          video_audio: [],
        },
        witness,
      );
    }
  }
});
