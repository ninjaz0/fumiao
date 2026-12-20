# 领域 09 · 本地 GPU 算力池、ComfyUI 集成与开源模型调度（20 项深度剖析）

> **领域定位**：弗淼现网最具前瞻性的底层王牌之一，就是**原生 Pull 模式 `/agent` GPU 算力节点池协议**（`packages/plugin-sdk/src/node-pools.ts`、`plugins/gpu/`）——私有机房/工作站显卡无需暴露公网 IP 与内网穿透即可安全接入集群。本领域聚焦将这套算力底座从“手写 JSON 接入”进化为 **“零代码导入 ComfyUI 工作流 + `POST /free` 显存免疫 + 多卡蜂群亲和调度 + Serverless 弹性溢出 + WanGP 低显存兼容”** 的全栈算力操作系统。
>
> **梯队分布**：`P0` 3 项 · `P1` 7 项 · `P2` 5 项 · `P3` 5 项（共 20 项，均分 **82.2**）
>
> **关联技术专题**：[专题 D · ComfyUI 工作流即微应用、低显存分窗与多机 GPU 蜂群调度（源码级）](../tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md) · [专题 H · 并发池隔离与稳定性护栏](../tech-deep-dives/H-durable-workflows-billing-and-guardrails.md)

---

## 一、本领域 20 项功能总览排序表

| 全榜排名 | 编号 | 梯队 | 总分 | V / U / F / E | 功能名称 | 弗淼接入方式 | 核心对标平台 |
| :---: | :---: | :---: | :---: | :---: | :--- | :--- | :--- |
| `#008` | `F008` | P0 | **91.9** | 9.6 / 9.5 / 9.5 / 7.8 | 可视化 ComfyUI 工作流槽位映射器（导入API JSON→零代码发布为模型） | GPU插件页+node-pool | 融光 ai-fusion-video, Freefield, Conni-X-Pro |
| `#013` | `F013` | P0 | **91.0** | 8.9 / 8.6 / 9.6 / 9.4 | 跨 ComfyUI 工作流切换自动触发 `POST /free` 显存卸载保护 | GPU节点桥接器 | Freefield |
| `#037` | `F037` | P0 | **88.4** | 9.0 / 8.6 / 9.4 / 8.2 | 声明式「一文件夹一微应用」规范（`app.json` 自动派生表单/显存/测试） | plugin-sdk+ComfyUI包 | Freefield |
| `#065` | `F065` | P1 | **86.6** | 9.0 / 8.6 / 9.0 / 7.8 | 弹性 Serverless GPU 算力桥接插件（Modal / RunPod / Vast.ai / RunningHub） | 远程/节点池插件 | Freefield, ComfyUI Deploy, Pixelle-Video |
| `#071` | `F071` | P1 | **86.2** | 8.5 / 8.0 / 9.4 / 8.6 | GPU 节点按能力/显存标签分组隔离队列（48G重型 vs 12G轻量） | BullMQ+节点调度 | Freefield, SwarmUI |
| `#077` | `F077` | P1 | **85.4** | 8.5 / 8.2 / 9.2 / 8.2 | 本地算力过载优雅背压与自动溢出至云端等价模型 | 调度器+equivalentModels | 弗淼架构原生扩展 |
| `#081` | `F081` | P1 | **85.1** | 8.8 / 8.4 / 9.0 / 7.6 | 多卡/多机「蜂群（Swarm）」并发调度与模型亲和性路由 | NestJS节点调度器 | SwarmUI, Conni-X-Pro |
| `#085` | `F085` | P1 | **84.9** | 8.5 / 8.0 / 9.2 / 8.2 | 算力节点硬件自适应 Auto-Tune（自动探测VRAM/RAM回报安全上限） | GPU节点启动器 | Maestro, WanGP |
| `#089` | `F089` | P1 | **84.4** | 8.1 / 7.6 / 9.4 / 8.8 | 节点任务全阶段耗时剖析（排队/换模加载/采样/解码/回传） | 现有X-Job-Timing增强 | 弗淼增强, Maestro, Freefield |
| `#099` | `F099` | P1 | **83.4** | 8.2 / 7.8 / 9.0 / 8.4 | 算力节点缺失自定义节点与权重哈希自动预检诊断工具 | GPU节点CLI/面板 | ComfyUI Deploy, Freefield |
| `#107` | `F107` | P2 | **82.6** | 8.0 / 7.5 / 9.2 / 8.4 | 节点断网/休眠唤醒租约宽限恢复与本地缓存成品续传 | GPU节点桥接器 | BeefTV, 弗淼增强 |
| `#108` | `F108` | P2 | **82.5** | 8.8 / 8.4 / 8.6 / 6.8 | GPU 节点池兼容 WanGP（MMGPv4 + Chunker）低显存推理桥接器 | GPU节点新执行器 | WanGP, Open-Generative-AI |
| `#111` | `F111` | P2 | **82.4** | 8.1 / 7.5 / 9.2 / 8.2 | ComfyUI 工作流版本化管理与 Production / Staging 灰度回滚 | GPU插件版本管理 | ComfyUI Deploy |
| `#112` | `F112` | P2 | **82.4** | 7.8 / 7.2 / 9.2 / 9.0 | 微应用开源权重许可证与商业合规自动审计标签 | 插件/模型目录UI | Freefield, SwarmUI |
| `#157` | `F157` | P2 | **78.7** | 8.0 / 7.4 / 8.4 / 7.6 | 可视化模型权重 Pack 管理器（HF/CivitAI 断点续传与共享目录） | GPU节点管理页 | Freefield, locally-uncensored, Maestro |
| `#162` | `F162` | P3 | **78.0** | 8.3 / 7.6 / 8.2 / 6.8 | 生成中实时去噪流预览（Tiny VAE / Latent 推送至画布节点） | GPU节点心跳+SSE | Maestro, FramePack, ComfyUI |
| `#174` | `F174` | P3 | **76.4** | 8.2 / 7.6 / 8.0 / 6.4 | 长视频无限滑动窗口（Infinite Sliding Windows）分窗续帧桥接 | GPU节点执行器 | WanGP, FramePack |
| `#175` | `F175` | P3 | **76.0** | 7.6 / 6.8 / 8.4 / 7.6 | 多参数网格对比测试器（Grid Generator）与自动化质量基准 | 画布/实验插件页 | SwarmUI, Freefield |
| `#191` | `F191` | P3 | **70.6** | 7.6 / 6.8 / 8.0 / 5.4 | 异构算力适配扩展（AMD ROCm / Apple Silicon MLX / 国产昇腾 NPU） | GPU节点协议扩展 | ComfyUI, NarratoAI, WanGP |
| `#197` | `F197` | P3 | **66.1** | 7.0 / 6.0 / 7.4 / 5.8 | 专业影视高位深媒体 I/O（16-bit PNG / 32-bit EXR / 10-bit HDR） | image-import+节点验收 | ComfyUI, Freefield (SDR-to-HDR) |

