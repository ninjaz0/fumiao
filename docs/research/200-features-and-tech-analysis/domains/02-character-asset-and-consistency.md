# 领域 02 · 角色/场景资产库与跨镜头一致性（20 项深度剖析）

> **领域定位**：一致性是 AI 视频从“玩票抽卡”迈向“商业可交付成片”的**第一生死线**。本领域以弗淼现有 `AssetPacks.tsx` 与 `packages/platform/src/packs.ts` 为地基，构建「文本身份圣经 + 图像三视图/衣橱 + `@`自动挂载 + 免训练/LoRA 算力闭环」的四维锁脸与锁景体系。
>
> **梯队分布**：`P0` 4 项 · `P1` 7 项 · `P2` 6 项 · `P3` 3 项（共 20 项，均分 **83.7**，全榜平均分第 4 高）
>
> **关联技术专题**：[专题 F · 角色圣经、三视图、宫格与 VLM 挑帧（源码级）](../tech-deep-dives/F-character-consistency-and-video-continuity.md) · [专题 E · 本地像素级蒙版融合](../tech-deep-dives/E-canvas-performance-and-dual-track-sync.md)

---

## 一、本领域 20 项功能总览排序表

| 全榜排名 | 编号 | 梯队 | 总分 | V / U / F / E | 功能名称 | 弗淼接入方式 | 核心对标平台 |
| :---: | :---: | :---: | :---: | :---: | :--- | :--- | :--- |
| `#009` | `F009` | P0 | **91.7** | 9.6 / 9.4 / 9.2 / 8.2 | 角色标准三视图（正/侧/背）与定妆照一键自动生成 | 画布前端+AssetPacks增强 | Toonflow-app, 影策, LumenX, BigBanana |
| `#011` | `F011` | P0 | **91.6** | 9.3 / 9.1 / 9.5 / 8.6 | 提示词内 `@角色名`/`@场景名`/`@图N` 自动补全与参考图挂载 | 画布前端+H3Prompt增强 | huobao-drama, LocalMiniDrama, Toonflow-app, moyin-creator |
| `#022` | `F022` | P0 | **90.0** | 9.1 / 8.9 / 9.3 / 8.6 | 角色/场景/道具资产锁定态与跨集/跨画布全局继承 | 后端DB+AssetPacks | 影策, BigBanana, DramaClaw |
| `#032` | `F032` | P0 | **89.1** | 9.2 / 8.8 / 9.0 / 8.5 | 角色资产绑定固定TTS声线与参考克隆音频槽位 | 后端DB+AssetPacks+Narration | DramaClaw, 影策, WanGP |
| `#041` | `F041` | P1 | **87.9** | 8.6 / 8.4 / 9.4 / 8.8 | 私有媒体安全内联直传（无公网URL时自动Base64/预签名透传） | Platform媒体出站层 | waoowaoo, huobao-drama |
| `#049` | `F049` | P1 | **87.4** | 8.5 / 8.2 / 9.2 / 9.2 | 45+ 短剧/影视/电商画风预设墙与风格实时预览 | 前端配置+插件包 | DramaClaw, Pixelle-Video, Freefield |
| `#055` | `F055` | P1 | **87.1** | 8.5 / 8.2 / 9.4 / 8.8 | 资产库六维分类（人物/场景/道具/服装/风格/声线）与引用图谱 | 后端API+Library增强 | Jellyfish, DramaClaw, 影策 |
| `#056` | `F056` | P1 | **87.0** | 9.0 / 8.8 / 8.8 / 8.0 | 角色「衣橱系统」：单角色多服装/战损/年龄造型变体 | 后端DB+AssetPacks | BigBanana, DramaClaw |
| `#061` | `F061` | P1 | **86.8** | 8.7 / 8.4 / 9.0 / 8.6 | 「6层身份锚点+角色圣经」结构化提示词自动编译注入 | 后端Prompt编译器 | moyin-creator, BigBanana |
| `#072` | `F072` | P1 | **86.1** | 8.8 / 8.5 / 8.8 / 8.2 | 免训练1-3图人物一致性生成工作流（Soul ID / Character-3） | ComfyUI微应用/云插件 | Freefield, Open-Generative-AI, Jaaz |
| `#088` | `F088` | P1 | **84.7** | 8.9 / 8.6 / 8.5 / 7.6 | 上下文感知自动装配（镜头自动聚合场景+当前服装+道具参考） | 后端编译器+画布 | BigBanana, moyin-creator, VideoClaw |
| `#105` | `F105` | P2 | **82.7** | 8.4 / 8.0 / 8.6 / 8.0 | 场景多视角联合概念图生成（广角/中景/反打统一光影） | 工作流模板+画布节点 | moyin-creator, DramaClaw, LumenX |
| `#109` | `F109` | P2 | **82.4** | 8.4 / 8.0 / 8.5 / 8.0 | 从参考图一键提取全局「视觉风格DNA/调色参数」 | VLM插件+项目配置 | DramaClaw, Freefield (moodboard) |
| `#110` | `F110` | P2 | **82.4** | 8.2 / 7.8 / 8.6 / 8.4 | 品牌视觉规范 Brand Kit / Frame.md（Logo/色板/字体全局绑定） | 工作区设置+导出器 | HyperFrames, OpenMotion |
| `#118` | `F118` | P2 | **82.0** | 7.8 / 7.4 / 9.0 / 8.8 | 道具形体参考与关键物品三视图独立管理 | AssetPacks用途扩展 | ArcReel, BigBanana, Jellyfish |
| `#125` | `F125` | P2 | **81.7** | 8.2 / 7.8 / 8.5 / 8.2 | 整集/整剧资产缺失一键扫描与批量补齐生成 | 后端校验+批量提交 | BigBanana, printfilm |
| `#150` | `F150` | P2 | **79.2** | 8.3 / 7.6 / 8.2 / 7.4 | 无原生蒙版模型的「本地像素级蒙版融合」局部重绘 | 后端图像处理/image-import | BeefTV |
| `#183` | `F183` | P3 | **73.1** | 7.3 / 6.4 / 8.0 / 7.6 | 真人/宠物照片无缝植入故事客串工作流（AutoCameo） | 工作流模板+插件 | ViMax |
| `#185` | `F185` | P3 | **72.2** | 7.4 / 6.6 / 7.8 / 7.0 | 多LoRA堆叠与按步数/权重滑块精细控制面板 | GPU节点池+表单Schema | WanGP, Maestro, locally-uncensored |
| `#194` | `F194` | P3 | **69.6** | 8.0 / 7.2 / 7.2 / 4.8 | 算力池一键训练角色/风格专属LoRA（10-20图自动标注） | GPU节点池插件 | locally-uncensored, Freefield, lora-dataset-studio |

