import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  OriginalApiTokens,
  TOKEN_REST_ALLOWLIST,
  WORKSPACE_TOKEN_SCOPES,
} from "@fumiao/original-api/tokens.js";
import {
  OriginalAgentPolicies,
  OriginalCanvasProposals,
} from "@fumiao/original-api/proposals.js";
import { OriginalBudgets } from "@fumiao/original-api/budgets-api.js";
import { OriginalIdentity } from "@fumiao/original-api/identity.js";
import { OriginalState } from "@fumiao/original-api/state.js";
import {
  buildOpenApiSpec,
  SESSION_ONLY_OPENAPI_ROUTES,
} from "@fumiao/original-api/openapi.js";
import {
  canvasContracts,
  identityContracts,
} from "@fumiao/original-api/contracts.js";
import {
  createOriginalApp,
  listRegisteredOriginalRoutes,
} from "../../apps/api/src/original.js";
import { canvasRunsFixture } from "../helpers/canvas-runs.js";

async function startHttp(app: any): Promise<{ url: string; close: () => Promise<void> }> {
  await app.init();
  const server = app.getHttpServer();
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  const addr = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: async () => {
      await new Promise<void>((ok) => server.close(() => ok()));
      await app.close();
    },
  };
}

test("F035 + F012: REST & MCP strictly enforce token scopes, browser-session-only isolation, and object-level workspace boundaries", async (t) => {
  const f = await canvasRunsFixture();
  t.after(() => f.cleanup());

  const app = await createOriginalApp(f.p);
  const http = await startHttp(app);
  t.after(() => http.close());

  const identity = new OriginalIdentity(f.p);
  const tokens = new OriginalApiTokens(f.p);

  // Create a second team workspace (Workspace B) so admin has access to BOTH Workspace A & B
  const wsA = f.workspace;
  const teamB = (await identity.createWorkspace(f.admin, {
    name: "团队空间B",
    members: [],
  })) as { id: number };
  const wsBPublicId = String(teamB.id);

  // Create one canvas in Workspace A and one canvas in Workspace B (f.project returns string id at revision 2)
  const canvasAId = await f.project(
    [
      {
        id: "imgA",
        type: "image",
        title: "图A",
        x: 0,
        y: 0,
        width: 300,
        height: 220,
        prompt: "sunset over harbor",
        params: { model: "gpt-image-2.6-sunburst", ratio: "16:9", resolution: "1K", image_quality: "medium" },
      },
    ],
    [],
    String(wsA.public_id),
    f.admin,
  );
  const canvasBId = await f.project(
    [
      {
        id: "imgB",
        type: "image",
        title: "图B",
        x: 0,
        y: 0,
        width: 300,
        height: 220,
        prompt: "secret workspace B canvas",
        params: {},
      },
    ],
    [],
    wsBPublicId,
    f.admin,
  );

  // 1. Read-only token bound to Workspace A
  const roMint = await tokens.create(
    f.admin,
    { name: "RO Token", scopes: ["canvas:read"], rate_limit_rpm: 120 },
    String(wsA.public_id),
  );
  const roHeaders = { Authorization: `Bearer ${roMint.token}` };

  // Allowed read inside Workspace A
  const listA = await fetch(`${http.url}/api/canvases`, { headers: roHeaders });
  assert.equal(listA.status, 200);
  const listAJson = (await listA.json()) as { projects: { id: string }[] };
  assert.ok(listAJson.projects.some((p) => p.id === canvasAId));
  assert.ok(!listAJson.projects.some((p) => p.id === canvasBId));

  // Admin-issued read-only API token calling GET /api/state MUST receive a strict
  // scope-filtered single-workspace projection with ZERO global/admin fields!
  const roStateResp = await fetch(`${http.url}/api/state`, { headers: roHeaders });
  assert.equal(roStateResp.status, 200);
  const roState = (await roStateResp.json()) as Record<string, any>;
  assert.equal(roState.workspace_id, Number(wsA.public_id));
  assert.equal(roState.workspaces.length, 1);
  assert.equal(roState.workspaces[0].id, Number(wsA.public_id));
  assert.equal(roState.me.role, "token");
  assert.equal(roState.users, undefined);
  assert.equal(roState.invite_codes, undefined);
  assert.equal(roState.credit_accounts, undefined);
  assert.equal(roState.team_model_policies, undefined);
  assert.equal(roState.settings_pages, undefined);
  assert.equal(roState.credits, undefined);
  assert.equal(roState.credit_history, undefined);
  assert.equal(roState.used, undefined);
  assert.deepEqual(roState.nodes, []);
  assert.deepEqual(roState.jobs, []);
  assert.deepEqual(roState.assets, []);

  // Write/submit-only token (WITHOUT job:read / asset:read) MUST still receive empty jobs/assets on GET /api/state!
  const writeOnlyMint = await tokens.create(
    f.admin,
    {
      name: "Submit/Write Only Token",
      scopes: ["canvas:read", "job:submit", "asset:write"],
      rate_limit_rpm: 120,
    },
    String(wsA.public_id),
  );
  const woStateResp = await fetch(`${http.url}/api/state`, {
    headers: { Authorization: `Bearer ${writeOnlyMint.token}` },
  });
  assert.equal(woStateResp.status, 200);
  const woState = (await woStateResp.json()) as Record<string, any>;
  assert.deepEqual(woState.jobs, []);
  assert.deepEqual(woState.assets, []);

  // Meanwhile browser admin session still receives admin fields!
  const browserAdminState = await new OriginalState(f.p).read(
    f.admin,
    String(wsA.public_id),
  );
  assert.ok(Array.isArray(browserAdminState.users));
  assert.ok(Array.isArray(browserAdminState.invite_codes));
  assert.ok(Array.isArray(browserAdminState.credit_accounts));
  assert.ok(browserAdminState.workspaces.length >= 2);
  assert.ok(browserAdminState.credits);

  const getA = await fetch(`${http.url}/api/canvases/${canvasAId}`, { headers: roHeaders });
  assert.equal(getA.status, 200);

  // Forbidden writes with read-only token
  const postCanvasRo = await fetch(`${http.url}/api/canvases`, {
    method: "POST",
    headers: { ...roHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Should Fail" }),
  });
  assert.equal(postCanvasRo.status, 403);

  const proposeRo = await fetch(`${http.url}/api/canvases/${canvasAId}/proposals`, {
    method: "POST",
    headers: { ...roHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "Propose without scope",
      operations: [{ op: "add_node", temp_id: "n1", type: "sticky", title: "hi", x: 0, y: 0 }],
    }),
  });
  assert.equal(proposeRo.status, 403);

  // 2. Admin-issued full-scope token bound to Workspace A
  const fullMint = await tokens.create(
    f.admin,
    {
      name: "Admin Full Token",
      scopes: [...WORKSPACE_TOKEN_SCOPES],
      rate_limit_rpm: 120,
    },
    String(wsA.public_id),
  );
  const fullHeaders = {
    Authorization: `Bearer ${fullMint.token}`,
    "Content-Type": "application/json",
  };

  // Browser-session-only admin & governance endpoints MUST return 403 even for admin-issued full token!
  for (const [method, path, body] of [
    ["GET", "/api/admin/credits", undefined],
    ["GET", "/api/admin/observability/summary?days=7", undefined],
    ["GET", "/api/tokens", undefined],
    ["GET", "/api/workspace/agent-policy", undefined],
    ["PUT", "/api/workspace/agent-policy", { execution_policy: "propose_and_confirm" }],
    ["GET", "/api/budgets", undefined],
  ] as const) {
    const resp = await fetch(`${http.url}${path}`, {
      method,
      headers: fullHeaders,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal(resp.status, 403, `Expected 403 for bearer token on ${method} ${path}, got ${resp.status}`);
  }

  // 3. Cross-workspace object-level isolation on REST (target canvasBId belongs to Workspace B!)
  const crossGet = await fetch(`${http.url}/api/canvases/${canvasBId}`, {
    headers: fullHeaders,
  });
  assert.equal(crossGet.status, 403);

  const crossPropose = await fetch(`${http.url}/api/canvases/${canvasBId}/proposals`, {
    method: "POST",
    headers: fullHeaders,
    body: JSON.stringify({
      title: "Cross-ws attempt",
      operations: [{ op: "add_node", temp_id: "x1", type: "sticky", title: "x", x: 0, y: 0 }],
    }),
  });
  assert.equal(crossPropose.status, 403);

  // 4. Cross-workspace object-level isolation across ALL MCP project tools!
  const mcpCall = async (toolName: string, args: Record<string, unknown>) => {
    const r = await fetch(`${http.url}/api/mcp`, {
      method: "POST",
      headers: fullHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: toolName, arguments: args },
      }),
    });
    assert.equal(r.status, 200);
    return (await r.json()) as { result: { isError: boolean; content: { text: string }[] } };
  };

  for (const [tool, args] of [
    ["get_canvas", { project_id: canvasBId }],
    [
      "propose_canvas_patch",
      {
        project_id: canvasBId,
        operations: [{ op: "add_node", temp_id: "t1", type: "sticky", title: "s", x: 0, y: 0 }],
      },
    ],
    ["precheck_batch", { project_id: canvasBId, node_ids: ["imgB"] }],
    ["submit_generation_job", { project_id: canvasBId, node_id: "imgB", expected_revision: 2 }],
    ["export_storyboard", { project_id: canvasBId, expected_revision: 2 }],
  ] as const) {
    const out = await mcpCall(tool, args as Record<string, unknown>);
    assert.equal(out.result.isError, true, `MCP ${tool} MUST reject cross-workspace target`);
    const parsed = JSON.parse(out.result.content[0].text);
    assert.equal(parsed.status, 403, `MCP ${tool} expected status 403, got ${parsed.status}`);
  }

  // OpenAPI 3.1 contract consistency check
  const spec = buildOpenApiSpec("https://example.com");
  assert.equal((spec.paths["/api/tokens"].post as any)["x-session-only"], true);
  assert.equal((spec.paths["/api/workspace/agent-policy"].put as any)["x-session-only"], true);
  assert.equal((spec.paths["/api/canvases/{key}/proposals/{pid}/apply"].post as any)["x-session-only"], true);
  assert.equal((spec.paths["/api/canvases"].post as any)["x-required-scope"], "canvas:write");
});

