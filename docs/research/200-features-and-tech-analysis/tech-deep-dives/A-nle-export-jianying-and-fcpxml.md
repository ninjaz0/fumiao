# 专题 A · 剪映草稿（Jianying Draft）、FCPXML 1.10/1.11 导出与 AAC 编码延迟无损修复（源码级剖析）

> **关联排序功能**：`#003`（`F003` 中国大陆版剪映草稿一键打包导出插件）、`#021`（`F021` 专业 NLE 通用工程导出插件 FCPXML 1.11 / EDL）、`#059`（`F059` 合成成片自动化质检门禁）、`#069`（`F069` 重型导出任务并发护栏与资源感知队列隔离）、`#103`（`F103` 音频 AAC 编码器延迟精确补偿防拼接爆音）。
>
> **源码核验样本**：
> - `linyqh/NarratoAI`：`app/services/jianying_draft_builder.py`（L1–453）
> - `ArcReel/ArcReel`：`lib/jianying_draft/basis.py`
> - `0xsline/OpenChatCut`：`src/export/fcpxml.ts`（L1–315）、`remotion/aac-encoder-delay.mjs`
> - `ddcat-ai/open-ai-canvas`：`docs/content/docs/backend/code-map.mdx`
> - 弗淼基准源码：`packages/plugin-sdk/src/contributions.ts`、`packages/original-api/src/storyboard-exports.ts`、`packages/platform/src/composition/renderer.ts`

---

## 1. 为什么「NLE 工程导出」是中文 AI 视频平台的 `#003` 最高杠杆刚需？

在开源 AI 视频平台中，**“生成只是前 70%，剪辑交付是最后 30%”**。`ddcat-ai/open-ai-canvas`（影策）甚至在架构演进中直接**移除了内置手动多轨时间线编辑器**，选择将后端精力聚焦在纯 Go 剪映草稿生成器（`internal/jianying/draft.go`）与流式 ZIP 打包归档（`streamDramaArchive`），把精剪、字幕二次美化与平台调色交还给剪映专业版、Final Cut Pro 与 DaVinci Resolve。

对弗淼而言，落地剪映草稿与 FCPXML 导出有两个立竿见影的价值：
1. **规避过早陷入重型浏览器 NLE 泥潭**：用户在弗淼画布完成分镜、视频与旁白后，1 秒打包进剪映/达芬奇精剪；
2. **契合现有插件导出契约**：弗淼 `packages/plugin-sdk` 与 `storyboard-exports.ts` 已经跑通了异步导出租约与私有存储落盘，只需将导出格式从单一 `mp4` 扩展为 `jianying-zip` 与 `fcpxml-zip`。

---

## 2. 中国大陆版剪映草稿（`draft_content.json`）核心结构与防崩溃护栏

### 2.1 强制目录骨架、时间单位与跨机相对路径占位符（`NarratoAI`）

在 `linyqh/NarratoAI/app/services/jianying_draft_builder.py` 中，可以看到让剪映专业版**跨 Windows / macOS 稳定打开且不报“素材丢失/草稿损坏”**的一整套硬编码兼容规范：

1. **整数微秒时钟**：时间单位严格采用 `MICROSECONDS = 1_000_000`（整数微秒，绝不传浮点毫秒），默认帧率 `fps: 30.0`，JSON 序列化使用紧凑无多余空白的 UTF-8（`separators=(",", ":")`）。
2. **12 个强制预建子目录（`DRAFT_PACKAGE_DIRECTORIES`）**：即使为空也必须存在于 ZIP 包中，否则部分版本的剪映导入会校验失败：
   `qr_upload`、`matting`、`common_attachment`、`Resources/audioAlg`、`Resources/digitalHuman`、`Resources/restore_lut`、`Resources/videoAlg`、`subdraft`、`adjust_mask`、`assets/audio`、`assets/video`、`smart_crop`；并随包内置 1×1 像素兜底 JPEG 封面（`draft_cover.jpg`）防止列表渲染白块。
