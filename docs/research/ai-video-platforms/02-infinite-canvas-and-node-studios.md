# 02 · 赛道二深度调研：无限画布与节点工作流式多模态 AI 创作平台

> **赛道定位**：本赛道直接对标弗淼（Fumiao）的 **React Flow 节点画布（`@xyflow/react`）+ 对话入画布 + ComfyUI 算力节点池**，涵盖从底层节点图推理引擎（`ComfyUI`、`InvokeAI`）、新一代无限画布多模态工作台（`basketikun/infinite-canvas` 谱系、`Jaaz`、`影策`、`BeefTV`、`AICON`），到 ComfyUI 多机部署与商业计费平台层（`ComfyUI Deploy`、`Conni-X-Pro`）。
>
> **数据采集时间**：2026-11-24（GitHub 实时元数据 + 10 个仓库完整 README / 源码目录 / LICENSE 一手核验）。

---

## 1. 赛道全景排行与演化谱系

| # | 项目仓库 | Stars | Forks | 语言 | 核验协议 | 协议评级 | 最近更新 | 层次与一句话定位 |
| :-: | --- | --: | --: | --- | --- | :---: | --- | --- |
| 1 | [`Comfy-Org/ComfyUI`](https://github.com/Comfy-Org/ComfyUI) | **148,357** | 16,668 | Python | GPL-3.0 | 🟡 传染 | 2026-11-24 | 底层多模态节点图推理引擎事实标准（4GB VRAM 异步权重流式 + App Mode + Comfy Agent/MCP + 32-bit EXR + 国产算力） |
| 2 | [`invoke-ai/InvokeAI`](https://github.com/invoke-ai/InvokeAI) | **29,151** | 2,908 | TypeScript | Apache-2.0 | 🟢 宽松 | 2026-11-24 | 商业友好专业图像 Unified Canvas + 节点工作流引擎（SAM/SAM2 选区、局部重绘/扩图，视频仅轻度 Wan API） |
| 3 | [`basketikun/infinite-canvas`](https://github.com/basketikun/infinite-canvas) | **10,624** | 1,419 | TypeScript | MIT | 🟢 宽松 | 2026-10-25 | 中文社区无限画布“母体”：纯前端 BYOK 无限画布 + URL 远程动态节点插件 + 本地 `canvas-agent` MCP 桥接 |
| 4 | [`11cafe/jaaz`](https://github.com/11cafe/jaaz) | **6,765** | 674 | TypeScript | Dual（社区/商用） | 🟠 双协议 | 2026-03-02 | 开源 Lovart / Canva AI 替代：Magic Canvas“涂鸦+箭头”无提示词多模态创作 + Ollama/ComfyUI 与云端混合 |
| 5 | [`glanderness/BeefTV`](https://github.com/glanderness/BeefTV) | **2,629** | 290 | TypeScript | BeefTV-Source-Available-1.0 | 🟠 禁托管/转售 | 2026-11-23 | 基于影策二开的极致本地桌面工作台（Wails + Go + SQLite，2GiB 流式引擎、本地像素蒙版融合、Pi Agent + 版本化 Skills 市场） |
| 6 | [`ddcat-ai/open-ai-canvas`](https://github.com/ddcat-ai/open-ai-canvas) | **2,004** | 341 | TypeScript | MIT | 🟢 宽松 | 2026-11-23 | **影策**：全栈 MIT 开源标杆——小说转短剧流水线 + 无限画布 + **3D 世界引擎** + 时间线剪辑 + **完整自部署计费运营后台** |
| 7 | [`tigerowo/infinite-canvas`](https://github.com/tigerowo/infinite-canvas) | **1,772** | 328 | TypeScript | AGPL-3.0 | 🟡 传染 | 2026-11-20 | 基于 `basketikun` 升级后端云同步（Next.js + Go）+ **2:1 全景图 + 3D 导演台 + 相机机身/焦距/光圈节点参数** |
| 8 | [`869413421/ai-moive-studio`](https://github.com/869413421/ai-moive-studio) | **1,668** | 258 | Python | Apache-2.0 | 🟢 宽松 | 2026-09-16 | **AICON**：自然语言助手建节点连线（人工触发生成）+ 剧本分镜/图文配音解说双线 + Bilibili 分发（Docker 全栈） |
| 9 | [`BennyKok/comfyui-deploy`](https://github.com/BennyKok/comfyui-deploy) | **1,539** | 169 | TypeScript | AGPL-3.0 | 🟡 传染 | 2026-11-06 | ComfyUI 版 Vercel：工作流版本化部署 + Production/Staging 持久 API + 自建/RunPod/Modal Serverless 混合机器编排 |
| 10 | [`dulaiduwang003/comfyui-openrouter-ai`](https://github.com/dulaiduwang003/comfyui-openrouter-ai) | **791** | 222 | Vue | Apache-2.0 | 🟢 宽松 | 2025-10-28 | **Conni-X-Pro**：Java Spring Boot 3 + Vue 3 表单化 ComfyUI 多实例平台 + OpenRouter 对话 + **用户/积分/兑换码系统** |

### 中文开源无限画布的核心演化谱系

```mermaid
flowchart LR
  B["basketikun/infinite-canvas<br/>(10.6k⭐ · MIT · 纯前端BYOK + MCP)"] --> T["tigerowo/infinite-canvas<br/>(1.8k⭐ · AGPL · Go云同步 + 3D导演台/全景图)"]
  B -.画布层代码参考.-> Y["ddcat-ai/open-ai-canvas 影策<br/>(2.0k⭐ · MIT · Go全栈 + 短剧 + 3D世界引擎 + 计费后台)"]
  Y --> BF["glanderness/BeefTV<br/>(2.6k⭐ · Source Available · Wails+Go+SQLite极致桌面性能)"]
```

---

## 2. 逐项深度技术与产品拆解

### 2.1 `Comfy-Org/ComfyUI`（148.4k ⭐ · 底层节点图引擎事实标准）
- **2026 年演进现状**：早已不再只是“Stable Diffusion 极客工具”，目前已演进为覆盖**图像、视频、音画联合、音乐、3D 与视觉理解**的全模态工业引擎：
  - **全模态原生支持**：图像（Flux.1/2/3 Klein、Qwen Image、Z-Image、Krea 2、Ideogram 4 等）、视频（Wan 2.1/2.2、LTX-Video 2/2.3、HunyuanVideo 1.5、CogVideoX、SCAIL 2）、**音画联合（MiniMax H3、LTX-AV）**、音乐（ACE-Step 1.5、Stable Audio 3、MiniMax Music 3、Yue 2）、3D（Hunyuan3D 2.1、TripoSplat、Depth Anything 3、SAM 3.1）。
  - **突破性硬件与格式工程**：异步权重流式传输让 **4GB VRAM + 8GB RAM** 即可高效跑大模型；原生量化 `convrot int8`/`w6a8`（快于 GGUF 2× 以上）；原生支持 **16-bit PNG、32-bit EXR、10-bit AVIF、HDR** 影视色深；覆盖 NVIDIA/AMD/Intel/Apple Silicon 及**华为昇腾 NPU、寒武纪 MLU、天数智芯**。
  - **易用化与自动化转型**：推出 **App Mode**（复杂节点图一键变极简应用）、**Reusable Subgraphs（可复用子图）**、**Comfy Agent**、**Comfy MCP**、**Partner Nodes**（接入闭源云模型）、`Comfy CLI` + `openapi.yaml`；拖入任意生成产物仍可无损还原整张工作流与种子。
- **与弗淼的关系**：不是直接竞品，而是弗淼 GPU/ComfyUI 节点池的**最佳底层算力引擎**；弗淼可吸收其“App Mode 表单化映射”和“产物元数据无损还原工作流”理念。

---

### 2.2 `invoke-ai/InvokeAI`（29.2k ⭐ · 专业图像 Unified Canvas 标杆）
- **定位与核心能力**：Apache-2.0 商业友好创意引擎。核心优势是把 **Unified Canvas（画笔、局部重绘/扩图、SAM/SAM2 智能选区、超分）** 与 **Node-Based Workflows** 融为一体，支持图库全局拖拽与元数据无损回溯。
- **局限**：重图像轻视频（视频仅轻度挂接 `Wan (API Only)`），无 AI Agent/MCP、无分镜/音频/时间线，开源版局限于单机运行。

---

### 2.3 `basketikun/infinite-canvas`（10.6k ⭐ · MIT 纯前端无限画布“母体”）
- **定位与核心能力**：Vite 7 + React Router 7 + TypeScript + IndexedDB 的**零后端纯前端 BYOK 无限画布**，一键部署 Vercel / Render / Docker。
  - **全模态节点 + 自定义协议脚本**：支持文生图、图生图、参考图编辑、文本问答、音频、视频节点；允许用户编写**自定义请求/响应解析脚本**兼容各类非标中转站。
  - **URL 热插拔远程节点插件 + TS SDK**：免重新编译即可通过 URL 动态安装/升级/卸载第三方画布节点。
  - **浏览器画布 ↔ Coding Agent MCP 桥接**：通过本机 `canvas-agent` 和内置 Codex App 插件，让 Claude Code / Codex 经 MCP 直接读取并操作浏览器画布；内置 7 个开源提示词源。
- **局限**：纯前端 IndexedDB 存音视频易受浏览器容量与清缓存风险影响，官方明确警告开发期不保证历史数据兼容；无鉴权/多租户/后端任务队列，API Key 暴露于浏览器端不适合团队共用。

---

### 2.4 `11cafe/jaaz`（6.8k ⭐ · “涂鸦+箭头”无提示词多模态白板 Agent）
- **定位与核心能力**：Electron + React + Python 本地优先创意白板，定位“开源 Canva AI / Lovart 替代”。
  - **Magic Canvas & Magic Video 交互创新**：打破繁琐参数表单与复杂 Prompt，支持在画布上**直接涂鸦、画箭头指向素材关系、或在视频上标注步骤**，由 AI Agent 理解意图直接生成图片、多角色一致性故事板（基于 Flux Kontext）或爆款短视频。
  - **本地离线 + 云端混合**：本地支持 **Ollama + ComfyUI** 100% 离线隐私运行；云端支持自绑 API Key 或登录 `jaaz.app` 永不过期积分调用 GPT-4o / Midjourney / Veo3 / Kling / Seedance。
- **局限**：采用社区/商业双许可，企业多用户云部署与完整协作功能属于闭源商业授权；缺乏多集短剧管理、音视频剪辑与 MCP/插件扩展。

---

### 2.5 `glanderness/BeefTV`（2.6k ⭐ · 桌面大画布工程性能之王）
- **定位与核心能力**：基于 `影策 (open-ai-canvas)` 二开，重构为 **Wails + Go + React + SQLite 单源存储** 的超轻高性能桌面 AI 原生视频工作台（截至 2026-11 已更新至 v2.4.4）。
  - **罕见的桌面级大画布底层优化**：解决大画布 OOM、冷启动超时、低内存流式媒体直出、空闲止空转、**实体级增量保存**（消除单人冲突）、4 并发对象存储分片直传、**2 GiB 全链路磁盘流式下载与音轨补回**、休眠唤醒任务租约恢复、跨机 `.zip` 重映射迁移（保留多版图片历史）。
  - **本地像素级蒙版融合**：针对不支持原生蒙版但支持参考图的图像模型，在本地按蒙版像素融合生成结果，保留未选区原像素且恢复时不重复计费。
  - **Pi Agent + 版本化 Skills 市场 + 多端 MCP**：一句提示可自主规划、确认并构建 **25 节点 48 连线**短剧画布；Skills 市场支持启停、历史版本回退、私人改写与投稿送审；内置 **BeefTV MCP** 一键接入 Claude Code / Codex，并提供 DeepSeek Harness 插件。
  - **可版本化工作流模板**：把本地媒体处理（帧率适配）与 AI 生成（如 Seedance 2.0 单人物替换）保存为带版本号的可复用模板。
- **局限**：采用 **BeefTV Source Available License 1.0**（**严禁商业转售、套壳销售或向第三方提供免费/付费托管服务**）；定位单人桌面工作区，无多租户、无 3D 导演台、无本地 ComfyUI 推理、无 NLE 工程导出。

---

### 2.6 `ddcat-ai/open-ai-canvas`（影策，2.0k ⭐ · 与弗淼最像的 MIT 全栈全能标杆！）
- **定位与核心能力**：**MIT 协议**、Go 1.25 (Gin) + React (Bun) + SQLite/PostgreSQL + Redis + OSS/COS 全栈开源影视创作与商业化平台（公开演示 `yingce.tv`）。在“**无限画布 + 短剧流水线 + 插件与计费运营后台**”三条轴线上是与弗淼定位**最接近的全栈 MIT 同行**！
  - **双入口融合**：
    1. **小说到成片短剧流水线**：上传小说 → 按集拆分剧本（展示梗概/开场钩子/结尾悬念，右侧逐条对照小说原文）→ 角色（**三视图、别名、外貌、声线，锁定形象整剧沿用**）/场景/道具设定 → 结构化分镜（景别/运镜/时长/台词/参考图）→ 逐段生视频（**第 2 段起自动取上一段末帧作首帧**），随时可人工接管。
    2. **自由无限画布 + 一句话创作首页**：图片/视频/文本/音频/3D 世界引擎节点互引、框选/小地图/只读分享/导入第三方画布、灵感大厅提示词案例、出品目标模板（商品白底图/广告英雄出场）。
  - **影策世界引擎（3D 预演，内测中）**：从画布镜头节点进入 3D 场景摆布景/天气/角色，在地面标 A/B 点一句话指挥 Agent 生成关键帧，编排推拉摇移/希区柯克变焦/御剑跟拍等时间轴运镜，**导出构图截图、白模视频与深度图作为视频生成参考**。
  - **时间线剪辑 + Agent 审批 + GitHub 社区 Skills**：内置片段编排/拆分/修剪/字幕转写与服务端成片导出；画布 Agent 所有生成操作强制经过**人工审批与额度检查**并具备记忆机制；对话中 `@技能` 调用，可直接填 GitHub 仓库地址安装社区技能（如 `judian-skills` 34 个域包）。
  - **完整的自部署商业运营后台**：运行总览（活跃用户、任务量、服务质量、**P95 耗时、成本与收入、异常请求**）、多上游渠道与模型规格成本/售价管理、插件中心（文本/图/视频/音频/支付协议与应用插件）、积分运营、兑换码、支付充值、提示词模板与存储管理；内置私有网段 SSRF 防护与删除前引用检查。
- **局限**：开源默认面向个人/可信部署（缺少类似弗淼的“多团队工作区隔离 + 账本级人工对账 + QuickJS 沙箱安全边界 + Pull 分布式 GPU 算力池”），暂不支持本地 ComfyUI 算力调度和 NLE 工程导出，且处于高频快速迭代期。

---

### 2.7 `tigerowo/infinite-canvas`（1.8k ⭐ · 云同步 + 全景图 + 3D 导演台 + 光学参数节点）
- **定位与核心能力**：基于 `basketikun` 合并 `HuFakai` 演进，升级为 **Next.js 16 + Go 1.25 (Gin/GORM) + SQLite + S3/R2** 后端云同步架构（兼供 Windows EXE 安装包），AGPL-3.0 协议。
- **四大独特亮点**：
  1. **2:1 全景图模块**：文字/参考图生成或本地导入 360° 全景图，直接作为 3D 导演台的环境背景；
  2. **独立 3D 导演台与时间轴**：布置角色、模型、全景环境与机位，截图自动回发画布生成连线图片节点；
  3. **节点级专业光学相机参数**：在图片/视频/配置节点上独立设定**机身、镜头、焦距与光圈**，自动注入生成提示词并随节点复制保存；
  4. **创作工作流变量表单 + New API 一键 URL 注入配置**（`?apiKey=...&baseUrl=...`）。
- **局限**：AGPL-3.0 协议；无小说/分集短剧流水线、无配音/音频工作流、无商业计费，且官方提示数据结构仍在变动不保证向后兼容。

---

### 2.8 `869413421/ai-moive-studio`（AICON，1.7k ⭐ · 自然语言建图 + 图文配音解说 + B 站分发）
- **定位与核心能力**：Apache-2.0，Python 后端 + 前端 + 数据库 + Redis + MinIO + JWT Docker 全栈。
  - **双路线覆盖**：剧本拆解→角色参考图→关键帧→过渡视频的无限画布工作流 + 按章节生成配图/语音/字幕的解说视频工作流，且支持对接 **Bilibili 分发**。
  - **审慎的半自动 Agent 边界**：明确设计为“Canvas 助手负责创建节点与连线，**实际烧费的生成任务一律由人工点击触发**”，避免 Agent 失控刷光额度。
- **局限**：README 信息相对简略，无 3D 预演、无本地 ComfyUI、无多候选对比、无内置计费运营与插件生态。

---

### 2.9 `BennyKok/comfyui-deploy`（1.5k ⭐） & `dulaiduwang003/comfyui-openrouter-ai`（Conni-X-Pro，0.8k ⭐）——ComfyUI 平台化对照
这两款项目虽非自由无限画布，但直接对标弗淼的 **“ComfyUI 节点池 + 插件表单化 + 积分用户系统”**：
- **`BennyKok/comfyui-deploy`（AGPL-3.0，Next.js + Clerk + Postgres + Drizzle + R2/S3）**：
  - 定位“ComfyUI 版 Vercel”，通过在 ComfyUI 安装 custom node 将本地/自建 GPU 机、RunPod 或 Modal Serverless 机器纳入统一面板；核心提供**工作流版本化管理、Production / Staging 持久 API 端点生成、跨机器版本输出对比与依赖检查**。
- **`dulaiduwang003/comfyui-openrouter-ai`（Conni-X-Pro，Apache-2.0，Spring Boot 3 + Java 21 + Vue 3 + MySQL + Redis + Sa-Token + 阿里云 OSS）**：
  - 定位企业级自托管 ComfyUI + OpenRouter 一体化管理平台：把复杂 ComfyUI JSON 封装成**普通用户可填的表单**、支持**配置多个 ComfyUI 服务实例**、任务超时巡检/重试/取消/重做、WebSocket 进度推送、OpenRouter 免费/付费模型定时同步与上下文压缩，并内置**用户/初始积分/兑换码/公告/邮件验证码/K8s 部署文档**。

---

## 3. 赛道二核心洞察（对弗淼的启发）

1. **“无限画布”已从纯前端玩具进化为“三层协同中枢”**：
   - 底层：**高性能流式大画布引擎**（借鉴 `BeefTV` 的实体级增量保存、低内存渲染与大文件磁盘流式落盘）；
   - 中层：**空间可控性节点**（借鉴 `影策`、`tigerowo`、`DramaClaw` 的 3D 导演台/全景图/相机光学参数节点，把“3D 构图白模/深度图”直接变成画布上的一个上游参考节点）；
   - 上层：**受控审批的画布 Agent + MCP + Skills**（借鉴 `影策` 的“生成前人工审批 + 额度检查”、`AICON` 的“助手建图、人工触发”、`BeefTV` 的“版本化 Skills 市场”与 `basketikun` 的外部 Coding Agent MCP 桥接）。
2. **弗淼对比赛道二的核心机会**：
   - `影策`（MIT）是目前全网与弗淼最相似的开源参照系——它证明了**“多模型运营后台（P95 延迟/成本/收入/异常监控 + 渠道规格定价）+ 短剧流水线 + 无限画布 + 插件中心 + 技能库”**的组合极受团队和开发者欢迎；
   - 弗淼完全可以在保持自身**更严格的团队多空间隔离、幂等账本与 QuickJS 沙箱安全边界**的前提下，将“相机光学参数预设节点”、“3D 导演台/全景图扩展节点”、“画布 Agent 建图提案 + 额度审批”以及“ComfyUI 工作流可视化表单绑定”快速通过现有 `contributes.canvasNodes` / `contributes.pages` 插件机制落地！
