import { chatTitleResult, TITLE_SYSTEM } from "@fumiao/plugin-chat/policy.js";

export const solModel = "gpt-6.2-sol";

export function responsesRequest(kind, request) {
  if (request.provider !== "openai") throw Error("Invalid Responses provider");
  const title = kind === "title";
  const messages = title
    ? [
        { role: "system", content: TITLE_SYSTEM },
        {
          role: "user",
          content: JSON.stringify({
            用户: [...request.question].slice(0, 4000).join(""),
            助手: [...request.answer].slice(0, 4000).join(""),
          }),
        },
      ]
    : request.messages;
  const input = messages.flatMap((m) => {
    if (m.role === "tool")
      return [
        {
          type: "function_call_output",
          call_id: m.tool_call_id,
          output: m.content,
        },
      ];
    if (m.role === "assistant" && m.tool_calls?.length) {
      // store:false requires the original ordered response items, including encrypted reasoning.
      if (!m.toolContinuation) throw Error("Missing Responses tool context");
      return JSON.parse(m.toolContinuation);
    }
    return [
      { role: m.role === "system" ? "developer" : m.role, content: m.content },
    ];
  });
  const tools = request.tools?.map(({ type, function: spec }) => ({
    type,
    ...spec,
    strict: false,
  }));
  return {
    path: "responses",
    body: {
      model: solModel,
      reasoning: { effort: "high" },
      store: false,
      stream: !title,
      input,
      max_output_tokens: title ? 1024 : 4096,
      ...(tools?.length
        ? { tools, include: ["reasoning.encrypted_content"] }
        : {}),
    },
  };
}

export function responsesEvent(event, sources) {
  if (event.type === "error" || event.type === "response.failed")
    return { type: "error", code: "upstream" };
  if (
    event.type === "response.output_text.delta" ||
    event.type === "response.refusal.delta"
  )
    return { type: "chunk", text: event.delta, reason: "", usage: {} };
  if (
    event.type !== "response.completed" &&
    event.type !== "response.incomplete"
  )
    return { type: "skip" };
  const response = event.response;
  if (!Array.isArray(response?.output))
    return { type: "error", code: "format" };
  const usage = {};
  for (const [name, key] of [
    ["input_tokens", "prompt_tokens"],
    ["output_tokens", "completion_tokens"],
    ["total_tokens", "total_tokens"],
  ]) {
    const digits = sources.response?.usage?.[name];
    if (typeof response.usage?.[name] === "number" && /^\d+$/.test(digits))
      usage[key] = digits;
  }
  if (event.type === "response.incomplete") {
    if (response.incomplete_details?.reason === "max_output_tokens")
      return { type: "chunk", text: "", reason: "length", usage };
    return { type: "error", code: "upstream" };
  }
  if (response.status !== "completed")
    return { type: "error", code: "upstream" };
  const calls = response.output.filter((item) => item.type === "function_call");
  if (!calls.length) return { type: "chunk", text: "", reason: "stop", usage };
  if (
    calls.some(
      (call) =>
        !call.call_id ||
        !call.name ||
        typeof call.arguments !== "string" ||
        (call.status && call.status !== "completed"),
    )
  )
    return { type: "error", code: "format" };
  return {
    type: "chunk",
    text: "",
    reason: "tool_calls",
    usage,
    toolCalls: calls.map((call, index) => ({
      index,
      id: call.call_id,
      type: "function",
      function: { name: call.name, arguments: call.arguments },
    })),
    toolContinuation: JSON.stringify(response.output),
  };
}

export function responsesTitle(response) {
  if (response.status !== "completed" || !Array.isArray(response.output))
    return "";
  const content = response.output
    .filter((item) => item.type === "message")
    .flatMap((item) => item.content)
    .filter(
      (part) => part?.type === "output_text" && typeof part.text === "string",
    )
    .map((part) => part.text)
    .join("");
  return chatTitleResult({
    choices: [{ finish_reason: "stop", message: { content } }],
  });
}
