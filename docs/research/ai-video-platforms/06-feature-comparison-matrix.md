# 06 · 跨赛道 48 个平台横向功能对比矩阵与协议合规指南

> **说明**：本矩阵将 **弗淼（Fumiao）** 与本次深度调研的 **47 个 GitHub 开源 AI 视频生成平台**（合计 48 行）置于同一套 **18 项产品与工程能力维度** 下进行横向全景对标。所有打标均严格溯源至各仓库 2026-11-24 实时采集的元数据、LICENSE 原文与 README / 目录结构。
>
> **图例**：`✅` 明确支持 ｜ `⚠️` 部分支持 / 有限覆盖 / 规划中 / 依赖商业托管 ｜ `❌` 明确不支持或不在产品定位内 ｜ `❓` 文档未明示
> **协议红绿灯**：🟢 宽松商用（MIT / Apache-2.0） ｜ 🟡 Copyleft 传染（GPL / AGPL） ｜ 🟠 源码可用 / 禁商用 / 限 SaaS / 双协议 ｜ 🔴 无明确协议

---

## 1. 48 个平台 × 18 项核心能力全景对比矩阵

> **18 项列缩写对照**：
> 1.**剧拆**=小说/剧本拆解 ｜ 2.**多集**=多集/剧集管理 ｜ 3.**一致**=角色/资产一致性 ｜ 4.**画布**=无限画布/节点图 ｜ 5.**分镜**=分镜编排 ｜ 6.**首尾**=首尾帧/连续帧 ｜ 7.**3D/镜**=3D预演/运镜控制 ｜ 8.**候选**=多候选对比 ｜ 9.**云API**=多模型云API ｜ 10.**本地GPU**=本地ComfyUI/GPU ｜ 11.**TTS**=TTS配音/音色 ｜ 12.**口型**=口型同步Lip-sync ｜ 13.**BGM**=BGM/音效 ｜ 14.**时间线**=时间线编辑 ｜ 15.**NLE导**=剪映/FCPXML/EDL导出 ｜ 16.**多租户**=多租户/团队空间 ｜ 17.**计费**=积分/计费/成本追踪 ｜ 18.**插件**=插件/Skill/MCP扩展

### 基准参照：本平台

| 平台 | Stars | 协议 | 剧拆 | 多集 | 一致 | 画布 | 分镜 | 首尾 | 3D/镜 | 候选 | 云API | 本地GPU | TTS | 口型 | BGM | 时间线 | NLE导 | 多租户 | 计费 | 插件 |
| --- | --: | :---: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| **★ 弗淼 (Fumiao)** | 基准 | 自研 | ⚠️ | ❌ | ⚠️ | ✅ | ✅ | ✅ | ❌ | ✅ | ✅ | ✅ | ⚠️ | ❌ | ❌ | ❌ | ❌ | **✅** | **✅** | **✅** |

### 赛道一：全流程 AI 短剧 / 漫剧 / 影视分镜制片平台（16 个）