---

## 二、逐项深度功能与技术实现剖析

### 1. P0 必做底座（3 项 — 释放 ComfyUI 万级工作流红利）

#### `#008` (`F008`) 可视化 ComfyUI 工作流槽位映射器（导入 API JSON → 零代码发布为模型）
- **战略价值（全榜 #8）**：目前把一个新 ComfyUI 工作流接入弗淼仍需手工编写参数映射代码；引入可视化槽位映射器后，任何管理员在后台拖入 ComfyUI 导出的 API JSON，点选绑定输入/输出槽位、试跑验收通过，3 分钟就能把社区最新爆款开源视频/特效工作流变成弗淼里自带积分定价的标准模型。
- **源码级实现要点**（完整剖析见[专题 D §2.2 & §3](../tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md)）：
  - 集成 `Freefield/tools/import_workflow.py` 静态图分析算法（反向消费者邻接表 + `conditioning` 边 BFS 自动识别正/负向 Prompt + `PrimitiveString` 回溯 + 12 条 `LOADER_GUESS` 正则自动识别权重目录与阶段）；
  - 借鉴 `ai-fusion-video/comfyui-workflow.ts` 存储不可变 `workflowHash`、8 类 `inputBindingsJson` 与 `ComfyUiTestRun` 试跑状态机。
- **弗淼落地方案**：在管理台 GPU 插件页提供「导入 ComfyUI 工作流」向导，生成标准 `nodePool` 模板与 `model-form` Schema，支持一键上架工作区/全局目录。

