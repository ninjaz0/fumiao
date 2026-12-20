# 弗淼（Fumiao）200 项高价值功能排序与开源平台源码级技术实现深度分析报告

> **调研基准**：基于对 GitHub 上 **47 个高星开源 AI 视频生成平台**的功能全景普查（参见兄弟目录 [AI 视频平台全景调研](../ai-video-platforms/README.md)），并进一步拉取 **21 个标杆仓库完整目录树 + 70 份真实生产源码文件** 进行代码级拆解，结合弗淼现有架构（Next.js 16 + React 19 + `@xyflow/react` + NestJS 11 + PostgreSQL 18 + Redis 8/BullMQ + QuickJS `.fmplugin.json` 沙箱插件 + Pull `/agent` GPU 算力池 + 单次结算账本）系统提炼、量化评分并排序出 **200 项最值得建设的功能**。

---

## 一、快速导航与文档结构

```text
docs/research/200-features-and-tech-analysis/
├── README.md                                            # 本总览报告：Top 30、十大领域地图、八大技术专题与分期路线图
├── 00-ranking-methodology-and-master-200.md             # 量化评分模型与 #001–#200 完整排序总表
├── data/
│   ├── features_200.json                                # 200 项结构化数据集（含四维分/复杂度/对标平台/实现机制）
│   └── features_200.csv                                 # Excel/BI 可直接导入的 UTF-8-BOM 数据表
├── domains/                                             # 十大业务领域深度报告（每份 20 项，共 200 项全覆盖）
│   ├── 01-script-novel-and-multi-episode.md             # D01 小说/剧本拆解与多集剧集管理
│   ├── 02-character-asset-and-consistency.md            # D02 角色/场景/道具资产与跨镜一致性
│   ├── 03-infinite-canvas-and-node-workflow.md          # D03 无限画布性能、节点编排与双轨同步
│   ├── 04-storyboard-director-and-3d-previz.md          # D04 智能分镜、导演控制与3D预演台
│   ├── 05-video-image-models-and-vfx-apps.md            # D05 多模型生态、视频编辑与特效微应用
│   ├── 06-audio-tts-cloning-lipsync-and-bgm.md          # D06 音频、多角色TTS、克隆、口型与混音
│   ├── 07-timeline-post-production-and-nle-export.md    # D07 多轨时间线精剪、动效与NLE工程导出
│   ├── 08-ai-agent-mcp-and-skills-ecosystem.md          # D08 AI Agent、MCP协议与SKILL.md生态
│   ├── 09-local-gpu-comfyui-and-compute-pool.md         # D09 本地GPU、ComfyUI微应用与算力池
│   └── 10-enterprise-billing-collab-and-growth.md       # D10 企业级商业化、可观测、容错与增长
└── tech-deep-dives/                                     # 八大核心技术专题（100% 真实源码级架构拆解 + 弗淼蓝图）
    ├── A-nle-export-jianying-and-fcpxml.md              # 专题 A：剪映草稿、FCPXML 1.10/1.11 与 AAC 编码延迟无损补偿
    ├── B-3d-previz-and-director-world.md                # 专题 B：浏览器 3D 预演工作台与 3DGS 导演片场
    ├── C-agent-mcp-proposals-and-skills.md              # 专题 C：Agent 提案、MCP 隔离编辑会话、Skills 市场与防 PPT 质检
    ├── D-comfyui-workflow-as-app-and-gpu-pool.md        # 专题 D：ComfyUI 工作流即微应用、WanGP 低显存分窗与 Swarm 调度
    ├── E-canvas-performance-and-dual-track-sync.md      # 专题 E：大画布 LOD、实体级增量保存、本地像素蒙版与双轨同源
    ├── F-character-consistency-and-video-continuity.md  # 专题 F：角色圣经、宫格选镜、VLM 挑帧与长会话自动压缩
    ├── G-declarative-video-rendering-and-timeline.md    # 专题 G：Hyperframes 声明式帧引擎、SVML 词级锚定与浏览器视觉几何
    └── H-durable-workflows-billing-and-guardrails.md    # 专题 H：持久工作流、计费风控冲正、HTTP/2 SSE 解耦与硬编管线
```

---

## 二、量化排序模型与全局分布

所有 200 项功能均按四维加权模型打分，并严格映射至四个执行梯队（详细定义与完整 200 项总表见 [00-ranking-methodology-and-master-200.md](00-ranking-methodology-and-master-200.md)）：

