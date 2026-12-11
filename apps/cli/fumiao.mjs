#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import {
  assertOk,
  bodyFor,
  clearSession,
  inputText,
  operationUrl,
  output,
  pairs,
  saveSession,
  send,
  sessionCookie,
  studioOrigin,
} from "./http.mjs";

const operations = JSON.parse(
  await readFile(new URL("./operations.json", import.meta.url), "utf8"),
);
const aliases = {
  "canvases list": ["GET", "/api/canvases"],
  "canvases get": ["GET", "/api/canvases/:key", "key"],
  "canvases create": ["POST", "/api/canvases"],
  "canvases update": ["PUT", "/api/canvases/:key/document", "key"],
  "canvases runs": ["GET", "/api/canvases/:key/runs", "key"],
  "canvases export": ["POST", "/api/canvases/:key/exports", "key"],
  "jobs get": ["GET", "/api/jobs/:id", "id"],
  "jobs list": ["GET", "/api/jobs"],
  "jobs cancel": ["POST", "/api/jobs/:id/cancel", "id"],
  "generate image": ["POST", "/api/image-jobs"],
  "generate video": ["POST", "/api/jobs"],
  "generate audio": ["POST", "/api/audio-jobs"],
  "assets list": ["GET", "/api/assets"],
  "assets upload": ["POST", "/api/assets"],
  "assets download": ["GET", "/media/:key", "key"],
  "assets clip": ["POST", "/api/assets/:key/clip", "key"],
  "assets frame": ["POST", "/api/assets/:key/clip", "key"],
  "assets image-edit": ["POST", "/api/assets/:key/image-edit", "key"],
  "assets ocr": ["POST", "/api/assets/:key/text-recognition", "key"],
  "assets cutout": ["POST", "/api/assets/:key/cutout", "key"],
  "assets fusion": ["POST", "/api/assets/fusion/render"],
  "assets film": ["POST", "/api/assets/film/render"],
  "assets director-photo": ["POST", "/api/assets/director/photo"],
  "assets timeline": ["POST", "/api/assets/timeline/render"],
  "assets layers": ["POST", "/api/assets/layers/render"],
  "chats list": ["GET", "/api/chats"],
  "chats create": ["POST", "/api/chats"],
  "chats send": ["POST", "/api/chats/:cid/messages", "cid"],
  "chats events": ["GET", "/api/chats/:cid/events", "cid"],
  "workspaces list": ["GET", "/api/workspaces"],
  "scripts list": ["GET", "/api/workspace/scripts"],
  "scripts get": ["GET", "/api/workspace/scripts/:key", "key"],
  "credits show": ["GET", "/api/credits"],
  "plugins list": ["GET", "/api/admin/plugins"],
};

function printHelp() {
  process.stdout
    .write(`Usage: fumiao [--url ORIGIN] [--workspace ID] COMMAND [options]

Commands:
  login NAME --password-stdin      使用 Studio 账号登录，按站点保存本机会话
  logout                           退出并清除站点会话
  operations [PREFIX] [--json]     列出可调用的 Studio 操作及 Token 权限
  api METHOD PATH                  使用命令目录中的方法和路径模板
  ${Object.keys(aliases).join("\n  ")}

Options:
  --version                    显示 CLI 版本
  --session                    使用已保存的账号会话，忽略 FUMIAO_TOKEN
  --param NAME=VALUE           路径参数，可重复
  --query NAME=VALUE           查询参数，可重复
  --data JSON                  JSON 请求体
  --data-file FILE             JSON 请求文件，用 - 表示标准输入
  --file FILE                  上传原始文件，可配合 --content-type 和 --file-name
  --form NAME=VALUE            multipart 字段，NAME=@FILE 上传文件，可重复
  --output FILE                保存响应，用 - 写入标准输出（默认）
  --redirect-url               输出服务器响应的跳转 URL，供用户继续结账等操作
  --approved-proposal ID       传递已有的生成提案批准编号
  --time SECONDS               assets frame 的截帧时间
  --subtitles-file FILE        assets timeline 使用 SRT 或 WebVTT 文件
  --accept TYPE                设置 Accept 响应格式
  --range RANGE                请求媒体字节范围，例如 bytes=0-4095
  --mcp-session ID             传递 MCP 会话 ID
  --response-headers           将媒体范围和 MCP 会话等响应头写到标准错误
  --timeout SECONDS            请求时限，默认 180 秒，影片渲染默认 430 秒

环境变量：FUMIAO_STUDIO_URL、FUMIAO_WORKSPACE、FUMIAO_TOKEN
`);
}