---

## 二、逐项深度功能与技术实现剖析

### 1. P0 必做底座（4 项）

#### `#009` (`F009`) 角色标准三视图（正/侧/背）与定妆照一键自动生成
- **业务价值**：单张正面头像喂给 I2V 模型，人物一转身或拍侧脸就会瞬间换脸换衣服。标准正/侧/背三视图（Turnaround Sheet）+ 表情定妆照是目前工业漫剧成本最低、收益最高的一致性基建。
- **竞品实现机制**：`Toonflow-app`、`影策`、`LumenX` 与 `BigBanana` 均内置「一键出三视图」快捷工作流：先出高辨识度正面定妆照，再以正面照为参考图套用专业三视图约束模板（纯白/纯灰无缝背景、正/侧/背全身等高对齐、无阴影遮挡）生成一张三视图或拆切为三张标准角度图归入角色卡片。
- **弗淼落地方案**：在 `apps/web/canvas-editor/AssetPacks.tsx` 的角色资产卡片上直接挂入「生成标准三视图」动作按钮，调用工作区当前默认参考生图模型（Seedream / Flux Kontext / GPT Image），出图后自动写入 `AssetPack` 的 `views: { front, side, back, sheet }` 槽位。

#### `#011` (`F011`) 提示词内 `@角色名`/`@场景名`/`@图N` 自动补全与参考图挂载
- **业务价值**：Seedance 2.0/2.5、Kling Omni、H3 等多模态视频模型全面迈入“自然语言 `@参考图` 指代编排”时代。手动先传图再数“图 1 是谁、图 2 是谁”极易出错。
- **竞品实现机制**：`huobao-drama`、`LocalMiniDrama`、`Toonflow-app` 与 `moyin-creator` 在所有分镜/节点输入框中内置 `@` 触发浮层：键入 `@` 检索当前项目/工作区角色、场景、道具卡，选中后插入带缩略图胶囊的语义 Token，并在提交模型 API 前确定性按序编译为 `@image1`/`@image2` 及对应参考图数组。
- **弗淼落地方案**：直接升级弗淼已有的 `H3Prompt` 编辑器组件为全局通用 `ReferencePromptInput`，支持按模型声明的参考槽上限（如 `<=9图/3视/3音`）实时校验计数，悬停胶囊预览资产大图与锁定位。

#### `#022` (`F022`) 角色/场景/道具资产锁定态与跨集/跨画布全局继承
- **业务价值**：多集制作或团队协作中，成员无意间重绘了主角定妆照会导致后续 20 集形象与前 10 集彻底撕裂。
- **竞品实现机制**：`影策`、`BigBanana`、`DramaClaw` 将资产明确分为“草稿态 / 已锁定态（Locked）”和“单集私有 / 项目全局作用域”；锁定后禁止误覆盖，只能显式解锁或派生新服装变体。
- **弗淼落地方案**：在 `packages/platform/src/packs.ts` 与资产表中增加 `scope: 'workspace' | 'series' | 'canvas'` 与 `locked: boolean`、`locked_by`、`locked_at`；配合 `F026` 项目树使整季下属所有单集画布自动继承同一份锁定资产包。

