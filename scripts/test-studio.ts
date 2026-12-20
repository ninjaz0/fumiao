import { fork, spawnSync } from "node:child_process";
import { once } from "node:events";
import { studioSuites } from "./studio-suites.ts";

// Only standalone invocations of the mobile and credit tests may target an
// existing Studio. The full suite always provisions synthetic accounts.
delete process.env.STUDIO_URL;

// The standalone chat regressions need a running production entry point.
// Share one isolated --serve instance, never credentials from the developer's shell.
async function startStudio() {
  const child = fork("tests/integration/smoke-studio-nest.ts", ["--serve"], {
    execArgv: ["--import", "tsx"],
  });
  const exited = once(child, "exit");
  async function close() {
    child.kill("SIGTERM");
    await exited;
  }
  try {
    const [login] = await Promise.race([
      once(child, "message", { signal: AbortSignal.timeout(180_000) }),
      exited.then(([code]) => {
        throw new Error(`Studio exited before serving (code ${code})`);
      }),
    ]);
    return {
      env: {
        ...process.env,
        STUDIO_ORIGIN: login.origin,
        STUDIO_URL: login.origin,
        STUDIO_USER: login.name,
        STUDIO_PASSWORD: login.password,
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

let studio: Awaited<ReturnType<typeof startStudio>> | undefined;
try {
  for (const {
    runner: [command, ...options],
    files,
    args = [],
    needsStudio,
  } of studioSuites) {
    if (needsStudio) studio ??= await startStudio();
    const argv = [...options, ...files.map((file) => "tests/integration/" + file), ...args];
    console.log("$", command, ...argv);
    const result = spawnSync(command, argv, {
      stdio: "inherit",
      env: needsStudio ? studio?.env : process.env,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1;
      break;
    }
  }
} finally {
  await studio?.close();
}