#### `#013` (`F013`) 跨 ComfyUI 工作流切换自动触发 `POST /free` 显存卸载保护
- **痛点与价值**：在 24GB/48GB 显卡上先跑完 FLUX 生图再切 LTX-2.5 生视频，如果不主动释放前一个模型的显存缓存，ComfyUI 极易连环触发 `CUDA out of memory`。
- **源码级实现要点**（详见[专题 D §2.3](../tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md) `Freefield/server/runner.ts`）：Pull Worker 端维护 `lastModelKey`（仅针对当前节点实例，严禁修改全局环境变量），仅当本次任务的 `modelKey` 指纹发生变化时，提交前先调 ComfyUI `POST /free {"unload_models": true, "free_memory": true}`；相同模型连跑时保持热驻留实现 0 秒冷启动。

#### `#037` (`F037`) 声明式「一文件夹一微应用」规范（`app.json` 自动派生表单/显存/测试）
- **痛点与价值**：领域 05 中的超分、去背、换人、擦除、重打光、运镜复刻等十余款 VFX 微应用若逐一写前端页面与校验代码，维护成本将呈指数膨胀。
- **源码级实现要点**（详见[专题 D §2.1](../tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md) `Freefield/apps/cinema-video/app.json`）：在 `@fumiao/plugin-sdk` 定义统一微应用清单契约（声明输入表单字段、多对多 `bind[]`、跨字段模板、所需权重 Pack、峰值 VRAM 与冒烟用例），由宿主自动派生动态 UI 表单、文档卡片与自动化回归测试。

---

### 2. P1 高优迭代（7 项 — 生产级多卡集群治理）

- **`#065` (`F065`) 弹性 Serverless GPU 算力桥接插件（Modal / RunPod / Vast.ai / RunningHub）**：对标 `Freefield` / `ComfyUI Deploy` / `Pixelle-Video`。支持将按秒计费、闲时缩容到零的云端弹性 GPU 平台以标准插件或远程 Pull 节点接入弗淼，本地卡不够时弹性扛住十倍高峰流量。
- **`#071` (`F071`) GPU 节点按能力/显存标签分组隔离队列（48G 重型 vs 12G 轻量）**：对标 `Freefield` / `SwarmUI`。为节点打上结构化标签（如 `vram:48g`、`vram:12g`、`capability:birefnet`），将秒级轻量抠图/TTS 推理与 5 分钟重型 1080p 视频推理拆分至不同 BullMQ 队列，彻底杜绝队头阻塞。
- **`#077` (`F077`) 本地算力过载优雅背压与自动溢出至云端等价模型**：弗淼架构原生强项扩展——当本地 GPU 节点池队列预估等待超过阈值（如 >3 分钟）时，按工作区策略弹窗询问或自动将新任务路由至已配置价格的云端 `equivalentModels`（如本地 Wan 2.2 自动溢出到阿里云 DashScope），平时省钱、高峰保 SLA。
- **`#081` (`F081`) 多卡/多机「蜂群（Swarm）」并发调度与模型亲和性路由**：源码级剖析见[专题 D §5](../tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md)（`SwarmUI/BackendHandler.cs` & `SwarmSwarmBackend.cs`）。调度器新增 `loaded_model_key` 亲和评分（优先把同模型任务派给已热加载该权重的节点），并落地 **`ReserveModelLoad` 换模预留锁**彻底消灭多卡并发换模乒乓抖动，支持 `AllowIdle` 节点维护优雅排空。
- **`#085` (`F085`) 算力节点硬件自适应 Auto-Tune（自动探测 VRAM/RAM 回报安全上限）**：源码级参考 `Freefield/infra/pod.py`（[专题 D §2.3](../tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md)）与 `WanGP`。Pull 节点启动时自动跑 CUDA/驱动/Compute Capability 预检（拒绝静默回退 CPU 假死），按真实显存/内存容量自动生成 `capabilities` 与最大安全分辨率/帧数，替代手工编辑 JSON。
- **`#089` (`F089`) 节点任务全阶段耗时剖析（排队 / 换模加载 / 采样 / 解码 / 回传）**：将弗淼现网已有 `X-Job-Timing` 与节点执行器阶段打点可视化到管理后台，采用自定义 SSE 解析器（规避官方 SDK 丢弃两阶段回退帧的坑，见[专题 D §2.3](../tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md)），精准识别究竟是换模慢、采样慢还是回传带宽瓶颈。
- **`#099` (`F099`) 算力节点缺失自定义节点与权重哈希自动预检诊断工具**：对标 `ComfyUI Deploy` / `Freefield`。节点定期上报 ComfyUI `/object_info` 与本地权重 SHA-256 清单；发布或派发工作流前静态比对，一旦命中缺失节点或 `value_not_in_list` 缺失权重，立即拦截并吐出可直接复制执行的精确安装命令。

