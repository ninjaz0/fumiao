import { canvasNodeMedia } from "@fumiao/original-api/job-output.js";
import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import sharp from "sharp";
import { chatsFixture } from "../helpers/chats.js";
import { ModelAccessConnections } from "@fumiao/platform/model-access/connections.js";
import { OriginalModelAccess } from "@fumiao/original-api/model-access.js";
import { Executor } from "@fumiao/platform/executor.js";
import { one } from "@fumiao/platform/db.js";

async function fixture(
  t: test.TestContext,
  router = false,
  throughMigration?: string,
  outputFormats?: string[],
  defaultFormat?: string,
) {
  const f = await chatsFixture(throughMigration);
  t.after(f.cleanup);
  await f.db.query(
    "INSERT INTO studio_plugin_profile(mode) VALUES('compatible') ON CONFLICT DO NOTHING",
  );
  const api = new OriginalModelAccess(f.identity);
  const c = new ModelAccessConnections(f.db, f.p, async (url) => ({
    status: 200,
    contentType: "application/json",
    body: Buffer.from(
      JSON.stringify({
        data:
          outputFormats && url.pathname.endsWith("/videos/models")
            ? []
            : [
                {
                  id: "upstream-image",
                  architecture: { output_modalities: ["image"] },
                  supported_parameters: {
                    ...(outputFormats && {
                      output_format: {
                        type: "enum",
                        values: outputFormats,
                        ...(defaultFormat && { default: defaultFormat }),
                      },
                    }),
                    n: { type: "range", min: 1, max: 2 },
                    quality: { type: "enum", values: ["high"] },
                    size: { type: "enum", values: ["768x768"] },
                    input_references: { type: "range", min: 0, max: 1 },
                  },
                },
                ...(outputFormats
                  ? [
                      {
                        id: "vector",
                        architecture: { output_modalities: ["image"] },
                        supported_parameters: {
                          output_format: { type: "enum", values: ["svg"] },
                        },
                      },
                    ]
                  : []),
              ],
      }),
    ),
  }));
  // Seed the known OpenRouter revision so this protocol test does not rely
  // on external DNS. Catalog discovery and generation both use fixture bytes.
  const conn = router
    ? { id: randomUUID() }
    : await c.create({
        base_url: "https://1.1.1.1/v1",
        api_key: "synthetic-image-key",
      });
  if (router) {
    await f.db.query(
      "INSERT INTO connections(id,name,source_kind,config,enabled) VALUES($1,'fixture','builtin',$2,true)",
      [conn.id, f.p.vault.seal({})],
    );
    await f.db.query(
      `INSERT INTO model_access_connection_revisions(id,connection_id,revision,config,credential_scope)
      VALUES(gen_random_uuid(),$1,1,$2,$3)`,
      [
        conn.id,
        f.p.vault.seal({
          base_url: "https://openrouter.ai/api/v1",
          api_key: "synthetic-image-key",
          default_video_protocol: null,
        }),
        JSON.stringify({
          endpoints: ["models", "images/models", "videos/models", "images"],
          upstream_ids: null,
        }),
      ],
    );
  }
  await c.discover(conn.id, { expected_revision: 1 });
  const draft_id = randomUUID();
  await c.saveDraft(draft_id, {
    expected_revision: 0,
    connection_id: conn.id,
    connection_revision: 1,
    upstream_id: "upstream-image",
    purpose: "image",
    price: "0.25",
  });
  const pub = await api.publish(f.admin, {
    uid: randomUUID(),
    items: [{ draft_id, draft_revision: 1, action: "create" }],
  });
  const model = pub.items[0].catalog_id;
  const request = (path: string, body?: unknown) =>
    f.request(body ? "POST" : "GET", path, body, 1);
  return { ...f, c, conn, model, request };
}

test("成员状态公开当前线路的画布和创作表单", async (t) => {
  const f = await fixture(t);
  const { body: state } = await f.request("/api/state");
  const form = state.model_forms?.[f.model];
  assert.ok(form?.canvas && form.parameterObject, "成员应能在普通画布和创作台配置公开图片模型");
  assert.equal(form.fields.n.default, 1);
  assert.equal(form.fields.n.maximum, 2);
  assert.equal(form.references.max, 1);
});

test("目录声明的图片格式和本机可交付格式共同决定上架、表单、报价与订单编码", async (t) => {
  const f = await fixture(t, true, undefined, ["gif", "JPG", "webp"], "gif");
  const draftId = randomUUID();
  const { draft: svg } = await f.c.saveDraft(draftId, {
    expected_revision: 0,
    connection_id: f.conn.id,
    connection_revision: 1,
    upstream_id: "vector",
    price: "1",
  });
  assert.equal(svg.status, "draft");
  assert.ok(svg.missing.includes("output_format"));
  const api = new OriginalModelAccess(f.identity);
  await assert.rejects(
    api.publish(f.admin, {
      uid: randomUUID(),
      items: [{ draft_id: draftId, draft_revision: 1, action: "create" }],
    }),
    { status: 400 },
  );
  const view = await api.view(f.admin);
  const raw = view.discoveries.find(c => c.connection_id === f.conn.id)!.candidates;
  assert.equal(raw.find(c => c.upstream_id === "upstream-image")?.parameters.output_format_default, "gif");
  assert.equal(view.drafts.find(d => d.upstream_id === "upstream-image")?.parameters.output_format_default, "JPG");
  assert.equal(view.publications.find(p => p.catalog_id === f.model)?.routes[0].capabilities.output_format_default, "JPG");
  const original = view.discoveries
    .find((c) => c.connection_id === f.conn.id)!
    .candidates.find((c) => c.upstream_id === "vector")!;
  assert.deepEqual(original.parameters.definitions?.output_format, {
    type: "enum",
    values: ["svg"],
  });
  const state = (await f.request("/api/state")).body;
  assert.deepEqual(state.model_forms[f.model].fields.output_format.enum, [
    "jpeg",
    "webp",
  ]);
  const input = {
    kind: "image",
    model: f.model,
    prompt: "生成",
    params: { n: 1 },
  };
  const invalid = { ...input, params: { output_format: "gif" } };
  assert.equal((await f.request("/api/estimate", invalid)).status, 400);
  assert.equal(
    (
      await f.request("/api/image-jobs", {
        ...invalid,
        uid: randomUUID(),
        price_revision: state.pricing.revision,
      })
    ).status,
    400,
  );
  assert.equal((await f.db.query("SELECT id FROM jobs")).rows.length, 0);
  for (const [requested, wire] of [
    [undefined, "JPG"],
    ["image/jpeg", "JPG"],
    ["webp", "webp"],
  ]) {
    const params = { n: 1, ...(requested && { output_format: requested }) };
    const quote = await f.request("/api/estimate", { ...input, params });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    const order = await f.request("/api/image-jobs", {
      model: f.model,
      prompt: "生成",
      params,
      uid: randomUUID(),
      price_revision: state.pricing.revision,
    });
    assert.equal(order.status, 200, JSON.stringify(order.body));
    const job = await one(f.db, "SELECT * FROM jobs WHERE public_id=$1", [
      order.body.id,
    ]);
    const seen: unknown[] = [];
    const bytes =
      wire === "webp"
        ? await sharp(await samplePng())
            .webp()
            .toBuffer()
        : await sharp(await samplePng())
            .jpeg()
            .toBuffer();
    await new Executor(f.p, async (_url, init) => {
      seen.push(JSON.parse(String(init.body)).output_format);
      return imageResponse(bytes);
    }).execute(job.id);
    assert.deepEqual(seen, [wire]);
    assert.equal(
      (await one(f.db, "SELECT state FROM jobs WHERE id=$1", [job.id])).state,
      "completed",
    );
  }
});

test("旧目录产生的仅矢量备用线路继续留档，不能切换为接单线路", async (t) => {
  const f = await fixture(t);
  const id = randomUUID();
  const caps = { names: ["output_format"], definitions: { output_format: { type: "enum", values: ["svg"] } } };
  await f.db.query(`INSERT INTO model_access_route_revisions
    (id,catalog_id,model_id,connection_id,upstream_id,connection_revision_id,draft_id,draft_revision,purpose,protocol,executor_version,capabilities)
    SELECT $1,catalog_id,model_id,connection_id,upstream_id,connection_revision_id,draft_id,draft_revision+1,purpose,protocol,executor_version,$2
    FROM model_access_route_revisions WHERE catalog_id=$3`, [id, JSON.stringify(caps), f.model]);
  const api = new OriginalModelAccess(f.identity);
  await assert.rejects(api.publish(f.admin, { uid: randomUUID(), items: [{
    action: "activate", expected_revision: 1, catalog_id: f.model, route_revision_id: id,
  }] }), { status: 400 });
  assert.deepEqual((await one(f.db, "SELECT capabilities FROM model_access_route_revisions WHERE id=$1", [id])).capabilities, caps);
});

