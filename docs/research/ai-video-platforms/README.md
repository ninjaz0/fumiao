# GitHub 高 Star 同类型开源 AI 视频生成平台深度调研报告

> **调研对象**：GitHub 上与**弗淼（Fumiao）**同类型（应用层 / 平台层 / 创作工作台层）的高 Star 及高相关性开源 AI 视频生成平台。
> **采集基准日**：**2026-11-24**（全部 Star / Fork / 活跃时间 / 开源协议 / 核心功能均经 GitHub API 实时采集与仓库 LICENSE、目录结构、README 一手核验）。
> **调研规模**：广度检索 328 个 GitHub 仓库（清洗去噪后留存 **274** 个 AI 视频/画布/创作相关候选）→ 按同类型相关性与星标影响力精选 **5 大核心赛道、47 个代表平台**完成全量拆解与 18 项能力横向对标。

---

## 📂 调研文档目录导航

| 文件 | 内容说明 | 推荐阅读对象 |
| --- | --- | --- |
| [`00-fumiao-baseline.md`](00-fumiao-baseline.md) | **弗淼自身能力基线画像**：基于源码建立 6 大能力支柱与 18 项统一评估打标，界定调研边界 | 全员（统一坐标） |
| [`01-short-drama-and-film-studios.md`](01-short-drama-and-film-studios.md) | **赛道一 · 全流程 AI 短剧 / 漫剧 / 影视分镜制片平台**（16 个，含 OpenMontage / Toonflow / huobao / waoowaoo / ViMax / DramaClaw / ArcReel / printfilm / 融光 / AID Studio / LumenX 等） | 产品经理、核心研发 |
| [`02-infinite-canvas-and-node-studios.md`](02-infinite-canvas-and-node-studios.md) | **赛道二 · 无限画布与节点工作流多模态平台**（10 个，含 ComfyUI / InvokeAI / infinite-canvas 谱系 / Jaaz / BeefTV / 影策 / AICON / ComfyUI 平台层） | 画布前端、插件架构师 |
| [`03-automated-short-video-engines.md`](03-automated-short-video-engines.md) | **赛道三 · 一键自动化短视频 / 解说 / 批量生产引擎**（7 个，含 MoneyPrinterTurbo / hypit / Pixelle-Video / NarratoAI / ShortGPT / MoneyPrinterPlus / story-flicks） | 产品经理、增长/自动化研发 |
| [`04-multi-model-and-local-gpu-studios.md`](04-multi-model-and-local-gpu-studios.md) | **赛道四 · 多模型聚合与本地算力自部署工作台**（7 个，含 Open-Generative-AI / FramePack / WanGP / SwarmUI / locally-uncensored / Freefield / Maestro） | GPU 节点池、推理后端研发 |
| [`05-ai-video-editors-and-post-production.md`](05-ai-video-editors-and-post-production.md) | **赛道五 · 开源 AI 视频编辑器、时间线与成片后期平台**（7 个，含 OpenCut / HyperFrames / Remotion / OpenMotion / OpenCreator / OpenChatCut / Clapper） | 后期合成、Web 编辑研发 |
| [`06-feature-comparison-matrix.md`](06-feature-comparison-matrix.md) | **跨赛道 48 平台 × 18 维度横向对比矩阵** + 量化统计 + 开源协议红绿灯合规表 + 生态边界说明 | 决策层、技术架构师 |
| [`07-gap-analysis-and-roadmap-for-fumiao.md`](07-gap-analysis-and-roadmap-for-fumiao.md) | **弗淼深度对标分析、五大稀缺护城河、八大能力缺口与 P0 / P1 / P2 落地路线图** | 负责人、全体产研 |
| [`data/platforms_summary.csv`](data/platforms_summary.csv) | **47 个平台结构化汇总表（CSV）**：含 Star/Fork/语言/核验协议/赛道/18 项打标，可直接导入 Excel 或飞书多维表格 | 数据分析、汇报 |
| [`data/platforms_metadata.json`](data/platforms_metadata.json) | 47 个深度调研平台的 GitHub 实时原始元数据与精确核验协议（JSON） | 工程溯源 |
| [`data/discovered_repos.json`](data/discovered_repos.json) | 清洗去噪后的 274 个 AI 视频/创作候选 GitHub 仓库清单（含是否入选深度调研标记） | 溯源复查 |

---

## 🏆 1. 全球高 Star 开源 AI 视频平台 Top 20 总榜（2026-11-24 实时）