---

### 3. P2 差异化增强（5 项 — 降硬件门槛与灰度稳健性）

- **`#107` (`F107`) 节点断网/休眠唤醒租约宽限恢复与本地缓存成品续传**：对标 `BeefTV`。自建工作站接入云端弗淼时偶发家庭/公司宽带闪断：Worker 在本地保留渲染成品与 SHA-256 校验单，服务端提供可配置宽限期（如 10 分钟），网络恢复后携带幂等键续传成品，避免 10 分钟重型 GPU 推理白费。
- **`#108` (`F108`) GPU 节点池兼容 WanGP（MMGPv4 + Chunker）低显存推理桥接器**：源码级剖析见[专题 D §4](../tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md)（`WanGP/postprocessing/chunking.py`）。编写对接 WanGP 无头推理的 Pull 桥接器，借助 MMGPv4 动态层卸载与同余分窗协议，让工作室闲置的 8GB–12GB 消费级显卡也能稳定跑通 1080p LTX-2.5 / Wan 2.2 / H3 开源大模型。
- **`#111` (`F111`) ComfyUI 工作流版本化管理与 Production / Staging 灰度回滚**：源码级参考 `ai-fusion-video` `ComfyUiWorkflowVersion`（[专题 D §3](../tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md)）。新版工作流先在 Staging 标签节点压测验收，切 Production 后在途旧任务沿用已绑定 `workflowHash` 完结，发现劣化秒级回滚。
- **`#112` (`F112`) 微应用开源权重许可证与商业合规自动审计标签**：对标 `Freefield` / `SwarmUI`。模型目录卡片显式标出底层开源权重许可证（Apache 2.0 / MIT / 非商用 NC）与显存等级，企业工作区可开启「禁用非商用权重」硬策略规避法务风险。
- **`#157` (`F157`) 可视化模型权重 Pack 管理器（HF / CivitAI 断点续传与共享目录）**：对标 `Freefield` / `SwarmUI`（[专题 D §5](../tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md) `MultiLockSet(32)` + `.tmp` 原子重命名 + `HF_XET_CHUNK_CACHE_SIZE_BYTES=0` 防双倍缓存）。在节点管理页可视化展示应用 Pack 所需权重清单、下载进度与校验和，支持多引擎共享只读权重目录。

---

### 4. P3 长期护城河（5 项）

- **`#162` (`F162`) 生成中实时去噪流预览（Tiny VAE / Latent 推送至画布节点）**：对标 `Maestro` / `FramePack` / `ComfyUI`。节点每隔数步将 Tiny VAE 解码的低带宽 WebP 预览图随心跳推送，前端画布节点实时显示画面逐渐清晰的过程，发现畸形第 5 步即可提前取消止损。
- **`#174` (`F174`) 长视频无限滑动窗口（Infinite Sliding Windows）分窗续帧桥接**：源码级参考 `WanGP` `build_chunk_plan` + 升余弦权重 `crossfade_video_overlap`（[专题 D §4](../tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md)），让本地 GPU 节点平滑接力生成 30–60s+ 长镜头不 OOM、窗间零闪烁。
- **`#175` (`F175`) 多参数网格对比测试器（Grid Generator）与自动化质量基准**：对标 `SwarmUI` / `Freefield`。上线新量化权重、步数或 TeaCache 加速参数前，一键扫参生成并排对照网格 + 耗时/质量指标报告，防止盲目开加速把画质毁掉。
- **`#191` (`F191`) 异构算力适配扩展（AMD ROCm / Apple Silicon MLX / 国产昇腾 NPU）**：抽象节点执行器加速器后端标识，支持 Mac Studio MLX 跑本地语音/轻量图像以及政企信创昇腾 NPU 私有化部署。
- **`#197` (`F197`) 专业影视高位深媒体 I/O（16-bit PNG / 32-bit EXR / 10-bit HDR）**：扩展 `@fumiao/image-import` 与节点验收协议支持 10-bit HLG HDR 与 32-bit EXR 母版流转，对接高端 TVC 广告与院线调色管线。