test("目录中明确的图片默认格式仅在双方都支持时使用，保留未能确认的限制", async (t) => {
  const f = await fixture(
    t,
    true,
    undefined,
    ["gif", "JPG", "webp"],
    "image/webp",
  );
  const form = (await f.request("/api/state")).body.model_forms[f.model];
  assert.equal(form.fields.output_format?.default, "webp");
  const job = await imageJob(f);
  assert.equal(job.input.params.output_format, "webp");
  const { imageOutputFormat } =
    await import("@fumiao/platform/model-access/image-formats.js");
  assert.equal(imageOutputFormat({ names: ["output_format"] }), undefined);
  assert.equal(
    imageOutputFormat({ names: ["output_format"] }, "image/jpeg"),
    "jpeg",
  );
  assert.throws(() =>
    imageOutputFormat({
      names: ["other"],
      unconfirmed_parameters: ["output_format"],
    }),
  );
});

test("真实成员报价接口接受已保存的原生图片画质", async (t) => {
  const f = await fixture(t);
  const { body: state } = await f.request("/api/state");
  const { estimateBody, normalizeParams } = await import("../../apps/web/studio/state.js");
  const draft = normalizeParams(state, {
    kind: "image", model: f.model, videoModel: "", audioModel: "", prompt: "画质",
    // Persisted by the old creator before upgrading.
    quality: "high", imageQuality: "medium", params: { quality: "high", n: 2 },
    ratio: "16:9", resolution: "1K", seconds: "5", sampling_steps: 20, seed: "", fast_mode: false,
    voiceDescription: "",
  }, true);
  const body = estimateBody(state, { draft, refs: [] });
  const response = await f.request("/api/estimate", JSON.parse(JSON.stringify(body)));
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.max_charge, "0.5");
});

test("画布候选确认的是全部候选总价，分镜脚本文档信息不属于上游参数", async (t) => {
  const f = await fixture(t);
  const { OriginalCanvases } = await import("@fumiao/original-api/canvases.js");
  const canvases = new OriginalCanvases(f.p);
  const project = await canvases.create(f.member, { title: "原画" });
  const path = "/api/canvases/" + project.id;
  await canvases.save(f.member, project.id, { title: "原画", expected_revision: 1, document: {
    nodes: [{ id: "draw", type: "image", x: 0, y: 0, prompt: "一组候选", params: { model: f.model }, extra_params: { n: 2, script_doc_id: "story" } }], edges: [],
  } });
  const pre = await f.request(path + "/batch-precheck", { node_ids: ["draw"], stages: ["image"] });
  assert.equal(pre.body.summary.exact_total_credits, "0.5");
  const item = pre.body.items[0];
  const offered = { expected_revision: 2, uid: randomUUID(), price_revision: pre.body.price_revision, route_revision: item.route_revision, price_revision_id: item.price_revision_id, count: 2 };
  assert.ok(item.route_revision && item.price_revision_id);
  const post = (max_charge: string) => f.request(path + "/nodes/draw/candidates", { ...offered, max_charge });
  assert.equal((await post("0.5")).status, 409);
  assert.equal((await one(f.db, "SELECT count(*)::int AS n FROM jobs WHERE catalog_id=$1", [f.model])).n, 0);
  const accepted = await post("1");
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.exact_credits, "1");
  assert.deepEqual((await post("1")).body, accepted.body);
  const { rows } = await f.db.query("SELECT input FROM jobs WHERE catalog_id=$1", [f.model]);
  assert.deepEqual(rows.map(({ input }) => input.params), [{ n: 2 }, { n: 2 }]);
});

test("画布多尺寸按接单时的目标像素交付，重试保持原价，输出尺寸不发送给提供方", async (t) => {
  const f = await fixture(t);
  const { OriginalCanvases } = await import("@fumiao/original-api/canvases.js");
  const canvases = new OriginalCanvases(f.p);
  const project = await canvases.create(f.member, { title: "多尺寸" });
  const save = (revision: number, width: number, height: number) =>
    canvases.save(f.member, project.id, {
      expected_revision: revision,
      title: "多尺寸",
      document: {
        nodes: [
          {
            id: "size",
            type: "image",
            x: 0,
            y: 0,
            prompt: "保留主体，重新构图",
            params: { model: f.model },
            output_size: { width, height },
          },
        ],
        edges: [],
      },
    });
  await assert.rejects(save(1, 3024, 3024));
  await save(1, 1200, 1600);
  const path = "/api/canvases/" + project.id;
  const pre = await f.request(path + "/batch-precheck", {
    expected_revision: 2,
    node_ids: ["size"],
    stages: ["image"],
  });
  assert.equal(pre.status, 200);
  const submit = {
    uid: randomUUID(),
    expected_revision: 2,
    price_revision: pre.body.price_revision,
    expected_total_credits: pre.body.summary.exact_total_credits,
    precheck_token: pre.body.precheck_token,
    node_ids: ["size"],
    stages: ["image"],
  };
  const batch = await f.request(path + "/batch-runs", submit);
  assert.equal(batch.status, 200, JSON.stringify(batch.body));
  const job = await one(f.db, "SELECT * FROM jobs WHERE public_id=$1", [
    batch.body.submitted[0].job_id,
  ]);
  assert.deepEqual(job.input.canvasImageSize, { width: 1200, height: 1600 });
  await save(2, 1920, 1080);
  const png = await samplePng();
  await new Executor(f.p, async (_url, init) => {
    assert.doesNotMatch(String(init.body), /canvasImageSize|output_size/);
    return imageResponse(png);
  }).execute(job.id);
  const asset = await one(
    f.db,
    "SELECT a.object_key,a.metadata,a.mime FROM assets a JOIN job_assets j ON j.asset_id=a.id WHERE j.job_id=$1 AND j.role='output'",
    [job.id],
  );
  const delivered = await sharp(
    await f.p.storage.read(asset.object_key),
  ).metadata();
  assert.deepEqual(
    [
      delivered.width,
      delivered.height,
      asset.metadata.width,
      asset.metadata.height,
    ],
    [1200, 1600, 1200, 1600],
  );
  assert.equal(asset.mime, "image/png");
  assert.deepEqual(
    (await f.request(path + "/batch-runs", submit)).body,
    batch.body,
  );
  assert.equal(
    (
      await one(
        f.db,
        "SELECT count(*)::int n FROM ledger WHERE job_id=$1 AND action='spend'",
        [job.id],
      )
    ).n,
    1,
  );
});

test("商品套图的两种模板分别使用私有商品参考、独立提示词和已确认的像素交付", async (t) => {
  const f = await fixture(t);
  const { OriginalCanvases } = await import("@fumiao/original-api/canvases.js");
  const canvases = new OriginalCanvases(f.p);
  const project = await canvases.create(f.member, { title: "商品套图" });
  const png = await samplePng();
  const source = await f.p.upload(f.member, f.memberSpace.id, png, "image/png");
  const { public_id } = await one(f.db, "SELECT public_id FROM assets WHERE id=$1", [source.id]);
  const templates = ["白底图", "细节特写"];
  const nodes = templates.map((name, i) => ({
    id: "template-" + i, type: "image", x: 400, y: i * 400, title: name,
    prompt: "为亚马逊商品制作" + name + "，文案使用英语。",
    params: { model: f.model }, output_size: { width: 1728, height: 2304 },
  }));
  const saved = await canvases.save(f.member, project.id, { expected_revision: 1, title: project.title, document: {
    nodes: [{ id: "product", type: "image", x: 0, y: 0, use_media: true, media_id: public_id }, ...nodes],
    edges: nodes.map(n => ({ id: "ref-" + n.id, source: "product", target: n.id })),
  } });
  const path = "/api/canvases/" + project.id;
  const selection = { expected_revision: saved.revision, stages: ["image"], node_ids: nodes.map(n => n.id) };
  const pre = await f.request(path + "/batch-precheck", selection);
  assert.equal(pre.status, 200);
  assert.equal(pre.body.summary.exact_total_credits, "0.5");
  const order = { ...selection, uid: randomUUID(), expected_total_credits: "0.5", price_revision: pre.body.price_revision,
    precheck_token: pre.body.precheck_token, executable_keys: pre.body.executable_keys };
  const accepted = await f.request(path + "/batch-runs", order);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.submitted.length, 2);
  const prompts = new Set<string>();
  const executor = new Executor(f.p, async (url, init) => {
    assert.equal(url.pathname, "/v1/images/edits");
    const data = await new Response(Buffer.from(init.body!), { headers: init.headers }).formData();
    prompts.add(String(data.get("prompt")));
    assert.ok(png.equals(Buffer.from(await (data.get("image") as File).arrayBuffer())));
    return imageResponse(png);
  });
  for (const task of accepted.body.submitted) {
    const job = await one(f.db, "SELECT id FROM jobs WHERE public_id=$1", [task.job_id]);
    await executor.execute(job.id);
    const deliverable = await one(f.db, "SELECT a.object_key FROM assets a JOIN job_assets ja ON ja.asset_id=a.id WHERE ja.job_id=$1 AND ja.role='output'", [job.id]);
    const info = await sharp(await f.p.storage.read(deliverable.object_key)).metadata();
    assert.deepEqual([info.width, info.height], [1728, 2304]);
    assert.equal((await one(f.db, "SELECT count(*)::int AS n FROM ledger WHERE job_id=$1 AND action='spend'", [job.id])).n, 1);
  }
  assert.deepEqual(prompts, new Set(nodes.map(n => n.prompt)));
  assert.deepEqual((await f.request(path + "/batch-runs", order)).body, accepted.body);
});

