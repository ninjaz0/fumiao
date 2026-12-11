import type { ComponentProps } from "react";
import { CanvasMentionInput, type CanvasReferences } from "./CanvasMentionInput";

export const CHAT_DRAFT_LIMIT = 12000;
const draftWarningLength = 10800;

type PromptProps = Omit<ComponentProps<typeof CanvasMentionInput>, "references"> & {
  references?: CanvasReferences;
  conversationKey: string;
  modelsAvailable: boolean | null;
  stage: boolean;
  compact?: boolean;
};

export function ChatPrompt({
  references,
  conversationKey,
  modelsAvailable,
  stage,
  compact,
  field,
  ...input
}: PromptProps) {
  const noModels = modelsAvailable === false;
  if (references && !noModels) {
    const placeholder = stage ? "描述场景、走位和运镜，@ 引用剧本或节点…" : "输入消息，@ 引用剧本或节点…";
    return (
      <CanvasMentionInput
        key={conversationKey}
        {...input}
        references={references}
        field={{ ...field, placeholder }}
      />
    );
  }
  const placeholder = noModels ? "暂无可用模型" : compact ? "说说你的修改想法…" : "发送消息…";
  return <textarea {...field} placeholder={placeholder} />;
}

export function ChatDraftLimit({ length, clipped }: { length: number; clipped: number }) {
  if (length < draftWarningLength) return null;
  return (
    <p className="fm-chat-balance fm-chat-limit fm-number">
      {length}/{CHAT_DRAFT_LIMIT} 字
      {clipped > 0 && <span role="alert">，已达上限，粘贴内容末尾 {clipped} 字未保留</span>}
    </p>
  );
}
