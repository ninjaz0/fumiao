import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { OriginalApiTokens } from "@fumiao/original-api/tokens.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { stateJobsFixture } from "../helpers/state-jobs.js";

const cliPath = fileURLToPath(
  new URL("../../apps/cli/fumiao.mjs", import.meta.url),
);

function runCli(
  origin: string,
  directory: string,
  args: string[],
  options: { token?: string; input?: string } = {},
) {
  return new Promise<{ code: number; stdout: string; stderr: string }>(
    (resolve, reject) => {
      const child = execFile(
        process.execPath,
        [cliPath, "--url", origin, ...args],
        {
          timeout: 15_000,
          env: {
            ...process.env,
            XDG_STATE_HOME: directory,
            FUMIAO_TOKEN: options.token,
            FUMIAO_WORKSPACE: undefined,
          },
        },
        (error, stdout, stderr) => {
          const code = error ? error.code : 0;
          if (typeof code !== "number") reject(error);
          else resolve({ code, stdout, stderr });
        },
      );
      child.stdin?.end(options.input);
    },
  );
}

async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

test("Studio CLI preserves account and token boundaries and downloads private result bytes", async (t) => {
  const fixture = await stateJobsFixture();
  t.after(() => fixture.cleanup());
  const directory = await mkdtemp(join(tmpdir(), "fumiao-cli-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const server = createServer();
  t.after(() => server[Symbol.asyncDispose]());
  const origin = await listen(server);
  const originalOrigin = process.env.PUBLIC_URL;
  process.env.PUBLIC_URL = origin;
  t.after(() => {
    if (originalOrigin === undefined) delete process.env.PUBLIC_URL;
    else process.env.PUBLIC_URL = originalOrigin;
  });
  const app = await createOriginalApp(fixture.p);
  t.after(() => app.close());
  await app.init();
  server.on("request", app.getHttpAdapter().getInstance());

  const workspace = String(fixture.workspace.public_id);
  const secondWorkspace = String(fixture.memberSpace.public_id);
  const ownJob = await fixture.job(51, "completed");
  const ownAsset = await fixture.asset(
    "100c793e2ec044099fbd6520e3c0fc2d",
    "video",
  );
  const privateBytes = Buffer.from([0, 31, 128, 10, 255]);
  await fixture.p.storage.put(ownAsset.public_id, privateBytes, "video/mp4");
  await fixture.db.query(
    "UPDATE assets SET object_key=$2,size=$3 WHERE id=$1",
    [ownAsset.id, ownAsset.public_id, privateBytes.length],
  );
  await fixture.db.query("UPDATE jobs SET result=$2 WHERE id=$1", [
    ownJob.id,
    { assets: [ownAsset.id] },
  ]);
  await fixture.job(52, "completed", true);
  const { token } = await new OriginalApiTokens(fixture.p).create(
    fixture.admin,
    { name: "CLI fixture", scopes: ["job:read", "asset:read"] },
    workspace,
  );

  const run = (args: string[], options?: Parameters<typeof runCli>[3]) =>
    runCli(origin, directory, ["--workspace", workspace, ...args], options);
  const denied = (result: Awaited<ReturnType<typeof run>>, status: number) => {
    assert.notEqual(result.code, 0);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, new RegExp(`HTTP ${status}\\b`));
  };

  await t.test("separate processes reuse an account login", async () => {
    denied(await run(["jobs", "get", "51"]), 401);
    const login = await run(["login", "admin", "--password-stdin"], {
      input: "canvas-storage-fixture\n",
    });
    assert.equal(login.code, 0, login.stderr);
    const result = await run(["jobs", "get", "51"]);
    assert.equal(result.code, 0, result.stderr);
    const job = JSON.parse(result.stdout);
    assert.equal(job.id, 51);
    assert.equal(job.status, "done");
    assert.equal(job.result, ownAsset.public_id);
    const admin = await run(["plugins", "list"]);
    assert.equal(admin.code, 0, admin.stderr);
    assert.ok(Array.isArray(JSON.parse(admin.stdout)));
  });

  await t.test(
    "a scoped token reads the same result and saves exact bytes",
    async () => {
      const result = await run(["jobs", "get", "51"], { token });
      assert.equal(result.code, 0, result.stderr);
      const { result: asset } = JSON.parse(result.stdout);
      assert.equal(asset, ownAsset.public_id);
      const output = join(directory, "result.mp4");
      const download = await run(
        ["assets", "download", asset, "--output", output],
        { token },
      );
      assert.equal(download.code, 0, download.stderr);
      assert.equal(download.stdout, "");
      assert.deepEqual(await readFile(output), privateBytes);
    },
  );

  await t.test(
    "token failure does not fall back to the logged-in admin",
    async () => {
      denied(await run(["plugins", "list"], { token }), 403);
      denied(await run(["jobs", "get", "51"], { token: "fmk_unknown" }), 401);
      denied(await run(["jobs", "get", "52"], { token }), 404);
      denied(
        await run(["jobs", "get", "51", "--workspace", secondWorkspace], {
          token,
        }),
        403,
      );
    },
  );

  await t.test("logout removes account access", async () => {
    const logout = await run(["logout"]);
    assert.equal(logout.code, 0, logout.stderr);
    denied(await run(["jobs", "get", "51"]), 401);
  });
});

test("Studio CLI checkout links require an explicit redirect URL request", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "fumiao-cli-checkout-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let visited = 0;
  const provider = createServer((_request, response) => {
    visited += 1;
    response.end();
  });
  t.after(() => provider[Symbol.asyncDispose]());
  const checkout = `${await listen(provider)}/checkout`;

  const requests: string[] = [];
  const studio = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.writeHead(303, { location: checkout }).end();
  });
  t.after(() => studio[Symbol.asyncDispose]());
  const origin = await listen(studio);
  const pay = [
    "api",
    "GET",
    "/api/recharge/orders/:id/pay",
    "--param",
    "id=order 1",
  ];
  const unrequested = await runCli(origin, directory, pay);
  assert.notEqual(unrequested.code, 0);
  assert.equal(unrequested.stdout, "");
  assert.match(unrequested.stderr, /--redirect-url/);
  const requested = await runCli(origin, directory, [...pay, "--redirect-url"]);
  assert.equal(requested.code, 0, requested.stderr);
  assert.equal(requested.stdout.trim(), checkout);
  assert.deepEqual(
    requests,
    Array(2).fill("GET /api/recharge/orders/order%201/pay"),
  );
  assert.equal(visited, 0);
});
