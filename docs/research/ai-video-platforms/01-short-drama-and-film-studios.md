# 01 · 赛道一深度调研：全流程 AI 短剧 / 漫剧 / 影视分镜制片平台

> **赛道定位**：本赛道是与弗淼（Fumiao）**产品主线最直接重合**的核心竞品群，聚焦“从一句话创意 / 剧本 / 小说 → 角色/场景/道具设定 → 分镜规划 → 视频生成 → 配音/合成 → 成片交付”的端到端制片工作流。2025–2026 年该赛道在 GitHub 迎来井喷，开源竞争焦点已从单点生成全面转向**跨镜头一致性、双轨（流水线 + 无限画布）、3D 白模预演与多 Agent 导演编排**。
>
> **数据采集时间**：2026-11-24（GitHub 实时元数据 + 全部 16 个仓库 README / 源码目录 / LICENSE 一手核验）。

---

## 1. 赛道全景排行（16 个核心与高相关性代表项目）

| # | 项目仓库 | Stars | Forks | 语言 | 核验协议 | 协议评级 | 最近更新 | 一句话定位 |
| :-: | --- | --: | --: | --- | --- | :---: | --- | --- |
| 1 | [`OpenMontageInc/OpenMontage`](https://github.com/OpenMontageInc/OpenMontage) | **82,873** | 6,753 | Python | AGPL-3.0 | 🟡 传染 | 2026-11-16 | 全球最高 Star 的 Agent-First 视频生产系统（11+ 管线、100+ 工具、700+ Skill、防 PPT 门禁与三段式预算） |
| 2 | [`HBAI-Ltd/Toonflow-app`](https://github.com/HBAI-Ltd/Toonflow-app) | **22,669** | 2,520 | TypeScript | MIT | 🟢 宽松 | 2026-11-20 | 爆款验证的开源短剧/漫剧创作工厂（无限画布 + TrumanMap 3D 白模预演 + 角色三视图 + 插件市场 + 全端含 Android） |
| 3 | [`chatfire-AI/huobao-drama`](https://github.com/chatfire-AI/huobao-drama) | **17,895** | 2,664 | TypeScript | CC-BY-NC-SA-4.0 | 🟠 禁商用 | 2026-11-21 | 零运维 SQLite + Electron/Web 一站式短剧线性平台（4 Mastra Agents + 在线改 `SKILL.md` + 极简桌面体验） |
| 4 | [`waooAI/waoowaoo`](https://github.com/waooAI/waoowaoo) | **14,975** | 2,363 | TypeScript | Elastic-2.0 | 🟠 限SaaS | 2026-09-21 | 云原生级底座的对话式画布视频工作台 Preview（Temporal 持久化引擎 + MinIO + Caddy HTTP/2 + 模型感知草稿卡） |
| 5 | [`HKUDS/ViMax`](https://github.com/HKUDS/ViMax) | **13,011** | 1,688 | Python | MIT | 🟢 宽松 | 2026-09-30 | 港大开源多智能体端到端导演框架（Idea/Script/Novel2Video + AutoCameo + VLM 自动多候选挑帧 + 评测基准） |
| 6 | [`Forget-C/Jellyfish`](https://github.com/Forget-C/Jellyfish) | **7,309** | 834 | Python | Apache-2.0 | 🟢 宽松 | 2026-11-23 | 强原文溯源的 AI 短剧筹备与分镜画布工作台（Text Lab + 角色/地点/道具/服装四类资产 + Precheck + 多候选审片） |
| 7 | [`yi1108/printfilm`](https://github.com/yi1108/printfilm) | **7,174** | 1,106 | Python | MIT | 🟢 宽松 | 2026-11-24 | 漫剧 + 短视频双线平台，**开源内置运营管理后台、模型路由、计费与易支付文档**（FastAPI + PG + Redis） |
| 8 | [`dramaclaw/dramaclaw`](https://github.com/dramaclaw/dramaclaw) | **7,173** | 751 | TypeScript | Elastic-2.0 | 🟠 限SaaS | 2026-11-24 | 工业化双轨 AI 制片线：**夏画无限画布 + 夏集分集流水线 + 夏堂资产库 + 3D 预演节点 + 3DGS 导演世界 + 互动分支剧** |
| 9 | [`ArcReel/ArcReel`](https://github.com/ArcReel/ArcReel) | **6,738** | 748 | Python | AGPL-3.0 | 🟡 传染 | 2026-11-24 | Agent 驱动自部署工作台（剧情/广告双轨 + **事前费用预估与事后实耗追踪** + **导出中国版剪映草稿**） |
| 10 | [`MemeCalculate/moyin-creator`](https://github.com/MemeCalculate/moyin-creator) | **4,870** | 540 | TypeScript | AGPL-3.0 | 🟡 传染 | 2026-11-24 | 魔因漫创桌面端：深度工程化适配 Seedance 2.0 / SkyReels-V4（6 层身份锚点 + N×N 网格拼接 + Key 轮询均衡） |
| 11 | [`xuanyustudio/LocalMiniDrama`](https://github.com/xuanyustudio/LocalMiniDrama) | **2,535** | 380 | JavaScript | MIT | 🟢 宽松 | 2026-11-22 | 本地离线 SQLite 短剧助手（**列表+画布双视图同源 + 局部工作流组重跑** + 经典首尾帧/全能 `@图N` 双分镜模式） |
| 12 | [`shuyu-labs/BigBanana-AI-Director`](https://github.com/shuyu-labs/BigBanana-AI-Director) | **2,480** | 290 | 文档/镜像 | BigBanana-Community-1.0 / NC | 🟠 闭源镜像 | 2026-11-08 | 大香蕉 AI 漫剧工场（**项目→季→集 + 世界观 + 定妆照/衣橱换装 + 九宫格选镜 + CutOS 粗剪**，已停公开源码仅发镜像） |
| 13 | [`HITsz-TMG/VideoClaw`](https://github.com/HITsz-TMG/VideoClaw) | **1,918** | 256 | Python | MIT | 🟢 宽松 | 2026-11-24 | 哈工大(深圳) FilmAgent 演进：OpenClaw/微信/飞书原生 AI 视频员工（短剧无限续写 + 首帧/首尾帧/参考图三模式） |
| 14 | [`Stonewuu/ai-fusion-video`](https://github.com/Stonewuu/ai-fusion-video) | **1,812** | 246 | Java | MIT | 🟢 宽松 | 2026-11-24 | **融光**：Java 21 + Spring AI + AgentScope 团队级无限画布平台（多人共编评论 + 子智能体/MCP + **可视化封装 ComfyUI 工作流**） |
| 15 | [`shijue-aid/aid-studio`](https://github.com/shijue-aid/aid-studio) | **1,749** | 216 | Java | MIT | 🟢 宽松 | 2026-11-22 | **AID Studio**：Java 企业级五台合一平台（流程化创作 + 无限画布 + 导演台 + 3D 预演台 + **含计费/算力节点/异常任务的管理后台**） |
| 16 | [`alibaba/lumenx`](https://github.com/alibaba/lumenx) | **1,506** | 247 | TypeScript | MIT | 🟢 宽松 | 2026-10-29 | 阿里官方开源 AI 短漫剧平台（**Studio 流水线 + Playground 独立生成双模式** + 角色三视图 + CosyVoice/Qwen3-TTS） |

---

## 2. 重点项目深度功能拆解（Top 10 + 6 大特色架构代表）

### 2.1 `OpenMontageInc/OpenMontage`（82.9k ⭐ · 生产治理最严苛的 Agent-First 制片系统）
- **定位与形态**：不造图形化编排器，直接把 Claude Code / Cursor / Codex / Windsurf 变成完整视频制片厂，配合本地可回放审批看板 **Backlot**。
- **核心功能亮点**：
  - **11+ 条生产管线与 7 阶段闭环**：`research（先执行 15–25+ 次 Web 调研降幻觉）→ proposal → script → scene_plan → assets → edit → compose`，覆盖 Animated Explainer、Cinematic、Avatar Spokesperson、Clip Factory、Documentary Montage、Localization & Dub、Screen Demo、SVG/GSAP Character Animation 等；支持粘贴任意 YouTube/TikTok/本地参考视频自动反推节奏与 2–3 套差异化提案。
  - **700+ Skill 三层知识架构 + 7 维模型自动路由**：Layer 1 确定性工具（100+ 工具，覆盖 60+ 供应商：Kling/Seedance/Veo 3.1/Runway Gen-4/Higgsfield Soul ID/MiniMax H3、本地 GPU Wan/Hunyuan/CogVideo/LTX、10+ TTS 含本地 Piper、Wav2Lip/SadTalker/MuseTalk/Kling Lip Sync、Suno/ElevenLabs Music & SFX、Real-ESRGAN/CodeFormer/WhisperX，甚至零 API Key 的 Archive.org/NASA CLIP 语义实拍检索）；Layer 2 团队制片规范；Layer 3 供应商提示词与参数诀窍。路由引擎按任务匹配/质量/控制/可靠性/性价比/延迟/连续性 7 维加权打分选模型。
  - **行业标杆级质量门禁与预算治理**：
    - 强制人工签字闸门（Checkpoint 拒绝未签字跳过）+ Backlot 分镜联系表多 Take 对比与时间轴全过程回放；
    - **6 维防 PPT 评分（Slideshow risk scoring）**拦截“会动的幻灯片”；
    - **Pre-compose 契约检验 + Post-render 抽帧/黑屏/静音/爆音自动质检**；
    - **Estimate 预估 → Reserve 冻结 → Reconcile 核销**三段式预算控制（支持 `observe/warn/cap` 与单步/总额上限）；
    - 双程序化渲染内核：**Remotion**（React）与 **HyperFrames**（HTML/GSAP）。
- **局限**：AGPL-3.0 强传染；终端/Coding Agent 门槛高；不面向多集连续短剧建模，无多租户与 NLE 工程导出。

---

### 2.2 `HBAI-Ltd/Toonflow-app`（22.7k ⭐ · MIT 商业爆款验证的“画布 + 3D 白模”工厂）
- **定位与形态**：Bun 1.4.3 + Vue 3 + Electrobun（极轻桌面壳）全端开源平台，覆盖 Windows / macOS / Linux / Docker / Web，甚至提供**内置本地后端并支持设备互联的 Android APK**（22 种界面语言）。已跑出红果平台单部 35 亿、全网 50 亿播放的商业短剧案例。
- **核心功能亮点**：
  - **完整短剧链路**：一句话启动 → 工作区文件树与分集剧本富文本编辑 + 侧边 AI 助手 → 角色三视图 / 场景 / 道具统一素材库 → **无限画布 `@` 引用连线生成** → 按镜头出片与剪辑下载。
  - **核心杀手锏——TrumanMap 3D 白模预演**：内置 **64 套整套场景 + 8 万+ 3D 素材**；粘贴剧本即可自动切分台词时间轴、生成 3D 场景与人物走位、实时调天气/时间/地形并用物件画笔摆景，直接监看过肩等机位构图，**一键把分镜图、四视图、白模视频、预演小样与镜头表导回无限画布喂给视频模型**。
  - **开放扩展与模型生态**：支持 Seedance、Seedream、MiniMax H3、Wan、OpenAI 兼容 API、**本地大模型与 ComfyUI**；画布原生支持 **MCP + A2A 协议**，并配网页插件市场（含 3D 导演台、逐帧拉片、音频生成等插件）。
- **局限**：明确**无内置登录鉴权、多租户与积分计费**（API 裸跑 3000 端口需外挂反代）；音频/口型/后期剪辑与 NLE 导出能力在文档中较弱；注意历史版本协议变迁（当前 MIT，v1.0.8 前为 AGPL）。

---

### 2.3 `chatfire-AI/huobao-drama`（17.9k ⭐ · 零运维极简桌面/Web 线性短剧流水线）
- **定位与形态**：全栈 TypeScript（Nuxt 3 + Vue 3 + Hono + Drizzle + `better-sqlite3` WAL + Electron 37 `utilityProcess` 进程隔离），零外部数据库依赖、内嵌 FFmpeg、自研免签名自动更新器（国内 COS 镜像优先）+ Docker Watchtower 一键热更新。
- **核心功能亮点**：
  - **4 个 Mastra AI Agent + 在线可改 `SKILL.md`**：`script_rewriter`（小说拆集剧本）、`extractor`（角色/场景/道具提取去重）、`storyboard_breaker`（分镜拆解）、`prompt_generator`（生图/视频提示词），用户可在 Web 设置页直接调优 Skill 且升级不覆盖。
  - **线性 6 步防呆体验**：创建项目锁全局画幅与画风 → 配模型（火宝一键配或手动模板，收敛聚焦 Seedance 2.0 / MiniMax H3 / Wan 3.0 + OpenAI/Gemini/火山）→ 剧本 → 资产库（`@角色名` 自动绑定参考图，Base64 嵌入式防外链失效）→ 分镜批量生视频（自动联动厂商原生档位 + 批量前预检弹窗 + 审核拦截换模型重试）→ 勾选镜头整集拼接导出。
- **局限**：**CC BY-NC-SA 4.0 严格禁止任何商用**；桌面版因无公网 `PUBLIC_BASE_URL` 无法使用 Seedance 本地参考图；无无限画布、无 3D 预演、无独立 TTS/口型/BGM、无时间线、无多租户计费。

---

### 2.4 `waooAI/waoowaoo`（14.9k ⭐ · Temporal 持久化云原生底座的对话式画布）
- **定位与形态**：高规格云原生架构（Next.js 16 + React 19 + NextAuth + MySQL + Prisma + **Temporal 持久化工作流引擎** + Redis + 私有 MinIO S3 + **Caddy 自动 HTTPS/HTTP2** + Codex Runtime）。当前开源分支处于 Preview 阶段，**Elastic-2.0** 协议（禁托管 SaaS）。
- **核心功能亮点**：
  - **去重剧本门槛的对话画布工作台**：右侧 Assistant 连续对话迭代创意简报与资产，画布管理模型感知草稿卡（精准校验各模型首帧/首尾帧/参考图约束，如明确限制 H3 Max 仅单首帧），支持非破坏性版本精修与**私有 MinIO 图片内联直传云模型**（解决无公网域名无法传参考图痛点）。
  - **分布式工程标杆**：Temporal 彻底解决长耗时异步视频任务的重启恢复与幂等编排；Caddy HTTP/2 解除浏览器 SSE 多标签页并发瓶颈并与任务并发解耦。
- **局限**：当前 Preview 功能极简（**明确不含配音与音乐**、仅接 OpenRouter 单渠道、无小说拆集与自动分镜表、无节点连线）；单机部署组件沉重且需手动信任自签根证书；官方不直接合外部 PR。

---

### 2.5 `HKUDS/ViMax`（13.0k ⭐ · 学术界标杆 Multi-Agent 长视频导演框架）
- **定位与形态**：香港大学数据智能实验室（HKUDS）开源（MIT，附论文 `arXiv:2606.07649`），统一 `agent_runtime` 支撑 Python 批跑脚本、TUI 与 Web UI（v1.2.0），自带评测基准 `vimax_benchmark`。
- **核心功能亮点**：
  - **四大全自动管线**：`Idea2Video`、`Script2Video`、`Novel2Video`（长篇小说叙事压缩 + 跨百镜角色追踪分集）、**`AutoCameo`**（上传真人/宠物照片无缝植入剧情并保持外观与互动自然）。
  - **VLM 自动多候选挑帧（Generate-and-Select）**：默认并发生成 2 张关键帧候选并由视觉大模型自动评优二选一，辅以横屏构图保护与多镜头并行加速。
  - **Agent Loop 与上下文压缩**：多轮讨论规划、会话续跑、长对话上下文压缩与检查点恢复。
- **局限**：强学术原型特征（无 Docker、无认证/多租户、无预算熔断——开多候选会翻倍烧 API 费）；无独立 TTS/字幕/时间线/NLE 导出，无本地 ComfyUI。

---

### 2.6 `Forget-C/Jellyfish`（7.3k ⭐ · 原文溯源 + Precheck + 候选审片分镜画布）
- **定位与形态**：Apache-2.0 现代全栈 Web 工作台（React + Vite + OpenAPI 自动生成强类型客户端 + Python FastAPI + 独立 Task Worker + MySQL + **RustFS S3 对象存储** + Docker Compose）。
- **核心功能亮点**：
  - **原著段落双向溯源 & Text Lab**：章节全文切分场景，每场分镜可与原著段落并排对照防魔改；独立 Text Lab 供 AI 试错备选台词与动作。
  - **四类项目资产 + 分镜画布 + 严谨生成门禁**：维护角色、地点、道具、服装四类实体；连线输入模型卡片前执行 **Precheck 预检**，生成后进入 **Candidate Review（将输入参数与多张候选输出帧绑在一起审片）**，挑选最佳首帧再驱动慢推等视频镜头；配备支持取消在途任务的统一异步任务中心。
- **局限**：止步于单镜头图/视频生成，完全无配音、口型、BGM、字幕、时间线或整集拼接导出；未明示认证多租户与计费。

---

### 2.7 `yi1108/printfilm`（7.2k ⭐ · 罕见 MIT 开源“双产品线 + 商业运营后台 + 计费”）
- **定位与形态**：FastAPI + SQLAlchemy + PostgreSQL + Redis + React 19（用户端 + Tailwind/shadcn **独立运营管理后台**），MIT 协议且 Docker 公开镜像一键启动。**在商业化工程结构上与弗淼高度呼应**。
- **核心功能亮点**：
  - **漫剧 + 短视频双线共底座**：AI 漫剧（大纲/剧本/分集规则 + 角色/场景/道具资产库 + 分镜编辑与画布）；AI 短视频（4 款非真人画风、逐镜用前镜图延续风格、AI 带声视频模式 vs 静图 + 外部 TTS + FFmpeg 运镜字幕双模式，每阶段人工确认闸门，支持中断续跑与补齐缺失素材）。
  - **完整商业运营后台**：包含用户管理、订单、模板、任务中心、模型路由（后台加密存 Key、免改代码换模型）、**可选用量计费与易支付文档（`docs/BILLING.md`）**，自带 `ARK_MOCK=true` 无 Key 演示模式与进程内调度器（免独立 Celery）。
- **局限**：开源默认渠道偏向单一兼容网关（TokenFree New API）；无 3D 预演、无本地 ComfyUI/GPU 节点池、无多轨时间线或 NLE 工程导出，尚无团队多空间隔离说明。

---

### 2.8 `dramaclaw/dramaclaw`（7.2k ⭐ · 2026 工业化“双轨 + 3D 预演 + 3DGS + 互动剧”全能标杆）
- **定位与形态**：Neo Flying AI Lab 开源的自家日常商业制片生产线（已量产《天命不可欺》58 集等真实剧集），SQLite + 本地文件零外部中间件 Docker 一键启动，配套自研 **`dramaclaw-gateway`**（基于 New API 魔改，统一适配 ComfyUI / MiniMax / Seedance / fal.ai / 阿里 / Kling / 即梦 / Vertex / Gemini / Sora / Suno）。**Elastic-2.0** 协议（单机商用免费，禁对外托管 SaaS）。
- **核心功能亮点（目前开源短剧领域功能完整度最高之一）**：
  1. **真正意义的双轨合一 + 双向投影**：**夏画（XiaHua 无限画布，支持 14+ 类节点、标签页/大纲/视口书签/LOD 渲染/版本恢复/每画布锁）** 与 **夏集（XiaJi 分集流水线，支持 Fountain 剧本、节拍规划、审校修复循环、风格参数提取）** 共享 **夏堂（XiaTang 资产库：角色/场景/道具/声线 + 按集变体）** 与 **夏导（Xia Director Agent，内置 Codex 0.164 运行时，支持导入外部 `SKILL.md`/ZIP，并借 Agent Kit 暴露 MCP 给外部 Agent）**——画布成果可“预览影响后提交进剧集”，剧集也能“反向投影到画布”精修！
  2. **画布内置 3D Previz 节点 + Director World（3DGS / 360° 全景）**：参考图直接生成 3D 白模布景，放 5 种体型人偶按路径行走，配置多台摄像机焦距/画幅并在 **Program Track 用数字键实时切换机位录屏**回传画布；另可将一张场景图转为 **3D Gaussian Splat 或 360° 全景片场**在浏览器里反复取景保证跨镜空间一致。
  3. **可视化互动分支短剧（Interactive Stories）**：从一句话生成带好感度/分数变量、限时选项、多结局的分支画布，支持占位符试玩、路径覆盖率与结局可达性验证，并**一键导出独立离线 HTML 互动播放器**。
  4. **全套图/视/音精细节点工具**：45 种短剧画风墙、重打光、多视角、反推提示词、视频擦除/超分/音轨分离、**自然语言描述设计音色存入角色槽位或“我的声线”**、情感配音与全集字幕/资产包导出。
- **局限**：Elastic-2.0 禁做对外多租户托管 SaaS；单机 SQLite 无企业多租户与分布式账本；仍不支持导出剪映/FCPXML/EDL。

---

### 2.9 `ArcReel/ArcReel`（6.7k ⭐ · 成本透明 + 中国版剪映草稿无缝导出）
- **定位与形态**：Python FastAPI + Alembic + 独立前端 + Docker Compose 自托管，AGPL-3.0（商用/白标另售许可）。
- **核心功能亮点**：
  - **剧情/解说 & 商业广告带货双轨**：广告模式跳过规划直出正式脚本；剧情/解说走脚本规划审核 + 角色/场景/道具资产库 + 分镜图生视频 / 参考生视频双路径 + 全过程历史对比回滚。
  - **两大差异化王牌**：① 原生提供**生成前费用预估 + 调用后实际用量统计**；② 明确支持**一键导出中国大陆版剪映草稿**（衔接专业后期精剪）。
- **局限**：AGPL-3.0 限制商用闭源；CapCut 国际版与 FCPXML/EDL 未支持；无无限画布、无多租户权限。

---

### 2.10 `MemeCalculate/moyin-creator`（4.9k ⭐ · Seedance 2.0 / SkyReels-V4 深度批产桌面端）
- **定位与形态**：Electron 30 + React 18 + Zustand 5 + `@opencut/ai-core`，AGPL-3.0 + 商业双许可。
- **核心功能亮点**：五大串联面板（剧本→角色→场景→导演→S级）；创新提出**“6 层身份锚点 + 角色圣经 + 多视角联合场景图”**；S 级板块针对 Seedance 2.0 / SkyReels-V4 做了极致工程适配——**多镜头合并连贯叙事、N×N 首帧网格拼接、`@Image/@Video/@Audio` 自动收集挂载、动作+镜头+对白唇形三层提示词融合、硬性配额自动校验（≤9图/≤3视频/≤3音频/5000字）及 API Key 轮询负载均衡并发队列**。
- **局限**：纯单机 Windows 倾斜桌面端；无独立 TTS/BGM/时间线/NLE 导出；AGPL 协议限制。

---

### 2.11 另外 6 大高特色直属同类参考（1.5k – 2.5k ⭐）

1. **`xuanyustudio/LocalMiniDrama`（2.5k ⭐，MIT，Vue 3 + `@vue-flow/core` + Express + SQLite + Electron）**：
   - **最大亮点**：**精细列表视图与 LibTV 式节点画布共享同一 SQLite 实时双向同步**；画布支持框选分镜建“工作流组”并**按需勾选（生图/视频/配音）局部整组重跑**；并行支持“经典首尾帧/连贯帧”与“全能 `@图片N` 多参考”双分镜模式 + 跨页“剧内助手”对话操控 + 四宫格分镜 + 工程 ZIP 迁移。
2. **`shuyu-labs/BigBanana-AI-Director`（2.5k ⭐，已闭源仅发镜像，CC BY-NC-SA 4.0）**：
   - **最大亮点**：最贴合网文 IP 连载的数据模型——**「项目 → 季 → 集」三级架构 + 前置世界观锚点 + 整篇小说自动拆集**；独创**「定妆照 + 衣橱系统（日常/战斗/战损多造型换装不换脸）+ 上下文感知生成」**三重一致性；**九宫格选视角裁首帧** + 全自动计划预审 + Prompt 版本回滚中心 + CutOS 风格内置时间线粗剪。
3. **`HITsz-TMG/VideoClaw`（1.9k ⭐，MIT，Python + Node）**：
   - **最大亮点**：源自 SIGGRAPH Asia *FilmAgent*；以 OpenClaw Skill 形态化身为**微信/飞书聊天里的“AI 视频员工”**；支持短剧**无限续写**、首帧/首尾帧/参考图三模式独立绑模型，并横向集成解说（Pixelle HTML 模板）、动作迁移与尾帧接续数字人口播三条轻量 Pipeline。
4. **`Stonewuu/ai-fusion-video`（融光，1.8k ⭐，MIT，Next.js 16 + Java 21 + Spring Boot 3.5 + AgentScope + MySQL + Redis + S3）**：
   - **最大亮点**：极少数采用企业级 Java 架构且支持**团队成员权限、画布共享共编、评论与版本保存**的 MIT 开源平台；融光助手基于 **AgentScope** 实现选中画布节点注入上下文、子智能体委派、MCP/Skill 与刷新续看；提供**闭环产品化的 ComfyUI API JSON 可视化槽位绑定、校验试运行与发布为标准模型**流程。
5. **`shijue-aid/aid-studio`（AID Studio，1.7k ⭐，MIT，Java + React + MySQL + Redis + 可选 RocketMQ + OSS/COS）**：
   - **最大亮点**：**全赛道“商业化运营 + 工业化创作”覆盖最全的 MIT 开源项目之一**——单系统同时集齐五大工作台：**流程化剧本成片 + 无限画布（含运镜广场、音频波形变速、打光/构图工具）+ 导演台（机位监视器）+ 3D 预演台（白模/布光/动作时间轴录制）+ 完整管理后台（模型与计费、业务绑定、Agent/Skill 管理、计算节点、异常任务监控、案例广场审核、在线版本升级与增量 SQL 回滚）**！
6. **`alibaba/lumenx`（1.5k ⭐，MIT，Next.js + Python FastAPI + Tauri + Docker）**：
   - **最大亮点**：阿里官方开源，结构最清晰的**「Studio（全链路漫剧生产：剧本→角色三视图/场景定调/道具→I2V/R2V 批量抽卡→CosyVoice/Qwen3-TTS 对白→时间线 FFmpeg 导出）+ Playground（6 模式独立工具台 + 动态模型目录 YAML→JSON + 画廊）」**双模块产品范式。

---

## 3. 赛道一核心结论（对弗淼的直接启示）

1. **短剧/影视工作台的“三大新标配”已成型**：
   - **角色/场景/道具结构化资产管理 + 角色三视图 / 衣橱多造型变体**（`Toonflow`、`DramaClaw`、`BigBanana`、`LumenX`、`影策`）；
   - **双轨双向联动**（线性剧本分集表 ↔ 自由无限画布共享同一资产库，如 `DramaClaw`、`LocalMiniDrama`、`AID Studio`）；
   - **低成本前置锚定（九宫格选镜 / 首尾帧 / 3D 白模预演或 3DGS 取景）** 替代昂贵的盲目视频抽卡。
2. **弗淼对比赛道一的独有差异化优势**：
   - 赛道一 Top 10 高 Star 项目中，超过 70% 要么是单机无鉴权工具（`OpenMontage`、`Toonflow`、`huobao`、`ViMax`、`moyin`、`LocalMiniDrama`），要么协议受限无法做托管商用（`huobao` 禁商用、`waoowaoo`/`DramaClaw` 禁 SaaS 托管、`OpenMontage`/`ArcReel`/`moyin` AGPL 传染）；
   - 而在少量带后台计费的 MIT 项目（`printfilm`、`AID Studio`、`融光`）中，**弗淼在账本级幂等冻结/人工对账、QuickJS 零浏览器注入沙箱插件体系、团队多空间强隔离、以及 Pull GPU 算力池 FFprobe+完整解码验收上拥有更深厚的工程底座**，具备极佳的“强底座叠加爆款创作体验”的后发整合机会！
