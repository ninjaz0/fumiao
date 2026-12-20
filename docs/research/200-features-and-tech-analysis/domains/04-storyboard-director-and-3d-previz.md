# 领域 04 · 导演分镜、网格选镜与 3D 预演（20 项深度剖析）

> **领域定位**：导演分镜是“剧本文字”翻译为“可控视听语言”的关键枢纽。本领域在弗淼现有 `ShotList.tsx`、`AiStoryboard.tsx` 与 `VideoVersions.tsx` 基础上，构筑**「Precheck 成本闸门 → 双分镜模式 + 宫格低成本抽卡 → 尾帧自动连贯 → VLM 挑帧 & 防 PPT 门禁 → 3D 白模/3DGS 空间锁定」**的五级工业导演工作台。
>
> **梯队分布**：`P0` 5 项 · `P1` 5 项 · `P2` 4 项 · `P3` 6 项（共 20 项，均分 **81.1**）
>
> **关联技术专题**：[专题 B · 浏览器 3D 预演与 3DGS 导演片场（源码级）](../tech-deep-dives/B-3d-previz-and-director-world.md) · [专题 F · 宫格裁切、N×N 拼接与 VLM 挑帧（源码级）](../tech-deep-dives/F-character-consistency-and-video-continuity.md) · [专题 C · 防 PPT 评分门禁](../tech-deep-dives/C-agent-mcp-proposals-and-skills.md) · [专题 H · 同源估价与防竞态报价](../tech-deep-dives/H-durable-workflows-billing-and-guardrails.md)

---

## 一、本领域 20 项功能总览排序表