test("原生画布提案的逐张报价、审批上限、预检与提交使用同一精确金额", async (t) => {
  const f = await fixture(t);
  const api = new OriginalModelAccess(f.identity);
  const { OriginalCanvases } = await import("@fumiao/original-api/canvases.js");
  const { OriginalCanvasRuns } =
    await import("@fumiao/original-api/canvas-runs.js");
  const { OriginalAgentPolicies, OriginalCanvasProposals } =
    await import("@fumiao/original-api/proposals.js");
  await new OriginalAgentPolicies(f.p).set(f.member, {
    execution_policy: "propose_and_confirm",
  });
  const canvases = new OriginalCanvases(f.p);
  for (const [index, n, exact] of [
    [0, 2, "0.5"],
    [1, 1, "12345678901.123457"],
    [2, 2, "24691357802.246914"],
  ] as const) {
    if (index === 1) {
      await api.publish(f.admin, {
        uid: randomUUID(),
        items: [
          {
            action: "price",
            catalog_id: f.model,
            expected_revision: 1,
            price: { kind: "image", unit: "12345678901.123457" },
          },
        ],
      });
      await f.db.query(
        "UPDATE wallets SET balance=100000000000 WHERE workspace_id=$1",
        [f.memberSpace.id],
      );
    }
    const canvas = await canvases.create(f.member, { title: "提案" });
    await canvases.save(f.member, canvas.id, {
      expected_revision: 1,
      title: "提案",
      document: {
        nodes: [
          {
            id: "draw",
            type: "image",
            x: 0,
            y: 0,
            prompt: "初稿",
            params: { model: f.model },
            extra_params: { n, script_doc_id: "story" },
          },
        ],
        edges: [],
      },
    });
    const path = "/api/canvases/" + canvas.id;
    const historical = new OriginalCanvasProposals(f.p);
    const proposal = await historical.create(f.member, canvas.id, {
      title: "更新镜头",
      base_revision: 2,
      operations: [
        { op: "update_node", id: "draw", patch: { prompt: "两次修改" } },
        { op: "update_node", id: "draw", patch: { title: "同一镜头" } },
      ],
    });
    assert.equal(proposal.estimated_credits, Number(exact));
    assert.equal(proposal.exact_estimated_credits, exact);
    await historical.apply(f.member, canvas.id, proposal.id, { expected_revision: 2 });
    const scope = await one(
      f.db,
      `SELECT trim_scale(s.approved_credits)::text AS cap FROM agent_proposal_scopes s
      JOIN canvas_proposals p ON p.id=s.proposal_id WHERE p.public_id=$1`,
      [proposal.id],
    );
    assert.equal(scope.cap, exact);
    const pre = await f.request(path + "/batch-precheck", {
      node_ids: ["draw"],
      stages: ["image"],
    });
    assert.equal(pre.body.summary.exact_total_credits, exact);
    const item = pre.body.items[0];
    const actor = {
      ...f.member,
      agentAction: {
        source: "mcp" as const,
        approvedProposalId: proposal.id,
      },
    };
    const args = {
      expected_revision: 3,
      uid: randomUUID(),
      price_revision: pre.body.price_revision,
      route_revision: item.route_revision,
      price_revision_id: item.price_revision_id,
      max_charge: exact,
    };
    const runs = new OriginalCanvasRuns(f.p);
    const order = await runs.generate(actor, canvas.id, "draw", args);
    assert.equal(
      (await runs.generate(actor, canvas.id, "draw", args)).id,
      order.id,
    );
    const execution = await one(
      f.db,
      `SELECT trim_scale(j.price)::text AS cap,trim_scale(e.amount)::text AS authorized
      FROM jobs j JOIN agent_proposal_executions e ON e.job_id=j.id WHERE j.public_id=$1`,
      [order.id],
    );
    assert.deepEqual(execution, { cap: exact, authorized: exact });
  }
});

test("普通创作的报价绑定线路、售价和最高扣款，重试复用已受理请求", async (t) => {
  const f = await fixture(t);
  const body = { kind: "image", model: f.model, prompt: "两张", params: { n: 2 }, uid: randomUUID() };
  const { body: quote } = await f.request("/api/estimate", body);
  const request = { ...body, ...quote };
  for (const change of [{ max_charge: "0.000000000001" }, { route_revision: randomUUID() }, { price_revision_id: randomUUID() }]) {
    assert.equal((await f.request("/api/image-jobs", { ...request, ...change })).status, 409);
  }
  assert.equal((await one(f.db, "SELECT count(*)::int AS n FROM jobs WHERE catalog_id=$1", [f.model])).n, 0);
  const accepted = await f.request("/api/image-jobs", request);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  await f.c.edit(f.conn.id, { expected_revision: 1, enabled: false });
  assert.deepEqual((await f.request("/api/image-jobs", request)).body, accepted.body);
});

test("会员报价、受理后停线、并发重投，大图片按实际交付一张收 0.25", async (t) => {
  const f = await fixture(t);
  const body = {
    model: f.model,
    kind: "image",
    params: { n: 2, size: "768x768" },
    uid: randomUUID(),
    prompt: "例图",
  };
  const quote = await f.request("/api/estimate", body);
  assert.equal(quote.status, 200, JSON.stringify(quote.body));
  assert.equal(quote.body.max_charge, "0.5");
  const submitted = await f.request("/api/image-jobs", {
    ...body,
    price_revision: quote.body.price_revision,
  });
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  const job = await one(f.db, "SELECT * FROM jobs WHERE public_id=$1", [
    submitted.body.id,
  ]);
  const bytes = await sharp(randomBytes(768 * 768 * 4), {
    raw: { width: 768, height: 768, channels: 4 },
  })
    .png()
    .toBuffer();
  assert.ok(bytes.toString("base64").length > 2490000);
  let submissions = 0;
  const runner = new Executor(f.p, async (url, init) => {
    assert.equal(url.pathname, "/v1/images/generations");
    assert.deepEqual(JSON.parse(String(init.body)), {
      model: "upstream-image",
      prompt: "例图",
      n: 2,
      size: "768x768",
    });
    submissions++;
    return {
      status: 200,
      contentType: "application/json",
      body: Buffer.from(
        JSON.stringify({
          data: [{ b64_json: bytes.toString("base64") }, { b64_json: "YQ==" }],
        }),
      ),
    };
  });
  await f.c.edit(f.conn.id, { expected_revision: 1, enabled: false });
  const replay = { ...body, price_revision: quote.body.price_revision };
  assert.deepEqual(
    (await f.request("/api/image-jobs", replay)).body,
    submitted.body,
  );
  assert.equal(
    (await f.request("/api/image-jobs", { ...replay, uid: randomUUID() }))
      .status,
    409,
  );
  assert.equal(
    (await f.request("/api/image-jobs", { ...replay, prompt: "不同输入" }))
      .status,
    409,
  );
  assert.ok((await runner.queueReady()).some((r) => r.id === job.id));
  await Promise.all([runner.execute(job.id), runner.execute(job.id)]);
  await runner.execute(job.id);
  assert.equal(submissions, 1);
  const done = await one(f.db, "SELECT * FROM jobs WHERE id=$1", [job.id]);
  assert.equal(done.state, "completed", done.error);
  assert.equal(done.result.assets.length, 1);
  assert.equal(Number(done.price), 0.5);
  const credits = await f.request("/api/credits");
  const spent = credits.body.history.filter(
    (l: any) => l.job === submitted.body.id && l.action === "spend",
  );
  assert.equal(spent.length, 1);
  assert.equal(spent[0].exact.amount, "0.25");
  assert.equal(credits.body.wallet.exact.reserved, "0");
  const settlements = await f.db.query(
    "SELECT amount FROM ledger WHERE job_id=$1 AND action='spend'",
    [job.id],
  );
  assert.deepEqual(
    settlements.rows.map((r) => Number(r.amount)),
    [0.25],
  );
  assert.equal(Number((await f.p.wallet(f.member, f.memberSpace.id)).held), 0);
});

test("媒体结算使用精确单价、验收数量和预留上限", async () => {
  const { mediaCharge } =
    await import("@fumiao/platform/model-access/media-billing.js");
  assert.deepEqual(mediaCharge("0.25", { images: 1 }, "0.5"), {
    charged: "0.25",
    waived: "0",
  });
  assert.deepEqual(mediaCharge("0.25", { images: 0 }, "0.5"), {
    charged: "0",
    waived: "0",
  });
  assert.deepEqual(mediaCharge("0.25", { milliseconds: 7800 }, "1.8"), {
    charged: "1.8",
    waived: "0.15",
  });
});