#### `#032` (`F032`) 角色资产绑定固定 TTS 声线与参考克隆音频槽位
- **业务价值**：视觉与听觉是一体两面。如果每次切换镜头都要重新给主角选配音音色，多角色短剧极易“张冠李戴”。
- **竞品实现机制**：`DramaClaw`、`影策`、`WanGP` 在角色实体元数据上直接挂靠 `voice_profile`（默认 TTS 插件、音色 ID、5–15s 克隆参考音频资产 ID、默认语速/情绪基调）。
- **弗淼落地方案**：扩展 `AssetPack` 角色元数据写入 `voiceProfile`，并打通 `apps/web/canvas-editor/Narration.tsx` 与领域 06 多角色对白引擎（`F027`），实现“分镜选定说话人 → 自动匹配固定声音”。

---

### 2. P1 高优迭代（7 项）

#### `#041` (`F041`) 私有媒体安全内联直传（无公网 URL 时自动 Base64 / 预签名透传）
- **机制与落地**：对标 `waoowaoo` / `huobao-drama`。大量团队将弗淼部署在内网 NAS 或无公网域名的局域网服务器上，调用外部云端参考生视频 API 时，云端根本无法回调内网 `/media/*` 地址导致 403/超时。应在 `@fumiao/platform` 插件出站 HTTP 代理层实现自动降级策略：有配置公网 S3 预签名时下发短时签名 URL；否则对小体积图片（受控体积上限，如 `<= 10 MiB`）自动流式转 `data:image/...;base64,...` 内联提交，对视频提示配置中转对象存储。

#### `#049` (`F049`) 45+ 短剧/影视/电商画风预设墙与风格实时预览
- **机制与落地**：对标 `DramaClaw` / `Pixelle-Video` / `Freefield`。沉淀 45+ 结构化风格预设包（国漫 3D、日系赛璐璐、韩漫厚涂、港风胶片、赛博霓虹、商业棚拍等），每张卡包含样图、正向风格后缀、负向防崩词、推荐模型参数，支持以 `.fmplugin.json` 资源包形式扩展，一键应用到整部项目或单个节点。

#### `#055` (`F055`) 资产库六维分类（人物/场景/道具/服装/风格/声线）与引用图谱
- **机制与落地**：对标 `Jellyfish` / `DramaClaw` / `影策`。在弗淼现有 5 类 `AssetPack` 基础上补齐六维分类（增补独立「服装」与「声线」维度），并在后端构建 `asset_usage` 倒排索引视图，在资产详情页直观列出“正被哪 3 个剧集、14 个镜头引用”，强化防误删保护并支持一键定位引用处。

#### `#056` (`F056`) 角色「衣橱系统」：单角色多服装/战损/年龄造型变体
- **机制与落地**：对标 `BigBanana` / `DramaClaw`（详见[专题 F](../tech-deep-dives/F-character-consistency-and-video-continuity.md)）。在角色主表下新增 `character_variants(parent_pack_id, variant_tag, media_ids, prompt_delta)`；生成新造型时强制以主角 `Base Look`（锁脸三视图）作为强身份参考做图生图换装，彻底杜绝“换一件衣服就换一张脸”。

#### `#061` (`F061`) 「6 层身份锚点 + 角色圣经」结构化提示词自动编译注入
- **机制与落地**：源码级对标 `moyin-creator/src/packages/ai-core/services/character-bible.ts`（详见[专题 F §1](../tech-deep-dives/F-character-consistency-and-video-continuity.md)）。用 6 层结构化字段（核心身份 / 面部特征 / 发型发色 / 体型姿态 / 服装配饰 / 气质锚点）+ 显式防漂移负向约束（如严禁擅自更改发色瞳色）维护角色档案，在提交下游生图/生视频前由确定性 Prompt 编译器自动注入，与视觉参考图形成“文本 + 图像”双保险。

#### `#072` (`F072`) 免训练 1–3 图人物一致性生成工作流（Soul ID / Character-3）
- **机制与落地**：对标 `Freefield` / `Open-Generative-AI` / `Jaaz`。通过 ComfyUI 微应用（FLUX 3 Klein / Kontext / InstantID / PuLID）或云端多参考模型（Seedream 5.0）封装零训练锁脸工作流：用户只需丢入 1–3 张日常照，10–20 秒即可生成任意新场景、新姿势下五官高度一致的角色分镜，省去半小时 LoRA 训练成本。

