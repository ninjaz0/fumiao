import assert from "node:assert/strict";
import test from "node:test";
import { mediaModelForm } from "@fumiao/platform/model-access/media-form.js";
import type { FrozenModelRoute } from "@fumiao/platform/model-access/publication.js";
import { prepareMediaParameters } from "@fumiao/platform/prepare-input.js";
import { normalizeForm, type ModelForm } from "@fumiao/plugin-sdk/model-form.js";
import type { Studio } from "../../apps/web/canvas-editor/types.js";
import { imageEditSettings } from "../../apps/web/canvas-editor/workbench/useImageEditGeneration.js";

const media = "a".repeat(32);
const ratios = ["16:9", "9:16", "4:3"];
const sizes = ["1920x1080", "1536x1152", "768x1024", "640x480"];

function workspace(form: ModelForm, kind: "image" | "video") {
  return {
    ratios,
    model_forms: { product: form },
    pricing: { revision: 7, published: [{ model: "product", price: { kind } }], items: [] },
  } as unknown as Studio;
}

function routeFor(
  kind: "image" | "video",
  geometry: FrozenModelRoute["capabilities"],
): FrozenModelRoute {
  return {
    catalogId: "product",
    modelId: "model",
    connectionId: "connection",
    routeRevisionId: "route",
    connectionRevisionId: "connection-revision",
    upstreamId: "product",
    priceRevisionId: "price",
    purpose: kind,
    protocol: kind === "image" ? "openrouter-images" : "openrouter-videos",
    executorVersion: 1,
    price: { kind, unit: "1" },
    capabilities: {
      durations: [4],
      frame_images: ["first_frame"],
      input_modalities: ["image"],
      ...geometry,
    },
  };
}

for (const kind of ["image", "video"] as const) {
  for (const geometry of ["aspect_ratio", "size"] as const) {
    test(`workbench ${kind} quotes and submits the native ${geometry} for the requested composition`, () => {
      const route = routeFor(
        kind,
        geometry === "aspect_ratio"
          ? { aspect_ratios: ratios, resolutions: ["480p", "1080p"], sizes }
          : { sizes },
      );
      const form = mediaModelForm(route);
      const offer = imageEditSettings(
        workspace(form, kind),
        "product",
        media,
        420,
        320,
        geometry === "aspect_ratio" ? "1080p" : "",
        undefined,
        "product",
        kind,
      );
      const expected = {
        ...(kind === "video" && { seconds: 4 }),
        ...(geometry === "aspect_ratio"
          ? { aspect_ratio: "4:3", resolution: "1080p" }
          : { size: "640x480" }),
      };
      assert.equal(offer.params.ratio, "4:3", "the saved canvas keeps its compatible composition");
      assert.deepEqual(offer.quoteItem?.params, expected);
      assert.deepEqual(offer.quoteItem.refs, [media]);
      const saved = normalizeForm(form, offer.params);
      assert.deepEqual(prepareMediaParameters(route, saved, 1).params, expected);
    });
  }
}

test("unrestricted image controls retain the provider default when supported geometry is unknown", () => {
  const route = routeFor("image", { names: ["size", "aspect_ratio"] });
  const form = mediaModelForm(route);
  const offer = imageEditSettings(workspace(form, "image"), "product", media, 420, 320);
  assert.equal(offer.params.ratio, "4:3");
  assert.deepEqual(offer.quoteItem?.params, {});
});

test("native sizes follow image orientation and choose the closest resolution within a composition", () => {
  const route = routeFor("video", { sizes });
  const form = mediaModelForm(route);
  const studio = workspace(form, "video");
  studio.ratios = [...ratios, "3:4"];
  for (const [w, h, pixels, canvasRatio] of [
    [1200, 900, "1536x1152", "4:3"],
    [320, 420, "768x1024", "3:4"],
  ] as const) {
    const offer = imageEditSettings(studio, "product", media, w, h, "", undefined, "product", "video");
    assert.equal(offer.params.ratio, canvasRatio);
    assert.equal(offer.quoteItem?.params.size, pixels);
  }
});

test("video size is excluded when a mutually exclusive resolution is explicitly selected", () => {
  const route = routeFor("video", { sizes, resolutions: ["720p", "1080p"] });
  const offer = imageEditSettings(
    workspace(mediaModelForm(route), "video"),
    "product",
    media,
    420,
    320,
    "720p",
    undefined,
    "product",
    "video",
  );
  assert.deepEqual(offer.quoteItem?.params, { seconds: 4, resolution: "720p" });
});

test("existing ratio and numeric video quality fields retain the selected legacy controls", () => {
  const form: ModelForm = {
    fields: {
      ratio: { type: "string", enum: ["16:9", "4:3"], default: "16:9" },
      quality: { type: "integer", enum: [480, 768], default: 480 },
    },
    references: { min: 0, max: 1 },
    tiers: [],
  };
  const offer = imageEditSettings(
    workspace(form, "video"),
    "product",
    media,
    420,
    320,
    "",
    undefined,
    "product",
    "video",
    { quality: 768 },
  );
  assert.deepEqual(offer.quoteItem?.params, { ratio: "4:3", quality: 768 });
});

