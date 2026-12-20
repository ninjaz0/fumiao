# 专题 H · 持久工作流、计费状态机、HTTP/2 SSE 解耦与硬件编码管线（源码级剖析）

> **关联排序功能**：`#005`（`F005` 管理后台运营可观测大盘）、`#010`（`F010` 批量生成前强制 Precheck 预检与积分确认）、`#015`（`F015` 项目/工作区三段式预算控制）、`#024`（`F024` 内容审核拦截提示词自动中性化重试与降级）、`#058`（`F058` FFmpeg 硬件加速编码探测与平滑回退）、`#069`（`F069` 重型导出并发护栏与资源感知队列隔离）、`#084`（`F084` 流式会话断线续看与低延迟取消）、`#087`（`F087` 多渠道成本比价与故障自动降级路由）。
>
> **源码核验样本**：
> - `waooAI/waoowaoo`：`docs/architecture/README.md`、`src/lib/temporal/{config,client,worker}.ts`、`src/lib/workflow-concurrency.ts`、`docker/caddy/Caddyfile`
> - `ArcReel/ArcReel`：`lib/billing/catalog_pricing.py`、`server/routers/cost_estimation.py`
> - `ddcat-ai/open-ai-canvas`：`backend/internal/app/task_billing.go`、`backend/internal/handler/plugin.go`
> - `shijue-aid/aid-studio`：`frontend/web/hooks/useBillingQuote.ts`
> - `ATH-MaaS/Pixelle-Video`：`pixelle_video/services/media.py`
> - `0xsline/OpenChatCut`：`remotion/direct-hardware.mjs`
> - `heygen-com/hyperframes`：`packages/engine/src/index.ts`
> - 弗淼基准源码：`apps/worker/src/main.ts`、`packages/platform/src/{platform,executor,composition/renderer}.ts`、`packages/original-api/src/storyboard-exports.ts`

---

## 1. 商业级 AI 视频平台的底盘生命线：不丢任务、不错账、不卡连接

AI 视频生成是典型的**“高单价 × 长耗时（1–15 分钟）× 弱稳定上游 API × 重 I/O 渲染”**业务。原型阶段随便跑个异步任务很快，但一旦进入商业多租户运营，80% 的 P0 生产事故集中在四处：
1. **在途任务失控或取消迟钝**：滚动发版杀掉在途长工作流，或点停止后 30 秒还在烧上游 API；
2. **报价与扣费漂移、不确定超时引发双重扣费或误退款坏账**；
3. **浏览器 HTTP/1.1 6 连接瓶颈**：多个工作台标签页同时挂着 SSE 进度流，直接把常规 `/api` 与 `/media` 请求饿死；
4. **软件编码 CPU 打满与音画封装阻塞**。

下面从 6 个开源平台的真实源码拆解经过生产检验的解法。

---

## 2. 持久执行、1 秒低延迟取消与 HTTP/2 多路复用解耦（`WaooWaoo`）

### 2.1 契约驱动架构治理（`docs/architecture/README.md`）
`waooAI/waoowaoo` 的架构文档哲学极度克制而高效：**只记录违反即导致“资金损失、数据损坏或越权”的不变量**（固定四段：否定式决策 *为什么不做 X* / 稳定编号不变量 / 唯一权威写入者 / 事故根因防复发）；禁止罗列易过时的超时阈值或文件清单；所有可机械验证的规则直接下沉为 5 条 CI 门禁（`check:pricing-catalog`、`check:capability-catalog`、`check:model-config-contract`、`check:media-normalization`、`architecture:durable-budget`），并用 `architecture:impact --changed` 自动路由 PR 影响面。