| 平台 | Stars | 协议 | 剧拆 | 多集 | 一致 | 画布 | 分镜 | 首尾 | 3D/镜 | 候选 | 云API | 本地GPU | TTS | 口型 | BGM | 时间线 | NLE导 | 多租户 | 计费 | 插件 |
| --- | --: | :---: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| **OpenMontage** | 82,873 | 🟡 AGPL-3.0 | ⚠️ | ❌ | ⚠️ | ❌ | ✅ | ⚠️ | ⚠️ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ | ❌ | ❌ | ⚠️ | ✅ |
| **Toonflow-app** | 22,669 | 🟢 MIT | ✅ | ✅ | ✅ | ✅ | ✅ | ❓ | ✅ | ❓ | ✅ | ✅ | ⚠️ | ❓ | ⚠️ | ⚠️ | ❓ | ❌ | ❌ | ✅ |
| **huobao-drama** | 17,895 | 🟠 CC-BY-NC-SA | ✅ | ✅ | ✅ | ❌ | ✅ | ❓ | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| **waoowaoo** | 14,975 | 🟠 Elastic-2.0 | ❌ | ❌ | ⚠️ | ⚠️ | ⚠️ | ✅ | ❌ | ⚠️ | ⚠️ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ⚠️ | ⚠️ | ❓ |
| **ViMax** | 13,011 | 🟢 MIT | ✅ | ⚠️ | ✅ | ❌ | ✅ | ⚠️ | ❌ | ✅ | ✅ | ❌ | ⚠️ | ❓ | ⚠️ | ❌ | ❌ | ❌ | ❌ | ⚠️ |
| **Jellyfish** | 7,309 | 🟢 Apache-2.0 | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ | ❌ | ✅ | ⚠️ | ❓ | ❌ | ❌ | ❌ | ❌ | ❌ | ❓ | ❓ | ❓ |
| **printfilm** | 7,174 | 🟢 MIT | ✅ | ✅ | ✅ | ⚠️ | ✅ | ⚠️ | ⚠️ | ❌ | ⚠️ | ❌ | ⚠️ | ❌ | ❓ | ❌ | ❌ | ⚠️ | ✅ | ⚠️ |
| **DramaClaw** | 7,173 | 🟠 Elastic-2.0 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❓ | ✅ | ⚠️ | ❌ | ⚠️ | ⚠️ | ✅ |
| **ArcReel** | 6,738 | 🟡 AGPL-3.0 | ✅ | ⚠️ | ✅ | ❓ | ✅ | ⚠️ | ❓ | ✅ | ✅ | ❓ | ⚠️ | ❓ | ❓ | ⚠️ | **✅** | ❓ | ✅ | ⚠️ |
| **moyin-creator** | 4,870 | 🟡 AGPL-3.0 | ✅ | ✅ | ✅ | ❓ | ✅ | ⚠️ | ⚠️ | ❓ | ✅ | ❓ | ❓ | ⚠️ | ❓ | ❓ | ❓ | ❌ | ❓ | ❓ |
| **LocalMiniDrama** | 2,535 | 🟢 MIT | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ | ⚠️ | ✅ | ⚠️ | ⚠️ | ❓ | ❓ | ❓ | ❓ | ❌ | ❓ | ⚠️ |
| **BigBanana-AI-Director** | 2,480 | 🟠 闭源镜像/NC | ✅ | ✅ | ✅ | ❓ | ✅ | ✅ | ❓ | ✅ | ✅ | ❓ | ⚠️ | ❓ | ⚠️ | ✅ | ⚠️ | ❌ | ❓ | ❓ |
| **VideoClaw** | 1,918 | 🟢 MIT | ✅ | ✅ | ✅ | ❓ | ✅ | ✅ | ⚠️ | ❓ | ✅ | ❓ | ✅ | ⚠️ | ❓ | ❓ | ❓ | ⚠️ | ❓ | ✅ |
| **融光 ai-fusion-video** | 1,812 | 🟢 MIT | ✅ | ✅ | ⚠️ | ✅ | ✅ | ❓ | ❓ | ❓ | ✅ | ✅ | ❓ | ❓ | ❓ | ❓ | ❓ | ✅ | ❓ | ✅ |
| **AID Studio** | 1,749 | 🟢 MIT | ✅ | ⚠️ | ✅ | ✅ | ✅ | ⚠️ | ✅ | ❓ | ✅ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ❓ | ✅ | ✅ | ✅ |
| **LumenX** | 1,506 | 🟢 MIT | ✅ | ❓ | ✅ | ❓ | ✅ | ❓ | ❓ | ✅ | ✅ | ❓ | ✅ | ❓ | ❓ | ✅ | ❓ | ❌ | ❓ | ⚠️ |

### 赛道二：无限画布与节点工作流式多模态 AI 创作平台（10 个）