$$\text{Score} = \text{round}\!\bigl((0.30 V + 0.25 U + 0.25 F + 0.20 E) \times 10,\; 1\bigr)$$

- **$V$（商业与用户价值，30%）**：对出片质量、留存、团队付费与降本增效的直接贡献；
- **$U$（行业紧迫度，25%）**：2026 开源/商业视频平台刚需普及率与竞品代差紧迫程度；
- **$F$（弗淼架构契合度，25%）**：能否复用弗淼现有 QuickJS 沙箱插件、Pull GPU 节点池、乐观并发画布、私有媒体与单次结算账本；
- **$E$（工程性价比，20%）**：投入产出比与上线周期。

### 梯队总览（200 项）

| 梯队 | 排名区间 | 数量 | 定位与建议周期 |
| :--- | :---: | :---: | :--- |
| **P0 · 近期必做** | `#001` – `#040` | **40 项** | 1–6 周立即攻坚：补齐主力模型、剪映/FCPXML 交付、混音对白、三视图一致性、MCP/提案式 Agent、ComfyUI 槽位器与商业可观测大盘 |
| **P1 · 高优迭代** | `#041` – `#100` | **60 项** | 6–14 周稳步推进：大画布增量保存与多版本历史、超分续写、口型同步、动态字幕与硬编质检、蜂群亲和调度、RBAC 与审片交付 |
| **P2 · 差异化增强** | `#101` – `#160` | **60 项** | 3–6 月拉大护城河：ComfyUI VFX 特效微应用矩阵、轻量多轨时间线、HTML/GSAP 声明式渲染、120 语种译配、WanGP 低显存与百变体批产 |
| **P3 · 长期护城河** | `#161` – `#200` | **40 项** | 6–12 月前瞻卡位：3D 白模预演与 3DGS 片场、词级锚定编排、视觉几何避让、LoRA 一键训练、实时去噪预览与 A2A 协议 |

### 十大业务领域全景统计

| 编号 | 业务领域 | P0 | P1 | P2 | P3 | 领域均分 | 头号标杆功能 | 深度分析报告 |
| :---: | :--- | :---: | :---: | :---: | :---: | :---: | :--- | :--- |
| `D10` | 企业级商业化、可观测、容错与增长 | 5 | 9 | 4 | 2 | **85.1** | `#005` 管理后台运营可观测大盘 | [查看领域 10](domains/10-enterprise-billing-collab-and-growth.md) |
| `D05` | 多模型生态、视频编辑与特效微应用 | 7 | 2 | 7 | 4 | **84.2** | `#001` 火山方舟 Seedance 2.0/2.5 插件 | [查看领域 05](domains/05-video-image-models-and-vfx-apps.md) |
| `D06` | 音频、多角色TTS、克隆、口型与混音 | 6 | 5 | 7 | 2 | **84.1** | `#014` 旁白触发 BGM 自动闪避与归一化 | [查看领域 06](domains/06-audio-tts-cloning-lipsync-and-bgm.md) |
| `D02` | 角色/场景/道具资产与跨镜一致性 | 4 | 7 | 6 | 3 | **83.7** | `#009` 角色标准三视图与定妆照一键生成 | [查看领域 02](domains/02-character-asset-and-consistency.md) |
| `D03` | 无限画布性能、节点编排与双轨同步 | 3 | 9 | 6 | 2 | **83.3** | `#007` 画布框选分镜建工作流组局部重跑 | [查看领域 03](domains/03-infinite-canvas-and-node-workflow.md) |
| `D08` | AI Agent、MCP协议与SKILL.md生态 | 4 | 6 | 6 | 4 | **82.9** | `#012` Fumiao MCP Server (Streamable HTTP) | [查看领域 08](domains/08-ai-agent-mcp-and-skills-ecosystem.md) |
| `D09` | 本地GPU、ComfyUI微应用与算力池 | 3 | 7 | 5 | 5 | **82.2** | `#008` 可视化 ComfyUI 工作流槽位映射器 | [查看领域 09](domains/09-local-gpu-comfyui-and-compute-pool.md) |
| `D07` | 多轨时间线精剪、动效与NLE工程导出 | 2 | 5 | 8 | 5 | **81.7** | `#003` 中国大陆版剪映草稿一键打包导出 | [查看领域 07](domains/07-timeline-post-production-and-nle-export.md) |
| `D04` | 智能分镜、导演控制与3D预演台 | 5 | 5 | 4 | 6 | **81.1** | `#010` 批量生成前 Precheck 与积分确认 | [查看领域 04](domains/04-storyboard-director-and-3d-previz.md) |
| `D01` | 小说/剧本拆解与多集剧集管理 | 1 | 5 | 7 | 7 | **79.9** | `#026` 解除 12 镜头上限升级多集项目树 | [查看领域 01](domains/01-script-novel-and-multi-episode.md) |