| 全榜排名 | 编号 | 梯队 | 总分 | V / U / F / E | 功能名称 | 弗淼接入方式 | 核心对标平台 |
| :---: | :---: | :---: | :---: | :---: | :--- | :--- | :--- |
| `#010` | `F010` | P0 | **91.7** | 9.1 / 8.8 / 9.6 / 9.2 | 批量生成前强制「Precheck 预检与积分确认弹窗」 | 画布前端+estimate API | Jellyfish, huobao-drama, ArcReel |
| `#016` | `F016` | P0 | **90.8** | 9.2 / 9.0 / 9.4 / 8.6 | 双分镜链路并行（经典首尾帧连贯 + 全能 `@图N` 多参考） | 画布前端+分镜模型 | LocalMiniDrama, VideoClaw, ArcReel |
| `#019` | `F019` | P0 | **90.2** | 9.3 / 9.0 / 9.2 / 8.4 | 九宫格/四宫格低成本构图预览与单格裁切作为首帧 | 画布前端+Prompt模板 | BigBanana, LocalMiniDrama, moyin-creator |
| `#028` | `F028` | P0 | **89.5** | 9.0 / 8.8 / 9.4 / 8.5 | 跨镜头自动尾帧继承与重叠帧去重连续衔接 | Worker+videoFrame增强 | 影策, VideoClaw, WanGP |
| `#030` | `F030` | P0 | **89.2** | 8.8 / 8.5 / 9.4 / 9.0 | 结构化导演分镜参数面板（景别/机位/运镜/灯光/景深/情绪） | 画布前端+Shot模型 | LocalMiniDrama, moyin-creator, 影策 |
| `#042` | `F042` | P1 | **87.8** | 8.8 / 8.5 / 9.2 / 8.6 | 单镜头独立绑定生成模式与模型（首帧/首尾帧/参考图混排） | 画布前端+ShotList | VideoClaw, waoowaoo |
| `#050` | `F050` | P1 | **87.3** | 8.7 / 8.4 / 9.2 / 8.6 | 多候选审片联系表（Contact Sheet：输入/成本/多Take并排比选） | 前端视图+VideoVersions升级 | OpenMontage, Jellyfish, WanGP |
| `#052` | `F052` | P1 | **87.2** | 8.6 / 8.3 / 9.2 / 8.8 | 33+ 影视运镜预设广场与动态示意（推拉摇移/环绕/希区柯克） | 前端组件+插件包 | AID Studio, Freefield, OpenChatCut |
| `#067` | `F067` | P1 | **86.3** | 8.8 / 8.4 / 9.0 / 8.2 | 480p 低成本快速草稿试拍全片 → 定稿一键无损升频终版 | 画布工作流+模型档位 | WanGP (Showrunner) |
| `#091` | `F091` | P1 | **84.3** | 8.1 / 7.6 / 9.2 / 9.0 | 专业制片分镜通告单导出（HTML / PDF / CSV 含缩略图与台词） | 导出器插件 | LocalMiniDrama, moyin-creator |
| `#114` | `F114` | P2 | **82.2** | 8.6 / 8.0 / 8.5 / 7.6 | VLM 视觉大模型自动多候选挑帧（Generate-and-Select） | Worker+VLM裁判 | ViMax |
| `#126` | `F126` | P2 | **81.5** | 8.3 / 7.8 / 8.6 / 7.8 | N×N 首帧网格拼接与多镜头合并连贯叙事生成 | Worker图像拼接+Prompt | moyin-creator |
| `#140` | `F140` | P2 | **80.4** | 8.0 / 7.4 / 8.6 / 8.2 | 6 维度「防 PPT 评分门禁（Slideshow Risk Scoring）」 | 后端校验器 | OpenMontage |
| `#149` | `F149` | P2 | **79.3** | 8.3 / 7.8 / 8.2 / 7.2 | 逐帧拉片分析工作台（自动切镜、景别运镜识别与提示词反推） | Worker+VLM+插件页 | Toonflow-app, DramaClaw, rea-video |
| `#171` | `F171` | P3 | **76.8** | 8.3 / 7.8 / 8.0 / 6.2 | 2:1 全景图（360° Panorama）生成/导入与环境漫游取景 | 前端球面视图+生图插件 | tigerowo, DramaClaw |
| `#188` | `F188` | P3 | **71.4** | 8.6 / 8.2 / 7.0 / 3.8 | 浏览器轻量 3D 白模预演台节点（搭景、人偶走位与布光） | 前端Three.js+画布节点 | DramaClaw, Toonflow-app, 影策, AID Studio |
| `#190` | `F190` | P3 | **71.1** | 8.2 / 7.6 / 7.4 / 4.5 | 3D 场景一键输出白模视频、深度图（Depth）与法线图 | Three.js Shader+画布输出 | 影策, DramaClaw, Freefield |
| `#196` | `F196` | P3 | **66.5** | 8.0 / 7.4 / 6.8 / 3.5 | 3D 预演多机位监视器与数字键实切录制回传画布 | 前端Three.js+MediaRecorder | DramaClaw, AID Studio |
| `#198` | `F198` | P3 | **64.7** | 8.0 / 7.2 / 6.5 / 3.2 | Director World：单图生成 3D 高斯泼溅（3DGS）可漫游片场 | GPU节点池+WebGL Splat | DramaClaw, WanGP (TripoSplat) |
| `#199` | `F199` | P3 | **63.5** | 7.6 / 6.8 / 6.6 / 3.6 | 3D 预演自然语言 Agent 指挥（标A/B点一句话生成运镜关键帧） | Agent+3D引擎桥接 | 影策 |

---

## 二、逐项深度功能与技术实现剖析

### 1. P0 必做底座（5 项）

#### `#010` (`F010`) 批量生成前强制「Precheck 预检与积分确认弹窗」
- **痛点与价值**：整集 30 个高清视频批量一键提交可能瞬间消耗数百元上游费用；若其中 3 个镜头缺少参考图或超出模型时长上限，盲跑会导致整批残缺返工。
- **竞品实现机制**：`Jellyfish`、`huobao-drama` 与 `ArcReel`（见[专题 H §3.1](../tech-deep-dives/H-durable-workflows-billing-and-guardrails.md)）在所有批量派发前先跑一次无副作用的 Precheck：校验每个镜头参数合法性、缺失素材与模型配额，并复用与最终结算完全同源的计价内核汇总预计冻结积分。
- **弗淼落地方案**：新增 `POST /api/canvases/:id/batch-precheck`，直接调用 `StudioCatalog.quote(..., priceRevision)`（携带当前 `priceRevision` 防提交期价格漂移）+ `ArcReel` 式 Singleflight 合流；前端展示逐镜健康绿/黄/红灯与总计冻结积分，必须二次点击确认才下发队列。