#### `#088` (`F088`) 上下文感知自动装配（镜头自动聚合场景 + 当前服装 + 道具参考）
- **机制与落地**：源码级对标 `HKUDS/ViMax` `reference_image_selector.py` 与 `BigBanana`（详见[专题 F §2](../tech-deep-dives/F-character-consistency-and-video-continuity.md)）。根据分镜元信息（出场角色列表 + 当前所穿服装变体 + 所在场景 + 提及道具），后端编译器自动按优先级收集参考图，超出目标模型参考槽上限时按「主角 > 场景 > 道具」截断或调用 VLM 择优，把人工逐镜拖图变为全自动。

---

### 3. P2 差异化增强（6 项）

- **`#105` (`F105`) 场景多视角联合概念图生成（广角/中景/反打统一光影）**：对标 `moyin-creator` / `DramaClaw` / `LumenX`。输入一张主场景定调图，批量派生正打、反打、特写与俯拍 4 视角概念图归入同一场景 `AssetPack`，消除对话镜头正反打切换时背景家具瞬移。
- **`#109` (`F109`) 从参考图一键提取全局「视觉风格 DNA / 调色参数」**：对标 `DramaClaw` / `Freefield (moodboard)`。上传 1–3 张电影剧照或插画，VLM 结构化提取色板 Hex、布光方向、胶片颗粒、镜面质感与风格提示词存入风格 `AssetPack` 全局生效。
- **`#110` (`F110`) 品牌视觉规范 Brand Kit / `Frame.md`（Logo/色板/字体全局绑定）**：对标 `HyperFrames` / `OpenMotion`。工作区级 `Brand Kit` 持久化品牌 Logo（透明 PNG/SVG）、主副色变量、受控内容寻址字体栈（对齐[专题 G](../tech-deep-dives/G-declarative-video-rendering-and-timeline.md) `FontStackRef`）与安全留白规范，供 Agent 编排与声明式片头片尾模板自动读取。
- **`#118` (`F118`) 道具形体参考与关键物品三视图独立管理**：对标 `ArcReel` / `BigBanana` / `Jellyfish`。为 `AssetPack` 补全 `prop` 专用形体说明与尺寸参照字段，确保武侠神兵、悬疑信物与电商主推商品在跨镜头流转中零变形。
- **`#125` (`F125`) 整集/整剧资产缺失一键扫描与批量补齐生成**：对标 `BigBanana` / `printfilm`。开拍分镜前一键扫描剧本所有实体引用，高亮列出未出图的角色/场景/道具清单，弹出总积分预估后一键并发补齐。
- **`#150` (`F150`) 无原生蒙版模型的「本地像素级蒙版融合」局部重绘**：源码级对标 `BeefTV/backend/internal/generation/image_local_mask.go`（详见[专题 E §2](../tech-deep-dives/E-canvas-performance-and-dual-track-sync.md)）。用 16-bit 定点 Alpha 半透明红膜标记 + Catmull-Rom 缩放回贴，让不支持原生 `mask` 参数的顶尖参考编辑模型也能实现未选区 100% 零畸变局部重绘，成品直写私有对象存储。

---

### 4. P3 长期护城河（3 项）

- **`#183` (`F183`) 真人/宠物照片无缝植入故事客串工作流（AutoCameo）**：对标 `ViMax`。面向 C 端营销与趣味故事，上传真人或宠物照自动走 `F009` + `F072` 生成多角度客串卡并一键替换模板主角。
- **`#185` (`F185`) 多 LoRA 堆叠与按步数/权重滑块精细控制面板**：对标 `WanGP` / `Maestro` / `locally-uncensored`。在 GPU 节点池表单 Schema 支持多条目 LoRA 堆叠（权重滑块、高低噪双阶段乘数、自动拉取 CivitAI 触发词）。
- **`#194` (`F194`) 算力池一键训练角色/风格专属 LoRA（10–20 图自动标注）**：对标 `locally-uncensored` / `Freefield`。封装 `ai-toolkit` / ComfyUI `TrainLoraNode` 至弗淼 Pull GPU 节点池，10–20 张图自动走 VLM 字幕标注并异步训练，权重产物按工作区严格隔离入库。

---

## 三、四维一致性架构协同图

```mermaid
flowchart TB
  TXT["文本锚定层<br/>F061 6层角色圣经 + F104 世界观"] --> COMP["上下文自动装配编译器 (F088)<br/>+ @角色名/@场景名 胶囊挂载 (F011)"]
  IMG["图像资产层<br/>F009 三视图 + F056 衣橱变体<br/>F022 锁定跨集继承 + F105 多视角场景"] --> COMP
  AUD["听觉身份层<br/>F032 角色绑定固定声线/克隆WAV"] --> COMP
  COMP --> OUT["安全媒体出站 (F041 Base64/预签名)<br/>→ 云端多参考模型 / 本地免训练(F072) / 专属LoRA(F194)"]
```