| 平台 | Stars | 协议 | 剧拆 | 多集 | 一致 | 画布 | 分镜 | 首尾 | 3D/镜 | 候选 | 云API | 本地GPU | TTS | 口型 | BGM | 时间线 | NLE导 | 多租户 | 计费 | 插件 |
| --- | --: | :---: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| **ComfyUI** | 148,357 | 🟡 GPL-3.0 | ❌ | ❌ | ⚠️ | ✅ | ❌ | ⚠️ | ⚠️ | ❓ | ✅ | ✅ | ❓ | ❓ | ✅ | ❌ | ❌ | ⚠️ | ⚠️ | ✅ |
| **InvokeAI** | 29,151 | 🟢 Apache-2.0 | ❌ | ❌ | ⚠️ | ✅ | ❌ | ❓ | ❌ | ❓ | ⚠️ | ⚠️ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ⚠️ |
| **basketikun/infinite-canvas** | 10,624 | 🟢 MIT | ❌ | ❌ | ⚠️ | ✅ | ❌ | ❓ | ❌ | ❓ | ✅ | ❌ | ⚠️ | ❌ | ⚠️ | ❌ | ❌ | ❌ | ❌ | ✅ |
| **Jaaz** | 6,765 | 🟠 Dual双协议 | ⚠️ | ❌ | ✅ | ✅ | ✅ | ❓ | ❌ | ❓ | ✅ | ✅ | ❓ | ❓ | ❓ | ❌ | ❌ | ⚠️ | ⚠️ | ❌ |
| **BeefTV** | 2,629 | 🟠 Source-Avail | ✅ | ❓ | ✅ | ✅ | ✅ | ⚠️ | ❌ | ⚠️ | ✅ | ❌ | ⚠️ | ❓ | ⚠️ | ⚠️ | ❌ | ❌ | ⚠️ | ✅ |
| **影策 open-ai-canvas** | 2,004 | 🟢 MIT | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❓ | ✅ | ❌ | ⚠️ | ❓ | ⚠️ | ✅ | ❌ | ⚠️ | ✅ | ✅ |
| **tigerowo/infinite-canvas** | 1,772 | 🟡 AGPL-3.0 | ❌ | ❌ | ⚠️ | ✅ | ⚠️ | ❓ | ✅ | ⚠️ | ✅ | ❌ | ❓ | ❌ | ❓ | ⚠️ | ❌ | ⚠️ | ❌ | ⚠️ |
| **AICON ai-moive-studio** | 1,668 | 🟢 Apache-2.0 | ✅ | ⚠️ | ⚠️ | ✅ | ✅ | ⚠️ | ❌ | ❓ | ✅ | ❌ | ✅ | ❓ | ❓ | ⚠️ | ❌ | ❓ | ❌ | ❌ |
| **ComfyUI Deploy** | 1,539 | 🟡 AGPL-3.0 | ❌ | ❌ | ❌ | ⚠️ | ❌ | ❌ | ❌ | ⚠️ | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ⚠️ | ❌ | ⚠️ |
| **Conni-X-Pro** | 791 | 🟢 Apache-2.0 | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ⚠️ | ❌ | ⚠️ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ⚠️ | ✅ | ⚠️ |

### 赛道三：一键自动化 AI 短视频 / 解说 / 批量生产引擎（7 个）

| 平台 | Stars | 协议 | 剧拆 | 多集 | 一致 | 画布 | 分镜 | 首尾 | 3D/镜 | 候选 | 云API | 本地GPU | TTS | 口型 | BGM | 时间线 | NLE导 | 多租户 | 计费 | 插件 |
| --- | --: | :---: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| **MoneyPrinterTurbo** | 145,313 | 🟢 MIT | ⚠️ | ❌ | ❌ | ❌ | ⚠️ | ❌ | ⚠️ | ⚠️ | ✅ | ⚠️ | ✅ | ❌ | ✅ | ❌ | ❌ | ❌ | ⚠️ | ✅ |
| **Hypit** | 31,281 | 🟠 Mod-Apache | ❌ | ❌ | ⚠️ | ❌ | ⚠️ | ❓ | ❌ | ⚠️ | ✅ | ⚠️ | ✅ | ❓ | ✅ | ⚠️ | ❌ | ❌ | ⚠️ | ✅ |
| **Pixelle-Video** | 30,467 | 🟢 Apache-2.0 | ⚠️ | ❌ | ⚠️ | ❌ | ⚠️ | ⚠️ | ❌ | ❌ | ✅ | ✅ | ✅ | ⚠️ | ⚠️ | ❌ | ❌ | ❌ | ❌ | ⚠️ |
| **NarratoAI** | 11,916 | 🟢 MIT | ⚠️ | ⚠️ | ❌ | ❌ | ⚠️ | ❌ | ❌ | ❌ | ✅ | ⚠️ | ✅ | ❌ | ✅ | ❌ | **✅** | ❓ | ❌ | ❌ |
| **ShortGPT** | 8,200 | 🟢 MIT | ❌ | ❌ | ❌ | ❌ | ⚠️ | ❌ | ❌ | ❌ | ⚠️ | ❌ | ✅ | ❌ | ❓ | ⚠️ | ❌ | ❌ | ❌ | ⚠️ |
| **MoneyPrinterPlus** | 7,380 | 🟡 GPL-3.0 | ❌ | ❌ | ❌ | ❌ | ⚠️ | ❌ | ❌ | ❌ | ✅ | ⚠️ | ✅ | ❌ | ⚠️ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **story-flicks** | 2,552 | 🔴 无协议 | ⚠️ | ❌ | ❌ | ❌ | ⚠️ | ❌ | ❌ | ❌ | ✅ | ⚠️ | ⚠️ | ❌ | ❓ | ❌ | ❌ | ❌ | ❌ | ❌ |