### 2.2 Temporal 生产安全边界与 1 秒取消调优（`src/lib/temporal/{config,client,worker}.ts`）
- **配置 Fail-Fast（`config.ts`）**：配置了 `TEMPORAL_API_KEY` 或 `TEMPORAL_TLS_SERVER_NAME` 时强制开启 TLS；Worker Versioning 不可关闭（关则抛 `TEMPORAL_WORKER_VERSIONING_REQUIRED`）；生产环境强制要求不可变的非 `'local'` `TEMPORAL_WORKER_BUILD_ID` 与 `TEMPORAL_WORKER_DEPLOYMENT_NAME`，保障滚动发版期间旧版本在途工作流版本粘性；
- **防毒化单例客户端（`client.ts`）**：将连接 Promise 缓存在 `globalThis.__waoowaooTemporalClientPromise`，但在 `.catch()` 中**立即 `delete` 失败的 Promise**，避免启动期一次网络抖动导致整个进程永久不可恢复；
- **1 秒心跳节流调优（`worker.ts`）**：源码注释点出一个极隐蔽的交互痛点——Temporal SDK 面对 45s 心跳超时默认会节流 ~36 秒才把远端取消信号送达 Activity，导致用户点“停止生成”后系统痴呆半分钟。因此显式设定 `maxHeartbeatThrottleInterval: '1 second'` 与 `defaultHeartbeatThrottleInterval: '1 second'`，把交互取消延迟压至 1 秒级；同时用 TS `satisfies` 校验三类 Activity 契约完备性；
- **分域并发池（`workflow-concurrency.ts`）**：按负载模型拆分并发配额：`analysis: 5`（重推理/串行敏感）、`image: 20`、`video: 20`（高 I/O 等待），并用 `toPositiveInt` 拦截非法环境变量覆盖。

### 2.3 Caddy HTTP/2 打破 SSE 连接饥饿（`docker/caddy/Caddyfile`）
```caddyfile
{
  servers {
    protocols h1 h2
  }
}
# HTTP -> HTTPS 使用 308 永久重定向（严格保留 POST/PUT 方法与请求体）
# 反代 app:3000，利用 HTTP/2 单 TCP 连接多路复用承载无限并发 SSE + API + Media Range
```
浏览器对同源 HTTP/1.1 严格限制最多 6 条并发 TCP 连接。AI 视频工作台开 3 个画布标签页 + 实时任务日志 SSE + 媒体流预览极易耗尽连接池。强制走 HTTP/2 多路复用（生产环境建议显式补齐 `flush_interval -1` 避免代理缓冲 SSE 事件）是成本最低的稳定性大杀器。

---

## 3. 估价同源、单飞合流、保守风控账本与前端防竞态（`ArcReel` + `open-ai-canvas` + `AID Studio`）

### 3.1 估价与结算共享单一内核（`ArcReel` `catalog_pricing.py` & `cost_estimation.py`）
- **同源计量消除报价漂移**：预提交估价（`estimate=True`）与终态核销（`estimate=False`）共用 `price_requests` 唯一入口：
  - 内置渠道总倍率 = `provider_multiplier * catalog_target.multiplier`；
  - 自定义渠道按 `entry_binding` 或模型名匹配目录，未命中标记 `entry_found = False`（不静默按 0 误导）；
  - **逐笔分档计量**：单次逻辑任务触发的多笔上游请求以 `requests: Sequence[Usage]` 列表传入，**各自落入上下文价格阶梯分别算钱再累加**，杜绝把多笔 Token 合并后跨过阶梯线多算/少算。
- **Singleflight 单飞合流防打爆**：`GET /projects/{project_name}/cost-estimate` 使用 `RequestCoalescer().run((project_name, locale), ...)` 对高并发相同项目估价请求合流计算，同时把磁盘同步读包进 `run_sync_transaction` 防止阻塞异步事件循环。

### 3.2 集中式任务计费协调器与 Fail-Closed 防双扣费（`open-ai-canvas` `task_billing.go`）

```mermaid
stateDiagram-v2
  [*] --> Held: 创建任务预扣冻结
  Held --> Running: MarkBillingRunning
  Running --> Settled: SettleBilling / SettleBillingWithAudioDuration
  Running --> Refunded: 明确终态拒绝 (providerTaskTerminalError 且无成功计费调用)
  Running --> Uncertain: 传输不确定 / image_usage HTTP异常 / 存在成功计费调用 / 读库失败
  Refunded --> Settled: RestoreRefundedBilling (超时误退后迟到成功回调冲正!)
  Uncertain --> Settled: 人工/脚本核对确认成功
  Uncertain --> Refunded: 人工/脚本核对确认未扣费
```

