import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import { z } from "zod";
import { AGENT_EXECUTION_POLICIES } from "@fumiao/platform/agent-policy.js";
import { DomainError } from "@fumiao/platform/security.js";

const assertionType = "oliverbuild-assertion+jwt";
const spendPolicy = z.enum(AGENT_EXECUTION_POLICIES);
export const oliverBuildPath = "/api/v1/auth/oliverbuild";

function endpoint(value: string) {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  )
    throw new Error("无效的 OliverBuild 服务地址");
  return url;
}

export function oliverBuildConfig(env = process.env) {
  const policy = spendPolicy.safeParse(
    env.FUMIAO_OLIVERBUILD_DEFAULT_SPEND_POLICY?.trim() ?? "auto_unlimited",
  );
  if (!policy.success)
    throw new Error(
      `FUMIAO_OLIVERBUILD_DEFAULT_SPEND_POLICY 必须是以下值之一：${AGENT_EXECUTION_POLICIES.join(", ")}`,
    );
  const issuer = env.FUMIAO_OLIVERBUILD_ISSUER?.trim().replace(/\/+$/, "");
  if (!issuer) return;
  endpoint(issuer);
  const clientId = env.FUMIAO_OLIVERBUILD_WEB_CLIENT_ID?.trim();
  const redirect = env.FUMIAO_OLIVERBUILD_WEB_REDIRECT_URI?.trim();
  if (redirect && endpoint(redirect).pathname !== oliverBuildPath + "/callback")
    throw new Error("OliverBuild 回调路径应为 " + oliverBuildPath + "/callback");
  return {
    issuer,
    audience: env.FUMIAO_OLIVERBUILD_AUDIENCE?.trim() || "fumiao",
    defaultSpendPolicy: policy.data,
    web:
      clientId && redirect
        ? {
            clientId,
            redirect,
            clientSecret: env.FUMIAO_OLIVERBUILD_WEB_CLIENT_SECRET,
          }
        : undefined,
  };
}

export type OliverBuildConfig = NonNullable<ReturnType<typeof oliverBuildConfig>>;
const identifier = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[^\s\p{C}]+$/u);
const headerSchema = z.object({
  alg: z.literal("ES256"),
  typ: z.string(),
  kid: identifier,
  crit: z.never().optional(),
  b64: z.never().optional(),
});
const claimsSchema = z.object({
  iss: z.string(),
  aud: z.string(),
  sub: identifier,
  iat: z.int(),
  exp: z.int(),
  nbf: z.int().optional(),
  jti: identifier.optional(),
  nonce: z.string().optional(),
  preferred_username: z.string().max(128).optional(),
  email: z
    .string()
    .trim()
    .max(254)
    .regex(/^[^\s@\p{C}]+@[^\s@\p{C}]+$/u)
    .toLowerCase()
    .nullish(),
});
export type OliverBuildClaims = z.infer<typeof claimsSchema>;
const jwkSchema = z.object({
  kid: identifier,
  kty: z.literal("EC"),
  crv: z.literal("P-256"),
  alg: z.literal("ES256").optional(),
  use: z.literal("sig").optional(),
  key_ops: z
    .array(z.string())
    .refine((ops) => ops.includes("verify"))
    .optional(),
  x: z.string(),
  y: z.string(),
  d: z.never().optional(),
});

export function invalidAssertion() {
  return new DomainError(401, "OliverBuild 登录凭证无效或已过期", "INVALID_ASSERTION");
}

function decode(part: string) {
  if (!/^[\w-]+$/.test(part)) throw invalidAssertion();
  const bytes = Buffer.from(part, "base64url");
  if (bytes.toString("base64url") !== part) throw invalidAssertion();
  return bytes;
}

function json(part: string) {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decode(part)));
}