3. **版本头与 54 键预初始化模板**：
   - 草稿头锁定 `version: 360000`、`new_version: "169.0.0"`、`app_id: 3704`、`app_source: "lv"`、`app_version: "10.6.0"`；OS 字段通过路径驱动器号/UNC 正则动态识别；
   - 根文档 `id` 必须为**大写 36 字符标准 UUID**，而内部节点/片段 ID 使用 **32 字符小写 Hex**；
   - `materials` 对象必须预先初始化全部 **54 个集合键**（`videos`、`audios`、`texts`、`speeds`、`transitions`、`audio_fades`、`loudnesses`、`canvases`、`sound_channel_mappings` 等），`keyframes` 必须预初始化 **8 个集合键**——遗漏空数组键在某些剪映版本上会直接闪退。
4. **跨机器零失链的相对路径协议**：
   - 将所有引用的视频、旁白、BGM 去重拷贝进包内 `assets/video/` 与 `assets/audio/`，对原始文件名做安全字符清洗并在重名时按 `_2`、`_3` 自增后缀；
   - 在 `draft_content.json` 的 `path` 字段中写入剪映官方占位符前缀：
     ```text
     ##_draftpath_placeholder_0E685133-18CE-45ED-8CB8-2904A212EC80_##/assets/video/shot_001.mp4
     ```
   - 只要压缩包内携带该占位符前缀，用户在任意盘符、任意用户名目录下解压拖入 `JianyingPro Drafts` 文件夹，剪映加载时会自动将占位符重写为当前本机绝对路径，彻底解决绝对路径跨机断链问题。

### 2.2 `ffprobe` 毫秒向下取整与越界钳制（杜绝黑屏与崩溃）

AI 生成视频标称 `5.0s`，实际封装流时长常常是 `4.967s` 或 `5.012s`。如果直接把逻辑时长 `5_000_000 μs` 填进剪映 `source_timerange`，超出实际媒体长度哪怕几毫秒都可能导致剪映末尾冻结黑帧或解码报错。

`NarratoAI` 的处理流水线非常值得直接照搬：
```python
# 1. ffprobe 读取真实媒体时长（秒），向下取整到整毫秒避免浮点进位超限
actual_sec = int(max(probed_duration, 0.0) * 1000) / 1000.0
# 2. 对每个片段的裁剪区间执行钳制：_clamp_duration_to_media
clamped_sec = min(requested_sec, floor_ms(max(actual_sec - source_start_sec, 0.0)))
# 3. 转为整数微秒写入 source_timerange 与 target_timerange
```

### 2.3 确定性缓存失效基线（`ArcReel` `basis.py`）

大型剧集打包几十个高清视频为剪映 ZIP 的 I/O 与压缩开销极高。`ArcReel/ArcReel/lib/jianying_draft/basis.py` 为此设计了一套教科书级别的确定性缓存键模型 `ArtifactBasis`：

```mermaid
flowchart LR
  ID["产物标识三元组<br/>(episode, timeline_id, narration)"] --> BASIS["规范化 ArtifactBasis<br/>kind='artifact-jianying-draft', v1"]
  TL["Timeline Content<br/>剔除非渲染字段 reason 后<br/>canonical_json_bytes SHA-256"] --> BASIS
  UNITS["分镜素材摘要<br/>presentation digest / manual_upload / unavailable"] --> BASIS
  BGM["BGM 资产指纹<br/>(null 时整键省略)"] --> BASIS
  BASIS --> HASH["产物缓存键 SHA-256<br/>jianying_draft.{narration}.zip"]
  CLIENT["客户端本机路径 / 剪映版本号<br/>(排除在 Basis 外，下载时动态绑定)"] -.->|"不触发重打包"| ZIP["最终交付 ZIP"]
  HASH --> ZIP
```

关键工程智慧：
- **剥离非渲染字段**：计算时间线哈希前先 `clip.pop("reason", None)`，防止 AI 注释/批注变动触发无意义的重新打包，序列化强制 `allow_nan=False` 杜绝非法浮点；
- **区分旁白模式产物身份**：`narration ∈ {"without_narration", "with_narration"}`，两条输出路径独立缓存互不覆盖；
- **下载期解耦客户端元信息**：本地目标路径与客户端偏好版本不参与构建哈希，大幅提升多成员重复下载同一集草稿时的缓存命中率。

