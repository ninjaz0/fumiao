# 专题 G · 声明式视频渲染（Hyperframes / SVML）、词级时间锚定与浏览器视觉几何（源码级剖析）

> **关联排序功能**：`#054`（`F054` 动态字幕样式引擎）、`#074`（`F074` 词级语音转写与说话人分离）、`#139`（`F139` HTML / CSS / GSAP 声明式视频合成与动效渲染引擎）、`#160`（`F160` 文字稿驱动剪辑）、`#166`（`F166` 安全沙箱 Motion Graphics 动效模板系统）、`#179`（`F179` 浏览器端视觉几何智能：人像分割+人脸安全区防字幕遮脸）、`#181`（`F181` 词级锚定声明式视频编排）。
>
> **源码核验样本**：
> - `heygen-com/hyperframes`：`docs/concepts/frame-adapters.mdx`、`packages/engine/src/index.ts`、`packages/producer/src/index.ts`
> - `nexu-io/openmotion`：`hyperframes.ts`
> - `hypit-ai/hypit`：`examples/interview/reference.svml`、`packages/recipe/src/parser.ts`、`packages/media/src/render.ts`
> - `ATH-MaaS/Pixelle-Video`：`pixelle_video/services/frame_html.py`
> - `0xsline/OpenChatCut`：`src/geometry/visual-geometry.ts`
> - 弗淼基准源码：`packages/platform/src/composition/renderer.ts`、`apps/web/canvas-editor/Composition.tsx`

---

## 1. 为什么声明式视频渲染正在取代纯 FFmpeg 滤镜拼接？

传统基于 FFmpeg `drawtext` / `ass` 滤镜的合成器在面对**现代短视频动效字幕（弹簧弹出、逐词卡拉 OK、毛玻璃卡片）、数据信息图、标题卡（Motion Graphics）与品牌排版**时极其痛苦——排版表达力弱、中文字体回退不可控、且所见与所得完全割裂。

2026 年两条最具代表性的开源工程路线脱颖而出：
1. **浏览器可寻址帧引擎（`Hyperframes` + `OpenMotion`）**：直接用标准 HTML / CSS / GSAP / Lottie / Three.js 写视频画面，通过虚拟时钟逐帧寻址渲染成片，彻底免去 Remotion 的 React 编译构建步骤，AI Agent 也能直接生成并实时预览；
2. **多模态声明式标记与词级锚定（`Hypit` SVML + `.svs` Recipe + 强类型渲染 IR）**：把剧本、生成资产 DAG、语音时间轴与动效排版统一到同一份结构化文档，改一个词或翻译一种语言，下游字幕与动画锚点全自动重排。

---

## 2. 可寻址虚拟时钟、CDP 抓帧与沙箱化无头渲染（`Hyperframes` + `OpenMotion`）

### 2.1 确定性寻址协议 `FrameAdapter`（`hyperframes/docs/concepts/frame-adapters.mdx`）
Hyperframes 的第一条铁律是：**渲染器从不“播放”动画，而是按离散帧号精准驱动**：
```ts
interface FrameAdapter {
  id: string;
  init?(ctx: { compositionId: string; fps: number; width: number; height: number }): void | Promise<void>;
  getDurationFrames(): number;
  seekFrame(frame: number): void | Promise<void>; // 必须支持正序、逆序与任意随机寻址
  destroy?(): void | Promise<void>;
}
```
- 内置 `createGSAPFrameAdapter({ id, fps, timeline })` 会先 `timeline.pause()` 冻结墙钟，将整型 `frame` 换算为精确秒数（如 30fps 下 `seekFrame(90) -> 3.0s`）；
- 运行时原生接管 GSAP、CSS Animation、Anime.js、Lottie、Three.js（含光栅预览与路径追踪导出）、Web Animations 与 TypeGPU，并要求模板禁止使用真实墙钟定时器（`setInterval`/`Date.now`）和无种子 `Math.random()`。

### 2.2 抓帧加速、`<video>` 去抖动注入与分布式分片（`hyperframes/packages/{engine,producer}/src/index.ts`）