---

## 三、全榜 Top 30 核心必做功能清单

> Top 30 几乎全部具备 **高用户感知 + 高商业付费意愿 + 高度复用弗淼现有架构** 特征，其中 31.5% 的 200 项功能（63 项）可直接通过 `.fmplugin.json` 插件或 ComfyUI 微应用无侵入接入，另 18 项落在 GPU 节点池扩展。

| 排名 | ID | 总分 | 领域 | 功能名称 | 弗淼接入方式 | 核心对标平台 |
| :---: | :---: | :---: | :---: | :--- | :--- | :--- |
| `#001` | `F001` | **96.4** | D05 | [火山方舟 Seedance 2.0/2.5 + Seedream 5.0/5.5 官方沙箱插件包](domains/05-video-image-models-and-vfx-apps.md) | 插件 `.fmplugin.json` | DramaClaw, Toonflow-app, huobao-drama |
| `#002` | `F002` | **94.8** | D05 | [阿里云 DashScope 通义万相 Wan 2.7/3.0 + HappyHorse 官方插件包](domains/05-video-image-models-and-vfx-apps.md) | 插件 `.fmplugin.json` | LumenX, Pixelle-Video, VideoClaw |
| `#003` | `F003` | **93.9** | D07 | [中国大陆版剪映草稿（`draft_content.json`）一键打包导出插件](domains/07-timeline-post-production-and-nle-export.md) | 导出器插件 | ArcReel, NarratoAI |
| `#004` | `F004` | **93.8** | D05 | [可灵 Kling V3/4.0（含 Omni 多参考）与 Vidu Q3 官方插件包](domains/05-video-image-models-and-vfx-apps.md) | 插件 `.fmplugin.json` | LumenX, LocalMiniDrama, OpenMotion |
| `#005` | `F005` | **93.4** | D10 | [管理后台运营可观测大盘（渠道成功率、P95耗时、成本与收入毛利）](domains/10-enterprise-billing-collab-and-growth.md) | 管理后台+PG聚合 | 影策, AID Studio |
| `#006` | `F006` | **92.9** | D05 | [OpenRouter / New API 统一多模态媒体聚合网关插件](domains/05-video-image-models-and-vfx-apps.md) | 插件 `.fmplugin.json` | waoowaoo, DramaClaw, printfilm |
| `#007` | `F007` | **92.2** | D03 | [画布框选分镜建「工作流组」并按需勾选局部整组重跑](domains/03-infinite-canvas-and-node-workflow.md) | 画布前端+批量API | LocalMiniDrama |
| `#008` | `F008` | **91.9** | D09 | [可视化 ComfyUI 工作流槽位映射器（导入API JSON→零代码发布为模型）](domains/09-local-gpu-comfyui-and-compute-pool.md) | GPU插件页+node-pool | ai-fusion-video, Freefield, Conni-X-Pro |
| `#009` | `F009` | **91.7** | D02 | [角色标准三视图（正/侧/背）与定妆照一键自动生成](domains/02-character-asset-and-consistency.md) | 画布前端+AssetPacks | Toonflow-app, 影策, LumenX, BigBanana |
| `#010` | `F010` | **91.7** | D04 | [批量生成前强制「Precheck 预检与积分确认弹窗」](domains/04-storyboard-director-and-3d-previz.md) | 画布前端+estimate | Jellyfish, huobao-drama, ArcReel |
| `#011` | `F011` | **91.6** | D02 | [提示词内 `@角色名`/`@场景名`/`@图N` 自动补全与参考图挂载](domains/02-character-asset-and-consistency.md) | 画布前端+H3Prompt | huobao-drama, LocalMiniDrama, moyin-creator |
| `#012` | `F012` | **91.5** | D08 | [Fumiao MCP Server（Streamable HTTP + 工作区 Scoped Token）](domains/08-ai-agent-mcp-and-skills-ecosystem.md) | NestJS MCP网关 | OpenChatCut, DramaClaw, OpenMotion, BeefTV |
| `#013` | `F013` | **91.0** | D09 | [跨 ComfyUI 工作流切换自动触发 `POST /free` 显存卸载保护](domains/09-local-gpu-comfyui-and-compute-pool.md) | GPU节点桥接器 | Freefield |
| `#014` | `F014` | **90.9** | D06 | [旁白/对白触发 BGM 自动闪避（Auto-Ducking）与响度归一化](domains/06-audio-tts-cloning-lipsync-and-bgm.md) | Worker FFmpeg滤镜 | OpenChatCut, OpenMontage |
| `#015` | `F015` | **90.9** | D10 | [项目/工作区三段式预算控制（预估→锁定→核销 + 月度上限告警）](domains/10-enterprise-billing-collab-and-growth.md) | Platform账本扩展 | OpenMontage, ArcReel |
| `#016` | `F016` | **90.8** | D04 | [双分镜链路并行（经典首尾帧连贯 + 全能 `@图N` 多参考）](domains/04-storyboard-director-and-3d-previz.md) | 画布前端+分镜模型 | LocalMiniDrama, VideoClaw, ArcReel |
| `#017` | `F017` | **90.8** | D08 | [工作区导入与在线编辑标准 `SKILL.md` / ZIP 技能包](domains/08-ai-agent-mcp-and-skills-ecosystem.md) | 后端DB+插件/Chat | DramaClaw, huobao-drama, BeefTV, 影策 |
| `#018` | `F018` | **90.3** | D08 | [提案式画布 Agent（读上下文→输出节点/连线+积分提案→审批落图）](domains/08-ai-agent-mcp-and-skills-ecosystem.md) | ChatWorkspace+API | DramaClaw, BeefTV, 影策, OpenChatCut |
| `#019` | `F019` | **90.2** | D04 | [九宫格/四宫格低成本构图预览与单格裁切作为首帧](domains/04-storyboard-director-and-3d-previz.md) | 画布前端+Prompt | BigBanana, LocalMiniDrama, moyin-creator |
| `#020` | `F020` | **90.1** | D06 | [原生带声视频模型音轨策略控制（保留原声/叠加/静音替换）](domains/06-audio-tts-cloning-lipsync-and-bgm.md) | ShotList+导出器 | Maestro, Pixelle-Video |
| `#021` | `F021` | **90.0** | D07 | [专业 NLE 通用工程导出插件（FCPXML 1.11 / EDL）](domains/07-timeline-post-production-and-nle-export.md) | 导出器插件 | OpenChatCut |
| `#022` | `F022` | **90.0** | D02 | [角色/场景/道具资产锁定态与跨集/跨画布全局继承](domains/02-character-asset-and-consistency.md) | 后端DB+AssetPacks | 影策, BigBanana, DramaClaw |
| `#023` | `F023` | **89.9** | D06 | [参考音频零样本声音克隆（VoxCPM / IndexTTS-2 / CosyVoice / Fish）](domains/06-audio-tts-cloning-lipsync-and-bgm.md) | TTS插件+GPU节点 | MoneyPrinterTurbo, NarratoAI, WanGP |
| `#024` | `F024` | **89.9** | D10 | [内容审核拦截「提示词自动中性化重试」与等价模型智能降级](domains/10-enterprise-billing-collab-and-growth.md) | Worker容错层 | Pixelle-Video, huobao-drama |
| `#025` | `F025` | **89.7** | D05 | [模型能力感知动态表单引擎（自动联动合法画幅/分辨率/时长/参考槽）](domains/05-video-image-models-and-vfx-apps.md) | plugin-sdk+前端 | waoowaoo, huobao-drama, LumenX |
| `#026` | `F026` | **89.5** | D01 | [解除 12 镜头上限并升级多集/分场项目树（项目→季→集→场）](domains/01-script-novel-and-multi-episode.md) | 后端API+DB+前端 | DramaClaw, BigBanana, 影策, huobao-drama |
| `#027` | `F027` | **89.5** | D06 | [多角色分轨对白配音引擎（按台词说话人自动匹配角色声线）](domains/06-audio-tts-cloning-lipsync-and-bgm.md) | 后端Worker+Narration | DramaClaw, LumenX, WanGP |
| `#028` | `F028` | **89.5** | D04 | [跨镜头自动尾帧继承与重叠帧去重连续衔接](domains/04-storyboard-director-and-3d-previz.md) | Worker+videoFrame | 影策, VideoClaw, WanGP |
| `#029` | `F029` | **89.4** | D06 | [多引擎云 + 离线免费 TTS 路由（Edge TTS 免费兜底+商云+本地）](domains/06-audio-tts-cloning-lipsync-and-bgm.md) | TTS插件矩阵 | MoneyPrinterTurbo, OpenCreator, ShortGPT |
| `#030` | `F030` | **89.2** | D04 | [结构化导演分镜参数面板（景别/机位/运镜/灯光/景深/情绪）](domains/04-storyboard-director-and-3d-previz.md) | 画布前端+Shot模型 | LocalMiniDrama, moyin-creator, 影策 |