### 赛道四：多模型聚合与本地算力自部署 AI 视频工作台（7 个）

| 平台 | Stars | 协议 | 剧拆 | 多集 | 一致 | 画布 | 分镜 | 首尾 | 3D/镜 | 候选 | 云API | 本地GPU | TTS | 口型 | BGM | 时间线 | NLE导 | 多租户 | 计费 | 插件 |
| --- | --: | :---: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| **Open-Generative-AI** | 36,035 | 🟢 MIT | ❌ | ❌ | ⚠️ | ✅ | ❌ | ⚠️ | ⚠️ | ❓ | ✅ | ⚠️ | ❓ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ⚠️ |
| **FramePack** | 17,386 | 🟢 Apache-2.0 | ❌ | ❌ | ⚠️ | ❌ | ❌ | ⚠️ | ❌ | ❌ | ❌ | ⚠️ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **WanGP** | 12,205 | 🟠 WanGP-2.0 | ✅ | ⚠️ | ✅ | ❌ | ✅ | ✅ | ⚠️ | ✅ | ⚠️ | ⚠️ | ✅ | ✅ | ✅ | ⚠️ | ❌ | ❌ | ❌ | ✅ |
| **SwarmUI** | 4,805 | 🟢 MIT | ❌ | ❌ | ⚠️ | ✅ | ❌ | ❓ | ❌ | ✅ | ❓ | ✅ | ❌ | ❌ | ⚠️ | ❌ | ❌ | ❓ | ❌ | ✅ |
| **locally-uncensored** | 4,649 | 🟡 AGPL-3.0 | ❌ | ❌ | ✅ | ❌ | ❌ | ✅ | ⚠️ | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ | ❌ | ❌ | ❌ | ⚠️ | ✅ |
| **Freefield** | 1,727 | 🟢 MIT | ❌ | ❌ | ✅ | ❌ | ❌ | ✅ | ✅ | ❌ | ❌ | ✅ | ⚠️ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ✅ |
| **Maestro** | 1,009 | 🟠 WanGP-2.0 | ✅ | ⚠️ | ✅ | ❌ | ✅ | ✅ | ⚠️ | ✅ | ⚠️ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | ✅ |

### 赛道五：开源 AI 视频编辑器、时间线序列器与成片后期平台（7 个）