for (const router of [false, true])
  test(
    router
      ? "OpenRouter 按 input_references 传入私有图片，重启后从回执恢复"
      : "OpenAI edits 使用真实 multipart 文件，交付多张图片",
    async (t) => {
      const f = await fixture(t, router);
      const png = await sharp({
        create: { width: 50, height: 70, channels: 3, background: "#905233" },
      })
        .png()
        .toBuffer();
      const asset = await f.p.upload(
        f.member,
        f.memberSpace.id,
        png,
        "image/png",
      );
      const pub = await one(f.db, "SELECT public_id FROM assets WHERE id=$1", [
        asset.id,
      ]);
      const price_revision = Number(
        (await one(f.db, "SELECT price_revision FROM studio_policy"))
          .price_revision,
      );
      const body = {
        model: f.model,
        prompt: "变体",
        refs: [pub.public_id],
        params: { n: 2 },
        uid: randomUUID(),
        price_revision,
      };
      assert.equal(
        (await f.request("/api/image-jobs", { ...body, params: { n: 3 } }))
          .status,
        400,
      );
      assert.equal(
        (
          await f.request("/api/image-jobs", {
            ...body,
            price_revision: price_revision + 1,
          })
        ).status,
        409,
      );
      const personal = await one(
        f.db,
        "SELECT id FROM workspaces WHERE kind='personal' AND owner_id=$1",
        [f.admin.id],
      );
      const other = await f.p.upload(f.admin, personal.id, png, "image/png");
      const foreign = await one(
        f.db,
        "SELECT public_id FROM assets WHERE id=$1",
        [other.id],
      );
      assert.equal(
        (
          await f.request("/api/image-jobs", {
            ...body,
            refs: [foreign.public_id],
          })
        ).status,
        404,
      );
      const posted = await f.request("/api/image-jobs", body);
      assert.equal(posted.status, 200, JSON.stringify(posted.body));
      const job = await one(f.db, "SELECT * FROM jobs WHERE public_id=$1", [
        posted.body.id,
      ]);
      let generates = 0,
        downloads = 0;
      const runner = new Executor(f.p, async (url, init) => {
        if (init.method === "GET") {
          assert.equal(url.href, "https://1.0.0.1/image");
          assert.deepEqual(init.headers, {});
          downloads++;
          return {
            status: downloads === 1 && router ? 503 : 200,
            contentType: "image/png",
            body: png,
          };
        }
        generates++;
        if (router) {
          assert.equal(url.pathname, "/api/v1/images");
          assert.deepEqual(JSON.parse(String(init.body)).input_references, [
            {
              type: "image_url",
              image_url: {
                url: "data:image/png;base64," + png.toString("base64"),
              },
            },
          ]);
        } else {
          assert.equal(url.pathname, "/v1/images/edits");
          const form = await new Response(Buffer.from(init.body!), {
            headers: init.headers,
          }).formData();
          assert.equal(form.get("model"), "upstream-image");
          const file = form.get("image") as File;
          assert.equal(file.type, "image/png");
          assert.ok(png.equals(Buffer.from(await file.arrayBuffer())));
        }
        return {
          status: 200,
          contentType: "application/json",
          body: Buffer.from(
            JSON.stringify({
              data: [
                { url: "https://1.0.0.1/image" },
                { b64_json: png.toString("base64") },
              ],
            }),
          ),
        };
      });
      await runner.execute(job.id);
      if (router) {
        const pending = await one(f.db, "SELECT * FROM jobs WHERE id=$1", [
          job.id,
        ]);
        assert.equal(pending.state, "finalizing");
        assert.equal(
          (
            await f.db.query(
              "SELECT * FROM job_assets WHERE job_id=$1 AND role='output'",
              [job.id],
            )
          ).rows.length,
          0,
        );
        assert.ok(
          await one(
            f.db,
            "SELECT 1 FROM model_access_staging WHERE job_id=$1 AND metadata IS NOT NULL",
            [job.id],
          ),
        );
        await f.db.query(
          "UPDATE jobs SET request_retry_at=NULL,lease_token=gen_random_uuid(),lease_until=now()-interval '1 second' WHERE id=$1",
          [job.id],
        );
        await runner.recover();
        await runner.execute(job.id);
      }
      assert.equal(generates, 1);
      const done = await one(f.db, "SELECT * FROM jobs WHERE id=$1", [job.id]);
      assert.equal(done.state, "completed", done.error);
      assert.equal(done.result.assets.length, 2);
      assert.equal(
        (
          await f.db.query(
            "SELECT * FROM model_access_staging WHERE job_id=$1",
            [job.id],
          )
        ).rows.length,
        0,
      );
      const state = await f.request("/api/state");
      assert.equal(state.status, 200, JSON.stringify(state.body.detail));
      const item = state.body.jobs.find((j: any) => j.id === posted.body.id);
      assert.equal(item.results.length, 2);
      assert.equal(item.result, item.results[0]);
      assert.equal(item.model, f.model);
    },
  );

test("全损坏不产生 spend，旧回执、已终结任务不重复扣款", async (t) => {
  const f = await fixture(t);
  const body = {
    model: f.model,
    prompt: "坏图",
    params: { n: 2 },
    uid: randomUUID(),
    price_revision: (
      await one(f.db, "SELECT price_revision FROM studio_policy")
    ).price_revision,
  };
  const posted = await f.request("/api/image-jobs", body);
  const job = await one(f.db, "SELECT * FROM jobs WHERE public_id=$1", [
    posted.body.id,
  ]);
  const runner = new Executor(f.p, async () => ({
    status: 200,
    contentType: "application/json",
    body: Buffer.from(
      '{"data":[{"b64_json":"YQ=="},{"url":"file:///invalid"}]}',
    ),
  }));
  await runner.execute(job.id);
  await runner.execute(job.id);
  assert.equal(
    (await one(f.db, "SELECT state FROM jobs WHERE id=$1", [job.id])).state,
    "failed",
  );
  assert.deepEqual(
    (
      await f.db.query(
        "SELECT action FROM ledger WHERE job_id=$1 ORDER BY action",
        [job.id],
      )
    ).rows.map((r) => r.action),
    ["hold", "refund"],
  );
  assert.equal(Number((await f.p.wallet(f.member, f.memberSpace.id)).held), 0);
});

for (const bound of ["workspace", "project"])
  test(`真实画布图片与对话同时占用同一 ${bound} 额度`, async (t) => {
    const f = await fixture(t);
    const { OriginalCanvases } =
      await import("@fumiao/original-api/canvases.js");
    const canvases = new OriginalCanvases(f.p);
    const canvas = await canvases.create(f.member, { title: "会员项目" });
    await canvases.save(f.member, canvas.id, {
      title: canvas.title,
      expected_revision: 1,
      document: {
        nodes: [
          {
            id: "img",
            type: "image",
            title: "镜头",
            x: 0,
            y: 0,
            prompt: "天空",
            params: { model: f.model },
            extra_params: { n: 2 },
          },
        ],
        edges: [],
      },
    });
    const chatDraft = randomUUID();
    await f.c.saveDraft(chatDraft, {
      expected_revision: 0,
      connection_id: f.conn.id,
      connection_revision: 1,
      upstream_id: "upstream-chat",
      purpose: "chat",
      chat_prices: { input: "0", output: "250" },
    });
    const publishing = await new OriginalModelAccess(f.identity).publish(
      f.admin,
      {
        uid: randomUUID(),
        items: [{ draft_id: chatDraft, draft_revision: 1, action: "create" }],
      },
    );
    const model = publishing.items[0].catalog_id;
    const context = { project: canvas.id, expected_revision: 2 };
    const chat = await f.chats.create(f.member, { model, context });
    if (bound === "workspace")
      await f.db.query("UPDATE wallets SET balance=1 WHERE workspace_id=$1", [
        f.memberSpace.id,
      ]);
    const spec = { model, text: "图文并发", context };
    const quote = await f.chats.quote(f.member, {
      ...spec,
      cid: chat.conversation.id,
    });
    const chatBody = {
      ...spec,
      ...quote,
      uid: randomUUID(),
      expected_revision: chat.conversation.revision,
    };
    const price_revision = (
      await one(f.db, "SELECT price_revision FROM studio_policy")
    ).price_revision;
    if (bound === "project")
      await f.db.query(
        "INSERT INTO budget_policies(scope_type,scope_id,period,mode,cap_limit) VALUES('project',$1,'total','cap',$2)",
        [canvas.id, quote.max_charge],
      );
    // Two real HTTP requests use independent PG connections. Force the canvas
    // transaction to own its document when the chat asks for its context.
    let markCanvasLocked!: () => void, markChatReading!: () => void;
    const canvasLocked = new Promise<void>((resolve) => {
      markCanvasLocked = resolve;
    });
    const chatReading = new Promise<void>((resolve) => {
      markChatReading = resolve;
    });
    if (process.env.TEST_DATABASE_URL) {
      const transaction = f.db.transaction.bind(f.db);
      f.db.transaction = (fn) =>
        transaction((sql) =>
          fn({
            query: async <T extends Record<string, any>>(
              query: string,
              args?: any[],
            ) => {
              if (
                query.includes(
                  "FROM documents WHERE public_id=$1 AND kind='canvas' AND NOT deleted FOR SHARE",
                )
              ) {
                await canvasLocked;
                markChatReading();
              }
              const result = await sql.query<T>(query, args);
              if (
                query.includes(
                  "FROM documents WHERE public_id=$1 AND kind='canvas' AND NOT deleted FOR UPDATE",
                )
              ) {
                markCanvasLocked();
                await chatReading;
              }
              return result;
            },
          }),
        );
    }
    const [image, chatSend] = await Promise.all([
      f.request("/api/canvases/" + canvas.id + "/nodes/img/runs", {
        uid: randomUUID(),
        price_revision,
        expected_revision: 2,
      }),
      f.request("/api/chats/" + chat.conversation.id + "/messages", chatBody),
    ]);
    assert.equal(
      [image, chatSend].filter((r) => r.status === 200).length,
      1,
      JSON.stringify([image, chatSend]),
    );
    const denied = image.status === 200 ? chatSend : image;
    assert.ok([402, 409].includes(denied.status), JSON.stringify(denied));
    assert.match(denied.body.detail, /积分不足|余额不足|预算上限|报价已更新/);
    const { computeScopeSpend } = await import("@fumiao/platform/budgets.js");
    assert.equal(
      (await computeScopeSpend(f.db, "project", canvas.id, "total")).exact.held,
      image.status === 200 ? "0.5" : quote.max_charge,
    );
  });