---

## 四、八大源码级技术专题提炼（他山之石与避坑清单）

所有源码分析均基于实际拉取核验的 **70 份开源源码文件**，杜绝泛泛而谈，直击数据结构、数学公式、并发状态机与线上隐患：

| 专题 | 核心剖析内容（源自真实代码） | 对弗淼最值得直接复用的工程模式 |
| :---: | :--- | :--- |
| **[专题 A](tech-deep-dives/A-nle-export-jianying-and-fcpxml.md)** | `NarratoAI` 剪映草稿 54 键模板 + 相对路径占位符；`ArcReel` `ArtifactBasis` 缓存基线；`OpenChatCut` FCPXML 1.10 与 AAC 2048 采样延迟无损修复 | 扩展 `contributes.exporters[]`（QuickJS 出骨架，Worker 流式打包 + `ffprobe` 毫秒向下取整防黑屏 + 幂等 `elst` 修复） |
| **[专题 B](tech-deep-dives/B-3d-previz-and-director-world.md)** | `DramaClaw` 3DGS `.sog` 强制配对 `collision.glb` + 色标追踪道具；`AID Studio` SSOT 与瞬时层解耦 + 半开帧区间 + `PrevizCommand[]`；`Toonflow` 画布白模节点 | 3D 场景单建 `documents(kind='previz')` 严禁塞入画布 JSON；Phase 1 懒加载白模节点回传画布，Phase 2 走 Range 流式 3DGS |
| **[专题 C](tech-deep-dives/C-agent-mcp-proposals-and-skills.md)** | `OpenChatCut` 三表隔离编辑会话；`BeefTV` 5 态计划机 + `AsyncLocalStorage` 拦截 `source.version` 漂移；`OpenMontage` 6 维防 PPT 门禁 & Fail-Closed 闸门；`OpenMotion` 未知态禁重提与 3 点 `framemd5` 导出校验 | PG 持久化 MCP 隔离草稿会话；为画布 Agent 引入版本漂移熔断、只建图开关与 3 点 Seek 成片硬验收 |
| **[专题 D](tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md)** | `Freefield` `app.json` + 零执行 BFS 静态工作流导入器 + 换模 `POST /free` + GPU 预检防回退 CPU；`ai-fusion-video` 版本哈希灰度；`WanGP` 同余分窗 + 升余弦无痕融合；`SwarmUI` `ReserveModelLoad` 防换模乒乓 | 升级 Pull GPU 节点池：静态槽位导入、换模按指纹清显存、调度器引入 `loaded_model_key` 亲和性与预留锁 |
| **[专题 E](tech-deep-dives/E-canvas-performance-and-dual-track-sync.md)** | `BeefTV` 三方合并 `DocumentPatch`（68 个服务端权威产物白名单）+ 16-bit 定点 Alpha 红膜局部重绘 + 两阶段单次消费目录令牌；`LocalMiniDrama` 强类型 DAG 与批内 `temp_id` 事务总线 | `canvases.ts` 升级实体增量 Patch 消解百节点并发 409；列表↔画布共享同一文档源与批前单次深拷贝事务总线 |
| **[专题 F](tech-deep-dives/F-character-consistency-and-video-continuity.md)** | `moyin-creator` 6 层角色圣经编译 + 宫格像素布局计算 + 双态防超卖并发队列；`ViMax` VLM 裁判挑帧、上下文参考图选择器与长会话自动压缩 | 扩展 `AssetPacks` 落地三视图/衣橱/6 层身份编译；引入九宫格低成本抽卡与长剧上下文防遗忘压缩 |
| **[专题 G](tech-deep-dives/G-declarative-video-rendering-and-timeline.md)** | `Hyperframes` 可寻址 `FrameAdapter` + Loopback 本地化防 SSRF + `PlanProtocolV2`；`OpenMotion` 零继承环境变量沙箱 + 进程组查杀；`Hypit` SVML 词级锚定与 `FontStackRef`；`OpenChatCut` 浏览器端 MediaPipe 人脸安全区 | 词级字幕支持 `\|\|` 断句与内容寻址字体栈；远期以 `CompositionPlugin` v2 隔离进程落地 HTML/GSAP 声明式动效渲染 |
| **[专题 H](tech-deep-dives/H-durable-workflows-billing-and-guardrails.md)** | `WaooWaoo` 契约治理 CI + 1s 心跳取消 + Caddy HTTP/2 解耦 SSE；`ArcReel` 同源分档估价 + Singleflight；`open-ai-canvas` Fail-Closed 重试门禁 + `RestoreRefundedBilling` 冲正；`AID Studio` 防竞态报价 Hook；`OpenChatCut` 硬编两阶段 `-c:v copy` 封装 | 榨干现有 PG + BullMQ 底座：按负载拆四队列池 + 1s Redis 取消通道 + 强化 `ProviderError.certainty` 与冲正流水 + 补齐前端 `AbortController` |