test("native workbench geometry reaches the quoted image and video provider requests", async (t) => {
  const { randomUUID } = await import("node:crypto");
  const { default: sharp } = await import("sharp");
  const { chatsFixture } = await import("../helpers/chats.js");
  const { ModelAccessConnections } = await import("@fumiao/platform/model-access/connections.js");
  const { OriginalModelAccess } = await import("@fumiao/original-api/model-access.js");
  const { Executor } = await import("@fumiao/platform/executor.js");
  const { one } = await import("@fumiao/platform/db.js");
  const fixture = await chatsFixture();
  t.after(fixture.cleanup);
  const connection = randomUUID();
  const origin = "https://openrouter.ai/api/v1";
  await fixture.db.query(
    "INSERT INTO connections(id,name,source_kind,config,enabled) VALUES($1,'workbench','builtin',$2,true)",
    [connection, fixture.p.vault.seal({})],
  );
  await fixture.db.query(
    "INSERT INTO model_access_connection_revisions(id,connection_id,revision,config,credential_scope) VALUES(gen_random_uuid(),$1,1,$2,$3)",
    [
      connection,
      fixture.p.vault.seal({
        base_url: origin,
        api_key: "synthetic-workbench",
        default_video_protocol: null,
      }),
      { endpoints: ["images", "videos"], upstream_ids: null },
    ],
  );
  await fixture.db.query(
    "INSERT INTO studio_plugin_profile(mode) VALUES('compatible') ON CONFLICT DO NOTHING",
  );
  const connections = new ModelAccessConnections(fixture.db, fixture.p);
  const access = new OriginalModelAccess(fixture.identity);
  const input = await sharp({ create: { width: 420, height: 320, channels: 3, background: "#65578a" } })
    .png()
    .toBuffer();
  const asset = await fixture.p.upload(fixture.member, fixture.memberSpace.id, input, "image/png");
  const { public_id: ref } = await one(fixture.db, "SELECT public_id FROM assets WHERE id=$1", [
    asset.id,
  ]);
  for (const kind of ["image", "video"] as const) {
    const draft = randomUUID();
    await connections.saveDraft(draft, {
      expected_revision: 0,
      connection_id: connection,
      connection_revision: 1,
      upstream_id: "product-" + kind,
      purpose: kind,
      price: "1",
      overrides:
        kind === "image"
          ? { protocol: "openrouter-images", sizes, input_references: { min: 1, max: 1 } }
          : {
              durations: [4],
              aspect_ratios: ratios,
              resolutions: ["480p", "1080p"],
              frame_images: ["first_frame"],
            },
    });
    const publication = await access.publish(fixture.admin, {
      uid: randomUUID(),
      items: [{ draft_id: draft, draft_revision: 1, action: "create" }],
    });
    const model = publication.items[0].catalog_id;
    const { body: state } = await fixture.request("GET", "/api/state", undefined, 1);
    const offer = imageEditSettings(
      state,
      model,
      ref,
      420,
      320,
      kind === "video" ? "1080p" : "",
      undefined,
      model,
      kind,
    );
    assert.ok(offer.quoteItem);
    const quote = await fixture.request("POST", "/api/quotes/batch", { items: [offer.quoteItem] }, 1);
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    assert.equal(quote.body.items[0].allowed, true);
    const order = await fixture.request(
      "POST",
      kind === "video" ? "/api/jobs" : "/api/image-jobs",
      {
        kind,
        model,
        refs: [ref],
        params: normalizeForm(state.model_forms[model], offer.params),
        prompt: "商品构图",
        uid: randomUUID(),
        price_revision: quote.body.price_revision,
      },
      1,
    );
    assert.equal(order.status, 200, JSON.stringify(order.body));
    const { id } = await one(fixture.db, "SELECT id FROM jobs WHERE public_id=$1", [order.body.id]);
    const payloads: Record<string, unknown>[] = [];
    await new Executor(fixture.p, async (url, request) => {
      assert.equal(url.href, origin + (kind === "video" ? "/videos" : "/images"));
      payloads.push(JSON.parse(String(request.body)));
      const response =
        kind === "video"
          ? { id: "poster-native", polling_url: origin + "/videos/poster-native" }
          : { data: [{ b64_json: input.toString("base64") }] };
      return {
        status: 200,
        contentType: "application/json",
        body: Buffer.from(JSON.stringify(response)),
      };
    }).execute(id);
    assert.equal(payloads.length, 1);
    const payload = payloads[0];
    assert.equal(payload.model, "product-" + kind);
    assert.ok(!Object.hasOwn(payload, "ratio"));
    if (kind === "image") {
      assert.equal(payload.size, "640x480");
      assert.ok(Array.isArray(payload.input_references) && payload.input_references.length === 1);
    } else {
      assert.equal(payload.aspect_ratio, "4:3");
      assert.equal(payload.resolution, "1080p");
      assert.equal(payload.duration, 4);
      assert.ok(Array.isArray(payload.frame_images) && payload.frame_images.length === 1);
    }
  }
});