```mermaid
flowchart LR
  SRC["HTML/CSS/GSAP 合成模板<br/>window.__hf 协议"] --> LOC["编译期本地化 (producer)<br/>远程媒体/字体落地同源 Loopback<br/>isBlockedNetworkHost 防 SSRF"]
  LOC --> PLAN["PlanProtocolV2 分片计划<br/>内容哈希清单 PLAN_V2_HASH_SCHEMA"]
  PLAN --> CAP["多 Worker 并行抓帧<br/>CDP BeginFrame + StaticDedupMemo 静帧去重<br/>VideoFrameInjector 预抽帧绕开 <video> Seek抖动"]
  CAP --> REORDER["FrameReorderBuffer<br/>乱序帧按帧号保序重排"]
  REORDER --> ENC["StreamingEncoder FFmpeg 管道<br/>BT.709 色彩锁定 + faststart / ProRes"]
```

核心工程设计亮点：
1. **四级分层错误契约**（源码头部明文规范）：
   - 编排层（`frameCapture` / `browserManager` / `screenshotService`）直接抛异常；
   - FFmpeg 包装层（`chunkEncoder` / `audioMixer` / `streamingEncoder`）**永不 reject**，统一返回 `{ success, error? }`；
   - 资源清理函数（`releaseBrowser` / `closeCaptureSession` / `FrameLookupTable.cleanup`）吞错防掩盖主异常；
   - 环境探测函数（`resolveHeadlessShellPath` / `detectGpuEncoder`）返回 `T | null | undefined`。
2. **绕开浏览器 `<video>` 实时 Seek 抖动**：浏览器直接对 `<video>` 执行随机 `currentTime` 寻址极慢且常出现黑帧或解码错位。Hyperframes 先通过 `extractVideoFramesRange` 预抽帧建立 `FrameLookupTable`，再用 `createVideoFrameInjector` / `injectVideoFramesBatch` 把精准帧直接注入 DOM，同时对全静帧开启 `StaticDedupMemo` 跳过重复截屏，大幅提速。
3. **编译期资产与字体确定性（防 SSRF + 所见即所得）**：`localizeRemoteMediaSources` 与 `localizeRemoteFontFaces` / `injectDeterministicFontFaces` 将所有远程媒体和字体先本地化到本地仅监听环回的同源静态服（`answerOwnLoopbackHostOnly` + `isBlockedNetworkHost` + `withPublicOnlyProxy` 防 SSRF），并且 `render` 与 `validate` 共用同一条资产路径，确保预览与最终 MP4 像素级一致。
4. **并行乱序重排与分布式 `PlanProtocolV2`**：多 Worker 按 `distributeFramesInterleaved` 交错抓帧，经 `createFrameReorderBuffer` 保序喂入流式 FFmpeg 管道（强制 `SDR_RGB_TO_BT709_FILTER` 锁定 BT.709 色彩空间）；长片支持 `planV2 → renderChunkV2/renderSpan → assembleV2` 三阶段跨机分布式渲染与完整性校验（`PlanV2IntegrityError`）。

### 2.3 宿主机沙箱化子进程与进程组查杀（`openmotion/hyperframes.ts`）
在服务器环境直接运行用户或 AI 生成的 HTML/JS 渲染模板存在极高的凭据泄漏与僵尸 Chromium 风险，`OpenMotion` 给出了生产级防护模板：
- **严禁继承宿主环境变量**：生产渲染专用 `executeIsolated()` 绝不透传 `process.env`，拉起子进程前强制跑 `assertRenderSubprocessEnvClean(options.env)` 白名单校验（杜绝模板脚本窃取数据库密码、S3 AK/SK 或大模型 API Key）；
- **整棵进程树彻底回收**：Unix 下以 `detached: true` 启动并 `process.kill(-child.pid, signal)` 查杀整个进程组，超时（默认 25 分钟）或 `AbortSignal` 先发 `SIGTERM`，5 秒后补发 `SIGKILL`，杜绝孤儿 Chromium/FFmpeg 吃光服务器内存；
- **防并发污染的隔离运行时**：按 `package-lock.json` SHA-256 前 16 位建独立 `runtime/<key>` 目录，用 `open('install.lock', 'wx', 0o600)` 原子文件锁串行初始化依赖；stdout/stderr 采用尾部截断环形缓冲（4 MiB / 64 KiB）防止日志撑爆内存。