| 平台 | Stars | 协议 | 剧拆 | 多集 | 一致 | 画布 | 分镜 | 首尾 | 3D/镜 | 候选 | 云API | 本地GPU | TTS | 口型 | BGM | 时间线 | NLE导 | 多租户 | 计费 | 插件 |
| --- | --: | :---: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| **OpenCut** | 99,278 | 🟢 MIT | ❌ | ❓ | ❌ | ❓ | ❓ | ❓ | ❓ | ❓ | ❓ | ❓ | ❓ | ❓ | ❓ | ⚠️ | ❓ | ❓ | ❌ | ⚠️ |
| **HyperFrames** | 89,152 | 🟢 Apache-2.0 | ⚠️ | ⚠️ | ⚠️ | ❌ | ⚠️ | ❓ | ⚠️ | ❓ | ✅ | ⚠️ | ✅ | ⚠️ | ✅ | ✅ | ❌ | ⚠️ | ⚠️ | ✅ |
| **Remotion** | 75,281 | 🟠 Remotion | ❌ | ❓ | ⚠️ | ❌ | ❌ | ❌ | ❓ | ❌ | ❌ | ❌ | ❌ | ❌ | ⚠️ | ✅ | ❌ | ❓ | ❌ | ✅ |
| **OpenMotion** | 15,838 | 🟢 Apache-2.0 | ⚠️ | ❌ | ⚠️ | ❌ | ✅ | ❓ | ⚠️ | ✅ | ✅ | ❌ | ✅ | ❌ | ✅ | ✅ | ❌ | ❌ | ⚠️ | ✅ |
| **OpenCreator** | 14,517 | 🟢 Apache-2.0 | ⚠️ | ❌ | ⚠️ | ❌ | ⚠️ | ❓ | ❌ | ✅ | ✅ | ⚠️ | ✅ | ❌ | ❌ | ⚠️ | ❌ | ❌ | ✅ | ✅ |
| **OpenChatCut** | 3,299 | 🟡 AGPL-3.0 | ❌ | ❌ | ❌ | ❌ | ❌ | ❓ | ⚠️ | ⚠️ | ✅ | ⚠️ | ✅ | ❌ | ✅ | ✅ | **✅** | ❌ | ❌ | ✅ |
| **Clapper** | 2,325 | 🟡 GPL-3.0 | ❓ | ❓ | ⚠️ | ❓ | ⚠️ | ❓ | ❌ | ❓ | ❓ | ❓ | ❓ | ❓ | ❓ | ⚠️ | ❓ | ❓ | ❌ | ❓ |

---

## 2. 全景量化统计与格局规律（47 个竞品实证统计）

对上述 47 个高 Star / 高相关性开源 AI 视频平台的 18 项维度打标进行全量统计，浮现出清晰的行业供给分布与蓝海缺口：

