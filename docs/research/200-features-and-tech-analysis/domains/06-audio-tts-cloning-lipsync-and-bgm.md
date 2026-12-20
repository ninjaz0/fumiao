# 领域 06 · 音频、多角色 TTS、克隆、口型与混音（20 项深度剖析）

> **领域定位**：“画面决定用户停不停下来，声音决定用户看不看得下去。”弗淼现网仅支持每镜头单条 `<=300` 字旁白且导出时会一刀切替换掉原生视频音轨。本领域用 6 项高性价比 `P0` 能力迅速补齐 **「广播级混音闪避 + 原声保留策略 + 多角色分轨对白 + 零样本克隆 + 免费兜底 TTS + AI 配乐」**，再向口型同步、词级转写与 120 语种出海译配纵深推进。
>
> **梯队分布**：`P0` 6 项 · `P1` 5 项 · `P2` 7 项 · `P3` 2 项（共 20 项，均分 **84.1**，全榜平均分第 3 高）
>
> **关联技术专题**：[专题 A · AAC 编码延迟无损补偿](../tech-deep-dives/A-nle-export-jianying-and-fcpxml.md) · [专题 G · 词级时间锚定与字幕引擎](../tech-deep-dives/G-declarative-video-rendering-and-timeline.md)

---

## 一、本领域 20 项功能总览排序表

