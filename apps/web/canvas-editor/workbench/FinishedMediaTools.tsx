import { useId, useLayoutEffect, useRef } from "react";
import {
  Aperture,
  AudioLines,
  Gauge,
  Mic,
  Music2,
  Box,
  ChevronDown,
  Clapperboard,
  Blend,
  Crop,
  Download,
  Eraser,
  Expand,
  Focus,
  Frame,
  Grid2X2,
  Layers,
  Maximize,
  MessageSquare,
  MoreHorizontal,
  Lightbulb,
  PencilLine,
  Package,
  ScanFace,
  Scaling,
  SlidersHorizontal,
  Shirt,
  LayoutGrid,
  Replace,
  ImagePlay,
  Type,
  CircleUserRound,
  PanelsTopLeft,
  Scan,
  Smile,
  PersonStanding,
  Scissors,
  WandSparkles,
  type LucideIcon,
} from "lucide-react";
import { GridSplitMenu } from "./GridSplitMenu";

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
const audio: Control[] = [
  { name: "音频修剪", icon: Scissors },
  { name: "变速", icon: Gauge },
  { name: "声音分离", icon: AudioLines, items: ["提取人声", "提取背景音"] },
  { name: "下载", icon: Download, iconOnly: true },
];
const menuIcons: Record<string, LucideIcon> = {
  场景俯视图: Scan, 连续分镜图: PanelsTopLeft, 多机位九宫格: Grid2X2,
  人物三视图: PersonStanding, 面部三视图: CircleUserRound, 产品三视图: Box,
  电商主图: Shirt, 商品套图: LayoutGrid, 商品替换: Replace, 动态海报: ImagePlay,
  智能多尺寸: Scaling, 图层分离: Layers, 编辑文字: Type,
  电影级镜头设计: WandSparkles, 提示词反推: MessageSquare, 视频反解: Clapperboard, 来点灵感: MessageSquare,
  消除笔: Eraser, 裁剪与旋转: Crop, 标注: PencilLine, 多图融合: Blend,
  智能打光: Lightbulb, 图片调色: SlidersHorizontal, 人像质感: ScanFace, 表情调节: Smile,
  补帧: Frame, 视频延长: Clapperboard, 视频抠像: Scissors, 字幕擦除: Eraser, 裁剪: Crop,
  分离音频: AudioLines, 提取人声: Mic, 提取背景音: Music2,
};
const marketingDetails: Record<string, string> = {
  电商主图: "为商品生成符合平台规格的白底主图",
  商品套图: "为同一商品生成一组营销图",
  商品替换: "把商品放入已有画面，并匹配场景光影",
  动态海报: "给静态海报添加动态效果",
  智能多尺寸: "为广告和电商平台生成多个尺寸",
  图层分离: "将商品图或海报拆分为独立图层",
  编辑文字: "识别并编辑海报中的文字",
};
export function FinishedMediaTools({
  kind,
  menu,
  toggle,
  act,
  unavailable,
  splitGrid,
}: {
  kind: "image" | "video" | "audio";
  menu: string | null;
  toggle: (v: FinishedMenu | null) => void;
  act: (label: string) => void;
  unavailable: (label: string) => string | undefined;
  splitGrid: (rows: number, cols: number) => void;
}) {
  const menuId = useId();
  const popup = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = popup.current;
    if (!panel) return;
    const anchor = panel.parentElement!;
    const toolbar = anchor.closest<HTMLElement>(".selection-toolbar");
    if (!toolbar) return;
    const place = () => {
      const button = anchor.getBoundingClientRect(), bar = toolbar.getBoundingClientRect();
      const gutter = 6, gap = 5;
      const x = menu === "AI 助手" ? button.left : button.left + (button.width - panel.offsetWidth) / 2;
      const bottomSpace = innerHeight - bar.bottom - gap - gutter;
      const topSpace = bar.top - gap - gutter;
      const up = bottomSpace < panel.scrollHeight && topSpace > bottomSpace;
      panel.style.maxHeight = Math.max(48, up ? topSpace : bottomSpace) + "px";
      panel.style.left = Math.max(gutter, Math.min(x, innerWidth - panel.offsetWidth - gutter)) - button.left + "px";
      panel.style.top = (up ? bar.top - gap - panel.offsetHeight : bar.bottom + gap) - button.top + "px";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(toolbar);
    observer.observe(panel);
    // fitView and canvas panning move the anchor without resizing it.
    const workspace = toolbar.closest(".canvas-workspace");
    const camera = new MutationObserver(place);
    if (workspace) camera.observe(workspace, { attributes:true, attributeFilter:["style"] });
    window.addEventListener("resize", place);
    return () => { camera.disconnect(); observer.disconnect(); window.removeEventListener("resize", place); };
  }, [menu]);
  return (
    <>
      {({image: images, video: videos, audio}[kind]).map(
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
                  ref={popup}
                  className="cv-menu wb-image-menu wb-finished-menu"
                  data-tools={name}
                  data-edit={name === "更多工具" ? kind : undefined}
                  aria-label={name}
                >
                  {name === "更多工具" && (
                    <small>编辑</small>
                  )}
                  {items.map((item) => {
                    if (item === "宫格切分")
                      return (
                        <GridSplitMenu
                          key={item}
                          disabled={unavailable(item)}
                          choose={(rows, cols) => {
                            toggle(null);
                            splitGrid(rows, cols);
                          }}
                        />
                      );
                    const Icon = menuIcons[item];
                    const detail = name === "营销" ? marketingDetails[item] : undefined;
                    const descriptionId = detail ? `${menuId}-${item}` : undefined;
                    return (
                      <button
                        key={item}
                        aria-label={item}
                        aria-describedby={descriptionId}
                        disabled={!!unavailable(item)}
                        title={unavailable(item)}
                        onClick={() => choose(item)}
                      >
                        {Icon && <Icon size={15} />}
                        {detail ? (
                          <span className="wb-marketing-item">
                            <span>{item}</span>
                            <small id={descriptionId}>{detail}</small>
                          </span>
                        ) : item}
                        {(item === "提取人声" || item === "提取背景音") && <i className="wb-stem-star" aria-hidden="true">✦</i>}
                      </button>
                    );
                  })}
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
  人像质感: "保持身份与肤色，细化皮肤质感、头发层次与自然眼神光。",
  表情调节: "保持人物身份、脸型、光线和背景，只改变面部表情。",
};
