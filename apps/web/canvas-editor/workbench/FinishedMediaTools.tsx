import {
  Aperture,
  AudioLines,
  Box,
  ChevronDown,
  Clapperboard,
  Download,
  Expand,
  Focus,
  Frame,
  Grid2X2,
  Layers,
  Maximize,
  MessageSquare,
  MoreHorizontal,
  Package,
  PersonStanding,
  Scissors,
  WandSparkles,
  type LucideIcon,
} from "lucide-react";

export type FinishedMenu =
  "预设" | "营销" | "更多工具" | "AI 助手" | "截取帧" | "声音分离";
type Control = { icon: LucideIcon; iconOnly?: boolean } & (
  | { name: FinishedMenu; items: readonly string[] }
  | { name: string; items?: undefined }
);
const common: Control[] = [
  { name: "全屏", icon: Maximize, iconOnly: true },
  { name: "下载", icon: Download, iconOnly: true },
];
const images: Control[] = [
  { name: "智能改图", icon: WandSparkles },
  { name: "全景", icon: Aperture },
  { name: "扩图", icon: Expand },
  { name: "超清", icon: Focus },
  { name: "抠图", icon: Scissors },
  {
    name: "预设",
    icon: Grid2X2,
    items: [
      "场景俯视图",
      "连续分镜图",
      "多机位九宫格",
      "人物三视图",
      "面部三视图",
      "产品三视图",
    ],
  },
  { name: "多角度", icon: Box },
  { name: "图层分离", icon: Layers },
  {
    name: "营销",
    icon: Package,
    items: [
      "电商主图",
      "商品套图",
      "商品替换",
      "动态海报",
      "智能多尺寸",
      "图层分离",
      "编辑文字",
    ],
  },
  {
    name: "更多工具",
    icon: MoreHorizontal,
    items: [
      "消除笔",
      "裁剪与旋转",
      "标注",
      "宫格切分",
      "多图融合",
      "智能多尺寸",
      "智能打光",
      "图片调色",
      "人像质感",
      "表情调节",
    ],
  },
  {
    name: "AI 助手",
    icon: MessageSquare,
    iconOnly: true,
    items: ["电影级镜头设计", "提示词反推", "来点灵感"],
  },
  ...common,
];
const videos: Control[] = [
  { name: "局部重拍", icon: Clapperboard },
  { name: "视频编辑", icon: WandSparkles },
  { name: "超清", icon: Focus },
  { name: "截取帧", icon: Frame, items: ["首帧", "尾帧", "自定义"] },
  { name: "深度动作捕捉", icon: PersonStanding },
  { name: "视频修剪", icon: Scissors },
  {
    name: "声音分离",
    icon: AudioLines,
    items: ["分离音频", "提取人声", "提取背景音"],
  },
  {
    name: "更多工具",
    icon: MoreHorizontal,
    items: ["补帧", "视频延长", "视频抠像", "字幕擦除", "裁剪"],
  },
  {
    name: "AI 助手",
    icon: MessageSquare,
    iconOnly: true,
    items: ["视频反解", "来点灵感"],
  },
  ...common,
];
export function FinishedMediaTools({
  kind,
  menu,
  toggle,
  act,
  unavailable,
}: {
  kind: "image" | "video";
  menu: string | null;
  toggle: (v: FinishedMenu | null) => void;
  act: (label: string) => void;
  unavailable: (label: string) => string | undefined;
}) {
  return (
    <>
      {(kind === "image" ? images : videos).map(
        ({ name, icon: Icon, items, iconOnly }) => {
          const expanded = menu === name;
          const disabled = unavailable(name);
          function choose(item: string) {
            toggle(null);
            act(item);
          }
          return (
            <span
              key={name}
              className="menu-trigger wb-image-trigger wb-finished-trigger"
            >
              <button
                type="button"
                aria-label={name}
                title={disabled || name}
                disabled={!!disabled}
                aria-expanded={items ? expanded : undefined}
                onClick={() =>
                  items ? toggle(expanded ? null : name) : choose(name)
                }
              >
                <Icon size={15} />
                {!iconOnly && <span className="wb-action-caption">{name}</span>}
                {items && !iconOnly && <ChevronDown size={11} />}
              </button>
              {items && expanded && (
                <div
                  className="cv-menu wb-image-menu wb-finished-menu"
                  aria-label={name}
                >
                  {items.map((item) => (
                    <button
                      key={item}
                      disabled={!!unavailable(item)}
                      title={unavailable(item)}
                      onClick={() => choose(item)}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              )}
            </span>
          );
        },
      )}
    </>
  );
}

export const imageRecipes: Record<string, string> = {
  场景俯视图:
    "从垂直俯视角度绘制这个场景的完整空间布局，保持原图的建筑、人物和美术风格。",
  连续分镜图:
    "以当前图片为起点，绘制动作连续的分镜序列，保持人物、场景与光照一致。",
  多机位九宫格:
    "使用三行三列呈现同一场景的九个镜位，包含远、中、近景与过肩镜头，保持空间关系。",
  人物三视图:
    "用正面、侧面和背面三张等高的全身视图呈现同一人物，保持其外观、衣饰和道具。",
  面部三视图:
    "绘制人物正面、四分之三侧面和侧面的头部视图，保持五官、发型与光线一致。",
  产品三视图:
    "绘制同一产品正面、侧面和背面三种视图，保留产品比例、结构、标识与材质。",
  电商主图: "设计一张电商商品主图，让商品清晰居中，保持商标、颜色与产品结构。",
  商品套图:
    "以参考商品生成协调一致的陈列、细节与应用场景组图，保持品牌和产品外观。",
  商品替换: "用新增参考中的商品替换原图商品，匹配光向、透视和接触阴影。",
  动态海报:
    "把这张海报制作成短视频，通过景深、镜头微移和局部运动让画面动起来，保留文字与构图。",
  编辑文字: "修改参考图片中的文字，保持原有字体、布局、材质和透视。",
  多角度: "改变观察角度，保留主体身份、周围环境、透视与光照。",
  多图融合:
    "将参考图片里的主体和背景融合为一张作品，统一透视、色温、方向光与接触阴影。",
  智能打光: "调整主光与环境光的方位、强度和色温，保留主体和镜头构图。",
  人像质感: "保持身份与肤色，细化皮肤质感、头发层次与自然眼神光。",
  表情调节: "保持人物身份、脸型、光线和背景，只改变面部表情。",
};