| 全榜排名 | 编号 | 梯队 | 总分 | V / U / F / E | 功能名称 | 弗淼接入方式 | 核心对标平台 |
| :---: | :---: | :---: | :---: | :---: | :--- | :--- | :--- |
| `#014` | `F014` | P0 | **90.9** | 9.2 / 8.9 / 9.4 / 8.8 | 旁白/对白触发 BGM 自动闪避（Auto-Ducking）与响度归一化 | Worker FFmpeg滤镜链 | OpenChatCut, OpenMontage |
| `#020` | `F020` | P0 | **90.1** | 8.8 / 8.5 / 9.6 / 9.2 | 原生带声视频模型音轨策略控制（保留原声/叠加/静音替换） | ShotList+storyboard导出 | Maestro, Pixelle-Video |
| `#023` | `F023` | P0 | **89.9** | 9.2 / 9.0 / 9.2 / 8.4 | 参考音频零样本声音克隆（VoxCPM / IndexTTS-2 / CosyVoice / Fish） | TTS插件包+GPU节点 | MoneyPrinterTurbo, NarratoAI, Pixelle-Video, WanGP, LumenX |
| `#027` | `F027` | P0 | **89.5** | 9.3 / 9.1 / 9.0 / 8.2 | 多角色分轨对白配音引擎（按台词说话人自动匹配角色声线） | 后端Worker+Narration升级 | DramaClaw, LumenX, WanGP |
| `#029` | `F029` | P0 | **89.4** | 8.8 / 8.5 / 9.5 / 9.0 | 多引擎云+离线免费TTS路由（Edge TTS免费兜底+商云+本地） | TTS插件矩阵 | MoneyPrinterTurbo, OpenCreator, ShortGPT |
| `#033` | `F033` | P0 | **88.9** | 9.0 / 8.7 / 9.2 / 8.6 | AI 背景音乐（BGM）生成与视频内容驱动配乐 | 插件 .fmplugin.json | MoneyPrinterTurbo, OpenMotion, Freefield, OpenMontage |
| `#043` | `F043` | P1 | **87.8** | 8.6 / 8.2 / 9.4 / 9.0 | 自然语言描述设计原创音色并存入「我的声线库」 | AssetPacks+Breeze/TTS | DramaClaw |
| `#060` | `F060` | P1 | **86.8** | 9.1 / 8.9 / 8.8 / 7.6 | 独立口型同步工作台（Lip-sync：图+音 / 视+音双模式） | 插件/GPU微应用 | Open-Generative-AI, Freefield, WanGP, OpenMontage |
| `#062` | `F062` | P1 | **86.8** | 8.7 / 8.4 / 9.0 / 8.6 | TTS 情感、语速、停顿标签（`[pause: 2s]`）与情绪参考演绎 | TTS插件+Narration前端 | MoneyPrinterTurbo, NarratoAI, OpenCreator |
| `#074` | `F074` | P1 | **85.7** | 8.8 / 8.5 / 8.8 / 8.0 | 词级语音转写与多说话人分离引擎（WhisperX / Fun-ASR） | Worker/GPU服务 | hypit, NarratoAI, OpenCreator, WanGP |
| `#095` | `F095` | P1 | **84.0** | 8.4 / 8.0 / 8.8 / 8.4 | AI 音效（SFX）独立生成与卡点音效库（脚步/爆炸/转场音） | 插件+素材库 | Freefield, OpenMontage, OpenChatCut |
| `#119` | `F119` | P2 | **82.0** | 7.8 / 7.2 / 9.2 / 8.8 | 浏览器内即时旁白录音与多版音轨试听采纳对比 | 前端WebAudio+Narration | OpenChatCut |
| `#120` | `F120` | P2 | **81.9** | 8.3 / 7.8 / 8.6 / 8.0 | 视频原声/人声/伴奏智能分离与降噪增强（Vocal Isolation） | Worker/GPU节点插件 | OpenChatCut, DramaClaw, OpenMontage |
| `#122` | `F122` | P2 | **81.8** | 8.3 / 7.9 / 8.6 / 7.8 | 数字人口播专属流水线（人像图+文稿分句+尾帧衔接） | 画布模板+插件 | Pixelle-Video, VideoClaw, WanGP (LongCat Avatar) |
| `#130` | `F130` | P2 | **81.4** | 7.6 / 7.2 / 9.2 / 8.8 | 克隆参考音频隐私安全隔离与会话级脱敏管控 | Platform安全层 | MoneyPrinterTurbo |
| `#143` | `F143` | P2 | **80.1** | 7.9 / 7.4 / 8.6 / 8.2 | 音频波形可视化微调与变速不变调节点 | 画布前端+FFmpeg atempo | AID Studio, OpenCreator |
| `#146` | `F146` | P2 | **79.6** | 8.5 / 8.0 / 8.2 / 6.8 | 120+ 语种整片视频自动翻译、上下文断句对齐与克隆重配音 | Worker流水线插件 | OpenCreator (KrillinAI), ShortGPT, OpenMontage |
| `#159` | `F159` | P2 | **78.5** | 7.7 / 7.0 / 8.6 / 8.2 | 长篇旁白/有声解说分段合成与跨段语气平滑拼接 | Worker音频管线 | Maestro |
| `#178` | `F178` | P3 | **74.4** | 8.0 / 7.4 / 7.8 / 6.2 | 多人对话指定人脸口型同步与音轨嘴型精修 | GPU节点/云插件 | OpenMontage (Kling Lip Sync), WanGP (TaoMate-FVSR) |
| `#187` | `F187` | P3 | **71.6** | 7.6 / 6.8 / 7.6 / 6.4 | 歌曲/MV 节拍分析、歌词卡点分镜规划与歌手变声换唱 | Worker音频分析+插件 | WanGP, Maestro |

---

## 二、逐项深度功能与技术实现剖析

### 1. P0 必做底座（6 项 — 高 ROI 声画质感跃迁）