### 2.4 浏览器端大 ZIP 流式下载与无解压预览（`open-ai-canvas`）

在 `ddcat-ai/open-ai-canvas`（`code-map.mdx`）中，为了避免几百 MB 的草稿 ZIP 在浏览器 `fetch().blob()` 导致标签页 OOM：
- 后端使用边读边压缩的流式归档器（`streamDramaArchive`），不落地整份临时 ZIP；
- 前端用隐藏 `<form>` 提交到不可见 `<iframe>` 触发浏览器原生流式落盘下载；
- 需要在线预览 ZIP 内清单时，利用 `zip-entries.ts` 基于 HTTP `Range` 请求只读取 ZIP 末尾的 **Central Directory（中央目录）** 即可随机索引单个文件，无需全包下载——与弗淼现网私有媒体已经完备支持的 HTTP Range 能力天然契合。

---

## 3. FCPXML 1.10 / 1.11 通用专业工程导出（`OpenChatCut` `fcpxml.ts`）

`0xsline/OpenChatCut/src/export/fcpxml.ts`（315 行）将专业 NLE 工程导出实现为一个**纯同构函数 `TimelineState -> string`**（零 DOM、零文件系统、零系统时钟依赖），同时兼容 Final Cut Pro 与 DaVinci Resolve，并踩平了 5 个业界最高频的深坑：

1. **有理数帧刻度（Rational Time）**：
   - 所有时间均通过 `rationalTime(frames, fps)` 输出标准分数（如 `150/30s` 或 `1001/24000s`），彻底杜绝 23.976 / 29.97 / 59.94 fps 下毫秒浮点累积漂移导致的音画逐帧错位。
2. **轨道泳道（Lane）双向映射规则（`buildLaneOf`）**：
   - 视频轨自下而上分配正整数泳道：主视频轨为 Spine，叠层视频 V1 → `lane="1"`、`videoTracks.length - vIdx` 依次向上；
   - 音频轨自上而下分配负整数泳道：A1 → `lane="-1"`、`-(aIdx + 1)` 依次向下。
3. **坑 1 · 变速片段的 `<timeMap>` 入点时钟陷阱**：
   - 当片段存在恒定倍速（`speed != 1`）时，FCPXML 规范要求 `<asset-clip>` 的 `start` 必须换算到**变速后的 retimed clock**（`retimedClipTimes`），否则导入达芬奇或 FCP 后片段入点会整体错位 `speed × inPoint`。
4. **坑 2 · 同一源文件的音视频能力提升**：
   - 若同一个 MP4 文件先被音频轨注册为 `audio` 资产，随后又被视频轨引用，必须在资产去重表里把 `existing.kind` 提升为视频（`hasVideo="1"`），否则 FCP/达芬奇导入时视频画面将全部渲染为黑屏。
5. **坑 3 · 文字稿删词片段拆分与 XML 1.0 清洗**：
   - 经过文字稿剪辑剔除停顿/废话的音频片段，按 `keptSegments(...)` 拆分为多段连续 `<asset-clip>`，保留无损原始媒体引用便于后期拉回；
   - 所有文本节点做 XML 1.0 非法控制字符剔除，注释过滤 `--`，资源 ID 统一加 `id-` 满足 XML `NCName` 语法要求；
   - 浏览器端 Motion Graphics 动效节点优先关联预渲染的 ProRes 4444 Alpha 透明视频 `id-mg-{key}`，未预渲染时降级生成命名 `<gap>` 占位块提示剪辑师。

---

## 4. AAC 2048 采样编码延迟（Encoder Delay）无损修复（`OpenChatCut`）

### 4.1 为什么多镜头拼接会出现“咔哒爆音”与累积音画失步？