---

## 3. SVML 词级锚定脚本、保偏移解析器与强类型渲染 IR（`Hypit`）

### 3.1 词级时间锚定 DSL（`examples/interview/reference.svml`）
`hypit-ai/hypit` 通过版本化标记语法（`<?svml using="@hypit/markup@1"?>`）将语音、生图、生视频、WhisperX 对齐与 HTML 合成统一为一份强类型 DAG，其 `<script id="story">` 段落内嵌了**三类极具巧思的内联时间控制原语**：

| 语法原语 | 源码实例 | 工程作用 |
| --- | --- | --- |
| `\|\|` | `Hey yo! \|\| Is this \|\| Lamborghini \|\| yours?` | 显式声明字幕分块/断句边界，杜绝自动换行把专有名词拦腰截断 |
| `@{anchor!}` | `@{manifest!} Manifest.` / `@{bitcoin!} Bitcoin.` | 绑定词级命名时间锚点，供下游图标弹出、转场、音效精准吸附至该词发音毫秒处 |
| `<展示\|朗读>` | `<2012 \| twenty twelve>` | **字面与发音解耦**：画面字幕显示 `2012`，TTS 合成与 WhisperX 强制对齐按 `twenty twelve` 处理 |

同时在资产层原生支持声明式依赖引用：例如 `<gpt:Image id="shared-view">` 生成基准画面，其他机位通过 `<gpt:Reference image={shared-view.image}/>` 继承场景身份，`<seedance:ReferenceVideo>` 绑定三视角参考图与两路 `<fish:VoiceDesign>` 声音设计，并在 `action` 中以 `@image1/@image2/@image3` 编排硬切机位。

### 3.2 零依赖保偏移 Recipe 解析器（`packages/recipe/src/parser.ts`）
解析样式表 `.svs`（`<sheet version="1" id="..."> dotted.rule.path { prop: value; } </sheet>`）时，`withoutComments()` 在引号/转义感知下把 `/* ... */` 替换为空格但严格保留 `\n`/`\r`，使所有 `RecipeSyntaxError` 与 AST `range/valueRange` 精准指向源码行列号。
> **源码级小坑提醒**：`parser.ts` L193 处理引号串仅做 `value.slice(1, -1)` 而未反转义 `\"` / `\\`，在弗淼若借鉴该 DSL 时应改为 `JSON.parse` 或显式反转义器。

### 3.3 杜绝字体回退与帧率漂移的渲染 IR（`packages/media/src/render.ts`）
- **内容寻址字体栈 `FontStackRef`**：显式按优先级声明不可变 `BlobRef` 列表（仅允许 `font/{otf,ttf,woff,woff2}`，`weight ∈ [1,1000]`，支持按正则校验的 `unicodeRange` 拆分中英文字体分片），**彻底禁止依赖宿主机系统字体隐式回退**；
- **可合成表面 `CompositableSurfaceRef`**：锁定 `colorSpace: "srgb"`、`alphaMode: "opaque" | "straight"`（透明通道硬限 `png/webp/webm`）；视频时长使用**有理数帧率 `frameRate: { numerator, denominator }`** + `frameCount`，根除 23.976/29.97 fps 浮点漂移。

> **对比轻量方案与反面陷阱（`Pixelle-Video` `frame_html.py`）**：`Pixelle-Video` 用静态 HTML 模板 + `<meta name="template:media-width|height">` + `{{param:type=default}}` 参数表单配合 Playwright 截静帧，非常适合低门槛卡片式口播。但其源码存在 3 个高危陷阱：① L351/372 属性名拼写错误（`_browser_loop_id` vs `_browser_loop`）且跨事件循环未关闭旧浏览器实例导致僵尸进程泄漏；② `_replace_parameters` 无 HTML 转义直接字符串拼接；③ 开启 `--no-sandbox` 且未拦截外网请求存在 XSS/SSRF 风险。弗淼**必须以 Hyperframes/OpenMotion 的沙箱隔离标准落地**，绝不照抄裸 Playwright 拼接。