function selectOperation(positionals, options) {
  if (positionals[0] === "api") {
    if (positionals.length !== 3)
      throw new Error("用法：fumiao api METHOD PATH");
    return [positionals[1].toUpperCase(), positionals[2], pairs(options.param)];
  }
  const alias = Object.hasOwn(aliases, positionals.slice(0, 2).join(" "))
    ? aliases[positionals.slice(0, 2).join(" ")]
    : undefined;
  if (!alias || positionals.length !== (alias[2] ? 3 : 2)) {
    throw new Error("未知命令或参数个数不符。运行 fumiao --help");
  }
  const [method, template, param] = alias;
  const params = pairs(options.param);
  if (param) params.push([param, positionals[2]]);
  return [method, template, params];
}

function reportOperations(prefix, json) {
  const matches = Object.entries(operations).filter(
    ([operation]) => !prefix || operation.split(" ")[1].startsWith(prefix),
  );
  if (json) {
    process.stdout.write(
      `${JSON.stringify(Object.fromEntries(matches), null, 2)}\n`,
    );
    return;
  }
  for (const [operation, scope] of matches) {
    process.stdout.write(
      `${operation}\t${scope || "account / route policy"}\n`,
    );
  }
}

async function run() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      url: { type: "string" },
      workspace: { type: "string" },
      session: { type: "boolean" },
      param: { type: "string", multiple: true },
      query: { type: "string", multiple: true },
      data: { type: "string" },
      "data-file": { type: "string" },
      file: { type: "string" },
      form: { type: "string", multiple: true },
      "content-type": { type: "string" },
      "file-name": { type: "string" },
      output: { type: "string", short: "o" },
      "redirect-url": { type: "boolean" },
      "password-stdin": { type: "boolean" },
      "approved-proposal": { type: "string" },
      timeout: { type: "string" },
      time: { type: "string" },
      "subtitles-file": { type: "string" },
      accept: { type: "string" },
      range: { type: "string" },
      json: { type: "boolean" },
      version: { type: "boolean" },
      "mcp-session": { type: "string" },
      "response-headers": { type: "boolean" },
    },
  });
  const [command, name] = positionals;
  if (values.version) {
    const metadata = JSON.parse(
      await readFile(new URL("./package.json", import.meta.url), "utf8"),
    );
    process.stdout.write(`${metadata.version}\n`);
    return;
  }
  if (values.help || !command) return printHelp();
  if (command === "operations") return reportOperations(name, values.json);
  const origin = studioOrigin(
    values.url || process.env.FUMIAO_STUDIO_URL || "http://localhost:3000",
  );
  const workspace = values.workspace || process.env.FUMIAO_WORKSPACE;
  const filmRender =
    (command === "assets" && name === "film") ||
    (command === "api" && positionals[2] === "/api/assets/film/render");
  const seconds = Number(values.timeout ?? (filmRender ? 430 : 180));
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 86400)
    throw new Error("--timeout 应为 0 到 86400 秒之间的正数");
  const timeout = Math.max(1, Math.round(seconds * 1000));
  if (command === "login") {
    if (!name || positionals.length !== 2 || !values["password-stdin"]) {
      throw new Error("用法：fumiao login NAME --password-stdin");
    }
    const password = (await inputText(65536)).replace(/\r?\n$/, "");
    if (!password) throw new Error("密码不能为空");
    const { response } = await send(new URL(`${origin}/api/login`), {
      method: "POST",
      body: JSON.stringify({ name, password }),
      headers: { "Content-Type": "application/json" },
      timeout,
    });
    await assertOk(response);
    await saveSession(origin, response);
    await response.body?.cancel();
    process.stdout.write("已登录\n");
    return;
  }
  if (command === "logout") {
    if (positionals.length !== 1) throw new Error("用法：fumiao logout");
    const cookie = await sessionCookie(origin);
    if (cookie) {
      const { response } = await send(new URL(`${origin}/api/logout`), {
        method: "POST",
        credential: { cookie },
        timeout,
      });
      await assertOk(response);
      await response.body?.cancel();
    }
    await clearSession(origin);
    process.stdout.write("已退出\n");
    return;
  }
  const [method, template, params] = selectOperation(positionals, values);
  if (!Object.hasOwn(operations, `${method} ${template}`)) {
    throw new Error("命令目录中没有这项操作。运行 fumiao operations");
  }
  const query = pairs(values.query);
  if (command === "assets" && name === "download")
    query.push(["download", "1"]);
  const url = operationUrl(origin, template, params, query);
  const token = values.session ? undefined : process.env.FUMIAO_TOKEN;
  if (token && !/^fmk_[A-Za-z0-9_-]+$/.test(token))
    throw new Error("FUMIAO_TOKEN 格式无效");
  const credential = token
    ? { token }
    : { cookie: await sessionCookie(origin) };
  if (command === "assets" && name === "frame") {
    if (!values.time?.trim() || !Number.isFinite(Number(values.time))) {
      throw new Error(
        "用法：fumiao assets frame KEY --time SECONDS --output FILE",
      );
    }
    if (values.data !== undefined) throw new Error("截帧使用 --time 指定时间");
    values.data = JSON.stringify({ output: "png", time: Number(values.time) });
  }
  const { body: requestBody, headers } = await bodyFor(values);
  let body = requestBody;
  if (values["subtitles-file"]) {
    if (
      template !== "/api/assets/timeline/render" ||
      typeof body !== "string"
    ) {
      throw new Error("--subtitles-file 需要时间线 JSON 请求体");
    }
    const recipe = JSON.parse(body);
    if (
      !recipe ||
      typeof recipe !== "object" ||
      Array.isArray(recipe) ||
      recipe.subtitleFile !== undefined
    ) {
      throw new Error("请提供时间线对象并选择一种字幕文件输入方式");
    }
    const subtitleFile = await readFile(values["subtitles-file"], "utf8");
    body = JSON.stringify({ ...recipe, subtitleFile });
  }
  if (values.accept) headers.Accept = values.accept;
  if (values.range) headers.Range = values.range;
  if (values["mcp-session"]) headers["Mcp-Session-Id"] = values["mcp-session"];
  if (values["approved-proposal"])
    headers["X-Approved-Proposal-Id"] = values["approved-proposal"];
  let { response, signal } = await send(url, {
    method,
    body,
    headers,
    credential,
    workspace,
    timeout,
  });
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get("location");
    if (!location) await assertOk(response);
    const destination = new URL(location, url);
    if (
      !["http:", "https:"].includes(destination.protocol) ||
      destination.username ||
      destination.password
    ) {
      throw new Error("Studio 返回了不受支持的跳转地址");
    }
    await response.body?.cancel();
    if (values["redirect-url"]) {
      process.stdout.write(`${destination.href}\n`);
      return;
    }
    if (
      method !== "GET" ||
      template !== "/media/:key" ||
      destination.protocol !== "https:"
    ) {
      throw new Error("Studio 返回了跳转。使用 --redirect-url 查看目标地址");
    }
    // The signed media URL already carries access to the object.
    response = await fetch(destination, {
      redirect: "error",
      signal,
      headers: values.range ? { Range: values.range } : undefined,
    });
  }
  await assertOk(response);
  if (method === "POST" && template === "/api/register")
    await saveSession(origin, response);
  if (values["response-headers"]) {
    for (const header of ["Content-Type", "Content-Range", "Mcp-Session-Id"]) {
      const value = response.headers.get(header);
      if (value) process.stderr.write(`${header}: ${value}\n`);
    }
  }
  await output(response, values.output, signal);
}

process.stdout.on("error", (error) => {
  if (error.code !== "EPIPE") throw error;
});

try {
  await run();
} catch (error) {
  if (error?.code !== "EPIPE") {
    process.stderr.write(`fumiao: ${error.message}\n`);
    process.exitCode = 1;
  }
}