test("批量预检按发布图片的同一冻结参数计价", async (t) => {
  const f = await fixture(t);
  const q = await f.request("/api/quotes/batch", {
    items: [{ kind: "image", model: f.model, count: 3, params: { n: 2 } }],
  });
  assert.equal(q.status, 200, JSON.stringify(q.body));
  assert.equal(q.body.total_credits, 1.5);
  assert.equal(q.body.items[0].unit_credits, 0.5);
});

test("私有存储已写入后进程中断，终止任务的未发布对象由恢复过程清理", async (t) => {
  const f = await fixture(t);
  const body = {
    model: f.model,
    prompt: "写后中断",
    params: {},
    uid: randomUUID(),
    price_revision: (
      await one(f.db, "SELECT price_revision FROM studio_policy")
    ).price_revision,
  };
  const posted = await f.request("/api/image-jobs", body);
  const job = await one(f.db, "SELECT * FROM jobs WHERE public_id=$1", [
    posted.body.id,
  ]);
  const png = await sharp({
    create: { width: 40, height: 44, channels: 3, background: "#115566" },
  })
    .png()
    .toBuffer();
  const runner = new Executor(f.p, async () => ({
    status: 200,
    contentType: "application/json",
    body: Buffer.from(
      JSON.stringify({ data: [{ b64_json: png.toString("base64") }] }),
    ),
  }));
  const put = f.p.storage.put.bind(f.p.storage);
  f.p.storage.put = async (key, bytes, mime) => {
    await put(key, bytes, mime);
    throw new Error("synthetic lost storage response");
  };
  await runner.execute(job.id);
  const staged = await one(
    f.db,
    "SELECT * FROM model_access_staging WHERE job_id=$1",
    [job.id],
  );
  assert.ok(staged && !staged.metadata);
  assert.equal((await f.p.storage.stat(staged.object_key)).size, png.length);
  await f.db.transaction(async (sql) => {
    const locked = await one(sql, "SELECT * FROM jobs WHERE id=$1 FOR UPDATE", [
      job.id,
    ]);
    await f.p.settle(sql, locked, "failed", undefined, "已终止");
  });
  await runner.recover();
  assert.equal(
    await one(f.db, "SELECT * FROM model_access_staging WHERE job_id=$1", [
      job.id,
    ]),
    undefined,
  );
  await assert.rejects(f.p.storage.stat(staged.object_key));
  assert.deepEqual(
    (
      await f.db.query(
        "SELECT * FROM job_assets WHERE job_id=$1 AND role='output'",
        [job.id],
      )
    ).rows,
    [],
  );
});

test("删除已交付作品时存储短断，重启后清除每一个待删对象", async (t) => {
  const f = await fixture(t);
  const body = {
    model: f.model,
    prompt: "删除两张",
    params: { n: 2 },
    uid: randomUUID(),
    price_revision: (
      await one(f.db, "SELECT price_revision FROM studio_policy")
    ).price_revision,
  };
  const accepted = await f.request("/api/image-jobs", body);
  const job = await one(f.db, "SELECT id FROM jobs WHERE public_id=$1", [
    accepted.body.id,
  ]);
  const png = await sharp({
    create: { width: 44, height: 44, channels: 3, background: "#112255" },
  })
    .png()
    .toBuffer();
  const runner = new Executor(f.p, async () => ({
    status: 200,
    contentType: "application/json",
    body: Buffer.from(
      JSON.stringify({
        data: [
          { b64_json: png.toString("base64") },
          { b64_json: png.toString("base64") },
        ],
      }),
    ),
  }));
  await runner.execute(job.id);
  const out = (
    await f.db.query(
      "SELECT object_key FROM assets a JOIN job_assets r ON a.id=r.asset_id WHERE r.job_id=$1 AND r.role='output'",
      [job.id],
    )
  ).rows;
  assert.equal(out.length, 2);
  const remove = f.p.storage.remove.bind(f.p.storage);
  f.p.storage.remove = async () => {
    throw new Error("synthetic unavailable");
  };
  const { OriginalJobs } = await import("@fumiao/original-api/jobs.js");
  assert.deepEqual(
    await new OriginalJobs(f.p).remove(f.member, accepted.body.id),
    { ok: true },
  );
  const replay = await f.request("/api/image-jobs", body);
  assert.equal(replay.status, 409, JSON.stringify(replay.body));
  assert.equal(
    (
      await f.db.query("SELECT id FROM jobs WHERE studio_client_uid=$1", [
        body.uid,
      ])
    ).rows.length,
    1,
  );
  f.p.storage.remove = remove;
  await runner.recover();
  for (const a of out) await assert.rejects(f.p.storage.stat(a.object_key));
});

