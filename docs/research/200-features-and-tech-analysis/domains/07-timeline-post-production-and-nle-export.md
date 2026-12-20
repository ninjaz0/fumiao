# 领域 07 · 时间线后期、声明式动效与 NLE 工程导出（20 项深度剖析）

> **领域定位**：本领域横跨“最后 30% 交付体验”的两条战略曲线——短期用 **剪映草稿（`#003`）+ FCPXML（`#021`）+ 动态字幕 + 硬编提速 + 质检门禁** 快速打通专业后期工具链；中长期再按需引入轻量时间线、HTML/GSAP 声明式渲染与词级锚定动效，避免过早被重型浏览器 NLE 拖垮研发节奏。
>
> **梯队分布**：`P0` 2 项 · `P1` 5 项 · `P2` 8 项 · `P3` 5 项（共 20 项，均分 **81.7**）
>
> **关联技术专题**：[专题 A · 剪映草稿、FCPXML 1.10/1.11 与 AAC 延迟修复（源码级）](../tech-deep-dives/A-nle-export-jianying-and-fcpxml.md) · [专题 G · 声明式视频渲染（Hyperframes / SVML）与视觉几何（源码级）](../tech-deep-dives/G-declarative-video-rendering-and-timeline.md) · [专题 H · 硬编两阶段封装与队列隔离（源码级）](../tech-deep-dives/H-durable-workflows-billing-and-guardrails.md)

---

## 一、本领域 20 项功能总览排序表

| 全榜排名 | 编号 | 梯队 | 总分 | V / U / F / E | 功能名称 | 弗淼接入方式 | 核心对标平台 |
| :---: | :---: | :---: | :---: | :---: | :--- | :--- | :--- |
| `#003` | `F003` | P0 | **93.9** | 9.7 / 9.6 / 9.6 / 8.4 | 中国大陆版剪映草稿（`draft_content.json`）一键打包导出插件 | 导出器插件 .fmplugin.json | ArcReel, NarratoAI |
| `#021` | `F021` | P0 | **90.0** | 9.2 / 8.9 / 9.5 / 8.2 | 专业 NLE 通用工程导出插件（FCPXML 1.11 / EDL） | 导出器插件 .fmplugin.json | OpenChatCut |
| `#054` | `F054` | P1 | **87.1** | 8.9 / 8.6 / 9.0 / 8.2 | 动态字幕样式引擎（逐词卡拉OK/弹簧弹出/说话人分色/自定义字体） | Worker ASS/HTML渲染 | MoneyPrinterTurbo, hypit, OpenChatCut |
| `#058` | `F058` | P1 | **87.0** | 8.6 / 8.2 / 9.4 / 8.6 | FFmpeg 硬件加速编码自动探测与平滑回退（VideoToolbox / NVENC） | Worker渲染层 | OpenChatCut |
| `#059` | `F059` | P1 | **87.0** | 8.6 / 8.2 / 9.4 / 8.6 | 合成成片自动化质检门禁（FFprobe+抽帧黑屏检测+静音/爆音告警） | Worker验收层 | OpenMontage, OpenMotion |
| `#069` | `F069` | P1 | **86.3** | 8.4 / 8.0 / 9.4 / 8.8 | 重型导出任务并发护栏与资源感知队列隔离 | BullMQ队列治理 | OpenChatCut |
| `#100` | `F100` | P1 | **83.4** | 8.1 / 7.6 / 9.0 / 8.8 | AI 爆款视频封面/缩略图多变体生成与对比工作台（Thumbnail Studio） | 画布模板/插件页 | OpenCreator |
| `#103` | `F103` | P2 | **83.0** | 7.8 / 7.4 / 9.4 / 8.8 | 音频 AAC 编码器延迟（Encoder Delay）精确补偿防拼接爆音 | Worker FFmpeg管线 | OpenChatCut |
| `#115` | `F115` | P2 | **82.2** | 8.5 / 8.0 / 8.6 / 7.6 | 时间线单片段一键「回送 AI 重生/延长/超分」并原位热替换 | 时间线↔画布联动 | Maestro |
| `#116` | `F116` | P2 | **82.1** | 8.2 / 7.8 / 8.8 / 8.0 | 静图 Ken Burns 运镜动画与关键帧属性曲线（缩放/位移/透明） | Worker FFmpeg zoompan+前端 | MoneyPrinterTurbo, printfilm, OpenChatCut |
| `#131` | `F131` | P2 | **81.3** | 9.3 / 9.0 / 8.2 / 5.2 | 浏览器端轻量多轨时间线精剪器（裁剪/拆分/波纹/吸附/多轨） | 前端时间线组件+导出 | OpenChatCut, 影策, Maestro, BigBanana |
| `#134` | `F134` | P2 | **81.2** | 8.2 / 7.8 / 8.6 / 7.8 | 单项目多画幅并行合成导出（16:9 / 9:16 / 1:1 一键多版交付） | 导出器+模板配置 | OpenMotion, MoneyPrinterTurbo |
| `#139` | `F139` | P2 | **80.4** | 8.7 / 8.2 / 8.4 / 6.4 | HTML / CSS / GSAP 声明式视频合成与动效渲染引擎（免构建步） | Worker渲染扩展 | HyperFrames, OpenMotion, Pixelle-Video |
| `#144` | `F144` | P2 | **79.8** | 8.4 / 8.0 / 8.4 / 6.8 | 30+ 影视转场库、WebGL 视觉特效与实时 LUT 电影调色对比 | 前端WebGL+FFmpeg xfade | OpenChatCut, MoneyPrinterPlus, HyperFrames |
| `#160` | `F160` | P2 | **78.3** | 8.5 / 8.0 / 8.0 / 6.4 | 文字稿驱动剪辑（Transcript-Driven Editing：删词即剪片+去停顿） | 前端+WhisperX时间戳 | OpenChatCut, HyperFrames |
| `#166` | `F166` | P3 | **77.6** | 8.0 / 7.4 / 8.6 / 6.8 | 安全沙箱 Motion Graphics（MG）动效模板系统（片头/标题卡/图表） | QuickJS/HTML沙箱插件 | OpenChatCut, HyperFrames |
| `#179` | `F179` | P3 | **74.2** | 8.2 / 7.6 / 7.6 / 5.8 | 浏览器端视觉几何智能（人像分割+人脸安全区防字幕遮脸/智能跟人） | 前端ONNX/MediaPipe | OpenChatCut |
| `#180` | `F180` | P3 | **73.9** | 7.4 / 6.6 / 8.0 / 7.6 | 色度键抠像（Chroma Key）与透明通道 ProRes 4444 MOV 导出 | Worker FFmpeg编码 | OpenChatCut, Maestro |
| `#181` | `F181` | P3 | **73.5** | 8.3 / 7.6 / 7.5 / 5.4 | 「词级锚定」声明式视频编排（改文案/多语翻译时间轴自动重排） | 编译器+时间线引擎 | hypit |
| `#189` | `F189` | P3 | **71.2** | 7.6 / 7.0 / 7.4 / 6.2 | 多机位播客/访谈自动切说话人镜头与长片自动高光切片（Auto Clips） | Worker音频能量+VLM | HyperFrames, OpenCreator, Open-Generative-AI |