test("auto_within_budget rechecks the active workspace cap after each budget edit", async (t) => {
  const f = await canvasRunsFixture();
  t.after(() => f.cleanup());
  const policies = new OriginalAgentPolicies(f.p);
  const budgets = new OriginalBudgets(f.p);
  const workspace = String(f.workspace.public_id);
  const cap = { scope_type: "workspace", period: "monthly", warn_limit: 0, cap_limit: 100, mode: "cap", enabled: true };
  // A valid policy in another workspace must never authorize this one.
  await budgets.upsertPolicy(f.admin, cap, String(f.team.public_id));
  await budgets.upsertPolicy(f.admin, cap, workspace);
  await policies.set(f.admin, { execution_policy: "auto_within_budget" }, workspace);

  for (const mode of ["cap", "warn", "observe"]) {
    for (const enabled of [true, false]) {
      for (const limit of [100, 0]) {
        const label = `${mode}, enabled=${enabled}, cap=${limit}`;
        await budgets.upsertPolicy(f.admin, { ...cap, mode, enabled, cap_limit: limit }, workspace);
        const allowed = mode === "cap" && enabled && limit > 0;
        const check = () => policies.enforceForAgentAction(f.db, f.workspace.id);
        if (allowed) await assert.doesNotReject(check, label);
        else await assert.rejects(check, { status: 403 }, label);
        assert.equal((await policies.get(f.admin, workspace)).has_active_cap_budget, allowed, label);
      }
    }
  }
});