async function gatewayJson(url: string, options?: RequestInit) {
  const res = await fetch(url, {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw invalidAssertion();
  return res.json();
}

export class OliverBuildOidc {
  private keys = new Map<string, KeyObject>();
  private expires = 0;
  private loading?: Promise<void>;
  private missUntil = 0;

  constructor(readonly config: OliverBuildConfig) {}

  private async loadKeys() {
    const data = await gatewayJson(this.config.issuer + "/oauth/jwks");
    const keys = new Map<string, KeyObject>();
    for (const raw of z.array(z.unknown()).max(32).parse(data.keys)) {
      const parsed = jwkSchema.safeParse(raw);
      if (!parsed.success) continue;
      const { kid, kty, crv, x, y } = parsed.data;
      if (keys.has(kid)) throw invalidAssertion();
      keys.set(kid, createPublicKey({ key: { kty, crv, x, y }, format: "jwk" }));
    }
    this.keys = keys;
    this.expires = Date.now() + 300_000;
  }

  private async key(kid: string) {
    const now = Date.now();
    if (now < this.expires && this.keys.has(kid)) return this.keys.get(kid)!;
    // Coalesce concurrent misses. Allow immediate rotation after a successful
    // lookup, but throttle repeated unknown kids and gateway failures.
    if (now < this.missUntil) throw invalidAssertion();
    this.loading ??= this.loadKeys().finally(() => {
      this.loading = undefined;
    });
    try {
      await this.loading;
      const key = this.keys.get(kid);
      if (!key) throw invalidAssertion();
      return key;
    } catch {
      this.missUntil = Date.now() + 2000;
      throw invalidAssertion();
    }
  }

  private async claims(raw: unknown, audience: string, typ: string) {
    if (typeof raw !== "string" || raw.length > 16_384) throw invalidAssertion();
    const parts = raw.split(".");
    if (parts.length !== 3) throw invalidAssertion();
    const [header, payload, signature] = parts;
    const h = headerSchema.parse(json(header));
    const bytes = decode(signature);
    if (
      h.typ !== typ ||
      bytes.length !== 64 ||
      !verify(
        "sha256",
        Buffer.from(header + "." + payload),
        { key: await this.key(h.kid), dsaEncoding: "ieee-p1363" },
        bytes,
      )
    )
      throw invalidAssertion();
    const c = claimsSchema.parse(json(payload));
    const now = Math.floor(Date.now() / 1000);
    if (
      c.iss !== this.config.issuer ||
      c.aud !== audience ||
      c.exp <= now ||
      c.iat > now + 30 ||
      c.exp <= c.iat ||
      c.exp - c.iat > 300 ||
      (c.nbf !== undefined && (c.nbf > now + 30 || c.nbf >= c.exp))
    )
      throw invalidAssertion();
    return c;
  }

  async assertion(raw: unknown) {
    try {
      const c = await this.claims(raw, this.config.audience, assertionType);
      if (!c.jti) throw invalidAssertion();
      return { ...c, jti: c.jti };
    } catch {
      throw invalidAssertion();
    }
  }

  authorize(state: string, nonce: string, verifier: string, bind: boolean) {
    const web = this.config.web!;
    const params = new URLSearchParams({
      client_id: web.clientId,
      redirect_uri: web.redirect,
      response_type: "code",
      scope: "openid profile email",
      state,
      nonce,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      ...(bind ? { prompt: "consent" } : {}),
    });
    return this.config.issuer + "/oauth/authorize?" + params;
  }

  async redeem(code: string, verifier: string, nonce: string) {
    const web = this.config.web!;
    try {
      const tokens = await gatewayJson(this.config.issuer + "/oauth/token", {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: web.clientId,
          redirect_uri: web.redirect,
          code,
          code_verifier: verifier,
          ...(web.clientSecret ? { client_secret: web.clientSecret } : {}),
        }),
      });
      const c = await this.claims(tokens.id_token, web.clientId, "JWT");
      if (c.nonce !== nonce) throw invalidAssertion();
      return c;
    } catch {
      throw invalidAssertion();
    }
  }
}