---

## 二、逐项深度功能与技术实现剖析

### 1. P0 必做底座（2 项 — 最高杠杆交付突破口）

#### `#003` (`F003`) 中国大陆版剪映草稿（`draft_content.json`）一键打包导出插件
- **战略价值（全榜 #3）**：全网 47 个开源 AI 视频平台中仅 6% 做到生产级可用，却是中国短视频/漫剧团队呼声第一的杀手级需求——在弗淼生成全部镜头、对白与 BGM 后，一键打包拖进剪映专业版精剪定稿。
- **源码级实现要点**（完整剖析见[专题 A §2](../tech-deep-dives/A-nle-export-jianying-and-fcpxml.md)）：
  - 对标 `NarratoAI` `jianying_draft_builder.py`：整数微秒时钟、预初始化 12 个强制目录与 54 个 `materials` 集合键、使用 `##_draftpath_placeholder_0E685133-18CE-45ED-8CB8-2904A212EC80_##/{rel_path}` 实现跨机零失链、用 `ffprobe` 毫秒向下取整钳制时长防越界黑屏；
  - 对标 `ArcReel` `basis.py`：基于剥离非渲染字段的规范化 `ArtifactBasis` SHA-256 缓存键复用已打好的 ZIP，并将客户本地路径解耦到下载期。
- **弗淼落地方案**：扩展 `packages/plugin-sdk/src/contributions.ts` 的 `contributes.exporters[]` 新增 `format: "jianying-zip"`；QuickJS 沙箱只输出轻量草稿 JSON 骨架，Worker 负责 `ffprobe` 钳制、AAC 延迟修正与 `Storage.stream` 流式打包直写私有存储。