当使用 `libfdk_aac` 或原生 `aac` 编码器生成每段分镜音频（48 kHz）时，编码器会在音频流最前端插入 **2048 个静音预热样本（priming samples，约 42.67 ms）**。如果在生成或转封装（如 ADTS → MP4）过程中丢失了 MP4 容器的 Edit List（`elst`）原子，解码器会把这 2048 个样本当作真实音频播放（首包 `pts = 0`）：
- 单镜头仅偏差 42.7 ms 肉眼不易察觉；
- 一旦 20 个分镜经 `concat -c copy` 首尾拼接，总音画偏移会累积到 **850 ms+**，且接缝处因静音间隙产生刺耳“咔哒”断续感！

### 4.2 `aac-encoder-delay.mjs` 的零重编幂等修复方案

`OpenChatCut/remotion/aac-encoder-delay.mjs` 给出了一段极其优雅、完全无损（`-c copy`）且**严格幂等**的修复流程：

```bash
# 1. ffprobe 仅探测首个音频包，O(1) 开销极低
ffprobe -v error -select_streams a:0 \
  -show_entries stream=codec_name,sample_rate:packet=pts \
  -read_intervals %+#1 -of json <input.mp4>

# 2. 判定条件：仅当 codec_name === 'aac' 且 firstPacketPts >= 0（缺少负向 priming 偏移）时才执行修复
#    若已修复过（firstPts < 0 或含标准 elst），直接短路返回，确保幂等

# 3. 计算偏移量 offset = 2048 / sampleRate (48kHz 下为 0.0426667s)，零重编重写 elst 原子并前置 moov
ffmpeg -y -i <input.mp4> \
  -itsoffset -0.04266667 -i <input.mp4> \
  -map 0:v? -map 1:a:0 \
  -c copy -movflags +faststart <input.tmp.mp4>
# 4. 原子 rename 覆盖原文件
```

这套机制可在弗淼单个分镜入库归一化或总合成前作为标准过滤器运行，**零音质损失、毫秒级耗时、彻底消除拼接音画漂移**。

---

## 5. 弗淼（Fumiao）架构适配蓝图

| 改造维度 | 涉及文件 / 模块 | 具体落地设计 |
| --- | --- | --- |
| **导出插件契约扩展** | `packages/plugin-sdk/src/contributions.ts` | 扩展 `contributes.exporters[]`，新增 `format: "mp4" \| "jianying-zip" \| "fcpxml-zip"`。QuickJS 沙箱只负责将规范化分镜 DTO 编译为纯文本 JSON（剪映草稿骨架）或 FCPXML 1.11 字符串（严格满足 16MB / 100ms 沙箱预算），不触碰大媒体字节。 |
| **Worker 媒体验证与流式打包** | `packages/platform/src/composition/`、`packages/original-api/src/storyboard-exports.ts` | Worker 接管重 I/O：① 对所有引用资产跑 `ffprobe` + 毫秒向下取整防越界；② 对 AAC 音频镜头执行幂等 `aac-encoder-delay` 校验与无损 `elst` 修复；③ 沿用 `ArcReel` `ArtifactBasis` 计算 `export_basis_hash` 命中已有私有导出资产直接秒返回；④ 未命中时按 `Storage.stream(key)` 流式组装 ZIP（预建 12 目录 + `##_draftpath_placeholder_..._##` 相对路径 + 兜底封面）直写私有对象存储，不占双倍磁盘与大内存。 |
| **并发护栏与状态机复用** | `apps/worker/src/main.ts`、`packages/original-api/src/storyboard-exports.ts` | 复实现有 `storyboard_export_objects` 的 `unstarted → uncertain → settled` 状态机与租约续期；将 `jianying-zip`/`fcpxml-zip`/`mp4` 划入独立 BullMQ `fumiao-export` 低并发队列，避免重导出挤占普通生图/生视频通道。 |
| **前端无 OOM 下载** | `apps/web/canvas-editor/Composition.tsx` | 提供「导出剪映草稿（含/不含旁白）」「导出 FCPXML 1.11」「导出 MP4」三个并列交付动作；大 ZIP 采用受工作区鉴权的一次性短时签名下载链接走浏览器原生流式下载，并在导出前展示预检（缺失素材/超长片段自动标红提示）。 |