---

## 五、面向弗淼的 4 阶段工程演进路线图

```mermaid
flowchart LR
  S1["阶段 1 · P0 商业闭环与交付突破 (1–6 周)<br/>• Seedance/Wan/Kling/OpenRouter 官方插件 (#001/#002/#004/#006)<br/>• 剪映草稿 & FCPXML 导出插件 (#003/#021)<br/>• 多集树 + 局部重跑 + 三视图/@参考 (#007/#009/#011/#026)<br/>• BGM闪避 + 原声策略 + 多角色配音 + 克隆 (#014/#020/#023/#027)<br/>• MCP + 提案Agent + SKILL.md + ComfyUI槽位器 (#008/#012/#017/#018)<br/>• 运营毛利大盘 + 预算锁 + Precheck (#005/#010/#015)"]
  S2["阶段 2 · P1 团队规模化与工业质检 (6–14 周)<br/>• 实体增量 Patch + 多版本树 + 自动布局 (#046/#047/#080)<br/>• 角色衣橱 + 6层圣经 + 上下文自动装配 (#056/#061/#088)<br/>• 超分补帧 + 续写 + 口型同步 + 词级字幕 + 硬编/质检 (#053/#054/#057-#060)<br/>• MCP隔离会话 + Checkpoint审批闸 + 蜂群亲和调度 (#064/#075/#081)<br/>• RBAC + 审片中心 + 加密交付链 + MOCK演示 (#044/#045/#073/#078)"]
  S3["阶段 3 · P2 差异化护城河矩阵 (3–6 月)<br/>• ComfyUI VFX微应用全家桶(动作迁移/扩图/换人/擦除/去背)<br/>• 轻量多轨精剪 + HTML/GSAP声明式渲染 + 文字稿剪辑 (#131/#139/#160)<br/>• 120语种译配 + 百变体批产Agent + WanGP低显存桥接 (#108/#124/#146)<br/>• i18n解耦 + C2PA合规水印 + 社媒发布插件 (#117/#142/#156)"]
  S4["阶段 4 · P3 空间片场与前沿范式 (6–12 月)<br/>• 360°全景取景 → 3D白模节点 → 3DGS片场 (#171/#188/#198)<br/>• 词级锚定编排 + 浏览器人脸安全区 (#179/#181)<br/>• 算力池一键训LoRA + 实时去噪流 + 异构算力 (#162/#191/#194)"]
  S1 --> S2 --> S3 --> S4
```