async function imageJob(f: Awaited<ReturnType<typeof fixture>>, count = 1) {
  const response = await f.request("/api/image-jobs", {
    model: f.model,
    prompt: "生成",
    uid: randomUUID(),
    params: { n: count },
    price_revision: (
      await one(f.db, "SELECT price_revision FROM studio_policy")
    ).price_revision,
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return one(f.db, "SELECT * FROM jobs WHERE public_id=$1", [response.body.id]);
}

for (const restart of [false, true])
  test(`上游接单后${restart ? "进程重启" : "响应中断"}保留人工核查与唯一预留`, async (t) => {
    const f = await fixture(t);
    const job = await imageJob(f);
    let posts = 0;
    const runner = new Executor(f.p, async () => {
      posts++;
      if (restart) {
        await f.db.query(
          "UPDATE jobs SET lease_until=now()-interval '1 hour' WHERE id=$1",
          [job.id],
        );
        await runner.recover();
        throw new Error("process lost");
      }
      return {
        status: 200,
        contentType: "application/json",
        body: new ReadableStream({
          pull(controller) {
            controller.error(new Error("connection reset"));
          },
        }),
      };
    });
    await runner.execute(job.id);
    await runner.execute(job.id);
    const row = await one(
      f.db,
      "SELECT state,request_uncertain FROM jobs WHERE id=$1",
      [job.id],
    );
    assert.deepEqual(row, { state: "uncertain", request_uncertain: true });
    assert.equal(
      Number((await f.p.wallet(f.member, f.memberSpace.id)).held),
      0.25,
    );
    const { OriginalObservability } =
      await import("@fumiao/original-api/admin-observability.js");
    const ops = new OriginalObservability(f.p);
    const listed = (await ops.uncertainJobs(f.admin)).jobs.find(
      (row) => row.id === job.id,
    );
    assert.ok(listed);
    assert.equal(listed.plugin_id, "");
    assert.equal(listed.price, 0.25);
    await assert.rejects(
      ops.reconcileJob(f.admin, job.id, {
        action: "resume",
        reason: "synthetic verify",
        remoteId: "unused",
      }),
      { status: 400 },
    );
    await ops.reconcileJob(f.admin, job.id, {
      action: "refund",
      reason: "synthetic verified refund",
    });
    await assert.rejects(
      ops.reconcileJob(f.admin, job.id, {
        action: "refund",
        reason: "repeated reason",
      }),
      { status: 409 },
    );
    assert.equal(posts, 1);
    assert.equal(
      Number((await f.p.wallet(f.member, f.memberSpace.id)).held),
      0,
    );
  });

async function samplePng() {
  return sharp({
    create: { width: 48, height: 48, channels: 3, background: "#776633" },
  })
    .png()
    .toBuffer();
}
function imageResponse(png: Buffer) {
  const item = { b64_json: png.toString("base64") };
  return {
    status: 200,
    contentType: "application/json",
    body: Buffer.from(JSON.stringify({ data: [item, item] })),
  };
}

test("累计暂存字节受工作区配额限制，公布可交付子集并结算一次", async (t) => {
  const f = await fixture(t);
  const job = await imageJob(f, 2),
    png = await samplePng();
  await f.db.query(
    "UPDATE workspaces SET storage_limit=storage_used+$2 WHERE id=$1",
    [job.workspace_id, png.length],
  );
  const runner = new Executor(f.p, async () => imageResponse(png));
  await runner.execute(job.id);
  await runner.execute(job.id);
  assert.deepEqual(
    await one(
      f.db,
      "SELECT state,json_array_length(result->'assets') n FROM jobs WHERE id=$1",
      [job.id],
    ),
    { state: "completed", n: 1 },
  );
  assert.equal(
    Number(
      (
        await one(
          f.db,
          "SELECT amount FROM ledger WHERE job_id=$1 AND action='spend'",
          [job.id],
        )
      ).amount,
    ),
    0.25,
  );
  await runner.recover();
  assert.equal(
    await one(f.db, "SELECT 1 FROM model_access_staging WHERE job_id=$1", [
      job.id,
    ]),
    undefined,
  );
});

test("工作台、画布与素材库按已交付顺序选择第一张", async (t) => {
  const f = await fixture(t);
  const job = await imageJob(f, 2),
    png = await samplePng();
  const runner = new Executor(f.p, async () => imageResponse(png));
  await runner.execute(job.id);
  const ids = (await one(f.db, "SELECT result FROM jobs WHERE id=$1", [job.id]))
    .result.assets;
  const first = "f".repeat(32),
    second = "0".repeat(32);
  await f.db.query(
    "UPDATE assets SET public_id=CASE WHEN id=$1 THEN $3 ELSE $4 END WHERE id IN ($1,$2)",
    [...ids, first, second],
  );
  const { OriginalCanvases } = await import("@fumiao/original-api/canvases.js");
  const canvases = new OriginalCanvases(f.p);
  const canvas = await canvases.create(f.member, { title: "交付顺序" });
  const project = await one(
    f.db,
    "SELECT id FROM documents WHERE public_id=$1",
    [canvas.id],
  );
  await f.db.query(
    "INSERT INTO canvas_job_links(project_id,node,job_id,owner_id,uid,inputs,created) VALUES($1,'img',$2,$3,gen_random_uuid(),'{}',0)",
    [project.id, job.id, job.owner_id],
  );
  const node = {
    id: "img",
    use_media: false,
    active_job: null,
    media_id: null,
  } as Parameters<typeof canvasNodeMedia>[2];
  assert.equal(await canvasNodeMedia(f.db, project.id, node), first);
  const { OriginalLibrary } = await import("@fumiao/original-api/library.js");
  assert.equal(
    (await new OriginalLibrary(f.p).result(f.db, job)).public_id,
    first,
  );
  const state = await f.request("/api/state");
  assert.deepEqual(
    state.body.jobs.find((j: any) => j.id === Number(job.public_id)).results,
    [first, second],
  );
});

for (const quota of ["both", "stage", "commit"])
  test(
    `分块回执内两张 34 MiB 图片，全局配额 ${quota}`,
    { skip: !process.env.TEST_DATABASE_URL },
    async (t) => {
      const f = await fixture(t);
      const job = await imageJob(f, 2);
      const png = await sharp(randomBytes(3500 * 2560 * 4), {
        raw: { width: 3500, height: 2560, channels: 4 },
      })
        .png({ compressionLevel: 0 })
        .toBuffer();
      assert.ok(png.length > 34 * 1024 * 1024);
      const encoded = png.toString("base64");
      function* body() {
        yield '{"data":[';
        for (let i = 0; i < 2; i++) {
          yield (i ? "," : "") + '{"b64_json":"';
          for (let j = 0; j < encoded.length; j += 65536)
            yield encoded.slice(j, j + 65536);
          yield '"}';
        }
        yield "]}";
      }
      // Simulate a quota change from another connection after the assets and
      // wallet were updated, immediately before PG checks its deferred trigger.
      let deferredConflicts = 0,
        reduced = false;
      const restrict = () =>
        f.db.query(
          "UPDATE storage_capacity SET quota=used+reserved WHERE singleton",
        );
      if (quota === "stage") await restrict();
      if (quota === "commit") {
        const transaction = f.db.transaction.bind(f.db);
        f.db.transaction = async (fn) => {
          try {
            return await transaction(async (sql) => {
              const result = await fn(sql);
              if (
                !reduced &&
                (await one(sql, "SELECT state FROM jobs WHERE id=$1", [job.id]))
                  .state === "completed"
              ) {
                reduced = true;
                await restrict();
              }
              return result;
            });
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "P1002")
              deferredConflicts++;
            throw error;
          }
        };
      }
      let writes = 0,
        receiptBytes = 0;
      const put = f.p.storage.put.bind(f.p.storage);
      f.p.storage.put = async (key, bytes, mime) => {
        if (!writes)
          receiptBytes = (
            await one(
              f.db,
              "SELECT pg_column_size(receipt) bytes FROM jobs WHERE id=$1",
              [job.id],
            )
          ).bytes;
        writes++;
        await put(key, bytes, mime);
      };
      const parts = body();
      let posts = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          const part = parts.next();
          if (part.done) controller.close();
          else controller.enqueue(Buffer.from(part.value));
        },
      });
      const runner = new Executor(f.p, async () => {
        posts++;
        return {
          status: 200,
          contentType: "application/json",
          body: stream,
        };
      });
      await runner.execute(job.id);
      const done = await one(
        f.db,
        "SELECT state,result,pg_column_size(receipt) bytes FROM jobs WHERE id=$1",
        [job.id],
      );
      assert.equal(done.state, "completed", JSON.stringify(done));
      const delivered = quota === "both" ? 2 : 1;
      assert.equal(done.result.assets.length, delivered);
      assert.equal(deferredConflicts, quota === "commit" ? 1 : 0);
      assert.equal(writes, quota === "stage" ? 1 : 2);
      assert.equal(posts, 1);
      assert.equal(
        Number(
          (
            await one(
              f.db,
              "SELECT amount FROM ledger WHERE job_id=$1 AND action='spend'",
              [job.id],
            )
          ).amount,
        ),
        0.25 * delivered,
      );
      assert.equal(
        Number((await f.p.wallet(f.member, job.workspace_id)).held),
        0,
      );
      const leftovers = (
        await f.db.query(
          "SELECT object_key FROM model_access_staging WHERE job_id=$1 AND metadata IS NOT NULL",
          [job.id],
        )
      ).rows;
      assert.equal(leftovers.length, quota === "commit" ? 1 : 0);
      await runner.recover();
      for (const obj of leftovers)
        await assert.rejects(f.p.storage.stat(obj.object_key));
      assert.equal(
        await one(
          f.db,
          "SELECT 1 FROM model_access_image_parts WHERE job_id=$1",
          [job.id],
        ),
        undefined,
      );
      assert.ok(receiptBytes > 0 && receiptBytes < 4096);
      assert.equal(done.bytes, null);
    },
  );

test("图片创建返回 303 后保留唯一预留与人工核查，重启不发送新单", async (t) => {
  const f = await fixture(t);
  const job = await imageJob(f);
  const calls: string[] = [];
  const transport = async (url: URL, init: { method: string }) => {
    calls.push(init.method + " " + url.href);
    return {
      status: 303,
      contentType: "application/json",
      body: Buffer.from("{}"),
      headers: { location: "https://1.0.0.1/accepted" },
    };
  };
  await new Executor(f.p, transport).execute(job.id);
  const restarted = new Executor(f.p, transport);
  await restarted.recover();
  await restarted.execute(job.id);
  assert.deepEqual(
    await one(f.db, "SELECT state,request_uncertain FROM jobs WHERE id=$1", [
      job.id,
    ]),
    { state: "uncertain", request_uncertain: true },
  );
  assert.equal(
    Number((await f.p.wallet(f.member, job.workspace_id)).held),
    0.25,
  );
  assert.deepEqual(calls, ["POST https://1.1.1.1/v1/images/generations"]);
});

test("发送前中断、明确拒绝和完整无效回执均释放预留", async (t) => {
  const f = await fixture(t);
  for (const scenario of ["before-send", "rejected", "invalid"]) {
    const job = await imageJob(f);
    let posts = 0;
    const runner = new Executor(f.p, async () => {
      posts++;
      return {
        status: scenario === "rejected" ? 400 : 200,
        contentType: "application/json",
        body: Buffer.from('{"data":oops}'),
      };
    });
    if (scenario === "before-send") {
      assert.ok(await runner.claim(job.id));
      await f.db.query(
        "UPDATE jobs SET lease_until=now()-interval '1 hour' WHERE id=$1",
        [job.id],
      );
      await runner.recover();
    } else await runner.execute(job.id);
    const row = await one(
      f.db,
      "SELECT state,request_uncertain FROM jobs WHERE id=$1",
      [job.id],
    );
    assert.deepEqual(row, { state: "failed", request_uncertain: false });
    assert.equal(posts, scenario === "before-send" ? 0 : 1);
    assert.equal(
      Number((await f.p.wallet(f.member, job.workspace_id)).held),
      0,
    );
  }
});