#### `#014` (`F014`) 旁白/对白触发 BGM 自动闪避（Auto-Ducking）与响度归一化
- **痛点与价值**：直接叠加 BGM 和人声，要么音乐盖过台词听不清，要么全场音量忽大忽小。这是开发成本极低（不到 100 行 FFmpeg 滤镜链）、但让成片听感直接跃迁到广播级的超级杠杆功能。
- **竞品实现机制**：`OpenChatCut` 与 `OpenMontage` 在混音阶段统一使用 FFmpeg `sidechaincompress`（人声轨作为侧链信号自动把 BGM 压低 10–14 dB，人声一停 300ms 平滑回升）+ EBU R128 `loudnorm` 双遍响度归一化（锁定短视频平台标准 `-14 LUFS`、`TP=-1.5 dBTP`）。
- **弗淼落地方案**：直接增强 `packages/platform/src/composition/renderer.ts` 混音滤镜图：构建 `[bgm][voice]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=350[ducked]` → `amix` → `loudnorm=I=-14:TP=-1.5:LRA=11`，并同步衔接[专题 A §4](../tech-deep-dives/A-nle-export-jianying-and-fcpxml.md)的 AAC 2048 采样延迟补偿，彻底消除爆音与电平波动。

#### `#020` (`F020`) 原生带声视频模型音轨策略控制（保留原声/叠加/静音替换）
- **痛点与价值**：Seedance 2.0/2.5、H3、Veo 3 等新一代视频模型已经能生成极其逼真的雨声、车流、脚步与环境对白；但弗淼当前合成器在存在旁白时会一刀切覆盖原视频音轨，白白浪费了模型生成的高质量声效。
- **竞品实现机制**：`Maestro` 与 `Pixelle-Video` 均提供镜头级音轨混音策略选择器与原声音量滑块。
- **弗淼落地方案**：在分镜数据增加 `audioStrategy: 'replace_with_narration' | 'keep_original' | 'mix'` 与 `originalAudioGain: number (0..1)`；`ShotList.tsx` 一键勾选，`renderer.ts` 按策略动态拼装 `amix` 权重或直通原音轨。

#### `#023` (`F023`) 参考音频零样本声音克隆（VoxCPM / IndexTTS-2 / CosyVoice / Fish）
- **痛点与价值**：每个爆款 IP 短剧或企业品牌都需要独一无二的专属配音员声线，固定系统音色一听就是“AI 营销号味”。
- **竞品实现机制**：`MoneyPrinterTurbo`、`NarratoAI`、`Pixelle-Video`、`WanGP`、`LumenX` 均支持上传 5–15 秒干声 WAV/MP3（+ 可选参考文本）即可零样本克隆音色，既支持 Fish Audio / MiniMax / 豆包云端声音复刻，也支持在本地 GPU 跑开源 `IndexTTS-2` / `CosyVoice 2` / `VoxCPM`。
- **弗淼落地方案**：通过标准语音插件契约同时提供云端克隆插件（Fish/MiniMax/阿里云 CosyVoice）与 GPU 节点池开源克隆桥接器，克隆结果自动注册为工作区私有声线资产（联动 `F032` 角色绑定与 `F130` 声纹安全隔离）。

#### `#027` (`F027`) 多角色分轨对白配音引擎（按台词说话人自动匹配角色声线）
- **痛点与价值**：短剧的核心是双人/多人对手戏对白，单镜头仅支持 1 条旁白无法胜任真正剧情片。
- **竞品实现机制**：`DramaClaw`、`LumenX`、`WanGP` 将镜头台词抽象为有序数组 `dialogues: [{ speakerAssetId, text, emotion, offsetMs, mediaId }]`，系统根据 `speakerAssetId` 自动查表取出该角色绑定的音色/克隆 WAV，并发合成每句干声后按先后顺序+默认气口停顿（如 200ms）混成镜头完整对白轨。
- **弗淼落地方案**：升级 `apps/web/canvas-editor/Narration.tsx` 与分镜模型（兼容旧单条 `narration` 自动升级为 1 条 `speaker='narrator'` 记录），与 `F032` 角色声线绑定形成无缝自动化。

