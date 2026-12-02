import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { StudioState } from "../../apps/web/studio/state.js";
import { studio } from "./studio-nest-restore.js";

// The simulator writes to the installed app's Documents/下载 directory.
const [fixture, directory] = process.argv.slice(2);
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
const original = Buffer.from(await response.arrayBuffer());
assert.ok(original.length > 0);
const files = await readdir(directory, { withFileTypes: true });
for (const file of files) {
  if (file.isFile() && file.name.toLowerCase().endsWith(".mp4") &&
      original.equals(await readFile(join(directory, file.name)))) {
    console.log("Verified the saved MP4 byte for byte against the authenticated Studio result.");
    process.exit(0);
  }
}
assert.fail("The installed app did not save the original private MP4.");