`ddcat-ai/open-ai-canvas/backend/internal/app/task_billing.go` 贡献了四条极其硬核的资金安全规则：
1. **唯一协调器收敛 6 原语**：所有账务跃迁收口至 `taskBillingCoordinator`：`MarkBillingRunning`、`SettleBilling`、`SettleBillingWithAudioDuration`（支持按实际生成的音频时长事后结算）、`RefundBilling`、`MarkBillingUncertain`，以及极具实战价值的 **`RestoreRefundedBilling`**（当任务因超时误退款后，上游迟到的成功回执抵达时自动执行账务冲正补扣）；
2. **重试前 Fail-Closed 门禁（`CheckRetryEligibility`）**：读取订单报错、返回 `nil` 或状态为 `BillingStatusUncertain` 时**一律拒绝重试**（返 `errTaskBillingReview`），绝不因数据库瞬时抖动把“查不到订单”误判为“可安全重试”造成二次扣费；
3. **精分“明确终态失败”与“传输不确定”（`BillingFailureRequiresReview`）**：
   - 仅当错误**不属于 `providerTaskTerminalError`** 时，才检查传输不确定特征（`524/timeout/deadline exceeded/connection reset/unexpected eof/broken pipe`）——防止上游明确拒单的业务错误信息里恰好包含 `"timeout"` 或 `"524"` 字样而被误判进待核对；
   - `order.BillingMode == "image_usage"` 遇到 `providerHTTPError` 直接进待核对（部分图像网关异常响应仍会产生实际计费）；
   - 兜底查 `TaskHasSuccessfulBillableCall(taskID)`：只要日志读取异常或已存在任意一笔成功计费调用，**严禁自动退款**，强制转入人工待核对；
   - 所有落库错误信息先经 `truncateRunes(redactUpstreamAddress(errorText), 1000)` 清洗内网 IP/域名。
   > **源码改进建议**：原版通过错误字符串子串判断传输不确定性，在多语言或上游文案变更时较脆弱；弗淼应优先基于结构化错误类型（如 `@fumiao/plugin-sdk` 强类型 `ProviderError.certainty`）判断。

### 3.3 前端权威报价防竞态 Hook（`AID Studio` `useBillingQuote.ts`）
前端参数高频切换（切模型、切时长、切分辨率）时极易发生“慢响应覆盖快响应”导致显示错价：
- `useBillingQuote` 采用 **320ms 防抖** + `stableValue()` 递归按键名排序后 `JSON.stringify` 生成稳定缓存键；
- 参数一变立刻 `setQuote(null)` 清空过期报价，单调递增 `sequenceRef`，仅当 `sequence === sequenceRef.current` 才允许回写状态；报价接口失败仅提示不封锁提交（以服务端提交期 `priceRevision` 为最终权威）；
- **补齐原版缺口**：原版 `cancelPending` 只清了定时器未传 `AbortController.signal` 中断在途 HTTP 请求，弗淼实现时务必补上 `AbortController` 节省后端算力。

---

## 4. 硬件加速编码两阶段无损封装与审核重试边界（`OpenChatCut` + `Hyperframes` + `Pixelle-Video`）

### 4.1 硬件编码两阶段零重编视频策略（`OpenChatCut` `remotion/direct-hardware.mjs`）
在服务器/桌面端启用硬件视频编码（VideoToolbox / NVENC）时，直出 MP4 内嵌 AAC 音轨往往会遭遇硬编管线音频兼容/阻塞瓶颈。`OpenChatCut` 的 `direct-hardware.mjs` 巧妙拆为两步：
1. 第一阶段：调用硬件视频编码器极速直出临时文件 `${output}.direct-hardware.mp4`，音轨临时指定轻量 `audioCodec: 'mp3'` 避免阻塞硬编管线；
2. 第二阶段：立即执行一次零视频重编的极速重封装：
   ```bash
   ffmpeg -hide_banner -y -i <tmp.mp4> \
     -map 0:v:0 -map 0:a:0? \
     -c:v copy -c:a aac -b:a 320k -movflags +faststart <output.mp4>
   ```
   既吃满 GPU 硬件视频编码速度，又输出标准的 320k AAC + `faststart` 前置 `moov` 流式成片；支持 `AbortSignal`、stderr 32 KiB 尾部截断及 `finally` 强制清理临时文件。
- 配合 `Hyperframes` 引擎层的可空探测契约 `detectGpuEncoder()` / `getCachedGpuEncoder()`（启动期探测 `h264_videotoolbox` / `h264_nvenc`，无 GPU 或探测失败静默返回 `null` 平滑回退 `libx264` + `appendSoftwareEncoderThreadsArg` 线程预算控制）。