| 维度类别 | 完整支持（`✅`） | 部分支持（`⚠️`） | 代表标杆 | 关键洞察 |
| --- | :---: | :---: | --- | --- |
| **多模型云 API** | **68.1% (32/47)** | 8 | `Open-Generative-AI`, `OpenMontage`, `MoneyPrinterTurbo`, `DramaClaw`, `LumenX` | 2026 年主流已收敛至 Seedance 2.0/2.5、MiniMax H3、Wan 2.7/3.0、Kling V3/4.0、Veo 3.1、FLUX 3 Klein、GPT-Image-2、Seedream 5.0/5.5 |
| **插件 / Skill / MCP 扩展** | **48.9% (23/47)** | 13 | `OpenMontage`, `HyperFrames`, `OpenMotion`, `DramaClaw`, `BeefTV`, `影策`, `Freefield` | **`SKILL.md` + MCP Server** 成为 2026 年统一外部 Coding Agent 与内部画布编排的新事实标准 |
| **分镜编排** | **46.8% (22/47)** | 12 | `DramaClaw`, `Toonflow`, `影策`, `Jellyfish`, `OpenMontage`, `LocalMiniDrama` | 从纯文本 Prompt 列表进化为“原文溯源 + 九宫格/关键帧预审 + 镜头连贯衔接” |
| **角色/资产一致性** | **42.6% (20/47)** | 18 | `DramaClaw`, `Toonflow`, `影策`, `BigBanana`, `WanGP`, `Freefield`, `locally-uncensored` | 演化出 4 条路线：三视图+衣橱参考锁定、免训练多图参考（`character-3`/`@图N`）、本机直训 LoRA、以及 3DGS/白模空间锁景 |
| **小说/剧本拆解** | **40.4% (19/47)** | 9 | `DramaClaw`, `Toonflow`, `huobao-drama`, `ViMax`, `影策`, `BigBanana` | 网文/剧本→分集→资产→分镜已成为赛道一全员标配（赛道一 16 项目中 14 个 `✅`） |
| **TTS 配音 / 音色** | **38.3% (18/47)** | 12 | `MoneyPrinterTurbo`, `WanGP`, `NarratoAI`, `OpenCreator`, `DramaClaw` | 进阶标配已升级至参考音频声音克隆、情感/语速控制、自然语言设计音色与多角色对白 |
| **无限画布 / 节点图** | **34.0% (16/47)** | 3 | `ComfyUI`, `basketikun`, `Toonflow`, `DramaClaw`, `影策`, `BeefTV`, `融光`, `AID Studio` | 头部短剧平台纷纷采用“线性分集流水线 + 无限画布”双轨合一架构 |
| **本地 ComfyUI / GPU** | **27.7% (13/47)** | 14 | `ComfyUI`, `WanGP`, `Maestro`, `Freefield`, `SwarmUI`, `Pixelle-Video`, `融光` | 消费级低显存直跑（MMGPv4 5.9GB）与“ComfyUI 工作流表单化发布为标准模型/应用”成两大主线 |
| **多候选对比** | **27.7% (13/47)** | 8 | `OpenMontage`, `ViMax` (VLM自动挑帧), `Jellyfish`, `WanGP`, `BigBanana`, `SwarmUI` | 高阶形态已升级为 VLM 自动优选（ViMax）与九宫格低成本构图挑帧（BigBanana） |
| **BGM / 音效** | **27.7% (13/47)** | 12 | `OpenMontage`, `WanGP`, `Freefield`, `HyperFrames`, `OpenChatCut`, `MoneyPrinterTurbo` | 支持 AI 生成配乐（Suno/MiniMax Music 3/ACE-Step/Sonilo）及多轨自动闪避（Auto-ducking） |
| **时间线编辑** | **17.0% (8/47)** | 14 | `OpenChatCut`, `HyperFrames`, `OpenMotion`, `Maestro`, `影策`, `BigBanana`, `LumenX` | 主流从“黑盒拼接 MP4”向“浏览器可预览粗剪时间线”或“HTML/Remotion 确定性渲染”演进 |
| **3D 预演 / 运镜控制** | **12.8% (6/47)** | 15 | `Toonflow`, `DramaClaw`, `影策`, `AID Studio`, `tigerowo`, `Freefield` | 成为高客单/高完成度短剧平台拉开代差的新杀手锏（低成本锁定空间、机位与运镜后再进视频模型） |
| **口型同步 (Lip-sync)** | **12.8% (6/47)** | 5 | `Open-Generative-AI`, `WanGP`, `Maestro`, `Freefield`, `OpenMontage`, `locally-uncensored` | 本地开源方案已成熟（LTX-2.5 DubIt、LongCat Avatar 1.6、Wan 2.2 S2V、MuseTalk） |
| **内置商业计费 / 成本追踪** | **12.8% (6/47)** | 11 | `影策`, `printfilm`, `AID Studio`, `ArcReel`, `Conni-X-Pro`, `OpenCreator` | 多数仅做费用预估或简单积分扣减；**金融级账本冻结/幂等结算/对账极为稀缺** |
| **专业 NLE 工程导出** | **6.4% (3/47)** | 1 | `ArcReel`（剪映）、`NarratoAI`（剪映）、`OpenChatCut`（FCPXML） | 极其稀缺但创作者刚需极强——90% 以上平台仍止步于不可精修的 MP4 成片 |
| **企业级多租户团队空间** | **4.3% (2/47)** | 11 | `融光 ai-fusion-video`、`AID Studio`（`影策`/`printfilm`/`Conni-X-Pro` 仅基础多用户） | **绝对蓝海与弗淼最大护城河**！47 个项目中绝大部分是单机本地应用，缺乏严格工作区隔离与权限治理 |

---

## 3. 开源协议合规红绿灯分布（47 个平台精确核验）

若未来考虑参考架构、二次集成、兼容插件或构建合作生态，须严格遵守各项目许可证边界（精确核验数据见 [`data/platforms_metadata.json`](data/platforms_metadata.json)）：

