// Tool ids also identify the original workflow when a saved canvas is reopened.
export const toolGroups = [
  "精选",
  "视频",
  "图片",
  "营销与商品",
  "镜头与动态",
] as const;
export type ToolGroup = (typeof toolGroups)[number];
export type ToolMedia = "image" | "video" | "audio";
type Slot = {
  label: string;
  kinds: ToolMedia[];
  optional?: boolean;
  max?: number;
};
const image: Slot = { label: "原图", kinds: ["image"] };
const video: Slot = { label: "原视频", kinds: ["video"] };
const visual: Slot = { label: "图片或视频", kinds: ["image", "video"] };
const product: Slot = { label: "商品图", kinds: ["image"] };
const subject: Slot = { label: "主体图", kinds: ["image"], max: 10 };
const ref: Slot = { label: "参考图", kinds: ["image"] };
export type ToolDefinition = {
  title: string;
  group: ToolGroup;
  description: string;
  slots: Slot[];
  imageAction?: string;
  videoAction?: string;
  instruction?: string;
  choice?: { label: string; options: string[] };
  film?: boolean;
  motionOption?: boolean;
};
export const creativeTools = {
  "video-remake": {
    title: "视频复刻",
    group: "精选",
    description: "沿用参考片的构图与节奏，替换主体或重演动作。",
    slots: [video, { ...subject, max: 4 }],
    film: true,
    choice: {
      label: "复刻方式",
      options: ["主体替换", "动作模仿", "创意复刻"],
    },
  },
  "smart-edit": {
    title: "智能编辑",
    group: "精选",
    description: "标记图片或视频中的位置，描述想做的调整。",
    slots: [visual],
    imageAction: "智能改图",
    film: true,
  },
  upscale: {
    title: "智能超清",
    group: "精选",
    description: "放大画面，调整清晰度与细节。",
    slots: [visual],
    imageAction: "超清",
    videoAction: "超清",
  },
  reshoot: {
    title: "视频局部重拍",
    group: "精选",
    description: "重做选定的时间段，保留前后镜头与原声。",
    slots: [video],
    film: true,
  },
  describe: {
    title: "提示词反推",
    group: "精选",
    description: "从参考画面提取构图、用光和镜头提示词。",
    slots: [visual],
    imageAction: "提示词反推",
    videoAction: "视频反解",
  },
  "video-generate": {
    title: "视频生成",
    group: "视频",
    description: "组合图片、视频和音轨，描述镜头并生成短片。",
    slots: [
      { ...visual, label: "视觉参考", max: 50, optional: true },
      { label: "参考音轨", kinds: ["audio"], optional: true },
    ],
    film: true,
  },
  "video-edit": {
    title: "视频编辑",
    group: "视频",
    description: "选取画面位置，用关键帧改写镜头内容。",
    slots: [video],
    film: true,
  },
  avatar: {
    title: "数字人",
    group: "视频",
    description: "上传人像，使用录音或输入台词并选择音色制作口型动画。",
    slots: [
      { ...image, label: "正面人像" },
      { label: "配音", kinds: ["audio"] },
    ],
    film: true,
  },
  extend: {
    title: "视频延长",
    group: "视频",
    description: "从尾帧继续构思后续镜头，接回原片。",
    slots: [video],
    film: true,
  },
  reframe: {
    title: "视频改画幅",
    group: "视频",
    description: "保留原片动态，补全目标比例所需的背景。",
    slots: [video],
    film: true,
  },
  "image-generate": {
    title: "图片生成",
    group: "图片",
    description: "根据描述创作图片，也可添加参考图。",
    slots: [{ ...ref, optional: true, max: 8 }],
    instruction: "",
  },
  "image-edit": {
    title: "图片编辑",
    group: "图片",
    description: "标记画面中的元素并调整内容。",
    slots: [image],
    imageAction: "智能改图",
  },
  "image-remake": {
    title: "图片复刻",
    group: "图片",
    description: "借鉴构图与风格，用自己的主体重新创作。",
    slots: [ref, subject],
    instruction:
      "以第一张图为构图、色调和镜头语言参考，将其主角替换为后续图片中的主体。保留新主体的特征、比例与质感。",
  },
  repaint: {
    title: "局部重绘",
    group: "图片",
    description: "涂出选区，仅重新绘制指定区域。",
    slots: [image],
    imageAction: "局部重绘",
  },
  cutout: {
    title: "图片去背景",
    group: "图片",
    description: "提取主体，导出带透明背景的图片。",
    slots: [image],
    instruction:
      "为参考原图输出一张与原图逐像素位置对齐的黑白主体蒙版。要保留的人物或物体为纯白，背景为纯黑，保留发丝与边缘的灰阶过渡。保持主体的比例、位置和原始构图，只输出蒙版。",
  },
  erase: {
    title: "消除笔",
    group: "图片",
    description: "涂抹要移除的对象，用周围环境补全。",
    slots: [image],
    imageAction: "消除笔",
  },
  outpaint: {
    title: "扩图",
    group: "图片",
    description: "调整边界和比例，延伸原图之外的场景。",
    slots: [image],
    imageAction: "扩图",
  },
  styling: {
    title: "妆造焕新",
    group: "图片",
    description: "为人物试穿参考造型中的妆容、发型和服饰。",
    slots: [
      { ...ref, label: "妆造参考图" },
      { ...subject, label: "人物图" },
    ],
    instruction:
      "第一张图片仅作妆造参考。把其中的妆容、发型和服饰应用于后续人物图中的人物，保持后者的身份、五官、姿态和原有场景。",
  },
  layers: {
    title: "图层分离",
    group: "图片",
    description: "把主体和背景拆成可分别调整的图层。",
    slots: [image],
    instruction:
      "将原图分为前景主体和背景，输出位置精确对齐原图的灰度蒙版。前景为纯白，背景为纯黑，细小半透明边缘用灰阶，保留完整轮廓。仅输出蒙版。",
  },
  resize: {
    title: "图片多尺寸",
    group: "图片",
    description: "选择多个发布规格，分别调整排版并出图。",
    slots: [image],
    imageAction: "智能多尺寸",
  },
  translate: {
    title: "图片翻译",
    group: "图片",
    description: "翻译图中文字，按原画面布局重新排版。",
    slots: [image],
    choice: {
      label: "目标语言",
      options: [
        "英语",
        "简体中文",
        "繁體中文",
        "日语",
        "韩语",
        "法语",
        "德语",
        "西班牙语",
        "葡萄牙语",
        "阿拉伯语",
      ],
    },
    instruction:
      "识别并翻译图中可读文案为所选目标语言。保留品牌名、型号、数字、单位、主体与原始版式，令译文大小、换行与对齐适合原位置。直接输出完成翻译的图片。",
  },
  "product-suite": {
    title: "商品套图",
    group: "营销与商品",
    description: "选定平台与图片类型，制作同一商品的一组素材。",
    slots: [product],
    imageAction: "商品套图",
  },
  "product-photo": {
    title: "商品摄影",
    group: "营销与商品",
    description: "按商品材质布置光线、背景与拍摄场景。",
    slots: [product],
    motionOption: true,
    choice: {
      label: "拍摄风格",
      options: ["白底棚拍", "自然光静物", "生活方式", "微距细节", "高反差硬光"],
    },
    instruction:
      "为参考商品拍摄商业摄影成片，保留包装文字、形状和材质，使商品成为画面视觉中心。",
  },
  "product-ad": {
    title: "商品广告",
    group: "营销与商品",
    description: "将商品卖点编排成广告海报或分镜短片。",
    slots: [product],
    motionOption: true,
    choice: {
      label: "广告样式",
      options: ["卖点展示", "产品发布", "使用场景", "节日促销"],
    },
    instruction:
      "用参考商品和用户提供的文案制作广告。保持产品真实外观和品牌识别，不虚构功效、折扣或认证。根据用途安排主视觉与文字层次。",
  },
  "poster-remake": {
    title: "广告海报复刻",
    group: "营销与商品",
    description: "沿用参考海报的版式，替换为自己的商品和文案。",
    slots: [
      { ...ref, label: "参考海报" },
      { ...product, max: 6 },
    ],
    instruction:
      "第一张参考图提供版式、字级和视觉风格，后续图片提供实际销售的商品。用新商品和指定文案重新设计海报，删除原商品与原品牌信息。",
  },
  "product-swap": {
    title: "商品替换",
    group: "营销与商品",
    description: "把商品置入参考场景，匹配透视、光照和阴影。",
    slots: [{ ...image, label: "场景原图" }],
    imageAction: "商品替换",
  },
  orbit: {
    title: "图片多角度",
    group: "镜头与动态",
    description: "调整环绕角度、俯仰与距离，生成新的机位。",
    slots: [image],
    imageAction: "多角度",
  },
  lighting: {
    title: "智能打光",
    group: "镜头与动态",
    description: "移动灯位，调节亮度、色温与光线软硬。",
    slots: [image],
    imageAction: "智能打光",
  },
  panorama: {
    title: "720全景图",
    group: "镜头与动态",
    description: "扩展场景为可环视的全景，拖动取景。",
    slots: [image],
    imageAction: "全景",
  },
  stage: {
    title: "3D导演台",
    group: "镜头与动态",
    description: "摆放角色和机位，预演动作并录制镜头。",
    slots: [],
    choice: { label: "起始场景", options: ["人物运镜示例", "空白场景"] },
  },
  pose: {
    title: "深度动作捕捉",
    group: "镜头与动态",
    description: "提取视频人物的关节动作，在导演台中预演。",
    slots: [video],
    videoAction: "深度动作捕捉",
  },
} satisfies Record<string, ToolDefinition>;
export type CreativeToolId = keyof typeof creativeTools;
export const isCreativeTool = (id: unknown): id is CreativeToolId =>
  typeof id === "string" && Object.hasOwn(creativeTools, id);
export type ToolFilm = {
  seconds: number;
  start: number;
  end: number;
  ratio: string;
  x: number;
  y: number;
};
export type CreativeSession = { id: CreativeToolId; film?: ToolFilm };

export const avatarVoices = [
  "nova",
  "alloy",
  "echo",
  "onyx",
  "shimmer",
] as const;
