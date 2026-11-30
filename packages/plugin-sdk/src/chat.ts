import type { ModelTool, ToolFragment, ToolCall } from "./chat-tools.js";
import { z } from "zod";
export const chatPolicySchema = z
  .object({
    version: z.literal(1),
    sandbox: z
      .object({
        program: z
          .string()
          .min(1)
          .max(256 * 1024),
        tools: z.literal(true).optional(),
        origins: z.array(z.string().min(1).max(200)).min(1).max(16),
        allowedHeaders: z
          .array(z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/))
          .max(8)
          .optional(),
      })
      .strict()
      .optional(),
    providers: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
            label: z.string().min(1).max(100),
            models: z.array(z.string().min(1).max(180)).min(1).max(100),
            /** Responses models at the declared endpoint, with opaque replay between tool rounds. */
            responsesModels: z
              .array(z.string().min(1).max(180))
              .min(1)
              .max(100)
              .optional(),
            defaultConfig: z.record(z.string(), z.unknown()),
            credentialFallback: z
              .object({
                model: z.string().min(1).max(180),
                field: z.string().min(1).max(80),
              })
              .strict()
              .optional(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();
export type ChatPolicy = z.infer<typeof chatPolicySchema>;
type ChatProvider = ChatPolicy["providers"][number];
export function completionModels(
  provider: Pick<ChatProvider, "models" | "responsesModels">,
) {
  return provider.models.filter(
    (id) => !provider.responsesModels?.includes(id),
  );
}
export function configuredChatModels(
  provider: ChatProvider,
  config: Record<string, unknown>,
) {
  if (!provider.responsesModels?.length) return provider.models;
  const canonical = (value: unknown) =>
    URL.parse(String(value))?.href.replace(/\/+$/, "");
  const target = canonical(config.baseUrl || provider.defaultConfig.baseUrl);
  return target && target === canonical(provider.defaultConfig.baseUrl)
    ? provider.models
    : completionModels(provider);
}
export type ChatMessage =
  | {
      role: "system" | "user" | "assistant";
      content: string;
      tool_calls?: ToolCall[];
      /** Server-only provider context, scoped to this tool round and never persisted. */
      toolContinuation?: string;
    }
  | { role: "tool"; tool_call_id: string; content: string };
export type ChatRequest = {
  model: string;
  messages: ChatMessage[];
  tools?: ModelTool[];
  config: Record<string, unknown>;
  signal: AbortSignal;
};
/** Malformed upstream values stay distinct from absent fields until the turn
 * executor applies the original failure/refund rules. Never expose these raw events. */
export type ChatChunk = {
  request_id?: string;
  toolCalls?: ToolFragment[];
  toolContinuation?: string;
  text?: unknown;
  reason?: unknown;
  usage?: Record<string, number | bigint>;
};
export type ChatTitleRequest = {
  model: string;
  question: string;
  answer: string;
  config: Record<string, unknown>;
  signal: AbortSignal;
};
export class ChatReplyError extends Error {}
export class ChatProbeError extends Error {}