test("F031: unified Agent spending policy blocks plan_only across REST/MCP, enforces server-verified approval for propose_and_confirm, and requires active cap budget for auto_within_budget", async (t) => {
  const f = await canvasRunsFixture();
  t.after(() => f.cleanup());

  const app = await createOriginalApp(f.p);
  const http = await startHttp(app);
  t.after(() => http.close());

  const tokens = new OriginalApiTokens(f.p);
  const policies = new OriginalAgentPolicies(f.p);
  const proposals = new OriginalCanvasProposals(f.p);
  const budgets = new OriginalBudgets(f.p);
  const wsPublicId = String(f.workspace.public_id);

  // Give workspace plenty of balance
  await f.p.db.query("UPDATE wallets SET balance = 500 WHERE workspace_id = $1", [f.workspace.id]);

  const canvasId = await f.project(
    [
      {
        id: "img1",
        type: "image",
        title: "测试图",
        x: 0,
        y: 0,
        width: 300,
        height: 220,
        prompt: "a peaceful mountain sunrise",
        params: {
          model: "gpt-image-2.6-sunburst",
          ratio: "16:9",
          resolution: "1K",
          image_quality: "medium",
        },
      },
    ],
    [],
    wsPublicId,
    f.admin,
  );
  const canvasRev = 2;

  const mint = await tokens.create(
    f.admin,
    {
      name: "Agent Runner",
      scopes: [...WORKSPACE_TOKEN_SCOPES],
      rate_limit_rpm: 120,
    },
    wsPublicId,
  );
  const bearerHeaders = {
    Authorization: `Bearer ${mint.token}`,
    "Content-Type": "application/json",
  };

  const priceRev = Number(
    (await f.p.db.query("SELECT revision FROM studio_policy")).rows[0]?.revision ?? 1,
  );

  // 1. Default policy is `plan_only`
  // REST token paid job MUST be blocked 403 (zero holds!)
  const restPlanOnly = await fetch(
    `${http.url}/api/canvases/${canvasId}/nodes/img1/runs`,
    {
      method: "POST",
      headers: bearerHeaders,
      body: JSON.stringify({
        expected_revision: canvasRev,
        price_revision: priceRev,
        uid: randomUUID(),
      }),
    },
  );
  assert.equal(restPlanOnly.status, 403);

  // MCP submit_generation_job MUST be blocked 403
  const mcpPlanOnly = await (
    await fetch(`${http.url}/api/mcp`, {
      method: "POST",
      headers: bearerHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "submit_generation_job",
          arguments: { project_id: canvasId, node_id: "img1", expected_revision: canvasRev },
        },
      }),
    })
  ).json();
  assert.equal((mcpPlanOnly as any).result.isError, true);
  assert.equal(JSON.parse((mcpPlanOnly as any).result.content[0].text).status, 403);

  const holdsAfterBlocked = (
    await f.p.db.query("SELECT * FROM ledger WHERE workspace_id=$1 AND action='hold'", [f.workspace.id])
  ).rows;
  assert.equal(holdsAfterBlocked.length, 0);

  // Normal user-initiated action (browser actor without tokenId) STILL WORKS in plan_only mode!
  const userRun = await f.runs.generate(f.admin, canvasId, "img1", {
    expected_revision: canvasRev,
    uid: randomUUID(),
  });
  assert.ok(userRun.id);

  // 2. Switching to `auto_within_budget` WITHOUT an active `cap` budget MUST be rejected 400!
  await assert.rejects(
    policies.set(f.admin, { execution_policy: "auto_within_budget" }, wsPublicId),
    (err: unknown) => (err as { status?: number })?.status === 400,
  );

  // 3. `propose_and_confirm` requires a server-verified user-approved (`applied`) proposal!
  await policies.set(f.admin, { execution_policy: "propose_and_confirm" }, wsPublicId);

  // An approval from the previous release still restricts legacy token submissions.
  const prop = await proposals.create(f.admin, canvasId, {
      title: "加一张新分镜图",
      summary: "等待审批",
      base_revision: canvasRev,
      operations: [
        {
          op: "add_node",
          temp_id: "img2",
          type: "image",
          title: "提案新图",
          x: 400,
          y: 0,
          prompt: "cinematic skyline at dusk",
          params: {
            model: "gpt-image-2.6-sunburst",
            ratio: "16:9",
            resolution: "1K",
            image_quality: "medium",
          },
        },
      ],
    });
  // Bearer token CANNOT self-approve its own proposal (403)!
  const selfApply = await fetch(
    `${http.url}/api/canvases/${canvasId}/proposals/${prop.id}/apply`,
    {
      method: "POST",
      headers: bearerHeaders,
      body: JSON.stringify({ expected_revision: canvasRev }),
    },
  );
  assert.equal(selfApply.status, 403);

  // Submitting paid job with unapproved (still pending) proposal MUST fail 403!
  const unapprovedRun = await fetch(
    `${http.url}/api/canvases/${canvasId}/nodes/img1/runs`,
    {
      method: "POST",
      headers: { ...bearerHeaders, "X-Approved-Proposal-Id": prop.id },
      body: JSON.stringify({
        expected_revision: canvasRev,
        price_revision: priceRev,
        uid: randomUUID(),
      }),
    },
  );
  assert.equal(unapprovedRun.status, 403);

  // Human approves the proposal via browser session -> status='applied'
  const applied = await proposals.apply(f.admin, canvasId, prop.id, {
    expected_revision: canvasRev,
  });
  const newNodeId = applied.temp_id_map.img2;
  const newRev = applied.canvas.revision;

  // Approving `img2` MUST NOT authorize running unrelated node `img1` (403)!
  const wrongNodeRun = await fetch(
    `${http.url}/api/canvases/${canvasId}/nodes/img1/runs`,
    {
      method: "POST",
      headers: { ...bearerHeaders, "X-Approved-Proposal-Id": prop.id },
      body: JSON.stringify({
        expected_revision: newRev,
        price_revision: priceRev,
        uid: randomUUID(),
      }),
    },
  );
  assert.equal(wrongNodeRun.status, 403);

  // Approving a non-billable sticky-note proposal MUST NOT authorize paid generation!
  const stickyProp = await proposals.create(f.admin, canvasId, {
    title: "仅添加便签",
    summary: "非扣费编辑",
    base_revision: newRev,
    operations: [
      { op: "add_node", temp_id: "note1", type: "sticky", title: "备注", x: 10, y: 10, text: "hello" },
    ],
  });
  assert.equal(stickyProp.estimated_credits, 0);
  const stickyApplied = await proposals.apply(f.admin, canvasId, stickyProp.id, {
    expected_revision: newRev,
  });
  const revAfterSticky = stickyApplied.canvas.revision;
  const stickyTryRun = await fetch(
    `${http.url}/api/canvases/${canvasId}/nodes/${newNodeId}/runs`,
    {
      method: "POST",
      headers: { ...bearerHeaders, "X-Approved-Proposal-Id": stickyProp.id },
      body: JSON.stringify({
        expected_revision: revAfterSticky,
        price_revision: priceRev,
        uid: randomUUID(),
      }),
    },
  );
  assert.equal(stickyTryRun.status, 403);

  // Now Bearer token WITH server-verified approved proposal ID on the EXACT approved node SUCCEEDS!
  const runUid1 = randomUUID();
  const approvedRun = await fetch(
    `${http.url}/api/canvases/${canvasId}/nodes/${newNodeId}/runs`,
    {
      method: "POST",
      headers: { ...bearerHeaders, "X-Approved-Proposal-Id": prop.id },
      body: JSON.stringify({
        expected_revision: revAfterSticky,
        price_revision: priceRev,
        uid: runUid1,
      }),
    },
  );
  assert.equal(approvedRun.status, 200);
  const approvedJob1 = (await approvedRun.json()) as { id: number };

  // Retrying the EXACT SAME approved operation (`runUid1`) is idempotent (same job ID, no double spend)!
  const retryApproved = await fetch(
    `${http.url}/api/canvases/${canvasId}/nodes/${newNodeId}/runs`,
    {
      method: "POST",
      headers: { ...bearerHeaders, "X-Approved-Proposal-Id": prop.id },
      body: JSON.stringify({
        expected_revision: revAfterSticky,
        price_revision: priceRev,
        uid: runUid1,
      }),
    },
  );
  assert.equal(retryApproved.status, 200);
  const retryJob = (await retryApproved.json()) as { id: number };
  assert.equal(retryJob.id, approvedJob1.id);

  // Completing the first job and attempting a SECOND unrelated execution under the same
  // single-node approved proposal MUST fail 403 (exceeds approved proposal budget)!
  await f.p.db.query("UPDATE jobs SET state='completed' WHERE public_id=$1", [approvedJob1.id]);
  const overBudgetRun = await fetch(
    `${http.url}/api/canvases/${canvasId}/nodes/${newNodeId}/runs`,
    {
      method: "POST",
      headers: { ...bearerHeaders, "X-Approved-Proposal-Id": prop.id },
      body: JSON.stringify({
        expected_revision: revAfterSticky,
        price_revision: priceRev,
        uid: randomUUID(),
      }),
    },
  );
  assert.equal(overBudgetRun.status, 403);

  // Legacy pre-upgrade applied proposal WITHOUT an agent_proposal_scopes row MUST fail closed (403)!
  const legacyPubId = randomUUID().replaceAll("-", "");
  const canvasRow = (
    await f.p.db.query("SELECT id FROM documents WHERE public_id=$1", [canvasId])
  ).rows[0];
  await f.p.db.query(
    `INSERT INTO canvas_proposals(id, public_id, project_id, workspace_id, owner_id, base_revision, title, summary, operations, estimated_credits, status, applied_revision)
     VALUES ($1, $2, $3, $4, $5, $6, '旧版已落图提案', '', '[]'::jsonb, 100, 'applied', $6)`,
    [randomUUID(), legacyPubId, canvasRow.id, f.workspace.id, f.admin.id, revAfterSticky],
  );
  const legacyRun = await fetch(
    `${http.url}/api/canvases/${canvasId}/nodes/${newNodeId}/runs`,
    {
      method: "POST",
      headers: { ...bearerHeaders, "X-Approved-Proposal-Id": legacyPubId },
      body: JSON.stringify({
        expected_revision: revAfterSticky,
        price_revision: priceRev,
        uid: randomUUID(),
      }),
    },
  );
  assert.equal(legacyRun.status, 403);

  // 4. Enabling active workspace `cap` budget unlocks `auto_within_budget`
  await budgets.upsertPolicy(
    f.admin,
    {
      scope_type: "workspace",
      period: "monthly",
      warn_limit: 50,
      cap_limit: 200,
      mode: "cap",
      enabled: true,
    },
    wsPublicId,
  );
  await policies.set(f.admin, { execution_policy: "auto_within_budget" }, wsPublicId);

  // Now agent can submit without approved_proposal_id (still bounded by cap budget!)
  await policies.enforceForAgentAction(f.p.db, f.workspace.id);

  // Disabling the cap budget immediately re-blocks auto_within_budget execution!
  await budgets.upsertPolicy(
    f.admin,
    {
      scope_type: "workspace",
      period: "monthly",
      warn_limit: 50,
      cap_limit: 200,
      mode: "cap",
      enabled: false,
    },
    wsPublicId,
  );
  await assert.rejects(
    policies.enforceForAgentAction(f.p.db, f.workspace.id),
    (err: unknown) => (err as { status?: number })?.status === 403,
  );
});