#### `#021` (`F021`) 专业 NLE 通用工程导出插件（FCPXML 1.11 / EDL）
- **战略价值**：打通 Final Cut Pro、DaVinci Resolve 与 Adobe Premiere 国际专业后期管线。
- **源码级实现要点**（完整剖析见[专题 A §3](../tech-deep-dives/A-nle-export-jianying-and-fcpxml.md)）：对标 `OpenChatCut/src/export/fcpxml.ts` 纯同构生成器——有理数帧刻度（`rationalTime(frames, fps)`）防 23.976/29.97 漂移、正向视频泳道/负向音频泳道映射、变速 `<timeMap>` 采用 retimed clock 入点、同源音视频资产 `hasVideo="1"` 能力提升及 XML 1.0 非法字符清洗。
- **弗淼落地方案**：在 `exporters[]` 新增 `format: "fcpxml-zip"`，与剪映导出器共用后端流式 ZIP 打包和缓存失效底座。

---

### 2. P1 高优迭代（5 项 — 成片包装与渲染工业化）

- **`#054` (`F054`) 动态字幕样式引擎（逐词卡拉 OK / 弹簧弹出 / 说话人分色 / 自定义字体）**：对标 `MoneyPrinterTurbo` / `hypit` / `OpenChatCut`。消费领域 06 词级转写（`F074`）输出的高精度时间戳，升级 `renderer.ts` 现有纯文本 `mov_text` 软字幕为支持逐词高亮词盒、说话人分色、双语叠排与内容寻址字体栈（对齐[专题 G §3.3](../tech-deep-dives/G-declarative-video-rendering-and-timeline.md) `FontStackRef`）的烧录 ASS / 渲染层字幕。
- **`#058` (`F058`) FFmpeg 硬件加速编码自动探测与平滑回退（VideoToolbox / NVENC）**：源码级剖析见[专题 H §4.1](../tech-deep-dives/H-durable-workflows-billing-and-guardrails.md)（`OpenChatCut/remotion/direct-hardware.mjs` + `Hyperframes` `detectGpuEncoder`）。Worker 启动期可空探测 `h264_videotoolbox` / `h264_nvenc` / `h264_vaapi`，可用时走“硬件直出视频 + 二阶段 `-c:v copy -c:a aac -b:a 320k -movflags +faststart`”规避硬编音轨兼容瓶颈，异常静默回退 `libx264`，合成耗时直降 3–5 倍。
- **`#059` (`F059`) 合成成片自动化质检门禁（FFprobe + 抽帧黑屏检测 + 静音/爆音告警）**：源码级剖析见[专题 C §5.3](../tech-deep-dives/C-agent-mcp-proposals-and-skills.md)（`OpenMotion/scripts/verify-export.ts`）。在 `storyboard_export_objects` 落定 `settled` 前强制跑 `ffprobe` 校验、首/中/尾 3 点 Seek `-f framemd5` 防全黑/卡帧及音频 RMS 静音/削波检查，杜绝坏片交付并扣费。
- **`#069` (`F069`) 重型导出任务并发护栏与资源感知队列隔离**：源码级剖析见[专题 H §2.2 & §5](../tech-deep-dives/H-durable-workflows-billing-and-guardrails.md)。将高 CPU/I/O 的合成与大包导出从共享 `fumiao-jobs` 拆入独立 `fumiao-export` BullMQ 队列，按容器核数限制单 Worker 最大并行渲染数（如 `<= 2`），防止大导出把常规生图和 API 拖死。
- **`#100` (`F100`) AI 爆款视频封面/缩略图多变体生成与对比工作台（Thumbnail Studio）**：对标 `OpenCreator`。成片导出完成页一键进入封面工坊：自动抽取成片 5 张高光帧 + 卖点标题，调用擅长中文排版的生图模型（Seedream 5.0）一次生成 3–4 版横/竖屏高点击封面并排对比下载。

---

### 3. P2 差异化增强（8 项 — 轻精剪与声明式动效跃迁）