#### `#016` (`F016`) 双分镜链路并行（经典首尾帧连贯 + 全能 `@图N` 多参考）
- **痛点与价值**：2026 年主流视频模型分裂为两大范式——传统 I2V/FLF2V（严格靠首帧/首尾帧锁构图）与原生多模态模型（Seedance 2.0/2.5、H3、Kling Omni，靠多图+音频+动作视频 `@图N` 驱动）。分镜系统若只适配一种范式会瞬间落后。
- **竞品实现机制**：`LocalMiniDrama`、`VideoClaw`、`ArcReel` 在单个分镜实体内同时兼容两套模式：`classic_flf`（显式首帧/尾帧槽位）与 `omni_reference`（动态参考槽队列 + `@资产` 提示词编译）。
- **弗淼落地方案**：在 `ShotList.tsx` 与分镜 Schema 增加 `generationMode: 'first_frame' | 'first_last_frame' | 'omni_ref'`，动态切换卡片上的槽位展示并与 `F011` `@` 自动补全深度联动。

#### `#019` (`F019`) 九宫格/四宫格低成本构图预览与单格裁切作为首帧
- **痛点与价值**：传统分镜“一镜抽一次图、不满意再抽 3 次”，30 个镜头光生图就要抽 100 次且风格难统一。九宫格/四宫格一次出图同时探索 9 种机位/分镜构图，且同一张生图天然共享完全一致的光影、画风与人物脸型，直接把抽卡成本压低 **70%+**。
- **竞品实现机制**：源码级剖析见[专题 F §3](../tech-deep-dives/F-character-consistency-and-video-continuity.md)（`moyin-creator/src/lib/storyboard/grid-calculator.ts`）：按 `aspectRatio` 与 `count` 精确计算网格行列、高分辨像素与安全留白边距，出图后前端交互式点选满意格子精准裁切（可选附带一次轻超分修复细节）直接注入分镜首帧槽。
- **弗淼落地方案**：在画布新增「分镜宫格生成」快捷模式，复用 `grid-calculator` 布局数学 + Canvas 裁切上传私有存储，一键将选中的单格或全部 4/9 格展开为下游连续分镜节点。

#### `#028` (`F028`) 跨镜头自动尾帧继承与重叠帧去重连续衔接
- **痛点与价值**：弗淼现有 `apps/web/canvas-editor/videoFrame.ts` 已支持手动抽取视频末帧，但批量连跑 15 个连贯镜头时，每次手动等前镜跑完→抽末帧→拖给下一镜极其痛苦；且首尾硬拼接在接缝处会有 1–2 帧重复静止顿挫。
- **竞品实现机制**：源码级参考 `LocalMiniDrama/backend-node/src/routes/storyboards_tail_link.js`、`影策`、`VideoClaw`、`WanGP`（见[专题 E](../tech-deep-dives/E-canvas-performance-and-dual-track-sync.md)与[专题 D](../tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md)）：支持把分镜设为串行依赖链（Shot N 依赖 Shot N-1 落盘后自动抽清晰末帧注入首帧），在总合成导出时对继承衔接的相邻片段自动裁掉 1–2 帧重复首帧实现丝滑一镜到底感。
- **弗淼落地方案**：在 Worker 批量编排器中增加 `chainMode: 'parallel' | 'tail_frame_chain'`；串行链前镜落盘后自动 FFmpeg 抽取最后清晰关键帧写入 `shot[n].firstFrameMediaId` 并触发下一镜入队；合成器读取 `tailInherited: true` 标记执行重叠帧微裁。

