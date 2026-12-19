import { JOB_CURSOR_LAG_SECONDS } from "./job-page.js";
import { agentPolicyFields } from "./wave4-fields.js";

const string = { type: "string" };
const integer = { type: "integer" };
const boolean = { type: "boolean" };
const uuid = { type: "string", format: "uuid" };
const credits = { type: "string", pattern: "^[0-9]+(?:\\.[0-9]{1,12})?$" };
const ref = (name: string) => ({ $ref: "#/components/schemas/" + name });
const nullable = (schema: object) => ({ anyOf: [schema, { type: "null" }] });
const array = (items: object) => ({ type: "array", items });
const object = (
  properties: Record<string, unknown>,
  required = Object.keys(properties),
) => ({
  type: "object",
  properties,
  required,
});
const asset = { type: "string", pattern: "^[a-f0-9]{32}$" };
const scalar = { type: ["string", "number", "boolean", "null"] };
const execution_policy = {
  type: "string",
  enum: agentPolicyFields.execution_policy.values,
};
const submit = {
  uid: uuid,
  model: string,
  prompt: { ...string, minLength: 1, maxLength: 12000 },
  params: {
    type: "object",
    additionalProperties: true,
    description:
      "参数键和值见 capabilities。parameter_object 为 false 的旧模型使用顶层参数。",
  },
  refs: array(asset),
  price_revision: integer,
  max_charge: credits,
  route_revision: uuid,
  price_revision_id: uuid,
  approved_proposal_id: string,
};
export const creativeSchemas = {
  AgentPolicy: object({ execution_policy }),
  WorkspacePolicy: object(
    {
      workspace: integer,
      execution_policy,
      can_edit: boolean,
      has_active_cap_budget: boolean,
    },
    ["workspace", "execution_policy"],
  ),
  CreativeWallet: object({
    balance: credits,
    held: credits,
    available: credits,
    currency_unit: { const: "credits" },
    policy: execution_policy,
    budget: nullable(object({ limit: credits, used: credits })),
  }),
  CreativeParameter: object({
    key: string,
    label: string,
    type: { enum: ["string", "integer", "number", "boolean"] },
    options: array(scalar),
    min: nullable({ type: "number" }),
    max: nullable({ type: "number" }),
    default: scalar,
    required: boolean,
  }),
  CreativeModel: object({
    id: string,
    name: string,
    vendor: string,
    kind: { enum: ["image", "video"] },
    modes: array(string),
    params: array(ref("CreativeParameter")),
    parameter_object: boolean,
    refs: object(
      {
        min: integer,
        max: integer,
        kinds: array(string),
        conditional_limits: array({ type: "object" }),
      },
      ["min", "max", "kinds"],
    ),
    frames: object({ first: boolean, last: boolean }),
    pricing_hint: {
      oneOf: [
        object(
          {
            multiplier: { enum: ["n", "seconds"] },
            tiers: array(
              object({
                tier: string,
                label: string,
                amount: nullable(credits),
                when: { type: "object" },
              }),
            ),
          },
          ["tiers"],
        ),
        object({
          unit: credits,
          per: { enum: ["image", "second"] },
          route_revision: uuid,
          price_revision_id: uuid,
        }),
      ],
    },
  }),
  CreativeCapabilities: object({
    price_revision: integer,
    models: array(ref("CreativeModel")),
  }),
  ImageSubmission: object(
    { ...submit, refs: { ...array(asset), maxItems: 14 } },
    ["uid", "model", "prompt"],
  ),
  VideoSubmission: object(
    {
      ...submit,
      first_frame: asset,
      last_frame: asset,
      refs: {
        ...array(asset),
        description:
          "Seedance 按首帧、尾帧顺序传图。也可改用 first_frame 和 last_frame，两个写法互斥。",
      },
    },
    ["uid", "model", "prompt"],
  ),
  AcceptedJob: object({ id: integer }),
  CreativeJob: object(
    {
      id: integer,
      model: string,
      kind: string,
      prompt: string,
      status: string,
      phase: {
        enum: [
          "queued",
          "dispatching",
          "running",
          "finalizing",
          "uncertain",
          "completed",
          "failed",
          "cancelled",
        ],
      },
      result: nullable(string),
      results: array(string),
      updated: integer,
      created: integer,
      note: string,
    },
    ["id", "model", "kind", "status", "phase", "result", "updated"],
  ),
  CreativeJobs: object({
    jobs: array(ref("CreativeJob")),
    next_cursor: nullable(string),
  }),
};
export const jobPageParams = [
  {
    name: "since",
    in: "query",
    schema: string,
    description: `上次的 next_cursor。传空串或仅传 limit 从头读取，按更新时间正序。增量结果约延迟 ${JOB_CURSOR_LAG_SECONDS} 秒，请定期按编号复查进行中的任务。`,
  },
  {
    name: "limit",
    in: "query",
    schema: { ...integer, minimum: 1, maximum: 100, default: 50 },
  },
];
const json = (name: string) => ({
  content: { "application/json": { schema: ref(name) } },
});
const response = (name: string) => ({ description: "成功", ...json(name) });
const body = (name: string) => ({
  requestBody: { required: true, ...json(name) },
});
export function creativeOperation(method: string, path: string) {
  switch (method + " " + path) {
    case "PUT /api/workspace/agent-policy":
      return body("AgentPolicy");
    case "POST /api/jobs":
      return body("VideoSubmission");
    case "POST /api/image-jobs":
      return body("ImageSubmission");
    default:
      return {};
  }
}
export function creativeResponses(method: string, path: string) {
  switch (method + " " + path) {
    case "GET /api/workspace/agent-policy":
    case "PUT /api/workspace/agent-policy":
      return { 200: response("WorkspacePolicy") };
    case "GET /api/v1/creative/capabilities":
      return { 200: response("CreativeCapabilities") };
    case "GET /api/v1/creative/wallet":
      return { 200: response("CreativeWallet") };
    case "GET /api/jobs/by-uid/:uid":
    case "GET /api/jobs/:id":
      return {
        200: response("CreativeJob"),
        404: { description: "任务不存在" },
        ...(path.endsWith(":uid")
          ? { 409: { description: "UID 对应多个任务" } }
          : {}),
      };
    case "GET /api/jobs":
      return {
        200: response("CreativeJobs"),
        400: { description: "无效的游标或条数" },
      };
    case "POST /api/jobs":
    case "POST /api/image-jobs":
      return {
        200: response("AcceptedJob"),
        409: { description: "报价变更、档位未定价或积分不足" },
      };
    default:
      return {};
  }
}
