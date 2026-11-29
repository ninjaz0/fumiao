import {
  ChevronDown,
  Focus,
  Grid3X3,
  ScanFace,
  UserRound,
  WandSparkles,
} from "lucide-react";

export type ImageRecipe = { title: string; prompt: string };
const groups = [
  {
    title: "角色设定",
    icon: UserRound,
    recipes: [
      [
        "角色三视图",
        "绘制同一角色的全身正面、侧面和背面三视图。三种视图等高并排，统一姿势、服装细节、道具比例和光照。",
      ],
      [
        "角色特写图",
        "以参考角色为主体，构图为头肩特写，保留脸型、发型、服装材质和原有美术风格。",
      ],
    ],
  },
  {
    title: "表情与面部",
    icon: ScanFace,
    recipes: [
      [
        "人像质感",
        "保留人物身份、肤色和五官比例，细化皮肤纹理、头发与眼神，使用自然的肖像光。",
      ],
      [
        "妆容调节",
        "保留人物五官与表情，将妆容调整为自然淡妆，统一皮肤与环境光。",
      ],
      ["表情调节", "保持人物身份、朝向与背景，将面部表情调整为自然微笑。"],
    ],
  },
  {
    title: "视角与构图",
    icon: Focus,
    recipes: [
      [
        "镜头",
        "保持空间布局和主体外观，从右侧四十五度重新取景，呈现合乎透视的遮挡和背景变化。",
      ],
      [
        "打光",
        "保持原始构图和人物，改为左前方柔和主光，适度补光，统一投影和高光方向。",
      ],
      [
        "720° 全景图",
        "沿用场景材质、建筑与光照，生成可无缝拼接的等距柱状全景，覆盖水平 360 度和垂直 180 度。",
      ],
    ],
  },
  {
    title: "九宫格",
    icon: Grid3X3,
    recipes: [
      [
        "表情九宫格",
        "按三行三列绘制同一角色的九种不同面部表情。保持镜位、比例、光照和角色身份一致。",
      ],
      [
        "多机位九宫格",
        "用三行三列呈现同一场景的九个机位，包含远、中、近景，俯拍、仰拍和过肩，保持空间关系一致。",
      ],
      [
        "剧情推演四宫格",
        "以原画为第一镜，在二行二列中绘制动作连贯、按阅读顺序推进的四个故事画面。",
      ],
      [
        "角色脸部三视图",
        "将同一角色的正脸、四分之三侧脸和正侧脸等高并排，保留五官特征。",
      ],
      [
        "角色设定图",
        "绘制角色设定图，包括全身、头部细节、服装、配饰及色板，所有部分保持同一设定。",
      ],
      [
        "场景设定图",
        "绘制同一场景的整体布局、不同视角、关键道具与材质细节，保持地形和光照一致。",
      ],
      [
        "产品设定图",
        "以该产品为参考，绘制正面、侧面、背面、材质细节和使用比例，保持结构与标识一致。",
      ],
      [
        "25 宫格连贯分镜",
        "以参考画面为故事起点，按五行五列绘制二十五格连贯分镜。保持角色、场景和运动方向一致。",
      ],
      [
        "电影级光影校正",
        "保留原画结构，通过主光、轮廓光、阴影层次和局部对比度塑造自然的电影照明。",
      ],
      [
        "画面推演 · 3 秒后",
        "把参考画面中的动作自然延续三秒，绘制三秒后的单帧。保持人物、场景与镜头连续。",
      ],
      [
        "画面推演 · 5 秒前",
        "呈现参考画面中动作发生前五秒的单帧。根据空间关系和运动方向反推人物位置与姿态。",
      ],
    ],
  },
] as const;

export type ImageToolGroup = (typeof groups)[number]["title"] | "创作工具";
export function ImageCreationTools({
  menu,
  toggle,
  apply,
}: {
  menu: string | null;
  toggle: (group: ImageToolGroup | null) => void;
  apply: (recipe: ImageRecipe) => void;
}) {
  const triggers = [
    ...groups,
    { title: "创作工具", icon: WandSparkles },
  ] as const;
  return (
    <>
      {triggers.map(({ title, icon: Icon }) => (
        <span
          key={title}
          className={
            "menu-trigger wb-image-trigger " +
            (title === "创作工具" ? "wb-recipe-compact" : "wb-recipe-wide")
          }
        >
          <button
            aria-expanded={menu === title}
            onClick={() => toggle(menu === title ? null : title)}
          >
            <Icon size={15} />
            {title}
            <ChevronDown size={12} />
          </button>
          {menu === title && (
            <div className="cv-menu wb-image-menu wb-recipe-menu">
              {groups
                .filter((g) => title === "创作工具" || g.title === title)
                .map((g) => (
                  <div key={g.title}>
                    {title === "创作工具" && <strong>{g.title}</strong>}
                    {g.recipes.map(([name, prompt]) => (
                      <button
                        key={name}
                        onClick={() => apply({ title: name, prompt })}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                ))}
            </div>
          )}
        </span>
      ))}
    </>
  );
}