#### `#030` (`F030`) 结构化导演分镜参数面板（景别/机位/运镜/灯光/景深/情绪）
- **痛点与价值**：普通创作者面对空白 Prompt 框只会写“主角在街上走”，生成的全是呆板居中中景。
- **竞品实现机制**：`LocalMiniDrama`、`moyin-creator`、`影策` 把影视语法结构化为 6 维枚举字段（景别 EWS/MS/ECU、机位仰拍/俯拍/过肩、运镜推拉摇移、布光伦勃朗/逆光轮廓、景深 f/1.4、情绪氛围），提交时由适配器编译为目标视频模型最擅长的自然语言语法。
- **弗淼落地方案**：扩展分镜数据结构增加 `cinematography` JSON 对象，在 `ShotList.tsx` 右侧抽屉提供可视化标签点选器，并实时预览编译后的最终 Prompt。

---

### 2. P1 高优迭代（5 项）

- **`#042` (`F042`) 单镜头独立绑定生成模式与模型（首帧/首尾帧/参考图混排）**：对标 `VideoClaw` / `waoowaoo`。同集内空镜大远景绑定低价 T2V、主角特写绑定 Seedance/H3 多参考、丝滑过渡绑定 FLF2V 首尾帧，实现质量与积分的最优帕累托组合。
- **`#050` (`F050`) 多候选审片联系表（Contact Sheet：输入/成本/多 Take 并排比选）**：对标 `OpenMontage` / `Jellyfish` / `WanGP`。升级弗淼 `VideoVersions.tsx` 为网格联系表模式，同屏并排同步播放 2–6 个 Take，清晰标注各 Take 的 Prompt Diff、种子、模型、耗时与积分花费，一键定稿。
- **`#052` (`F052`) 33+ 影视运镜预设广场与动态示意（推拉摇移/环绕/希区柯克）**：对标 `AID Studio` / `Freefield`（见[专题 D §2.1](../tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md) `cinema-video/app.json` 33 种运镜有序多选 `max: 3`）。内置动图/SVG 示意卡片，点选即可按顺序拼接标准运镜提示词或自动挂载本地运镜 LoRA。
- **`#067` (`F067`) 480p 低成本快速草稿试拍全片 → 定稿一键无损升频终版**：对标 `WanGP (Showrunner)`。工作台提供全局「草稿模式 / 终版模式」切换：草稿期默认用低分辨率/低步数档位花不到 1/3 积分跑完全集核验节奏，定稿后一键用原种子重跑 1080p 或无缝衔接超分补帧插件（`F053`）。
- **`#091` (`F091`) 专业制片分镜通告单导出（HTML / PDF / CSV 含缩略图与台词）**：对标 `LocalMiniDrama` / `moyin-creator`。新增轻量导出器插件，服务端把分镜表渲染为带镜号、缩略图、景别运镜、台词与估算时长的精美可打印 HTML/PDF 与 CSV，方便广告公司发给甲方签字确认后再正式烧视频积分。

---

### 3. P2 差异化增强（4 项）