- **`#103` (`F103`) 音频 AAC 编码器延迟精确补偿防拼接爆音**：源码级剖析见[专题 A §4](../tech-deep-dives/A-nle-export-jianying-and-fcpxml.md)（`OpenChatCut/remotion/aac-encoder-delay.mjs`）。`ffprobe` O(1) 探测首包 `pts >= 0` 时，执行幂等零重编 `-itsoffset -{2048/sampleRate} -c copy -movflags +faststart` 补齐标准 `elst`，彻底消除多镜拼接咔哒杂音与累积音画漂移。
- **`#115` (`F115`) 时间线单片段一键「回送 AI 重生 / 延长 / 超分」并原位热替换**：对标 `Maestro`。后期审看发现第 7 镜手部穿帮或差 1 秒时长时，右键回送原生成节点微调参数或延长，新片完成后原位热替换且完好保留时间线上的对白、音效与转场。
- **`#116` (`F116`) 静图 Ken Burns 运镜动画与关键帧属性曲线**：对标 `MoneyPrinterTurbo` / `printfilm` / `OpenChatCut`。让成本不到视频 1/20 的「AI 静图 + 缓慢推拉摇移（FFmpeg `zoompan` / 关键帧缩放位移）+ 配音」小说推文与科普赛道在弗淼内开箱丝滑。
- **`#131` (`F131`) 浏览器端轻量多轨时间线精剪器（裁剪/拆分/波纹/吸附/多轨）**：对标 `OpenChatCut` / `Maestro` / `BigBanana`。在剪映/FCPXML 导出稳固之后，再于 `Composition.tsx` 之上演进轻量帧级多轨精剪器（V1/V2 视频轨、A1 对白轨、A2 音效轨、A3 BGM 轨、T1 字幕轨），支持非破坏性入出点裁剪、波纹删除与磁吸，改 0.5 秒剪点无需等后端重渲全片。
- **`#134` (`F134`) 单项目多画幅并行合成导出（16:9 / 9:16 / 1:1 一键多版交付）**：对标 `OpenMotion` / `MoneyPrinterTurbo`。同一分镜配置多画幅布局规则（智能裁切、高斯模糊背景留边或衔接 `F121` AI 扩图），一次点导出并行交付横竖双版。
- **`#139` (`F139`) HTML / CSS / GSAP 声明式视频合成与动效渲染引擎（免构建步）**：源码级剖析见[专题 G §2](../tech-deep-dives/G-declarative-video-rendering-and-timeline.md)（`Hyperframes` + `OpenMotion`）。以 `CompositionPlugin` v2 插件引入 `window.__hf` 可寻址 `FrameAdapter`、编译期 Loopback 本地化防 SSRF 与 `executeIsolated()` 环境变量白名单 + 进程组查杀，实现免构建步骤的高级动效渲染。
- **`#144` (`F144`) 30+ 影视转场库、WebGL 视觉特效与实时 LUT 电影调色对比**：对标 `OpenChatCut` / `MoneyPrinterPlus` / `HyperFrames`。合成管线集成 FFmpeg `xfade` 30+ 转场与 `.cube` 3D LUT 电影调色（`lut3d`），前端 WebGL 实时拖拽分屏预览，一键消除混用不同视频模型导致的色调割裂。
- **`#160` (`F160`) 文字稿驱动剪辑（Transcript-Driven Editing：删词即剪片 + 去停顿）**：对标 `OpenChatCut` / `HyperFrames`。消费 `F074` 词级时间戳，在文稿栏划掉口误句或点击「一键压缩 >0.6s 气口静音」，底层自动更新 `keptSegments` 切点数组（无缝兼容 `F021` FCPXML 拆分导出）。

---

### 4. P3 长期护城河（5 项）

- **`#166` (`F166`) 安全沙箱 Motion Graphics（MG）动效模板系统**：依托 `F139` 声明式渲染，将片头、章节标题卡、商品卖点弹条、动态数据卡片封装为参数化模板插件包，受隔离沙箱约束安全运行。
- **`#179` (`F179`) 浏览器端视觉几何智能（人像分割 + 人脸安全区防字幕遮脸/智能跟人）**：源码级剖析见[专题 G §4](../tech-deep-dives/G-declarative-video-rendering-and-timeline.md)（`OpenChatCut/src/geometry/visual-geometry.ts`）。前端按需运行 MediaPipe 算出 `CAPTION_BAND` 避让安全区与 `personFromSubject`（左/中/右站位），缓存至单例 IndexedDB，自动防字幕盖嘴并让横转竖自动居中跟踪主体。
- **`#180` (`F180`) 色度键抠像（Chroma Key）与透明通道 ProRes 4444 MOV 导出**：对标 `OpenChatCut` / `Maestro`。支持绿幕/蓝幕溢色抑制抠像与 `prores_ks -profile:v 4444 -pix_fmt yuva444p10le` 透明母版输出，满足专业广告合成师叠层需求。
- **`#181` (`F181`) 「词级锚定」声明式视频编排（改文案/多语翻译时间轴自动重排）**：源码级剖析见[专题 G §3.1](../tech-deep-dives/G-declarative-video-rendering-and-timeline.md)（`Hypit` SVML `||` / `@{anchor!}` / `<展示|朗读>`）。将切镜、贴图与音效绑定到词级语义锚点而非死板秒数，换配音或译成 10 国语言后重跑词级对齐自动重排全片。
- **`#189` (`F189`) 多机位播客/访谈自动切说话人镜头与长片自动高光切片（Auto Clips）**：对标 `HyperFrames` / `OpenCreator` / `Open-Generative-AI`。基于多轨说话人能量检测自动切特写机位，结合 VLM 与字幕语义把 1 小时访谈/发布会自动切成 10 条 30–60 秒高光短视频。