| 排名 | 项目仓库 | 所属赛道 | Stars | 语言 | 核验协议 | 核心产品形态与一句话特色 |
| :-: | --- | --- | --: | --- | --- | --- |
| 1 | [`Comfy-Org/ComfyUI`](https://github.com/Comfy-Org/ComfyUI) | T2 节点引擎 | **148,357** | Python | 🟡 GPL-3.0 | 多模态节点图推理引擎事实标准（4GB 权重流式、App Mode、Comfy Agent/MCP、32-bit EXR） |
| 2 | [`harry0703/MoneyPrinterTurbo`](https://github.com/harry0703/MoneyPrinterTurbo) | T3 自动短视频 | **145,313** | Python | 🟢 MIT | 一键高清短视频引擎，已演进为多通道 AI 生视频 + 语音克隆 + AI 配乐 + 社媒直发 + Skill |
| 3 | [`OpenCut-app/OpenCut`](https://github.com/OpenCut-app/OpenCut) | T5 视频编辑 | **99,278** | TypeScript | 🟢 MIT | 现象级开源 CapCut 替代品（正以 Rust 内核重写 Web/Desktop/Mobile 三端，规划 Plugin+MCP） |
| 4 | [`heygen-com/hyperframes`](https://github.com/heygen-com/hyperframes) | T5 视频编辑 | **89,152** | TypeScript | 🟢 Apache-2.0 | HeyGen 开源纯 HTML 视频渲染框架与 Studio（无构建步 + `Frame.md` + 450+ Catalog + 9 Skills） |
| 5 | [`OpenMontageInc/OpenMontage`](https://github.com/OpenMontageInc/OpenMontage) | T1 影视制片 | **82,873** | Python | 🟡 AGPL-3.0 | 全球最高 Star Agent-First 制片系统（11+ 管线、100+ 工具、700+ Skill、防 PPT 门禁、预算三段控） |
| 6 | [`remotion-dev/remotion`](https://github.com/remotion-dev/remotion) | T5 渲染底座 | **75,281** | TypeScript | 🟠 Remotion | “视频即 React 代码”事实标准与百万级 Lambda/SSR 批渲染引擎 + Editor Starter |
| 7 | [`Anil-matcha/Open-Generative-AI`](https://github.com/Anil-matcha/Open-Generative-AI) | T4 多模型台 | **36,035** | JavaScript | 🟢 MIT | 无审查自托管 Runway/Kling 替代：15 垂直 Studio + 420+ 云端聚合模型 + 桌面本地双引擎 |
| 8 | [`hypit-ai/hypit`](https://github.com/hypit-ai/hypit) | T3 自动短视频 | **31,281** | TypeScript | 🟠 Mod-Apache | Coding Agent 爆款视频全链路复刻系统（词级锚定 SVML + 64 无头 Chromium 并发 + 百变体） |
| 9 | [`ATH-MaaS/Pixelle-Video`](https://github.com/ATH-MaaS/Pixelle-Video) | T3 自动短视频 | **30,467** | Python | 🟢 Apache-2.0 | 阿里国际开源全自动短视频引擎：HTML 模板排版 + ComfyUI/RunningHub/直连 API 三轨合一 |
| 10 | [`invoke-ai/InvokeAI`](https://github.com/invoke-ai/InvokeAI) | T2 节点画布 | **29,151** | TypeScript | 🟢 Apache-2.0 | 商业友好专业 Unified Canvas + 节点工作流引擎（强图像精修与 SAM2 选区，视频轻挂接） |
| 11 | [`HBAI-Ltd/Toonflow-app`](https://github.com/HBAI-Ltd/Toonflow-app) | T1 短剧制片 | **22,669** | TypeScript | 🟢 MIT | 商业爆款验证的开源短剧工厂：无限画布 + TrumanMap 3D 白模预演 + 角色三视图 + 插件市场 |
| 12 | [`chatfire-AI/huobao-drama`](https://github.com/chatfire-AI/huobao-drama) | T1 短剧制片 | **17,895** | TypeScript | 🟠 CC-BY-NC-SA | 零运维 SQLite + Electron 线性短剧平台（4 Mastra Agents + 在线改 `SKILL.md`，非商用） |
| 13 | [`lllyasviel/FramePack`](https://github.com/lllyasviel/FramePack) | T4 本地GPU | **17,386** | Python | 🟢 Apache-2.0 | NeurIPS 2025 帧上下文打包抗漂移：6GB 消费级显卡渐进生成 13B 级 60 秒长视频 |
| 14 | [`nexu-io/openmotion`](https://github.com/nexu-io/openmotion) | T5 视频编辑 | **15,838** | TypeScript | 🟢 Apache-2.0 | 开源 Claude Motion 替代：基于 HyperFrames + `Motion.md` + 300+ 复刻模板 + 22 宿主 BYOA |
| 15 | [`waooAI/waoowaoo`](https://github.com/waooAI/waoowaoo) | T1 影视画布 | **14,975** | TypeScript | 🟠 Elastic-2.0 | Temporal 持久化工作流 + MinIO + Caddy HTTP/2 底座的对话式画布工作台 Preview |
| 16 | [`krillinai/OpenCreator`](https://github.com/krillinai/OpenCreator) | T5 创作后期 | **14,517** | TypeScript | 🟢 Apache-2.0 | 原 KrillinAI：Codex-Native 本地多模态创作台（123 语种翻译配音 + 10 大工作区 + 定时调度） |
| 17 | [`HKUDS/ViMax`](https://github.com/HKUDS/ViMax) | T1 影视制片 | **13,011** | Python | 🟢 MIT | 港大开源 Multi-Agent 长视频导演框架（Idea/Script/Novel2Video + AutoCameo + VLM 挑帧） |
| 18 | [`deepbeepmeep/WanGP`](https://github.com/deepbeepmeep/WanGP) | T4 本地GPU | **12,205** | Python | 🟠 WanGP-2.0 | “GPU Poor”终极本地超级应用：5.9GB 跑 1080p 15s H3 + Showrunner 10 分钟制片厂 + 交互世界 |
| 19 | [`linyqh/NarratoAI`](https://github.com/linyqh/NarratoAI) | T3 解说粗剪 | **11,916** | Python | 🟢 MIT | AI 影视/短剧/纪录片长片理解解说与粗剪工具（IndexTTS MLX 克隆 + **导出剪映草稿**） |
| 20 | [`basketikun/infinite-canvas`](https://github.com/basketikun/infinite-canvas) | T2 无限画布 | **10,624** | TypeScript | 🟢 MIT | 中文无限画布“母体”：纯前端 BYOK 无限画布 + URL 远程动态节点插件 + 本地 MCP Agent |

> **除 Top 20 之外与弗淼高度对标的核心黑马（必看）**：
> - [`dramaclaw/dramaclaw`](https://github.com/dramaclaw/dramaclaw)（7,173 ⭐，双轨画布/分集 + 3D 预演 + 3DGS 导演世界 + 互动剧）
> - [`yi1108/printfilm`](https://github.com/yi1108/printfilm)（7,174 ⭐，MIT，内置运营管理后台 + 计费与易支付）
> - [`ArcReel/ArcReel`](https://github.com/ArcReel/ArcReel)（6,738 ⭐，成本事前预估/实耗追踪 + 导出中国版剪映草稿）
> - [`ddcat-ai/open-ai-canvas`](https://github.com/ddcat-ai/open-ai-canvas)（**影策**，2,004 ⭐，MIT，与弗淼架构最接近：短剧 + 无限画布 + 3D 世界引擎 + 时间线 + 计费运营后台 + 插件/技能中心）
> - [`glanderness/BeefTV`](https://github.com/glanderness/BeefTV)（2,629 ⭐，Wails+Go+SQLite 极致大画布性能 + 版本化 Skills 市场）
> - [`shijue-aid/aid-studio`](https://github.com/shijue-aid/aid-studio)（1,749 ⭐，MIT，Java 五台合一 + 计费/算力节点/异常任务后台）
> - [`Stonewuu/ai-fusion-video`](https://github.com/Stonewuu/ai-fusion-video)（**融光**，1,812 ⭐，MIT，团队共编无限画布 + AgentScope + 可视化 ComfyUI 发布）
> - [`neuregex/freefield`](https://github.com/neuregex/freefield)（1,727 ⭐，MIT，100% 开源权重版 Higgsfield on ComfyUI，120 个零代码 `app.json` 微应用）
> - [`0xsline/OpenChatCut`](https://github.com/0xsline/OpenChatCut)（3,299 ⭐，专业多轨 NLE + 提案式 MCP + 浏览器视觉几何避让 + FCPXML 导出）

---

## 🗺️ 2. 五大赛道全景地图与 2026 行业五大范式跃迁

```mermaid
flowchart TB
  F["★ 弗淼 Fumiao<br/>企业级多租户 · 幂等账本 · QuickJS插件 · 节点画布 · Pull GPU池"]
  T1["赛道一 · 全流程短剧/影视制片 (16)<br/>OpenMontage · Toonflow · huobao · waoowaoo · ViMax · DramaClaw · ArcReel · printfilm · AID Studio"]
  T2["赛道二 · 无限画布/节点工作台 (10)<br/>ComfyUI · InvokeAI · basketikun · Jaaz · BeefTV · 影策 · tigerowo · AICON · Conni-X-Pro"]
  T3["赛道三 · 一键自动短视频引擎 (7)<br/>MoneyPrinterTurbo · hypit · Pixelle-Video · NarratoAI · ShortGPT · MoneyPrinterPlus · story-flicks"]
  T4["赛道四 · 多模型与本地GPU台 (7)<br/>Open-Generative-AI · FramePack · WanGP · SwarmUI · locally-uncensored · Freefield · Maestro"]
  T5["赛道五 · AI剪辑与后期渲染 (7)<br/>OpenCut · HyperFrames · Remotion · OpenMotion · OpenCreator · OpenChatCut · Clapper"]

  F <-->|"核心产品主线重叠"| T1
  F <-->|"画布与ComfyUI平台层重叠"| T2
  F <-->|"自动化成片与防呆借鉴"| T3
  F <-->|"GPU节点池与多模型借鉴"| T4
  F <-->|"后期精剪与NLE交付补齐"| T5
```

### 2025–2026 年开源 AI 视频平台的五大核心范式跃迁

1. **从“单点抽卡”走向“双轨合一 + 过程可控”**：头部平台（`DramaClaw`、`影策`、`Toonflow`、`LocalMiniDrama`、`AID Studio`）均放弃了“纯表单”或“纯白板”的二元对立，转向**结构化剧集/分镜流水线 ↔ 自由无限画布共享同一资产库**，并引入九宫格低成本构图选镜、Precheck 预检、VLM 自动挑帧与防 PPT 门禁。
2. **3D 白模预演与 3DGS 导演世界成新分水岭**：为了彻底解决文生视频的机位与空间漂移，`Toonflow`（TrumanMap 64 套整景）、`DramaClaw`（画布内多机位实切 Previz 节点 + 3DGS）、`影策`（A/B 点 Agent 3D 世界引擎输出深度/白模）、`AID Studio`、`tigerowo` 纷纷将 3D 搭景前置到视频生成之前。
3. **Agent-Native + `SKILL.md` + MCP 成为统一编排协议**：超过半数新兴高 Star 项目（`OpenMontage`、`HyperFrames`、`hypit`、`OpenMotion`、`DramaClaw`、`BeefTV`、`OpenChatCut`、`WanGP`、`Maestro`）不再把工作流写死在代码里，而是用可读的 `SKILL.md` / `Frame.md` / `Motion.md` 沉淀导演规范，并通过 **MCP Server** 让内部助手与外部 Coding Agent（Claude Code / Codex / OpenClaw）以**提案审批制**共编同一工程。
4. **本地 GPU 推理极速平权 & ComfyUI 零代码微应用化**：`WanGP`（MMGPv4 实现 **5.9GB 显存跑 1080p 15s MiniMax H3**）、`FramePack`（6GB 跑 60s 长视频）、`ComfyUI`（4GB 异步权重流式 + App Mode）与 `Freefield`（120 个 `app.json` + ComfyUI API Workflow 零业务代码微应用）让消费级/按秒租用 GPU 的可用性发生质变。
5. **模型矩阵收敛与许可证分化**：
   - 模型生态收敛至 **Seedance 2.0/2.5、MiniMax H3、LTX-2.5、Wan 2.7/3.0、Kling V3/4.0、Veo 3.1、FLUX 3 Klein、GPT-Image-2、Seedream 5.0/5.5**；
   - 许可证出现明显收紧：47 个项目中虽有 **26 个（55.3%）** 为 MIT/Apache-2.0 宽松开源，但已有 **20 个（42.6%）** 采用 AGPL/GPL 强传染或 Elastic-2.0 / Source-Available / CC-BY-NC-SA 限制托管 SaaS 商用。

---

## 🎯 3. 弗淼（Fumiao）核心对标结论速览

> 完整分析与落地排期见 [`07-gap-analysis-and-roadmap-for-fumiao.md`](07-gap-analysis-and-roadmap-for-fumiao.md)。

- **弗淼最稀缺的 5 大护城河**：① **企业级多租户团队空间隔离**（全榜仅 4.3% 完整支持）；② **金融级账本原子冻结、幂等单次结算与人工对账**；③ **QuickJS 零浏览器注入沙箱 `.fmplugin.json` 插件生态**；④ **Pull 模式分布式 GPU 节点池与 FFprobe+完整解码验收**；⑤ **多副本 S3 + 停写备份恢复的生产级运维可靠性**。
- **优先补齐的 3 个高 ROI 方向（P0 → P1）**：
  1. **P0（速赢）**：官方预置 2026 主流模型插件包（Seedance/Wan/Kling/CosyVoice）；通过现有导出器扩展点上线 **剪映草稿 & FCPXML 导出** + **BGM/自动闪避/转场**；画布框选局部重跑与前置参考音视频裁剪；管理后台渠道 P95/毛利可观测大盘。
  2. **P1（跃迁）**：多集短剧管理 + 角色三视图/声线绑定资产包 + 九宫格选镜；**审批制提案画布 Agent + Fumiao MCP Server + `SKILL.md` 导入**；可视化 **ComfyUI API JSON → 表单微应用发布器**（一键扩充口型同步、超分、去背、AI 配乐）。
  3. **P2（壁垒）**：轻量级 3D 导演台/全景取景画布节点；浏览器轻量多轨精剪时间线；GPU 节点池兼容 `WanGP` 低显存推理内核。