- **`#114` (`F114`) VLM 视觉大模型自动多候选挑帧（Generate-and-Select）**：源码级剖析见[专题 F §2](../tech-deep-dives/F-character-consistency-and-video-continuity.md)（`HKUDS/ViMax/agents/best_image_selector.py`）。并发生成 2–4 张候选图，将“剧本要求 + 角色定妆参考图 + 候选图”一起喂给 VLM 从人物一致性、构图贴合度与畸变缺陷三维度自动打分选出默认主图，同时保留全部落选候选供导演随时手切。
- **`#126` (`F126`) N×N 首帧网格拼接与多镜头合并连贯叙事生成**：源码级剖析见[专题 F §3](../tech-deep-dives/F-character-consistency-and-video-continuity.md)（`moyin-creator/grid-calculator.ts`）。针对 Seedance 2.0 / H3 等支持 10–15s 内自然切镜的新一代模型，后端将连续 2–4 个分镜首帧拼合成带编号标注的参考网格并编译分段时间戳提示词，一次生成完整连贯动作戏，成本骤降且转场丝滑。
- **`#140` (`F140`) 6 维度「防 PPT 评分门禁（Slideshow Risk Scoring）」**：源码级剖析见[专题 C §5.1](../tech-deep-dives/C-agent-mcp-proposals-and-skills.md)（`OpenMontage/lib/slideshow_risk.py`）。在合成前自动计算 6 维风险分（改进原版 50 字符前缀去重为语义相似度检测），风险分 `>= 4.0` 拦截并高亮提示需补充动态镜头意图。
- **`#149` (`F149`) 逐帧拉片分析工作台（自动切镜、景别运镜识别与提示词反推）**：对标 `Toonflow-app` / `DramaClaw` / `rea-video`。上传任意样片，Worker 执行 FFmpeg 场景切分 + 首/中/尾抽帧 + VLM 结构化识别景别、运镜、色彩与复刻提示词，以独立插件页展示并支持一键导入当前画布。

---

### 4. P3 长期护城河（6 项 — 空间一致性与 3D 预演体系）

这 6 项共同构成面向 2027 年专业影视级短剧的「三维空间片场」阶梯，**完整源码级架构剖析详见[专题 B](../tech-deep-dives/B-3d-previz-and-director-world.md)**：
- **`#171` (`F171`) 2:1 全景图（360° Panorama）生成/导入与环境漫游取景**：对标 `tigerowo` / `DramaClaw`。**性价比最高的三维入门砖**——文生或导入一张 2:1 等距柱状全景图，前端用极轻 Three.js 球面相机任意旋转航向角与焦距，5 秒截出同一房间 8 个视角零穿帮背景图，研发成本不到完整 3D 建模的 1/10。
- **`#188` (`F188`) 浏览器轻量 3D 白模预演台节点（搭景、人偶走位与布光）**：对标 `Toonflow-app (TrumanMap)` / `AID Studio` / `DramaClaw`。按 `Toonflow` 模式以懒加载 Three.js 画布节点落地，独立 `documents(kind='previz')` 表存储严禁撑爆主画布 JSON，复用 CC0 Quaternius 骨骼动画与 Holodeck 白模库。
- **`#190` (`F190`) 3D 场景一键输出白模视频、深度图（Depth）与法线图**：对标 `影策` / `DramaClaw` / `Freefield`。利用 Three.js 自定义 Depth/Normal Shader 通道导出标准几何控制图，直接连线下游 VACE / ControlNet / 多参考视频节点锁死空间透视。
- **`#196` (`F196`) 3D 预演多机位监视器与数字键实切录制回传画布**：对标 `DramaClaw` / `AID Studio`。多焦段虚拟摄像机 + `PrevizShot` 半开帧区间 `[startFrame, endFrameExclusive)` + 数字键实时导播切换录制，一键产出带切镜节奏的参考视频回画布。
- **`#198` (`F198`) Director World：单图生成 3D 高斯泼溅（3DGS）可漫游片场**：对标 `DramaClaw` / `WanGP (TripoSplat)`。通过弗淼 Pull GPU 节点池重建 `.sog` 高斯点云并**强制配对 `scene.collision.glb` 碰撞网格**，经现有私有存储 Range 接口流式加载进浏览器自由取景。
- **`#199` (`F199`) 3D 预演自然语言 Agent 指挥（标 A/B 点一句话生成运镜关键帧）**：对标 `AID Studio` / `影策`。采用[专题 B §3.2](../tech-deep-dives/B-3d-previz-and-director-world.md)的 `PrevizAnnotation` + `PrevizCandidate(PrevizCommand[])` 提案式工作流，地面标点说话即生成可预览、可审批的相机运镜与人偶走位关键帧。
