import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { ModelProvider } from "./studio-model-access-provider.js";

/** A read-only workspace for exercising native scrolling without generating hundreds of videos. */
export async function appleLibraryFixture(media: Pick<ModelProvider, "image" | "video">) {
  const token = randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const jobs = Array.from({ length: 360 }, (_, index) => {
    const result = `sample-${index}.mp4`;
    return {
      id: 50_000 + index, kind: "video", model: "studio-test",
      prompt: "动效样本 " + String(index + 1).padStart(3, "0"), status: "done",
      result, results: [result], result_mime: "video/mp4",
      width: 160, height: 96, ratio: "16:9", seconds: 8,
      elapsed: index % 5 === 0 ? null : 14, created: now - 120 * index,
      author: "验收", owner: 1, refs: [],
    };
  });
  const state = JSON.stringify({
    me: { id: 1, name: "motion" }, workspace_id: 1,
    workspaces: [{ id: 1, kind: "personal", name: "动效验收" }],
    assets: [], favorites: [], jobs,
  });
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Type", "application/json");
    if (url.pathname === "/health") {
      res.end('{"service":"fumiao","ok":true}');
    } else if (url.pathname === "/api/login" && req.method === "POST") {
      req.resume();
      res.setHeader("Set-Cookie", `fm_session=${token}; Path=/; HttpOnly; SameSite=Strict`);
      res.end('{"ok":true}');
    } else if (req.headers.cookie !== `fm_session=${token}`) {
      res.writeHead(401).end('{"detail":"请先登录"}');
    } else if (url.pathname === "/api/state") {
      res.end(state);
    } else if (/^\/media\/sample-\d+\.mp4$/.test(url.pathname)) {
      const thumbnail = url.searchParams.has("variant");
      res.setHeader("Content-Type", thumbnail ? "image/png" : "video/mp4");
      res.end(thumbnail ? media.image : media.video);
    } else {
      res.writeHead(404).end("{}");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    origin: "http://127.0.0.1:" + (server.address() as AddressInfo).port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
