import { constants, openAsBlob } from "node:fs";
import {
  link,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rename,
  rm,
} from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, basename, extname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const defaultTypes = new Map(
  Object.entries({
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".heic": "image/heic",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".ogg": "audio/ogg",
    ".zip": "application/zip",
  }),
);

export function studioOrigin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("请提供有效的 Studio 地址");
  }
  const local =
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.hostname.endsWith(".localhost");
  if (
    !(url.protocol === "https:" || (url.protocol === "http:" && local)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["/", "/studio", "/studio/"].includes(url.pathname)
  ) {
    throw new Error("请使用 Studio HTTPS 地址。本机可使用 HTTP");
  }
  return url.origin;
}

function sessionPath(origin) {
  const state =
    process.env.XDG_STATE_HOME || join(homedir(), ".local", "state");
  return join(
    state,
    "fumiao-cli",
    `${createHash("sha256").update(origin).digest("hex")}.json`,
  );
}

function isCookieValue(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value);
}

export async function sessionCookie(origin) {
  let handle;
  try {
    handle = await open(
      sessionPath(origin),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const stat = await handle.stat();
    if (
      !stat.isFile() ||
      stat.size > 8192 ||
      (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0))
    ) {
      throw new Error("会话文件权限无效。请重新登录");
    }
    const data = JSON.parse(await handle.readFile("utf8"));
    if (origin !== data.origin || !isCookieValue(data.cookie))
      throw new Error("会话文件无效。请重新登录");
    return data.cookie;
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  } finally {
    await handle?.close();
  }
}

export async function saveSession(origin, response) {
  const cookie = response.headers
    .getSetCookie()
    .map((line) => /^fm_session=([^;]+)/.exec(line)?.[1])
    .find(isCookieValue);
  if (!cookie) throw new Error("Studio 没有返回会话凭据");
  const path = sessionPath(origin);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}`;
  const handle = await open(temporary, "wx", 0o600);
  try {
    try {
      await handle.writeFile(JSON.stringify({ origin, cookie }));
    } finally {
      await handle.close();
    }
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export function clearSession(origin) {
  return rm(sessionPath(origin), { force: true });
}

export async function inputText(limit = 8 * 1024 * 1024) {
  if (process.stdin.isTTY) {
    throw new Error("请通过管道或重定向从标准输入提供内容");
  }
  let text = "";
  process.stdin.setEncoding("utf8");
  for await (const part of process.stdin) {
    text += part;
    if (text.length > limit) throw new Error("输入过长");
  }
  return text;
}

export async function bodyFor(options) {
  const inputCount = [
    options.data,
    options["data-file"],
    options.file,
    options.form,
  ].filter((value) => value !== undefined).length;
  if (inputCount > 1) throw new Error("请选择一种请求体输入方式");
  const headers = {};
  if (options.file) {
    const name = options["file-name"] || basename(options.file);
    const type =
      options["content-type"] ||
      defaultTypes.get(extname(name).toLowerCase()) ||
      "application/octet-stream";
    headers["Content-Type"] = type;
    headers["X-File-Name"] = encodeURIComponent(name);
    return { body: await openAsBlob(options.file), headers };
  }
  if (options.form) {
    const body = new FormData();
    for (const [name, value] of pairs(options.form)) {
      if (value.startsWith("@")) {
        const file = value.slice(1);
        body.append(
          name,
          await openAsBlob(file, {
            type:
              defaultTypes.get(extname(file).toLowerCase()) ||
              "application/octet-stream",
          }),
          basename(file),
        );
      } else body.append(name, value);
    }
    return { body, headers };
  }
  const json =
    options.data ??
    (options["data-file"] === undefined
      ? undefined
      : options["data-file"] === "-"
        ? await inputText()
        : await readFile(options["data-file"], "utf8"));
  if (json !== undefined) {
    try {
      JSON.parse(json);
    } catch {
      throw new Error("请求体不是有效的 JSON");
    }
    headers["Content-Type"] = options["content-type"] || "application/json";
  }
  return { body: json, headers };
}

export function pairs(items = []) {
  return items.map((item) => {
    const index = item.indexOf("=");
    if (index < 1) throw new Error("参数格式应为 NAME=VALUE");
    return [item.slice(0, index), item.slice(index + 1)];
  });
}

export function operationUrl(origin, template, params, query) {
  const values = new Map(params);
  const path = template.replace(/:([A-Za-z][A-Za-z0-9_]*)/g, (_part, key) => {
    const value = values.get(key);
    if (
      !value ||
      /^(?:\.|\.\.)$/.test(value) ||
      /[/\\\x00-\x1f\x7f]/.test(value)
    ) {
      throw new Error(`请提供有效的路径参数 ${key}`);
    }
    values.delete(key);
    return encodeURIComponent(value);
  });
  if (values.size)
    throw new Error(`未知路径参数 ${[...values.keys()].join(", ")}`);
  const url = new URL(origin + path);
  for (const [name, value] of query) url.searchParams.append(name, value);
  return url;
}

export async function send(
  url,
  { method, body, headers, credential, workspace, timeout },
) {
  const fields = new Headers(headers);
  if (credential?.token)
    fields.set("Authorization", `Bearer ${credential.token}`);
  if (credential?.cookie)
    fields.set("Cookie", `fm_session=${credential.cookie}`);
  if (workspace) fields.set("X-Workspace-Id", workspace);
  if (!["GET", "HEAD"].includes(method)) fields.set("Origin", url.origin);
  const signal = AbortSignal.timeout(timeout);
  return {
    response: await fetch(url, {
      method,
      headers: fields,
      body,
      redirect: "manual",
      signal,
    }),
    signal,
  };
}

export async function assertOk(response) {
  if (response.ok) return;
  let detail;
  if (response.headers.get("content-type")?.includes("json")) {
    try {
      detail = (await response.json())?.detail;
    } catch {
      /* HTTP status remains available */
    }
  }
  const message =
    typeof detail === "string"
      ? detail
      : Array.isArray(detail)
        ? JSON.stringify(detail)
        : "";
  throw new Error(
    `Studio HTTP ${response.status}${message ? ` ${message.slice(0, 500)}` : ""}`,
  );
}

export async function output(response, filename, signal) {
  if (!response.body) return;
  const input = Readable.fromWeb(response.body);
  if (!filename || filename === "-") {
    await pipeline(input, process.stdout, { end: false, signal });
    return;
  }
  const target = resolve(filename);
  const directory = await mkdtemp(join(dirname(target), ".fumiao-"));
  const temporary = join(directory, "download");
  try {
    const handle = await open(temporary, "wx", 0o600);
    await pipeline(input, handle.createWriteStream(), { signal });
    await link(temporary, target);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