#### `#029` (`F029`) 多引擎云 + 离线免费 TTS 路由（Edge TTS 免费兜底 + 商云 + 本地）
- **痛点与价值**：新用户刚部署好弗淼时可能还没申请商业 TTS Key，如果一上来就因没配 Key 没声音，极大挫伤首次体验。
- **竞品实现机制**：`MoneyPrinterTurbo`、`OpenCreator`、`ShortGPT` 标配免 Key 免费保底引擎（Edge TTS / 本地 Piper / Kokoro）与高阶商用引擎（阿里云 / 豆包 / MiniMax / ElevenLabs）分级路由。
- **弗淼落地方案**：内置开箱即用的轻量免费兜底插件（Node 端轻量 Edge TTS / 本地 Piper），并在插件市场并列提供高表现力商业 TTS 插件，管理员可在工作区设置中指定默认引擎与失败兜底引擎。

#### `#033` (`F033`) AI 背景音乐（BGM）生成与视频内容驱动配乐
- **痛点与价值**：没有 BGM 的成片缺乏情绪张力；找免费版权音乐耗时且容易踩版权坑。
- **竞品实现机制**：`MoneyPrinterTurbo`、`OpenMotion`、`Freefield`、`OpenMontage` 除支持本地免版权曲库外，全面接入 Suno v4 / MiniMax Music 3 / 开源 ACE-Step，部分支持直接看视频节奏自动谱曲。
- **弗淼落地方案**：新增 `plugins/bgm-music/` 插件包接入 MiniMax Music / ACE-Step（GPU 节点池），并在 `Composition.tsx` 增加 BGM 轨选择器（支持一键生成按剧集情绪定制的纯音乐、设置循环淡入淡出并与 `F014` 自动闪避联动）。

---

### 2. P1 高优迭代（5 项）

- **`#043` (`F043`) 自然语言描述设计原创音色并存入「我的声线库」**：对标 `DramaClaw` 与 `Hypit` (`<fish:VoiceDesign>`)。扩展弗淼现有 Breeze 自然语言音色设计能力：输入“沙哑带磁性的 45 岁冷峻侦探男声”，试听满意后一键固化为工作区可复用 `Voice Asset` 并绑定至角色（`F032`），零录音素材捏出整套剧组声优阵容。
- **`#060` (`F060`) 独立口型同步工作台（Lip-sync：图+音 / 视+音双模式）**：对标 `Open-Generative-AI` / `Freefield` / `WanGP` / `OpenMontage`。提供两条刚需通路：① **图+音直出说话视频**（Wan S2V / Infinite Talk / Kling Avatar）；② **已有视频按新对白改口型**（LTX DubIt / LatentSync / Kling Lip-Sync），攻克近景特写台词“对不上嘴”硬伤。
- **`#062` (`F062`) TTS 情感、语速、停顿标签（`[pause: 2s]`）与情绪参考演绎**：对标 `MoneyPrinterTurbo` / `NarratoAI` / `OpenCreator`。统一解析台词内嵌停顿/重音标签（如 `[pause: 0.8s]`）并兼容[专题 G §3.1](../tech-deep-dives/G-declarative-video-rendering-and-timeline.md) `Hypit` 的 `<展示|朗读>` 读音覆写，透传情感强度滑块或参考音频韵律消除机械棒读感。
- **`#074` (`F074`) 词级语音转写与多说话人分离引擎（WhisperX / Fun-ASR）**：对标 `hypit` / `NarratoAI` / `OpenCreator` / `WanGP`。在 Worker/GPU 节点提供标准 ASR 服务，输出精确到毫秒的**词级时间戳 JSON + 说话人标签**，是领域 07 动态逐词字幕（`F054`）、文字稿剪辑（`F160`）与词级锚定（`F181`）的共同基石。
- **`#095` (`F095`) AI 音效（SFX）独立生成与卡点音效库（脚步/爆炸/转场音）**：对标 `Freefield` / `OpenMontage` / `OpenChatCut`。接入 Stable Audio / ElevenLabs SFX / MMAudio（视频直接生同步拟音），并预置常用影视转场与氛围拟音包，按时间点挂入合成音轨。