test("060 在途图片升级后保留旧回执、发送不明的预留及永久 UID", async (t) => {
  const f = await fixture(t, false, "060_model_access_jobs.sql");
  const { resolvePublishedRoute } =
    await import("@fumiao/platform/model-access/publication.js");
  const { acceptTask } = await import("@fumiao/platform/accept.js");
  const { migrate } = await import("@fumiao/platform/db.js");
  const route = await resolvePublishedRoute(f.db, f.model);
  assert.ok(route);
  const png = await samplePng();
  const seed = async (hasReceipt: boolean) =>
    f.db.transaction(async (sql) => {
      const accepted = await acceptTask(
        f.p,
        sql,
        f.member,
        f.memberSpace.id,
        {
          id: route.modelId,
          connection_id: route.connectionId,
          catalog_id: route.catalogId,
          provider_model: route.upstreamId,
          kind: "image",
        },
        { key: randomUUID(), prompt: "旧单", params: { n: 1 }, references: [] },
        "old-request",
        { amount: "0.25", key: null, revision: 1 },
        [],
        {},
        route,
      );
      const uid = randomUUID();
      await sql.query(
        `UPDATE jobs SET original_uid=$2,state=$3,lease_until=now()-interval '1 second',
      lease_token=gen_random_uuid(),receipt=$4 WHERE id=$1`,
        [
          accepted.id,
          uid,
          hasReceipt ? "finalizing" : "dispatching",
          hasReceipt
            ? JSON.stringify({ outputs: [{ b64: png.toString("base64") }] })
            : null,
        ],
      );
      return { id: accepted.id, uid };
    });
  const saved = await seed(true),
    uncertain = await seed(false);
  await migrate(f.db);
  assert.equal(
    (
      await one(f.db, "SELECT job_id FROM model_access_job_uids WHERE uid=$1", [
        saved.uid,
      ])
    ).job_id,
    saved.id,
  );
  let posts = 0;
  const runner = new Executor(f.p, async () => {
    posts++;
    throw new Error("no generation required");
  });
  await runner.recover();
  await runner.execute(saved.id);
  assert.equal(posts, 0);
  assert.equal(
    (await one(f.db, "SELECT state FROM jobs WHERE id=$1", [uncertain.id]))
      .state,
    "uncertain",
  );
  assert.equal(
    (await one(f.db, "SELECT state FROM jobs WHERE id=$1", [saved.id])).state,
    "completed",
  );
  assert.equal(
    Number((await f.p.wallet(f.member, f.memberSpace.id)).held),
    0.25,
  );
});

test("受理后全局配额低于原 64 MiB 预留时只交付剩余空间可放下的一张", async (t) => {
  const f = await fixture(t),
    job = await imageJob(f, 2),
    png = await samplePng();
  await f.db.query(
    "UPDATE storage_capacity SET quota=used+$1 WHERE singleton",
    [png.length],
  );
  const runner = new Executor(f.p, async () => imageResponse(png));
  await runner.execute(job.id);
  const done = await one(f.db, "SELECT state,result FROM jobs WHERE id=$1", [
    job.id,
  ]);
  assert.equal(done.state, "completed");
  assert.equal(done.result.assets.length, 1);
});

test(
  "工作区在发布中降低配额后，跳过过大的首图并交付较小的第二张",
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const f = await fixture(t),
      job = await imageJob(f, 2),
      small = await samplePng();
    const large = await sharp(randomBytes(128 * 128 * 3), {
      raw: { width: 128, height: 128, channels: 3 },
    })
      .png()
      .toBuffer();
    assert.ok(large.length > small.length);
    let shrunk = false;
    const transaction = f.db.transaction.bind(f.db);
    f.db.transaction = (fn) =>
      transaction((sql) => {
        let publishing = false;
        return fn({
          query: async <T extends Record<string, any>>(
            query: string,
            params?: any[],
          ) => {
            const result = await sql.query<T>(query, params);
            if (
              query.includes("FROM model_access_staging") &&
              query.includes("ORDER BY output_index")
            )
              publishing = true;
            if (
              publishing &&
              !shrunk &&
              query.includes("w.storage_limit-w.storage_used")
            ) {
              shrunk = true;
              await f.db.query(
                "UPDATE workspaces SET storage_limit=storage_used+$2 WHERE id=$1",
                [job.workspace_id, small.length],
              );
            }
            return result;
          },
        });
      });
    const runner = new Executor(f.p, async () => ({
      status: 200,
      contentType: "application/json",
      body: Buffer.from(
        JSON.stringify({
          data: [large, small].map((bytes) => ({
            b64_json: bytes.toString("base64"),
          })),
        }),
      ),
    }));
    await runner.execute(job.id);
    assert.ok(shrunk);
    const done = await one(f.db, "SELECT state,result FROM jobs WHERE id=$1", [
      job.id,
    ]);
    assert.equal(done.state, "completed");
    assert.equal(done.result.assets.length, 1);
    assert.equal(
      (
        await one(f.db, "SELECT metadata FROM assets WHERE id=$1", [
          done.result.assets[0],
        ])
      ).metadata.outputIndex,
      1,
    );
  },
);

for (const scenario of [
  "202 empty",
  "202 pending",
  "202 status pending null",
  "202 status pending object",
  "202 status running preview",
  "202 status completed zero",
  "202 status failed",
  "202 status cancelled preview",
  "200 premature FIN",
  "202 terminal image",
  "200 corrupt image",
  "200 malformed JSON",
]) {
  test(`同步图片接单回执 ${scenario}`, async (t) => {
    const f = await fixture(t),
      job = await imageJob(f);
    const png = await samplePng();
    const valid = { b64_json: png.toString("base64") };
    const bodies: Record<string, string> = {
      "202 empty": "",
      "202 pending": JSON.stringify({
        status: "pending",
        id: "pending-opaque-id",
      }),
      "202 status pending null": JSON.stringify({
        status: "pending",
        data: [null],
      }),
      "202 status pending object": JSON.stringify({
        status: "pending",
        data: [{}],
      }),
      "202 status running preview": JSON.stringify({
        data: [valid],
        status: "in_progress",
      }),
      "202 status completed zero": JSON.stringify({
        status: "completed",
        data: [],
      }),
      "202 status failed": JSON.stringify({ status: "failed" }),
      "202 status cancelled preview": JSON.stringify({
        status: "cancelled",
        data: [valid],
      }),
      "200 premature FIN":
        '{"data":[' + JSON.stringify(valid) + ',{"b64_json":"YQ',
      "202 terminal image": JSON.stringify({ data: [valid] }),
      "200 corrupt image": JSON.stringify({ data: [{ b64_json: "YQ==" }] }),
      "200 malformed JSON": '{"data":oops}',
    };
    let posts = 0;
    const { createServer } = await import("node:net");
    // HTTP/1.0 without Content-Length or Transfer-Encoding: FIN delimits the
    // body successfully at the HTTP layer, even for a truncated JSON string.
    const server = createServer((socket) =>
      socket.once("data", () => {
        posts++;
        socket.end(
          "HTTP/1.0 " +
            scenario.slice(0, 3) +
            " result\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n" +
            bodies[scenario],
        );
      }),
    );
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    t.after(
      () =>
        new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        ),
    );
    const { port } = server.address() as import("node:net").AddressInfo;
    const runner = new Executor(f.p, async () => {
      const res = await fetch(`http://127.0.0.1:${port}/synthetic`, {
        method: "POST",
      });
      return {
        status: res.status,
        body: res.body!,
        contentType: "application/json",
      };
    });
    await runner.execute(job.id);
    await runner.recover();
    await runner.execute(job.id);
    const expected = [
      "202 empty",
      "202 pending",
      "202 status pending null",
      "202 status pending object",
      "202 status running preview",
      "200 premature FIN",
    ].includes(scenario)
      ? "uncertain"
      : scenario === "202 terminal image"
        ? "completed"
        : "failed";
    const row = await one(
      f.db,
      "SELECT state,request_uncertain FROM jobs WHERE id=$1",
      [job.id],
    );
    assert.deepEqual(row, {
      state: expected,
      request_uncertain: expected === "uncertain",
    });
    assert.equal(posts, 1);
    assert.equal(
      Number((await f.p.wallet(f.member, job.workspace_id)).held),
      expected === "uncertain" ? 0.25 : 0,
    );
    const actions = (
      await f.db.query(
        "SELECT action FROM ledger WHERE job_id=$1 ORDER BY action",
        [job.id],
      )
    ).rows.map((r) => r.action);
    assert.deepEqual(
      actions,
      expected === "uncertain"
        ? ["hold"]
        : expected === "completed"
          ? ["hold", "spend"]
          : ["hold", "refund"],
    );
  });
}

