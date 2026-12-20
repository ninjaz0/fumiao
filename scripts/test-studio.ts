import { fork, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { studioSuites } from "./studio-suites.ts";

// tsx and node --test spawn their own children. On macOS and Linux give each
// command a process group so a timeout can't strand its servers or test worker.
const detached = process.platform !== "win32";

function supervise(child: ChildProcess) {
  function stop() {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    if (!detached) {
      child.kill("SIGKILL");
      return;
    }
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  }
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const exited = once(child, "exit").finally(() => {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  });

  async function wait(label: string, timeoutMs: number): Promise<number> {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    const [code] = await exited.finally(() => clearTimeout(timer));
    if (timedOut) throw new Error(`${label} timed out after ${timeoutMs} ms`);
    return code ?? 1;
  }
  return { exited, wait };
}

// The standalone chat regressions need a running production entry point.
// Share one isolated --serve instance, never credentials from the developer's shell.
async function startStudio(env: NodeJS.ProcessEnv) {
  const child = fork("tests/integration/smoke-studio-nest.ts", ["--serve"], {
    execArgv: ["--import", "tsx"],
    detached,
    env,
  });
  const { exited, wait } = supervise(child);
  async function close() {
    child.kill("SIGTERM");
    await wait("Studio --serve shutdown", 30_000);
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
        ...env,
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

export async function runStudioSuites(suites = studioSuites, timeoutMs = 15 * 60_000) {
  // Only standalone invocations may target an existing Studio.
  const env = { ...process.env };
  delete env.STUDIO_URL;
  let studio: Awaited<ReturnType<typeof startStudio>> | undefined;
  try {
    for (const {
      runner: [command, ...options],
      files,
      args = [],
      needsStudio,
    } of suites) {
      const argv = [...options, ...files.map((file) => "tests/integration/" + file), ...args];
      console.log("$", command, ...argv);
      if (needsStudio) studio ??= await startStudio(env);
      const child = spawn(command, argv, {
        detached,
        stdio: ["ignore", "inherit", "inherit"],
        env: needsStudio ? studio?.env : env,
      });
      const status = await supervise(child).wait([command, ...argv].join(" "), timeoutMs);
      if (status !== 0) return status;
    }
    return 0;
  } finally {
    await studio?.close();
  }
}

if (import.meta.main) process.exitCode = await runStudioSuites();