---

### 3. P2 差异化增强（7 项）

- **`#119` (`F119`) 浏览器内即时旁白录音与多版音轨试听采纳对比**：对标 `OpenChatCut`。利用浏览器原生 `MediaRecorder` 录制真人干声直传私有存储，直接作为镜头旁白或零样本克隆样本，沿用现有多版本试听对比流。
- **`#120` (`F120`) 视频原声/人声/伴奏智能分离与降噪增强（Vocal Isolation）**：对标 `OpenChatCut` / `DramaClaw` / `OpenMontage`。GPU 节点池/Worker 集成 `Demucs` / `UVR` 将视频音轨无损分离为 `vocals.wav` + `accompaniment.wav`，配合 FFmpeg 降噪滤镜保留干净环境音与配乐供多语种重配音。
- **`#122` (`F122`) 数字人口播专属流水线（人像图+文稿分句+尾帧衔接）**：对标 `Pixelle-Video` / `VideoClaw` / `WanGP (LongCat Avatar)`。针对知识付费与企业宣讲长口播，将长文稿按句切分并逐段驱动口型，自动继承上段尾帧防长时间说话人物漂移。
- **`#130` (`F130`) 克隆参考音频隐私安全隔离与会话级脱敏管控**：对标 `MoneyPrinterTurbo` 安全强化。声纹属于敏感生物特征：在平台媒体表标记 `sensitivity: 'voiceprint'`，强制工作区硬隔离、禁止外部匿名分享链接读取、严禁写进诊断日志，并支持「仅本次合成使用、任务终态自动销毁」阅后即焚开关。
- **`#143` (`F143`) 音频波形可视化微调与变速不变调节点**：对标 `AID Studio` / `OpenCreator`。在画布音频节点渲染真实振幅波形，提供 `0.75x–1.5x` 变速不变调（FFmpeg `atempo` 级联）与淡入淡出控制，轻松化解“旁白 5.6 秒而视频只有 5.0 秒”的尴尬尾帧冻结。
- **`#146` (`F146`) 120+ 语种整片视频自动翻译、上下文断句对齐与克隆重配音**：对标 `OpenCreator (KrillinAI)` / `ShortGPT` / `OpenMontage`。串联完整出海流水线：`Demucs 分离人声与背景音 → WhisperX 词级转写 → LLM 带术语表上下文意译 → 零样本克隆原说话人音色重配目标语种 → 自动 atempo 变速对齐画面时长 → 回混原背景音 + 可选改口型`，直接切入短剧出海刚需。
- **`#159` (`F159`) 长篇旁白/有声解说分段合成与跨段语气平滑拼接**：对标 `Maestro`。解除弗淼现网 `Narration` 300 字硬限制：超长解说在 Worker 按语义标点自动切片，带上下文语气提示并发合成后，以 50ms 交叉淡化无缝拼接并产出统一词级时间轴。

---

### 4. P3 长期护城河（2 项）

- **`#178` (`F178`) 多人对话指定人脸口型同步与音轨嘴型精修**：对标 `OpenMontage (Kling Lip Sync)` / `WanGP (TaoMate-FVSR)`。自动检测同框多张人脸边界框，允许将不同说话人的独立 WAV 音轨分别绑定到指定人脸框驱动对口型，并叠加面部超分精修齿唇细节。
- **`#187` (`F187`) 歌曲/MV 节拍分析、歌词卡点分镜规划与歌手变声换唱**：对标 `WanGP` / `Maestro`。基于音频频谱自动提取 BPM 与强拍节拍点，结合带时间轴的 LRC/SRT 歌词自动按拍点切分分镜时长（每个切镜严格踩在鼓点上），并支持 SeedVC 保留原伴奏替换歌手音色，打开 AI 音乐 MV 垂直赛道。