- **🟢 绿灯 · 宽松商用：26 个（55.3%）**
  - **MIT（17 个）**：`MoneyPrinterTurbo`、`OpenCut`、`Open-Generative-AI`、`Toonflow-app`、`ViMax`、`NarratoAI`、`basketikun/infinite-canvas`、`ShortGPT`、`printfilm`、`SwarmUI`、`LocalMiniDrama`、`影策 (open-ai-canvas)`、`VideoClaw`、`融光 (ai-fusion-video)`、`AID Studio`、`Freefield`、`LumenX`。
  - **Apache-2.0（9 个）**：`HyperFrames`、`Pixelle-Video`、`InvokeAI`、`FramePack`、`OpenMotion`、`OpenCreator`、`Jellyfish`、`AICON`、`Conni-X-Pro`。
- **🟡 黄灯 · Copyleft 传染：10 个（21.3%）**
  - **AGPL-3.0（7 个）**：`OpenMontage`、`ArcReel`、`moyin-creator`、`locally-uncensored`、`OpenChatCut`、`tigerowo/infinite-canvas`、`ComfyUI Deploy`（通过网络提供服务即触发源码公开义务，商业闭源需单独购买商业许可）。
  - **GPL-3.0（3 个）**：`ComfyUI`、`MoneyPrinterPlus`、`Clapper`（通过独立服务/节点池 HTTP API 集成可隔离边界，不可闭源静态链接入宿主代码）。
- **🟠 橙灯 · 自定义 / 源码可用 / 限商用 / 双协议：10 个（21.3%）**
  - **Elastic-2.0（禁对外托管 SaaS，2 个）**：`waoowaoo`、`DramaClaw`。
  - **WanGP-Community-2.0（限商业托管/API，2 个）**：`WanGP`、`Maestro`。
  - **其他受限/双协议（6 个）**：`huobao-drama`（CC-BY-NC-SA-4.0 禁商用）、`BigBanana-AI-Director`（BigBanana-Community-1.0 / 闭源非商用镜像）、`BeefTV`（BeefTV-Source-Available-1.0 禁托管转售）、`Jaaz`（社区/商业双协议）、`Hypit`（Modified-Apache-2.0 含商业附加条件）、`Remotion`（Remotion-License，3 人以上营利公司需付费授权）。
- **🔴 红灯 · 无明确开源协议：1 个（2.1%）**
  - `alecm20/story-flicks`（仓库无 LICENSE 文件，默认保留全部著作权）。

---

## 4. 生态边界说明：为什么排除基础模型与纯文本 Skill 仓库？

在广度检索去噪后留存的 274 个 AI 视频/创作候选仓库中，有两类高 Star 项目与 AI 视频高度相关，但**不属于与弗淼同类型的“应用/平台层创作工作台”**，因此未混入上述 47 个平台榜单，但作为重要生态上下文在此说明：

1. **基础视频生成模型与推理权重库**（如 `Wan-Video/Wan2.2`、`Tencent/HunyuanVideo`、`THUDM/CogVideo`、`Lightricks/LTX-2`、`hpcaitech/Open-Sora`、`SkyworkAI/SkyReels-V2`）：属于底层算法引擎，被 `ComfyUI`、`WanGP`、`Freefield`、`Maestro` 以及弗淼的 GPU 节点池集成调用。
2. **纯 Coding Agent 技能包 / 提示词知识库（2026 年爆发的新兴轻量化范式）**：
   - 如 `eternityspring/shuohao-skills`（7.0k ⭐）、`zenstory-ai/drama-skills`（4.9k ⭐）、`lixiaoxiao9888-create/manju-laoli-skill`（3.0k ⭐）、`Vincentwei1021/video-shotcraft`（22.3k ⭐）、`lemomo-ai/lemo-opuscar`（20.4k ⭐）、`JuneYaooo/rea-video`（12.8k ⭐）、`openfilm/openfilm`（9.2k ⭐）、`LearnPrompt/awesome-seedance`（2.6k ⭐）。
   - **趋势意义**：它们本身没有独立 UI、存储或计费系统，而是以 `SKILL.md` 形态寄生在 Claude Code / Codex / OpenClaw 上，把“编剧方法论、分镜提示词规则、导演景别约束”标准化为可安装文本包——这恰恰印证了**弗淼应当开放 `SKILL.md` / 分镜提示词规则包导入，并通过 MCP 暴露画布能力给外部 Coding Agent** 的战略价值！