---

## 4. 浏览器端视觉几何：人脸安全区与字幕硬避让（`OpenChatCut`）

在 `0xsline/OpenChatCut/src/geometry/visual-geometry.ts` 中，仅用纯浏览器端计算就解决了“字幕挡住人物下巴、贴图糊在主角脸上”的短视频顽疾：

1. **字幕硬禁区常量**：定义 `CAPTION_RESERVE = 0.16`，构造归一化矩形 `CAPTION_BAND = { x: 0, y: 0.84, w: 1, h: 0.16 }` 作为不可侵占禁区，传入每段区间的 `safeZoneForRange(frames, startSec, endSec, [CAPTION_BAND])` 求解最大可用安全区；
2. **镜头切点优先分段（`segmentBoundaries`）**：有镜头边界时按 `(sceneStart, sceneEnd)` 聚合并过滤 `< 0.4s` 碎片；无切点元数据时降级为最多 12 个均匀分桶（`step = max(0.4, durationSec / 12)`）；
3. **人物站位自动对侧推避（`personFromSubject`）**：当人脸/主体归一化面积 `w * h < 0.02` 时判为 `'none'`；否则取水平中心 `cx = x + w / 2`，`< 0.4` 为 `'left'`、`> 0.6` 为 `'right'`、居中为 `'center'`，自动把画中画/贴图推向人物对侧；
4. **纯客户端派生缓存防文档膨胀**：结果按 `${assetId}:${sourceRevision}:${algorithmVersion}` 存入浏览器 IndexedDB（`openchatcut-geometry/zones`），**绝不写入服务端项目文档**以免污染乐观锁和迁移 Schema；仅在全量采样（`maxSamples === GEOM_MAX_FRAMES`）完成后写缓存，防止预检低采样污染数据；并用 `AbortSignal.any([signal, AbortSignal.timeout(120_000)])` 控时。
> **工程优化提示**：`OpenChatCut` 原版每次读写重新 `indexedDB.open` 且未缓存连接、`catch` 静默吞错；弗淼落地时应封装单例 IDB 连接并显式区分 `AbortError` 与模型加载失败。

---

## 5. 弗淼（Fumiao）架构适配蓝图

| 演进阶段 | 落点代码位置 | 核心落地设计 |
| --- | --- | --- |
| **Phase 1（P1）：词级字幕引擎 + 字体栈固化** | `packages/platform/src/composition/renderer.ts` + 新增 WhisperX/Fun-ASR 插件 | 在镜头旁白支持 `Hypit` 风格的 `\|\|` 断句与 `<展示\|朗读>` 覆写，接入词级对齐时间戳替代当前 `subtitleCues()` 均匀时间切分；采用 `FontStackRef` 将中英字体打包进受控存储，消除不同 Linux 容器渲染缺字/字体漂移。 |
| **Phase 2（P2）：沙箱化声明式 HTML/GSAP 渲染插件** | `plugins/storyboard-html/`（`CompositionPlugin` v2） | 保留现网 `original-storyboard@1.0.0` 纯 FFmpeg 极速通路不变；新增 `storyboard-html@2.0.0` 引入 `window.__hf` 确定性 `FrameAdapter` + 编译期 Loopback 本地化防 SSRF + `OpenMotion` `executeIsolated()` 白名单环境与进程组查杀；分镜头按 `PlanProtocolV2` 并行编码后沿用现网 `concat -c copy`。 |
| **Phase 3（P3）：浏览器视觉几何避让 + 词级锚定编排** | `apps/web/canvas-editor/` | 在前端按需加载 MediaPipe 计算人脸/主体站位与 `CAPTION_BAND` 避让区，派生结果存入单例 IndexedDB 缓存；导出提交时仅将轻量化安全区锚点随导出参数传入后端，不侵入 `canvas_documents` 主文档结构与乐观锁。 |
