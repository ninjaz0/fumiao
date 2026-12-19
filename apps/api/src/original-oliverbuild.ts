import { isIP } from "node:net";
import express, { type NextFunction, type Request, type Response } from "express";
import { DomainError, requireValue, secret } from "@fumiao/platform/security.js";
import { originalJson } from "@fumiao/original-api/http.js";
import type { OriginalIdentity } from "@fumiao/original-api/identity.js";
import { OliverBuild } from "@fumiao/original-api/oliverbuild.js";
import {
  oliverBuildConfig,
  OliverBuildOidc,
  oliverBuildPath,
} from "@fumiao/original-api/oliverbuild-oidc.js";
import {
  originalBearerToken,
  originalSessionToken,
  setOriginalSessionCookie,
} from "@fumiao/original-api/request.js";

// The gateway returns by cross-site GET. Complete from our own origin so that
// the original Strict session and PKCE cookies are sent, even when binding.
// Never interpolate callback parameters into HTML, scripts or redirect URLs.
function callbackPage(res: Response) {
  const nonce = secret();
  // no-referrer makes a form POST send Origin: null. Send only the origin,
  // never the query containing the authorization code.
  res.setHeader("Referrer-Policy", "origin");
  res.setHeader(
    "Content-Security-Policy",
    `default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'nonce-${nonce}'`,
  );
  res.type("html").send(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>正在连接 OliverBuild</title><p>正在连接 OliverBuild…</p>
    <form method="post" action="${oliverBuildPath}/callback">
      <input type="hidden" name="state"><input type="hidden" name="code">
      <noscript>请启用 JavaScript 后重新登录。</noscript>
    </form>
    <script nonce="${nonce}">
      const params = new URLSearchParams(location.search);
      history.replaceState(null, "", location.pathname);
      const form = document.forms[0];
      for (const name of ["code", "state"]) {
        if (params.getAll(name).length === 1 && !params.has("error"))
          form.elements.namedItem(name).value = params.get(name);
      }
      form.submit();
    </script></html>`);
}

export function oliverBuildRouter(
  identity: OriginalIdentity,
  failure: (error: unknown, res: Response) => void,
) {
  const router = express.Router();
  const config = oliverBuildConfig();
  if (!config)
    return router.use((_req, res) => {
      res.sendStatus(404);
    });
  const service = new OliverBuild(identity, new OliverBuildOidc(config));
  const cookie = "fm_ob_verifier";
  // Next drops X-Forwarded-* headers. Only opt into the edge's X-Real-IP
  // when all incoming requests pass through a proxy that overwrites it.
  const trustRealIp = process.env.FUMIAO_OLIVERBUILD_TRUST_REAL_IP === "true";
  const peer = (req: Request) => {
    const ip = req.get("X-Real-IP");
    if (trustRealIp && ip && isIP(ip)) return ip;
    return req.ip || "unknown";
  };
  router.use((req, res, next) => {
    if (originalBearerToken(req)) {
      originalJson(res, { detail: "此接口不接受工作区令牌" }, 403);
      return;
    }
    next();
  });
  router.use(express.json({ limit: "16kb", strict: false }));
  router.post("/exchange", async (req, res) => {
    originalJson(res, await service.exchange(req.body?.assertion, peer(req)));
  });
  router.post("/refresh", async (req, res) => {
    originalJson(res, await service.refresh(req.body?.refresh_token, peer(req)));
  });
  router.post("/revoke", async (req, res) => {
    await service.revoke(req.body?.refresh_token);
    res.status(204).end();
  });
  router.get("/status", async (req, res) => {
    originalJson(res, await service.status(originalSessionToken(req)));
  });
  router.post("/unlink", async (req, res) => {
    requireValue(req.is("application/json"), 400, "请求格式无效");
    const result = await service.unlink(originalSessionToken(req), req.body?.password);
    if (result.signed_out) res.clearCookie("fm_session", { path: "/" });
    originalJson(res, result);
  });

  if (config.web) {
    const secure = config.web.redirect.startsWith("https:");
    const path = oliverBuildPath + "/callback";
    router.post("/start", async (req, res) => {
      const intent = req.body?.intent;
      requireValue(intent === "login" || intent === "bind", 400, "请选择登录或绑定");
      const { verifier, url } = await service.start(
        intent === "bind",
        originalSessionToken(req),
        peer(req),
      );
      res.cookie(cookie, verifier, {
        httpOnly: true,
        secure,
        sameSite: "strict",
        path,
        maxAge: 600_000,
      });
      originalJson(res, { url });
    });
    router.get("/callback", (_req, res) => callbackPage(res));
    router.post(
      "/callback",
      express.urlencoded({ extended: false, limit: "8kb" }),
      async (req, res) => {
        const verifier =
          req.headers.cookie
            ?.split(";")
            .map((v) => v.trim())
            .find((v) => v.startsWith(cookie + "="))
            ?.slice(cookie.length + 1) ?? "";
        res.clearCookie(cookie, { path, secure, sameSite: "strict", httpOnly: true });
        const { code, state } = req.body ?? {};
        let target = "/studio";
        try {
          const token = await service.complete(
            typeof state === "string" ? state : "",
            typeof code === "string" ? code : "",
            verifier,
            originalSessionToken(req),
          );
          if (token) setOriginalSessionCookie(res, token);
          else target += "?settings=profile&oliverbuild=LINKED";
        } catch (error) {
          const reason = error instanceof DomainError ? error.publicCode : undefined;
          target += "?settings=profile&oliverbuild=" + (reason || "FAILED");
        }
        res.status(303).location(target).end();
      },
    );
  }
  router.use((_req, res) => {
    res.sendStatus(404);
  });
  router.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof DomainError && error.publicCode) {
      if (error.status === 429) res.setHeader("Retry-After", "60");
      originalJson(res, { code: error.publicCode }, error.status);
    } else if (error instanceof SyntaxError && ["/exchange", "/refresh"].includes(req.path)) {
      originalJson(
        res,
        { code: req.path === "/exchange" ? "INVALID_ASSERTION" : "RECONNECT" },
        401,
      );
    } else failure(error, res);
  });
  return router;
}
