import { Icon } from "./Icon";
import "./tool-catalog.css";

export function ToolCatalog({ openChat }: { openChat: () => void }) {
  return (
    <section className="tool-catalog" aria-labelledby="tool-catalog-heading">
      <h1 id="tool-catalog-heading">AI 工具</h1>
      <button
        className="tool-card"
        type="button"
        aria-labelledby="chat-tool-title"
        aria-describedby="chat-tool-description"
        onClick={openChat}
      >
        <img
          className="tool-card-cover"
          src="/tool-covers/chat.webp"
          alt=""
          width={672}
          height={336}
        />
        <span className="tool-card-info">
          <span className="tool-card-icon">
            <Icon name="chat" />
          </span>
          <span className="tool-card-copy">
            <strong id="chat-tool-title">AI 对话</strong>
            <span id="chat-tool-description">讨论创意、写作和修改提示词</span>
          </span>
          <span className="tool-card-arrow">
            <Icon name="back" />
          </span>
        </span>
      </button>
    </section>
  );
}