test("F035: REST allowlist and OpenAPI spec stay 1-to-1 with real NestJS controller routes & methods", async (t) => {
  const normalize = (tpl: string) =>
    tpl
      .replace(/\{[^}]+\}/g, ":*")
      .replace(/:[^/]+/g, ":*");

  const registered = new Set(
    listRegisteredOriginalRoutes().map(
      (r) => `${r.method.toUpperCase()} ${normalize(r.template)}`,
    ),
  );

  // 1. Every rule in TOKEN_REST_ALLOWLIST MUST match a real NestJS route + HTTP method
  for (const rule of TOKEN_REST_ALLOWLIST) {
    const key = `${rule.method.toUpperCase()} ${normalize(rule.template)}`;
    assert.ok(
      registered.has(key),
      `TOKEN_REST_ALLOWLIST drift: ${rule.method} ${rule.template} is not registered on any NestJS controller`,
    );
  }

  // 2. Every path+method in OpenAPI spec MUST match a real NestJS route + HTTP method
  const spec = buildOpenApiSpec("https://example.com");
  for (const [openApiPath, ops] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(ops as Record<string, any>)) {
      const key = `${method.toUpperCase()} ${normalize(openApiPath)}`;
      assert.ok(
        registered.has(key),
        `OpenAPI drift: ${method.toUpperCase()} ${openApiPath} is not registered on any NestJS controller`,
      );
      if (op["x-session-only"]) {
        assert.ok(
          !TOKEN_REST_ALLOWLIST.some(
            (r) =>
              r.method === method.toUpperCase() &&
              normalize(r.template) === normalize(openApiPath),
          ),
          `Session-only OpenAPI route ${method.toUpperCase()} ${openApiPath} must NOT be in TOKEN_REST_ALLOWLIST`,
        );
      }
    }
  }

  // 3. Every SESSION_ONLY_OPENAPI_ROUTES entry MUST exist on a real controller & NOT in allowlist
  for (const s of SESSION_ONLY_OPENAPI_ROUTES) {
    const key = `${s.method} ${normalize(s.template)}`;
    assert.ok(registered.has(key), `Session-only route missing on controller: ${key}`);
  }

  // 3b. Every API route in TOKEN_REST_ALLOWLIST and SESSION_ONLY_OPENAPI_ROUTES MUST be
  // registered in OriginalAuthMiddleware contracts so browser Cookie sessions populate req.actor!
  const allContracts = [...canvasContracts, ...identityContracts];
  const materializePath = (tpl: string) =>
    tpl
      .replace(/:key\b/g, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
      .replace(/:id\b/g, "123")
      .replace(/:[a-zA-Z0-9_]+/g, "sampleid");
  for (const entry of [
    ...TOKEN_REST_ALLOWLIST.map((r) => ({ method: r.method, template: r.template })),
    ...SESSION_ONLY_OPENAPI_ROUTES.map((r) => ({ method: r.method, template: r.template })),
  ]) {
    if (entry.template === "/api/mcp") continue;
    const sample = materializePath(entry.template);
    const matched = allContracts.some(
      (c) => c.method === entry.method.toUpperCase() && c.path.test(sample),
    );
    assert.ok(
      matched,
      `Missing OriginalAuthMiddleware contract for ${entry.method} ${entry.template} (sample: ${sample})`,
    );
  }

  // Live HTTP check: canvas document updates work, unsupported routes fail 403.
  const f = await canvasRunsFixture();
  t.after(() => f.cleanup());
  const app = await createOriginalApp(f.p);
  const http = await startHttp(app);
  t.after(() => http.close());

  const tokens = new OriginalApiTokens(f.p);
  const mint = await tokens.create(
    f.admin,
    { name: "Route Parity Token", scopes: [...WORKSPACE_TOKEN_SCOPES], rate_limit_rpm: 120 },
    String(f.workspace.public_id),
  );
  const headers = {
    Authorization: `Bearer ${mint.token}`,
    "Content-Type": "application/json",
  };

  const createCanvas = await fetch(`${http.url}/api/canvases`, {
    method: "POST",
    headers,
    body: JSON.stringify({ title: "路由契约测试画布" }),
  });
  assert.equal(createCanvas.status, 200);
  const created = (await createCanvas.json()) as { id: string; revision: number };

  // Real NestJS method PUT succeeds
  const putCanvas = await fetch(`${http.url}/api/canvases/${created.id}/document`, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      title: "路由契约测试画布-已更新",
      expected_revision: created.revision,
      document: { nodes: [], edges: [] },
    }),
  });
  assert.equal(putCanvas.status, 200);

  // Wrong method PATCH is rejected 403
  const patchCanvas = await fetch(`${http.url}/api/canvases/${created.id}/document`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ title: "wrong method" }),
  });
  assert.equal(patchCanvas.status, 403);

  // Ghost routes that do not exist on NestJS are rejected 403
  for (const [m, p] of [
    ["GET", `/api/canvases/${created.id}/graph`],
    ["GET", "/api/series"],
    ["POST", "/api/generate/video"],
    ["GET", "/api/jobs/123/meta"],
    ["POST", "/api/state"],
  ] as const) {
    const resp = await fetch(`${http.url}${p}`, { method: m, headers });
    assert.equal(resp.status, 403, `Expected 403 on unsupported ${m} ${p}`);
  }

  // Canvas archive is available only to browser sessions.
  const loginOrigin = "http://localhost:3000";
  const loginResp = await fetch(`${http.url}/api/login`, {
    method: "POST",
    headers: { Origin: loginOrigin, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "admin", password: "canvas-storage-fixture" }),
  });
  assert.equal(loginResp.status, 200, await loginResp.clone().text());
  const rawSetCookie = loginResp.headers.get("set-cookie") ?? "";
  const sessionCookie = rawSetCookie.split(";")[0];
  assert.ok(sessionCookie.includes("="), `Missing Set-Cookie from /api/login: ${rawSetCookie}`);
  const cookieHeaders = {
    Cookie: sessionCookie,
    Origin: loginOrigin,
    "X-Workspace-Id": String(f.workspace.public_id),
    "Content-Type": "application/json",
  };
  const retired = await fetch(`${http.url}/api/series`, { headers: cookieHeaders });
  assert.equal(retired.status, 404);

  const proposalsPath = `${http.url}/api/canvases/${created.id}/proposals`;
  const history = await fetch(proposalsPath, { headers: cookieHeaders });
  assert.equal(history.status, 200);
  for (const suffix of ["", "/legacy-proposal/apply", "/legacy-proposal/reject"]) {
    const response = await fetch(proposalsPath + suffix, {
      method: "POST",
      headers: cookieHeaders,
      body: "{}",
    });
    assert.equal(response.status, 410, await response.text());
  }

  const archivePath = `${http.url}/api/canvases/${created.id}/archive`;
  const withoutSession = await fetch(archivePath, { method: "PUT" });
  assert.equal(withoutSession.status, 401);
  const withToken = await fetch(archivePath, { method: "PUT", headers });
  assert.equal(withToken.status, 403);
  const archivedResponse = await fetch(archivePath, { method: "PUT", headers: cookieHeaders });
  assert.equal(archivedResponse.status, 200);
  const { undo_token: undoToken } = await archivedResponse.json();
  assert.ok(undoToken);
  const archivedList = await fetch(`${http.url}/api/canvases?view=current&view=archived`, { headers: cookieHeaders });
  assert.equal(archivedList.status, 200);
  assert.ok((await archivedList.json()).projects.some(({ id }: { id: string }) => id === created.id));
  const undo = await fetch(`${archivePath}?expected_archive_change=${encodeURIComponent(undoToken)}`, {
    method: "DELETE",
    headers: cookieHeaders,
  });
  assert.equal(undo.status, 200);
  assert.deepEqual(await undo.json(), { archived_at: null, undo_token: null });

});

