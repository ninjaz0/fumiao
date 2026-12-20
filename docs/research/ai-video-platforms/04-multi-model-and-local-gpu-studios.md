# 04 · 赛道四深度调研：多模型聚合与本地算力自部署 AI 视频工作台

> **赛道定位**：本赛道直接对标弗淼（Fumiao）的**“多模型统一接入（云端 API + 自建 GPU 节点池）+ 消费级/自托管算力推理 + 垂直多模态工具矩阵”**能力。既涵盖聚合数百云端商业模型的开源替代台（`Open-Generative-AI`），也囊括 2026 年本地 GPU 视频生成生态最强的核心引擎与超级应用（`WanGP`、`Maestro`、`FramePack`、`SwarmUI`、`locally-uncensored`、`Freefield`）。
>
> **数据采集时间**：2026-11-24（GitHub 实时元数据 + 7 个仓库完整 README / 源码目录 / LICENSE 一手核验）。

---

## 1. 赛道全景排行

| # | 项目仓库 | Stars | Forks | 语言 | 核验协议 | 协议评级 | 最近更新 | 核心一句话定位 |
| :-: | --- | --: | --: | --- | --- | :---: | --- | --- |
| 1 | [`Anil-matcha/Open-Generative-AI`](https://github.com/Anil-matcha/Open-Generative-AI) | **36,035** | 3,887 | JavaScript | MIT | 🟢 宽松 | 2026-11-23 | 开源无审查 Runway/Kling 替代台：15 个垂直 Studio（含口型/节点流/换身/摄影词典）+ 420+ 云端聚合模型 + 桌面双本地引擎 |
| 2 | [`lllyasviel/FramePack`](https://github.com/lllyasviel/FramePack) | **17,386** | 1,626 | Python | Apache-2.0 | 🟢 宽松 | 2025-10-16 | NeurIPS 2025 帧上下文打包抗漂移实现：**6GB 笔记本显存渐进生成 13B 级 60 秒长视频** + 逐段实时 Latent 预览 |
| 3 | [`deepbeepmeep/WanGP`](https://github.com/deepbeepmeep/WanGP) | **12,205** | 1,353 | Python | WanGP-Community-2.0 | 🟠 自定义协议 | 2026-11-24 | “GPU Poor”终极本地多模态超级应用（v20.12）：MMGPv4 **5.9GB 跑 1080p 15s MiniMax H3** + Showrunner 10 分钟 AI 制片厂 + 交互世界 + MCP |
| 4 | [`mcmonkeyprojects/SwarmUI`](https://github.com/mcmonkeyprojects/SwarmUI) | **4,805** | 510 | C# | MIT | 🟢 宽松 | 2026-11-22 | 前 StableSwarmUI：C#/.NET **多 GPU 蜂群（Swarm）并行调度** + 极简表单/原始 ComfyUI 节点图双模 + 大规模 Grid 对比 |
| 5 | [`PurpleDoubleD/locally-uncensored`](https://github.com/PurpleDoubleD/locally-uncensored) | **4,649** | 409 | TypeScript | AGPL-3.0 | 🟡 传染 | 2026-11-23 | Tauri v2 + Rust 零终端全合一桌面工作室：无感自动托管 ComfyUI + 12 引擎发现 + **本机直训角色 LoRA** + 手机 App 远程连家卡 |
| 6 | [`neuregex/freefield`](https://github.com/neuregex/freefield) | **1,727** | 194 | Python | MIT | 🟢 宽松 | 2026-11-20 | **100% 开源权重版 Higgsfield on ComfyUI**：120 个图/视/VFX/音频微应用（一文件夹一 `app.json`）+ 按秒缩容至零（Modal/RunPod/本地） |
| 7 | [`Blizaine/Maestro`](https://github.com/Blizaine/Maestro) | **1,009** | 124 | Python | WanGP-Community-2.0 | 🟠 沿用 WanGP | 2026-11-24 | 基于 WanGP v4.2 的“Studio + Director + 非破坏性多轨 Editor”一体化本地制片台（透明 ProRes 4444 + 可选 ComfyUI + Tailscale 移动端控制） |

---

## 2. 逐项深度技术与产品拆解

### 2.1 `Anil-matcha/Open-Generative-AI`（36.0k ⭐ · 15 工作室云端大聚合 + 桌面双本地引擎）
- **定位与形态**：Next.js 14 + React 18 + Electron 桌面端 + Docker Compose（MIT 协议）。主打替代 Midjourney / Runway / Kling / Pika 等多平台订阅。
- **核心功能拆解**：
  - **15 个垂直 Studio 矩阵**：Image、Video、Audio（15+ 文生音乐/Remix）、Clipping（长片自动高光切片）、VibeMotion、**LipSync（9–15 个图+音 / 视+音专用口型同步模型：Infinite Talk / Wan 2.2 S2V / LTX-2.3 Lipsync / Sync / LatentSync 等）**、Recast（主体换身）、Cinema（6 机身/11 镜头/6 焦段/3 光圈提示词翻译器）、Marketing、**Workflow（开源子模块 `Vibe-Workflow` 拖拽节点流编辑器）**、Agent、DesignAgent（画布设计代理）、Apps、AiInfluencer、McpCli。
  - **420+ 模型单一事实源（`models.js`）**：云端经 Muapi.ai 统一两步异步 REST 聚合 Flux / Nano Banana 2（最多 14 图有序参考）/ Seedream 5.0 / Midjourney v7 / Kling v3 / Sora 2 / Veo 3 / Wan 2.6 / Seedance 2.0（9 参考 + Extend 续写）/ MiniMax Hailuo / Runway Gen-3 / Grok Imagine。
  - **桌面端异构混合卸载**：内置 `sd.cpp` 跑本机生图，通过本地 CLI 或 **远程 MCP (`streamable-http`)** 让 Apple Silicon Mac 将重型视频任务卸载到局域网 NVIDIA/AMD GPU 主机或 RunPod/Vast.ai 上运行的 `Wan2GP`。
- **局限**：Web/Docker 版强绑定单一商业聚合商 Muapi.ai；全部历史、上传与 API Key 仅存浏览器 `localStorage`，无服务端数据库、无多租户与计费（白标转售属闭源商业服务）；无剧本/分镜/时间线。

---

### 2.2 `lllyasviel/FramePack`（17.4k ⭐ · 消费级 6GB 显卡 60 秒长视频技术标杆）
- **定位与形态**：NeurIPS 2025 论文官方极简实现（Apache-2.0，仅 7 个顶层文件，Python + Gradio + 自研 `diffusers_helper`，提供 Windows 一键 `.7z` 整合包）。
- **核心技术与体验亮点**：
  - **Frame Context Packing（恒定长度帧上下文打包）**：将历史帧压缩进固定算力窗口，打破显存随帧数爆炸瓶颈，让 **13B 级视频扩散模型在 6GB 显存笔记本上渐进生成 60 秒 / 30fps / 1800 帧长视频**（提供原始防漂移版与顺向 FramePack-F1）。
  - **分段渐进输出 + 实时 Latent 预览**：每生成一段立即延长输出视频并显示下段预览，解决长视频“盲等数十分钟才发现抽废”的体验痛点。
  - **透明量化/加速劣化评测**：实测披露 TeaCache 虽将 4090 从 2.5s/帧提到 1.5s/帧，但约 30% 案例会损伤画质与运动，指导用户“开 TeaCache 试创意，关闭出成片”。
- **局限**：单点 I2V 算法工具，仅支持 NVIDIA RTX 30/40/50 系，无音频/分镜/剪辑/多模型，单条 60 秒视频全精度耗时仍长达数十分钟至数小时。

---

### 2.3 `deepbeepmeep/WanGP`（12.2k ⭐ · 2026 本地全模态与低显存推理绝对王者！）
- **定位与形态**：截至 2026 年 11 月迭代至 **v20.12**，已从早期“Wan2.1 低显存 UI”进化为覆盖**视频 + 图像 + 语音/克隆 + 音乐 + 3D + 可探索交互世界 + 10 分钟 AI 制片厂 + 后期流水线**的本地全模态超级引擎（同时充当 `Open-Generative-AI` 和 `Maestro` 的底层推理引擎！）。
- **核心能力全景（极度值得弗淼 GPU 节点池深入研究！）**：
  - **MMGPv4 + Chunker 极限显存工程**：低至 **4GB VRAM** 跑部分模型；**Smart Inputs Chunker** 让 **MiniMax H3 1080p 15s 音画同出视频仅需 8GB VRAM**（降速仅 1–2%），**Extreme Chunker** 再压至 **5.9GB VRAM**；自研 **WGPKernels**（RTX 20XX 跑 LTX-2.5 VAE 提速 4.8–6.8×）、**SageGP**（RTX 50XX）、**Q4 KV Cache**、**Infinite Sliding Windows**（打破 3,000 帧上限，内存恒定无限续镜）；兼容老旧 GTX 10XX / RTX 20XX–50XX 及 AMD RDNA 2–4。
  - **最全本地开源多模态模型矩阵**：
    - 视频：MiniMax H3 全家桶（FL2VA 首尾帧+音频 / Ref2VA 多参考+音频 / pi-H3 2–4 步 / FastH3 Omni / H3 HyperFlow Flash 14B / H3 Singularity / H3 Regenerate 2K）、LTX-2/2.3/2.5、Wan 2.1/2.2/Animate 2/VACE、HunyuanVideo 1.5、LongCat Avatar 1.6（单/双人说话头像）、Viggle Remake（编辑 1–4 帧+遮罩重制视频保留原动作/音轨）。
    - 图像与 3D：H3-Image（最多 16 图参考）、Flux 3 Klein、Fibo 2.0、MOSS Image、Krea 2、Qwen Image 2.1；Hunyuan3D 2.1、TRELLIS.2、TripoSplat（导出 PLY）、Depth Anything 3、Qwen3.5 GLB 3D Coder；**交互世界 Hy-Nomas 8B / EVOKE Turbo 14B**（8GB 显存即可 WASD 漫游并录制取景、保存 `.wgpworld`）。
    - 音频/TTS/口型/后期：Fish Audio Drama 3、ZONOS3 Mini（43 语种+3 人对话+情绪+克隆）、MOSS-TTS、Qwen3 TTS、H3 Voice Clone、Index TTS2/2.5、SeedVC（歌声变声/合唱换唱保口型）、Ace Step XL / Minimax Music / Stable Audio 3 / MMAudio、Nemotron 8 人说话人分离转写；TaoMate-FVSR 音轨引导最多 5 人嘴型精修；DLSS 5 / RIFE / FlashVSR+ Turbo / RelayVSR / SeedVR2 超分插帧。
  - **Showrunner（`/showrunner/` 全屏 AI 制片厂）+ Media Flow + Deepy Prime**：
    - Showrunner 从 Brief/歌曲自动做最长 **10 分钟** MV/短片/绘本：固定角色卡（脸/服/声）+ 固定场景图 → **Draft (480p) → Final 无损升频对比** → **Deep Review 逐镜质检修复** → 即时无渲染预览时间线（叠标题/字幕/音量均衡）+ 版本分支。
    - Deepy Prime 本地 Agent 支持受限 Python 沙箱生成精准图表/字幕/小游戏（`.wgpapp`），支持导入 **`SKILL.md` / ZIP** 并通过带 OAuth 的 **MCP Server** 实时可视化外部 Agent 操作。
- **局限**：**WanGP Community License 2.0 / 非商用评估条款**限制托管商用 API；CUDA/PyTorch/Triton/SageGP 依赖矩阵复杂；不支持 macOS Apple Silicon；无多租户与 NLE 工程导出。

---

### 2.4 `mcmonkeyprojects/SwarmUI`（4.8k ⭐ · C#/.NET 多 GPU 蜂群调度与 Comfy 双模引擎）
- **定位与形态**：前 Stability AI `StableSwarmUI`，MIT 协议，采用 **C# / .NET 8** 主控网关 + LiteDB + 托管 Python ComfyUI / A1111 后端。
- **核心亮点**：
  - **多 GPU 蜂群（Swarm）并行调度**：原生调度多张/多机 GPU 为同一任务并行出图/出片，尤其擅长大规模 **Grid Generator 参数网格对比** + PickScore / 美学自动打分；
  - **双层渐进 UI**：普通用户用简洁 Generate 表单（自动编译生成 ComfyUI 工作流，支持 MiniMax H3 / Wan / LTX-2 / Flux / ACE-Step），高级用户直接切换原始 Comfy Workflow 节点图；
  - **合规透明**：自定义节点安装前主动预警非 FOSS 协议风险。
- **局限**：影视全流程能力缺失（无剧本、分镜、配音、时间线，原生 LLM 尚未内置）；双运行时（.NET + Python 3.10–3.12）增加部署复杂度。

---

### 2.5 `PurpleDoubleD/locally-uncensored`（4.6k ⭐ · Tauri v2 零终端全托管本地工作室）
- **定位与形态**：**Tauri v2 + Rust** + React 19 + 全自动无感托管 ComfyUI（Win/Linux，macOS 走原生 Metal）+ 自研 `llama.cpp` LU Engine + 可选付费云 GPU（LU Labs Cloud）+ 原生 Android 客户端，AGPL-3.0 协议。
- **核心亮点**：
  - **极致降门槛 + 生态零浪费**：自动发现本机已装的 **12 种本地推理引擎**（Ollama / LM Studio / Jan / vLLM / llama.cpp 等）直接复用磁盘权重；自动安装/修复/升级 ComfyUI 但完全隐藏节点图，用清晰功能通道暴露图/视频（FramePack/Wan 2.1/2.2/Hunyuan/LTX-2.3，支持首尾帧、续写、运动控制、Wan 2.2 S2V 说话角色、ACE Step 音乐与 3D）。
  - **本机 Character Studio 直训 LoRA**：普通用户在桌面点选照片即可用本机显卡训练角色/风格/姿态 LoRA 并热加载多 LoRA 滑块堆叠。
  - **家卡移动化闭环**：Android APK 端侧离线对话 + QR 码/6 位密码局域网或 Cloudflare 隧道远程调用家中 PC 显卡。
- **局限**：AGPL-3.0 强传染；无影视多镜头剧本/分镜/时间线/多租户；仅面向个人桌面设备。

---

### 2.6 `neuregex/freefield`（1.7k ⭐ · MIT 100% 开源权重版 Higgsfield on ComfyUI！）
- **定位与形态**：MIT 协议，Node (Comfy SDK) + Web + Gateway (`POST /free` 跨应用切换自动清显存) + ComfyUI，**零闭源 API、100% 开源权重**，可一键部署 RunPod / Vast.ai、Modal（按秒计费缩容至零）或个人 24GB+ NVIDIA PC（一行 PowerShell）。
- **极其惊艳的工程范式（与弗淼插件化思想高度同构！）**：
  1. **“一个文件夹即一个微应用（Zero Per-App Code）”**：全部 **120 个应用**（39 独立工作流 + 5 IC-LoRA + `morph` + 72 电商/广告/风格模板 + 2 冒烟测试）均由 `apps/<name>/app.json` + ComfyUI API Workflow 自动派生出前端表单、参数校验、模型下载、VRAM 显存图谱、自动化测试与文档！
  2. **覆盖商业特效平台的顶级开源组合**：FLUX 3 Klein + BFL 9B Prompt Upsampler、LTX-2.5 22B（+ 11 个 IC-LoRA：Clean Plate / Day-to-Night / Water / Transition / Cameraman v2 复刻运镜 / Ingredients 拼图成片 / In-Outpainting 重构画幅 / SDR-to-HDR 10-bit / DubIt 音画配音改词 / Talking Head）、MiniMax H3（音画视频/续写/CrossView 三维重拍机位）、Wan 2.2 Fun Camera、Wan 2.1 + 24 个物理特效 LoRA（Bullet Time/Cakeify/Dolly Zoom）、SCAIL-2 + SAM 3.1（视频换人）、Wan Animate 2（动作迁移）、SeedVR2 超分、BiRefNet 逐帧抠图、MiniMax Music 3 + Stable Audio 3。
  3. **可验证的真机 GPU Lab 基准 + 免训练 Soul ID**：每个应用自带真机实测示例（含耗时与峰值显存，CI 用 CPU ComfyUI 全量校验 120 个工作流合法性）；`character-3` 用 3 张照免训练跑人物一致仅 13s（L40S 成本 $0.007）。
- **局限**：定位单点创意特效/广告微应用集合，无多镜头分镜/时间线/多用户计费；硬门槛 24GB+ CUDA 13 显卡（重型 H3/Reshoot/Cinema Video 需 48GB L40S 或 Modal）。

---

### 2.7 `Blizaine/Maestro`（1.0k ⭐ · WanGP 底座上的全套“Studio + Director + 多轨 Editor”）
- **定位与形态**：构建在 `WanGP`（MMGPv4）之上，通过 Pinokio 一键安装，截至 2026-11-23 已发布 **v4.2.0**（沿用 WanGP 协议）。
- **核心功能亮点**：
  - **三合一本地制片台**：**Studio**（多模态图/视/音生成 + 可预览 Recipes 配方库 + 16 图有序参考 + H3 2–4 步快速采样 + 实时 Tiny VAE 去噪流预览 + 波形/胶片条裁切后再引用）+ **Director**（歌曲/故事→镜头计划→角色/声线/关键帧→多片段分镜→歌手换声保留伴奏→SRT 歌词导出→自动修复失败镜头且保留已接受片段）+ **非破坏性多轨 Editor**（视频/音频/动画标题、裁剪、转场、变速、音量、色度键抠像、**透明通道 ProRes 4444 MOV 导出**、把时间线镜头发回 AI 重生、可撤销 Auto-edit 计划）。
  - **硬件自适应 Auto-Tune + 可选 ComfyUI + Tailscale 移动端控制**：首次启动按 GPU/VRAM/RAM 自动标定最安全时长与卸载档位；可选复用现有 ComfyUI 模型目录和类型化 API 工作流；支持 **Local / Tailscale 鉴权远程 MCP** 与手机/平板响应式远程操控并推送完成通知。
- **局限**：强绑定 NVIDIA CUDA（不支持 AMD/macOS）与 Pinokio 生态；首次权重下载高达 50–300GB；沿用 WanGP 协议且无多租户计费。

---

## 3. 赛道四核心洞察（对弗淼 GPU 节点池与插件生态的直接启示）

1. **弗淼 GPU 节点池（`plugins/gpu` + `example-node-pool`）已选对了 2026 年最核心的开源视频技术栈（MiniMax H3 + ComfyUI）**，但赛道四的工程实践揭示了 4 个立竿见影的演进方向：
   - **声明式“工作流即微应用”映射（借鉴 `Freefield` 的 `app.json` + ComfyUI API Workflow）**：弗淼已有 `.fmplugin.json` + 宿主统一渲染表单 + `example-node-pool`，可进一步让管理员上传任意 ComfyUI API JSON 并通过可视化槽位映射直接自动发布为 Studio 模型或画布微应用（如视频抠图、重打光、运镜复制、超分、换装），并记录实测峰值显存与切换自动 `/free` 释放显存；
   - **对接 `WanGP` 低显存推理内核 / MMGPv4 方案**：让弗淼的自建 GPU 节点支持在 8–12GB 消费级显卡跑 MiniMax H3 / LTX-2.5 / Flux 3 Klein，大幅降低团队自建算力机硬件门槛；
   - **补齐视频后期特效与口型同步微能力**（借鉴 `Open-Generative-AI` & `Freefield`）：通过插件形态快速上线独立 Lip-sync（LTX-2.5 DubIt / Infinite Talk / Wan S2V）、视频超分（SeedVR2 / FlashVSR+）、视频去背（BiRefNet）与单图相机光学预设；
   - **引入生成中实时预览与前置素材裁剪**（借鉴 `Maestro`）：在长耗时视频任务上传参考音视频前，支持波形/胶片条快速截取 3/5/10 秒参考片段而不改动原素材。
