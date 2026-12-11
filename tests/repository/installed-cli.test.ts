import assert from "node:assert/strict";
import { exec } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const execute = promisify(exec);

test("the installed fumiao command reuses a login in a new process", async (t) => {
  const state = await mkdtemp(join(tmpdir(), "fumiao-cli-"));
  t.after(() => rm(state, { recursive: true, force: true }));
  const studio = createServer((request, response) => {
    if (request.method === "POST" && request.url === "/api/login") {
      response.setHeader("Set-Cookie", "fm_session=install_check; Path=/; HttpOnly");
      response.end("{}");
      return;
    }
    if (request.method === "GET" && request.url === "/api/canvases" &&
        request.headers.cookie === "fm_session=install_check") {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify([{ title: "Studio CLI" }]));
      return;
    }
    response.writeHead(401).end();
  });
  studio.listen(0, "127.0.0.1");
  await once(studio, "listening");
  t.after(() => studio[Symbol.asyncDispose]());
  const address = studio.address();
  assert.ok(address && typeof address === "object");
  const env = {
    ...process.env,
    XDG_STATE_HOME: state,
    FUMIAO_STUDIO_URL: `http://127.0.0.1:${address.port}`,
    FUMIAO_TOKEN: "",
    FUMIAO_WORKSPACE: "",
  };
  const login = execute("fumiao login tester --password-stdin", { cwd: state, env, timeout: 15_000 });
  login.child.stdin?.end("synthetic-password\n");
  await login;
  const { stdout } = await execute("fumiao canvases list", { cwd: state, env });
  assert.deepEqual(JSON.parse(stdout), [{ title: "Studio CLI" }]);
});