test("auto_unlimited delegates to scoped tokens only, keeps atomic holds, refunds and audit", async (t) => {
  const f = await canvasRunsFixture();
  t.after(() => f.cleanup());
  const policies = new OriginalAgentPolicies(f.p);
  const ws = String(f.workspace.public_id);
  const choice = { execution_policy: "auto_unlimited" };
  assert.equal((await policies.get(f.admin, ws)).execution_policy, "plan_only");
  assert.equal((await policies.get(f.admin, ws)).can_edit, true);
  assert.equal((await policies.get(f.member, String(f.team.public_id))).can_edit, false);
  await assert.rejects(policies.set(f.member, choice, String(f.team.public_id)), { status: 403 });
  await assert.rejects(policies.set({ ...f.admin, tokenId: randomUUID() }, choice, ws), { status: 403 });
  await policies.set(f.admin, choice, ws);
  await new OriginalBudgets(f.p).upsertPolicy(f.admin, {
    scope_type: "workspace", period: "daily", mode: "cap", cap_limit: 1, warn_limit: 0, enabled: true,
  }, ws);
  await f.db.query("UPDATE wallets SET balance=3 WHERE workspace_id=$1", [f.workspace.id]);
  const app = await startHttp(await createOriginalApp(f.p));
  t.after(() => app.close());
  const mint = await new OriginalApiTokens(f.p).create(f.admin, {
    name: "studio", scopes: ["job:submit", "mcp:use"], rate_limit_rpm: 60,
  }, ws);
  const headers = { Authorization: `Bearer ${mint.token}`, "Content-Type": "application/json" };
  const params = { model: "gpt-image-2.6-sunburst", ratio: "16:9", resolution: "1K", image_quality: "medium" };
  const submit = () => fetch(app.url + "/api/image-jobs", {
    method: "POST", headers, body: JSON.stringify({ uid: randomUUID(), prompt: "snow", ...params }),
  });
  const cancel = async (id: number) => {
    const response = await fetch(app.url + "/api/jobs/" + id + "/cancel", { method: "POST", headers, body: "{}" });
    assert.equal(response.status, 200);
  };
  const first = await submit();
  const payload = await first.json();
  assert.equal(first.status, 200, JSON.stringify(payload));
  assert.equal((await submit()).status, 409);
  const held = async () => Number((await f.db.query("SELECT held FROM wallets WHERE workspace_id=$1", [f.workspace.id])).rows[0].held);
  assert.equal(await held(), 2);
  await cancel(payload.id);
  assert.equal(await held(), 0);
  const project = await f.project([{ id: "draw", type: "image", x: 0, y: 0, prompt: "snow", params }]);
  const mcp = await fetch(app.url + "/api/mcp", {
    method: "POST", headers, body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: {
        name: "submit_generation_job",
        arguments: { project_id: project, node_id: "draw", expected_revision: 2 },
      },
    }),
  });
  const { result } = await mcp.json();
  assert.equal(result.isError, false);
  assert.equal(await held(), 2);
  await cancel(result.structuredContent.id);
  assert.equal(await held(), 0);
  await policies.set(f.admin, {execution_policy:"auto_within_budget"}, ws);
  assert.equal((await submit()).status, 402);
  assert.equal(await held(), 0);
  const audit = await f.db.query("SELECT action FROM audit_events WHERE action LIKE 'agent.%' ORDER BY action");
  assert.deepEqual(audit.rows.map((r) => r.action), [
    "agent.auto_unlimited", "agent.auto_unlimited", "agent.policy.auto_unlimited", "agent.policy.auto_within_budget",
  ]);
});

