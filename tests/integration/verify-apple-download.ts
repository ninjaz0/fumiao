import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { StudioState } from "../../apps/web/studio/state.js";
import { studio } from "./studio-nest-restore.js";

const [fixture, ...directories] = process.argv.slice(2);
assert.ok(fixture && directories.length, "Pass the test fixture and native download directories.");
const started = (await stat(fixture)).mtimeMs;
// The app used the API listener. Read its resulting job independently through the Studio gateway.
const { origin, username, password, prompt } = JSON.parse(await readFile(fixture, "utf8"));
assert.equal(new URL(origin).hostname, "127.0.0.1");
const client = studio(origin);
await client.signIn("/api/login", { name: username, password });
const { jobs } = await client.read("/api/state") as StudioState;
const matches = jobs.filter((job) => job.prompt === prompt);
assert.equal(matches.length, 1, "one tap submits one generation");
assert.equal(matches[0].status, "done");
assert.ok(matches[0].result);
const url = new URL("/media/" + matches[0].result, origin);
const anonymous = await fetch(url);
assert.ok([401, 403, 404].includes(anonymous.status), "the generated file is private");
const response = await fetch(url, { headers: { Cookie: client.cookie } });
assert.equal(response.status, 200);
assert.match(response.headers.get("content-type") ?? "", /^video\/mp4\b/);
const original = Buffer.from(await response.arrayBuffer());
assert.ok(original.length > 0);
const range = await fetch(url, { headers: { Cookie: client.cookie, Range: "bytes=0-63" } });
assert.equal(range.status, 206);
assert.deepEqual(Buffer.from(await range.arrayBuffer()), original.subarray(0, 64));
for (const directory of directories) {
  const files = await readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const file of files) {
    if (!file.isFile() || !file.name.toLowerCase().endsWith(".mp4")) continue;
    const path = join(directory, file.name);
    const info = await stat(path);
    if (info.birthtimeMs >= started && info.size === original.length && original.equals(await readFile(path))) {
      console.log("Verified the native client's new download against the private video and its range response.");
      process.exit(0);
    }
  }
}
assert.fail("The installed app did not save the original private MP4.");
