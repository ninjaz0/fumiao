import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import type { TestContext } from "node:test";
import { oliverBuildPath } from "@fumiao/original-api/oliverbuild-oidc.js";

const clientId = "fumiao-web";
export const assertionType = "oliverbuild-assertion+jwt";
type Fields = Record<string, unknown>;
const encode = (part: unknown) => Buffer.from(JSON.stringify(part)).toString("base64url");

function keys() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return {
    privateKey,
    jwk: { ...publicKey.export({ format: "jwk" }), kid: randomUUID(), use: "sig", alg: "ES256" },
  };
}

// No discovery or traffic outside this synthetic, loopback-only gateway.
export async function fakeGateway(t: TestContext, publicOrigin = "http://localhost:3000") {
  const redirect = publicOrigin + oliverBuildPath + "/callback";
  const codes = new Map<string, { nonce: string; challenge: string }>();
  let issuer: string;
  const state = {
    keys: keys(),
    jwks: 0,
    redeemed: 0,
    profile: {
      sub: randomUUID(),
      preferred_username: "synthetic",
      email: "synthetic@example.test",
      email_verified: false,
    } as Fields,
    idClaims: {} as Fields,
    idType: "JWT",
    issue(fields: Fields = {}, header: Fields = {}) {
      const iat = Math.floor(Date.now() / 1000);
      const head = encode({ typ: assertionType, kid: state.keys.jwk.kid, alg: "ES256", ...header });
      const body = encode({
        iss: issuer,
        aud: "fumiao",
        ...state.profile,
        iat,
        exp: iat + 300,
        jti: randomUUID(),
        ...fields,
      });
      const input = head + "." + body;
      return (
        input +
        "." +
        sign("sha256", Buffer.from(input), {
          key: state.keys.privateKey,
          dsaEncoding: "ieee-p1363",
        }).toString("base64url")
      );
    },
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, issuer);
    const params = url.searchParams;
    res.setHeader("content-type", "application/json");
    if (url.pathname === "/oauth/jwks") {
      state.jwks++;
      res.end(JSON.stringify({ keys: [state.keys.jwk] }));
    } else if (
      url.pathname === "/oauth/authorize" &&
      params.get("client_id") === clientId &&
      params.get("redirect_uri") === redirect &&
      params.get("response_type") === "code" &&
      params.get("scope") === "openid profile email" &&
      params.get("code_challenge_method") === "S256" &&
      params.get("nonce") &&
      params.get("state") &&
      params.get("code_challenge")
    ) {
      const code = randomUUID();
      codes.set(code, { nonce: params.get("nonce")!, challenge: params.get("code_challenge")! });
      const callback = new URL(redirect);
      callback.searchParams.set("state", params.get("state")!);
      callback.searchParams.set("code", code);
      // Visit a provider page to exercise a genuine cross-site return.
      res.setHeader("content-type", "text/html; charset=utf-8");
      res.end(`<a href="${callback.href}">授权</a>`);
    } else if (url.pathname === "/oauth/token" && req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const form = new URLSearchParams(body);
      const code = form.get("code")!;
      const flow = codes.get(code);
      codes.delete(code);
      if (
        flow &&
        form.get("grant_type") === "authorization_code" &&
        form.get("client_id") === clientId &&
        form.get("redirect_uri") === redirect &&
        form.get("client_secret") === "synthetic-secret" &&
        createHash("sha256").update(form.get("code_verifier")!).digest("base64url") ===
          flow.challenge
      ) {
        state.redeemed++;
        res.end(
          JSON.stringify({
            id_token: state.issue(
              {
                jti: undefined,
                aud: clientId,
                nonce: flow.nonce,
                ...state.idClaims,
              },
              { typ: state.idType },
            ),
          }),
        );
      } else res.writeHead(400).end("{}");
    } else res.writeHead(404).end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No gateway port");
  issuer = "http://127.0.0.1:" + address.port;
  Object.assign(process.env, {
    PUBLIC_URL: publicOrigin,
    FUMIAO_OLIVERBUILD_ISSUER: issuer,
    FUMIAO_OLIVERBUILD_AUDIENCE: "",
    FUMIAO_OLIVERBUILD_WEB_CLIENT_ID: clientId,
    FUMIAO_OLIVERBUILD_WEB_REDIRECT_URI: redirect,
    FUMIAO_OLIVERBUILD_WEB_CLIENT_SECRET: "synthetic-secret",
  });
  return {
    issuer,
    state,
    rotate() {
      state.keys = keys();
    },
  };
}