test("融合画板继续编辑时，在途生成仍使用已报价的私有合成快照", async (t) => {
  const f = await fixture(t);
  const { OriginalCanvases } = await import("@fumiao/original-api/canvases.js");
  const canvases = new OriginalCanvases(f.p);
  const project = await canvases.create(f.member, { title: "融合样张" });
  async function image(color: string) {
    const bytes = await sharp({
      create: { width: 96, height: 64, channels: 4, background: color },
    })
      .png()
      .toBuffer();
    const saved = await f.p.upload(
      f.member,
      f.memberSpace.id,
      bytes,
      "image/png",
    );
    const { public_id } = await one(
      f.db,
      "SELECT public_id FROM assets WHERE id=$1",
      [saved.id],
    );
    return { bytes, id: public_id as string };
  }
  const photo = await image("#f09011");
  const snapshot = await image("#51bb92");
  const layer = {
    id: "layer",
    media: photo.id,
    name: "原图",
    kind: "image",
    x: 0,
    y: 0,
    start: 0,
    duration: 3,
    volume: 1,
    scale: 1,
    opacity: 1,
    hidden: false,
  };
  const result = {
    id: "result",
    type: "image",
    x: 800,
    y: 0,
    prompt: "统一场景光影",
    params: { model: f.model },
  };
  async function save(revision: number, preview: string) {
    return canvases.save(f.member, project.id, {
      expected_revision: revision,
      title: "融合样张",
      document: {
        nodes: [
          {
            id: "board",
            type: "image",
            x: 0,
            y: 0,
            use_media: true,
            media_id: preview,
            workbench: {
              kind: "layers",
              fusion: { width: 96, height: 64, prompt: result.prompt },
              ratio: "3:4",
              items: [layer],
            },
          },
          {
            id: "snapshot",
            type: "image",
            x: 400,
            y: 0,
            use_media: true,
            media_id: snapshot.id,
          },
          result,
        ],
        edges: [
          { id: "e1", source: "board", target: "snapshot" },
          { id: "e2", source: "snapshot", target: "result" },
        ],
      },
    });
  }
  await save(1, snapshot.id);
  const quote = await f.request("/api/quotes/batch", {
    items: [
      {
        kind: "image",
        model: f.model,
        params: {},
        count: 1,
        refs: [snapshot.id],
      },
    ],
  });
  assert.equal(quote.status, 200);
  const current = quote.body.items[0];
  assert.ok(current.priced && current.allowed);
  const candidate = {
    uid: randomUUID(),
    count: 1,
    expected_revision: 2,
    price_revision: quote.body.price_revision,
    route_revision: current.route_revision,
    price_revision_id: current.price_revision_id,
    max_charge: current.exact_credits,
  };
  const path = "/api/canvases/" + project.id + "/nodes/result/candidates";
  const stale = await f.request(path, { ...candidate, expected_refs: [photo.id] });
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  assert.equal((await one(f.db, "SELECT count(*)::int AS n FROM jobs WHERE catalog_id=$1", [f.model])).n, 0);
  const accepted = await f.request(path, { ...candidate, expected_refs: [snapshot.id] });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  const job = await one(f.db, "SELECT id FROM jobs WHERE catalog_id=$1", [
    f.model,
  ]);
  layer.x = 0.22;
  await save(2, photo.id);
  let calls = 0;
  await new Executor(f.p, async (url, init) => {
    calls++;
    assert.equal(url.pathname, "/v1/images/edits");
    const form = await new Response(Buffer.from(init.body!), {
      headers: init.headers,
    }).formData();
    const file = form.get("image") as File;
    assert.ok(snapshot.bytes.equals(Buffer.from(await file.arrayBuffer())));
    return imageResponse(snapshot.bytes);
  }).execute(job.id);
  assert.equal(calls, 1);
  assert.deepEqual((await f.request(path, candidate)).body, accepted.body);
  const debit = await one(
    f.db,
    "SELECT count(*)::int AS n FROM ledger WHERE job_id=$1 AND action='spend'",
    [job.id],
  );
  assert.equal(debit.n, 1);
});

test("图片翻译只接受官方线路，原图画幅和引用在接单时冻结，重复请求只结算一次", async (t) => {
  const f = await fixture(t);
  const src = await sharp({create:{width:117,height:63,channels:3,background:"#ef402a"}}).png().toBuffer();
  const upload=await f.p.upload(f.member,f.memberSpace.id,src,"image/png");
  const source=(await one(f.db,"SELECT public_id FROM assets WHERE id=$1",[upload.id])).public_id;
  const c=await f.request("/api/canvases",{uid:randomUUID(),tool:"translate",document:{nodes:[
    {id:"source-1-1",type:"image",x:0,y:0,media_id:source,use_media:true},
    {id:"tool-output",type:"image",x:450,y:0,prompt:"翻译图中文字为法语",params:{model:f.model}},
  ],edges:[{id:"ref",source:"source-1-1",target:"tool-output"}]}});
  assert.equal(c.status,200,JSON.stringify(c.body));
  const path="/api/canvases/"+c.body.id;
  const quote=await f.request("/api/quotes/batch",{items:[{kind:"image",model:f.model,params:{},count:1,refs:[source]}]});
  const item=quote.body.items[0];
  const args={uid:randomUUID(),count:1,expected_revision:c.body.revision,price_revision:quote.body.price_revision,
    route_revision:item.route_revision,price_revision_id:item.price_revision_id,max_charge:item.exact_credits,expected_refs:[source]};
  const candidates=path+"/nodes/tool-output/candidates";
  assert.ok(!(await f.request(path)).body.tool_models.image.includes(f.model));
  assert.equal((await f.request(candidates,args)).status,409);
  assert.equal(Number((await one(f.db,"SELECT held FROM wallets WHERE workspace_id=$1",[f.memberSpace.id])).held),0);

  const official=await f.c.create({base_url:"https://api.openai.com/v1",api_key:"synthetic-official-image"});
  await f.c.discover(official.id,{expected_revision:1});
  const draft_id=randomUUID();
  await f.c.saveDraft(draft_id,{expected_revision:0,connection_id:official.id,connection_revision:1,
    upstream_id:"upstream-image",purpose:"image",price:"0.25"});
  await new OriginalModelAccess(f.identity).publish(f.admin,{uid:randomUUID(),items:[
    {action:"activate",catalog_id:f.model,expected_revision:1,draft_id,draft_revision:1},
  ]});
  const refreshed=await f.request("/api/quotes/batch",{items:[{kind:"image",model:f.model,params:{},count:1,refs:[source]}]});
  Object.assign(args,{price_revision:refreshed.body.price_revision,route_revision:refreshed.body.items[0].route_revision});
  assert.ok((await f.request(path)).body.tool_models.image.includes(f.model));
  const prepared = await f.request("/api/canvases", {uid:randomUUID(), tool:"translate",document:{
    nodes:[{id:"source-1-1",type:"image",x:0,y:0,media_id:source,use_media:true},
      {id:"tool-output",type:"image",x:450,y:0,prompt:"翻译图中文字为法语",params:{ratio:"16:9"}}],
    edges:[{id:"ref",source:"source-1-1",target:"tool-output"}]}});
  assert.equal(prepared.status,200);
  assert.equal(prepared.body.document.nodes.find((n:{id:string})=>n.id==="tool-output").params.model,f.model);
  const accepted=await f.request(candidates,args);
  assert.equal(accepted.status,200,JSON.stringify(accepted.body));
  assert.deepEqual((await f.request(candidates,args)).body,accepted.body);
  const job=await one(f.db,"SELECT id,input FROM jobs WHERE catalog_id=$1",[f.model]);
  assert.deepEqual(job.input.canvasImageSize,{width:117,height:63});
  const upstream=await sharp({create:{width:96,height:96,channels:3,background:"white"}}).png().toBuffer();
  let count=0;
  await new Executor(f.p,async(url,init)=>{
    count++;
    assert.equal(url.href,"https://api.openai.com/v1/images/edits");
    const data=await new Response(Buffer.from(init.body!),{headers:init.headers}).formData();
    assert.ok(Buffer.from(await (data.get("image") as File).arrayBuffer()).equals(src));
    return imageResponse(upstream);
  }).execute(job.id);
  assert.equal(count,1);
  const output=await one(f.db,"SELECT a.object_key FROM job_assets j JOIN assets a ON a.id=j.asset_id WHERE j.job_id=$1 AND j.role='output'",[job.id]);
  const {width,height}=await sharp(await f.p.storage.read(output.object_key)).metadata();
  assert.deepEqual([width,height],[117,63]);
  assert.equal((await one(f.db,"SELECT count(*)::int AS n FROM ledger WHERE job_id=$1 AND action='spend'",[job.id])).n,1);
});
