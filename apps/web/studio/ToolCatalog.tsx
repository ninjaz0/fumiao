import { Icon } from "./Icon";
import { creationOptions, type Draft } from "./state";
import "./tool-catalog.css";

const creationDescriptions = {
  video: "用提示词和参考素材生成视频片段",
  image: "用文字描述或参考图生成图片",
  audio: "把文稿转换为旁白或对白",
} satisfies Record<Draft["kind"], string>;

const tools = [
  ...creationOptions.map(([id, title, icon]) => ({
    id,
    title,
    icon,
    description: creationDescriptions[id],
  })),
  {
    id: "chat",
    icon: "chat",
    title: "AI 对话",
    description: "讨论创意、写作和修改提示词",
  },
  {
    id: "canvas",
    icon: "canvas",
    title: "分镜画布",
    description: "编排镜头和素材，逐步完成成片",
  },
] as const;

export function ToolCatalog({
  create,
  navigate,
}: {
  create: (kind: Draft["kind"]) => void;
  navigate: (destination: "chat" | "canvas") => void;
}) {
  return (
    <section className="tool-catalog" aria-labelledby="tool-catalog-heading">
      <h1 id="tool-catalog-heading">AI工具</h1>
      <ul className="tool-catalog-grid">
        {tools.map((tool) => (
          <li key={tool.id}>
            <button
              className="tool-card"
              type="button"
              onClick={() => {
                if (tool.id === "chat" || tool.id === "canvas") navigate(tool.id);
                else create(tool.id);
              }}
            >
              <img
                className="tool-card-cover"
                src={`/tool-covers/${tool.id}.webp`}
                alt=""
                width={672}
                height={336}
              />
              <span className="tool-card-info">
                <span className="tool-card-icon">
                  <Icon name={tool.icon} />
                </span>
                <span className="tool-card-copy">
                  <strong>{tool.title}</strong>
                  <span>{tool.description}</span>
                </span>
                <span className="tool-card-arrow">
                  <Icon name="back" />
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