test("auto_unlimited still requires approval and enforces budgets for a canvas agent without a token", async (t) => {
  const f = await canvasRunsFixture();
  t.after(() => f.cleanup());
  const ws = String(f.workspace.public_id);
  await new OriginalAgentPolicies(f.p).set(f.admin, { execution_policy: "auto_unlimited" }, ws);
  const project = await f.project([{
    id: "draw", type: "image", x: 0, y: 0, prompt: "lake",
    params: { model: "gpt-image-2.6-sunburst", ratio: "16:9", resolution: "1K", image_quality: "medium" },
  }]);
  const proposals = new OriginalCanvasProposals(f.p);
  const proposal = await proposals.create(f.admin, project, {
    operations: [{ op: "update_node", id: "draw", patch: { prompt: "lake at dusk" } }],
  });
  const generate = (revision: number, approvedProposalId?: string) =>
    f.runs.generate(
      { ...f.admin, agentAction: { source: "chat", approvedProposalId } },
      project, "draw", f.body({ expected_revision: revision }),
    );
  await assert.rejects(generate(2), { status: 403, message: /approved_proposal_id/ });
  await assert.rejects(generate(2, proposal.id), { status: 403, message: /尚未获得人工批准/ });
  const { canvas } = await proposals.apply(f.admin, project, proposal.id, { expected_revision: 2 });
  const budgets = new OriginalBudgets(f.p);
  const setCap = (cap: number) => budgets.upsertPolicy(f.admin, {
    scope_type: "workspace", period: "daily", mode: "cap", cap_limit: cap, warn_limit: 1, enabled: true,
  }, ws);
  await setCap(1);
  await assert.rejects(generate(canvas.revision, proposal.id), { status: 402 });
  await setCap(2);
  const job = await generate(canvas.revision, proposal.id);
  const executions = await f.db.query(
    `SELECT p.public_id, e.node_id, trim_scale(e.amount)::text AS amount
       FROM agent_proposal_executions e JOIN canvas_proposals p ON p.id=e.proposal_id
       JOIN jobs j ON j.id=e.job_id WHERE j.public_id=$1`,
    [job.id],
  );
  assert.deepEqual(executions.rows, [{ public_id: proposal.id, node_id: "draw", amount: "2" }]);
  assert.deepEqual((await f.db.query("SELECT action FROM budget_alerts")).rows, [{ action: "warn" }]);
  assert.equal((await f.db.query("SELECT 1 FROM audit_events WHERE action='agent.auto_unlimited'")).rows.length, 0);
});