### 三条最高优先级架构建议（直接决定研发效率）
1. **死守“插件优先”边界**：200 项功能中有 **63 项（31.5%）** 可直接通过 `.fmplugin.json` / ComfyUI `app.json` 微应用落盘，严禁把模型厂商细节、剪映导出骨架或特定 VFX 写死进核心引擎 `packages/platform`，始终遵守 `AGENTS.md` 规定的依赖方向；
2. **先交付 NLE（剪映/FCPXML），再做轻量在线时间线**：`影策` 等实战项目已证明在 AI 平台早期重资产造浏览器 NLE 极易拖垮主线；先用 `#003` + `#021` 满足专业剪辑师的交付刚需，待主链路跑通后再按需演进 `#131` 轻量精剪与 `#139` 声明式动效；
3. **榨干现有 PG + BullMQ + 单次结算账本，暂不引入重型 Temporal**：弗淼现网的租约续期、Outbox 与单次结算账本已比绝大多数开源竞品稳健得多；按[专题 H](tech-deep-dives/H-durable-workflows-billing-and-guardrails.md)补齐“BullMQ 四池隔离 + 1s 取消通道 + `ProviderError.certainty` + `RestoreRefundedBilling` 冲正 + HTTP/2 SSE”，即可用不到 1/5 的运维复杂度达到企业级稳定性。