### 4.2 多后端路由与“审核中性化重试”核验结论
- `Pixelle-Video` 的 `media.py` 展示了简洁的三路媒体路由：`api/*` 云直连、RunningHub 托管工作流与本地 ComfyUI JSON（自动将 TTS 音频 `duration` 注入视频工作流时长参数）；
- **源码核验边界说明**：经逐行检查本次拉取的 22 个样本文件，均未包含审核拦截后自动中性化改写 Prompt 重试的代码实现（`Pixelle-Video` 遇非 `completed` 直接抛错）。因此该功能在弗淼中属于**自主架构设计**，详见下方 §5.4 的安全闭环方案。

---

## 5. 弗淼（Fumiao）架构适配蓝图（对齐现网 BullMQ + PG 18 + 账本 + Outbox）

弗淼现网已经在 `packages/platform/src/{platform,executor}.ts`、`packages/original-api/src/storyboard-exports.ts` 和 `scripts/reconcile-job.ts` 建立了非常扎实的**单次结算账本（`ledger.key = "settle:" + job.id`）、租约心跳与 `uncertain` 导出对账**地基。建议沿四条主线精准加固，而非推倒引入重型外部组件（如无需立刻引入整套 Temporal 集群，先榨干现有 PG + BullMQ 架构红利）：

| 演进主线 | 涉及模块 | 具体落地方案 |
| --- | --- | --- |
| **1. BullMQ 负载拆池 + 1s 低延迟取消 + HTTP/2** | `apps/worker/src/main.ts`、`packages/platform/src/executor.ts`、`docs/STUDIO.md` | ① 将单一 `fumiao-jobs`（`WORKER_CONCURRENCY \|\| 8`）拆为 `fumiao-analysis`、`fumiao-image`、`fumiao-video` 与 `fumiao-export` 四池，保留现有 PG 强一致并发准入；② 在现有 15s `lease_until` 续期之外增加 Redis Pub/Sub 取消广播 + 1–2s 轻量 `cancel_requested` 探针，即时触发 `AbortController.abort()`；③ 生产部署文档将反代 HTTP/2（Caddy `protocols h1 h2` + `308` + `flush_interval -1`）列为标配。 |
| **2. 同源估价合流 + 加强版前端防竞态** | `packages/platform/` `StudioCatalog`、`apps/web/studio/` | ① 整项目/多镜头批量 Precheck 预估全部直调现有 `StudioCatalog.quote(..., priceRevision)`（遵循 `ArcReel` 逐请求分档相加模型），并在 Nest API 加 Redis/进程内 Singleflight 合流；② 前端落地加强版 `useBillingQuote`（320ms 防抖 + 递归键排序 + `sequenceRef` + **`AbortController` 真正取消在途请求**）。 |
| **3. 加固 `uncertain` 账务防线与冲正原语** | `packages/plugin-sdk/`、`packages/platform/src/executor.ts`、`scripts/reconcile-job.ts` | ① 扩展强类型 `ProviderError(certainty: 'rejected' \| 'uncertain')`，明确终态拒单即使含 `"timeout"` 文案也不误入 `uncertain`；② 只要存在 `remote_id` 或已计费调用审计记录，禁止自动退款；③ 失败重试入口强制 Fail-Closed 拦截存在未决 `uncertain` 账务的任务；④ 补充幂等补扣/冲正原语（`ledger.key = "reconcile:" + job.id`）处理超时误退后迟到成功回调，并在 `jobs.error` 落库前脱敏内网地址。 |
| **4. 审核拦截自动中性化重试（防双扣费）** | `packages/platform/src/executor.ts` | 仅当 **`!job.remote_id && !job.receipt` 且插件抛出结构化 `ProviderError(certainty='rejected', code='moderation_blocked')`** 时，触发最多 2 次中性化改写重提；全程复用原 `job.id` 预扣冻结（`wallets.held`）绝不二次扣费，保留用户原始输入快照并将改写链路写入独立审计字段；同时在 `renderer.ts` 启动期探测 VideoToolbox/NVENC 并采用 `direct-hardware.mjs` 两阶段 `-c:v copy -c:a aac -movflags +faststart` 封装，探测失败自动无感回退 `libx264`。 |
