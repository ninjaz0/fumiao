# 专题 C · Agent 提案式编排、MCP 隔离编辑会话、Skills 市场与安全防线（源码级剖析）

> **关联排序功能**：`#012`（`F012` Fumiao MCP Server）、`#017`（`F017` 工作区导入与编辑 `SKILL.md`）、`#018`（`F018` 提案式画布 Agent）、`#031`（`F031` 只建图、人工触发烧费安全开关）、`#064`（`F064` 外部 MCP 隔离草稿编辑会话）、`#075`（`F075` 强制阶段人工审批闸门）、`#090`（`F090` 最小权限声明与审计台）、`#092`（`F092` 版本化技能市场治理）、`#140`（`F140` 6 维度防 PPT 评分门禁）、`#161`（`F161` Backlot 可回放制片看板）。
>
> **源码核验样本**：
> - `0xsline/OpenChatCut`：`server/external-agent/edit-session-ownership.ts`
> - `glanderness/BeefTV`：`agent-host/plan.mjs`、`agent-host/server.mjs`
> - `HBAI-Ltd/Toonflow-app`：`apps/server/src/agent/bridge/canvas.ts`、`apps/server/src/lib/pluginMarket.ts`
> - `OpenMontageInc/OpenMontage`：`lib/slideshow_risk.py`、`lib/checkpoint.py`、`backlot/state.py`
> - `nexu-io/openmotion`：`scripts/verify-export.ts`、`src/services/model-gateway.ts`
> - `ddcat-ai/open-ai-canvas`：`docs/content/docs/plugins/plugin-system.mdx`
> - 弗淼基准源码：`packages/original-api/src/chat-runtime.ts`、`packages/plugin-sdk/src/chat-tools.ts`

---

## 1. 为什么「AI Agent 直接改画布 + 自动扣费」是最危险的设计？

开源视频平台在全面接入 Agent 与 MCP 后，迅速撞上了四座工程冰山：
1. **并发覆写**：外部 Claude Code / Cursor 通过 MCP 改项目时，用户同时在浏览器里拖拽，彼此静默覆盖；
2. **过期资产幻觉与失控烧费**：Agent 拿缓存里的旧图版本反复提交昂贵视频生成，或者陷入工具死循环烧光整月额度；
3. **“状态未知”盲目重试导致的二次扣费**：上游视频接口超时断连，Agent 误以为没提交而重发，导致同一镜头被扣两笔费；
4. **“PPT 幻灯片垃圾成片”**：全自动 Agent 管线跑完十几个步骤，最终拼出来全是静态图加文字卡，毫无动态镜头语言。

下面逐一剖析 6 个高星开源项目在源码中如何解决这四大难题。

---

## 2. 外部 MCP 隔离编辑会话与所有权回收（`OpenChatCut`）

`0xsline/OpenChatCut/server/external-agent/edit-session-ownership.ts` 为外部 MCP 客户端操作可视化工程设计了完整的**「三表互斥所有权 + 孤儿降级 + 两阶段恢复」状态机**：

```mermaid
stateDiagram-v2
  [*] --> ActiveOwner: beginEditSession(baseRevision)
  ActiveOwner --> Committed: applyEditSession (revision 校验通过)
  ActiveOwner --> Orphaned: 客户端断连 / 超时 / 文档 revision 漂移
  Orphaned --> Recovering: reserveRecovery(callId) 互斥锁定
  Recovering --> ActiveOwner: stale=false 且选择 resume
  Recovering --> Discarded: 选择 discard / stale=true
  Recovering --> Committed: finishApplied()
```

核心机制：
- **三张核心状态表**：`owners`（当前活跃写锁 + `baseRevision`）、`orphans`（断连或漂移后挂起的未决草稿）、`recoveryClaims`（两阶段独占恢复认领表）；
- **优雅降级而非直接丢弃**：外部 Agent 断连或用户已在 UI 中推进文档版本时，草稿不直接销毁，而是降级进 `orphans` 表并计算 `recoveryActions: stale ? ['discard'] : ['resume', 'discard']`——未过期草稿允许人类或新会话接管恢复，已过期草稿仅允许查看后丢弃；
- **两阶段防重入**：`reserveRecovery(callId)` 先独占认领，操作落盘后 `finishApplied` 释放，防止并发重复应用同一草稿。
- **单机局限提醒**：`OpenChatCut` 使用进程内 `Map` 存储三表；**弗淼为多副本 NestJS 服务，必须将三表迁移至 PostgreSQL（或带 TTL 的 Redis Lease）** 才能保证跨节点互斥。

---

## 3. Agent 计划状态机、引用版本防漂移与预算硬闸（`BeefTV`）

`glanderness/BeefTV` 在 `agent-host/plan.mjs` 与 `agent-host/server.mjs` 中展示了生产级 Agent Host 应有的边界感：

### 3.1 严格五态计划机（`plan.mjs`）
- 任务项仅允许 5 种状态：`todo | doing | done | needs_user | blocked`，总条数上限 **12 项**；
- 强不变式：**同一时刻最多只能有 `<= 1` 项处于 `doing`**，违背直接拒绝并抛 `invalid_plan`；
- 每轮对话自动把结构化计划重新注入 System Prompt；`planContinuation(maxContinuations = 6)` 自动续跑，但**一旦出现 `needs_user` 或 `blocked` 立即暂停交还控制权给人类**，杜绝 Agent 擅自猜参数烧费。

### 3.2 `AsyncLocalStorage` + `fetch` 拦截器：版本漂移熔断与预算原子扣减（`server.mjs`）
- **四道硬限流墙**：单请求体 `MAX_BODY_BYTES = 64 KiB`、单轮最大上游请求 `MAX_REQUESTS_PER_TURN = 40`、单轮最大工具步数 `MAX_TOOL_STEPS_PER_TURN = 40`、磁盘持久化生命周期限额 `agent-request-budget.json`；
- **革命性的版本漂移守卫**：通过 Node `AsyncLocalStorage` 绑定当前会话上下文并包装全局 `fetch`，当 Agent 发起生图/生视频请求引用画布已有媒体节点时，自动校验其携带的 **`source.version`** 是否仍等于画布当前最新版本——一旦用户在 Agent 思考期间重绘或替换了该节点，拦截器直接合成 **HTTP 400 错误阻断提交**，迫使 Agent 重新读取最新画布状态，彻底杜绝“拿旧素材烧新视频”的隐蔽幻觉；
- 预算扣除同时以原子方式扣减「单轮额度 + 生命周期总额度」，防止异常路径绕过计费上限。

---

## 4. 串行化画布桥接与防 TOCTOU 插件市场安装（`Toonflow-app` & `open-ai-canvas`）

### 4.1 串行画布桥与即时熔断（`Toonflow-app` `bridge/canvas.ts`）
- Agent 对画布的所有读写通过**单条 Promise 链串行队列**逐一执行，每个调用都在**出队开始执行时**才启动超时计时器（避免排队时间误触发超时）并过一遍 Zod Schema 严格校验；
- 一旦会话被用户取消或下游通道不可用（`cancelled || unavailable`），立即置位 `disposed = true` 熔断队列中所有后续待执行操作，保证“点停止即真停止”。

### 4.2 插件市场防 TOCTOU 与签名 URL 规范化（`Toonflow-app` `lib/pluginMarket.ts`）
插件/技能远程安装最怕“列表页看到的是安全包，点安装时被替换成恶意包（TOCTOU）”，以及账号切换时的跨租户残留：
1. 安装时不信任前端传来的下载地址，而是持原始 Token **重新向市场查询该插件元数据**；
2. 校验版本与元信息一致，并对下载地址做**规范化比对**（针对火山引擎 TOS 等对象存储，剥离 `*.volces.com` 的临时 `X-Tos-*` 签名 query 参数，但严格保留对象路径与 `versionId` 比对一致性）；
3. 用 `AbortSignal.any` 绑定当前租户会话信号，一旦用户切换账号/工作区立刻中止在途下载与落盘。

### 4.3 平台/用户双层控制与本地 SSRF 防护（`open-ai-canvas` `plugin-system.mdx`）
- 插件包格式为 `.yingce-plugin` ZIP（`apiVersion: yingce.plugin/v1`），插件分类由**宿主计算**而非轻信清单自报；
- 生效态公式：`effectiveEnabled = platformAvailable && userEnabled`——管理员关闭平台可用性时**硬拦截新任务，但允许在途任务优雅完成**，不导致已扣费任务崩溃；
- 连接用户本机素材库（如 Eagle）的桥接器在后端强制锁死 `127.0.0.1:41595`，阻断利用自定义端口探测内网服务的 SSRF 风险。

---

## 5. 防 PPT 质量门禁、不可绕过审批闸与反双扣费守卫（`OpenMontage` & `OpenMotion`）

### 5.1 6 维度「防 PPT 评分门禁」（`OpenMontage` `lib/slideshow_risk.py`）
针对 AI 自动成片最容易滑向“静图配字幻灯片”的顽疾，`OpenMontage` 在进入合成前强制计算 6 个维度风险分（每项 `0–5` 分）：
- `repetition`（画面/提示词重复度）
- `decorative_visuals`（纯装饰无叙事镜头占比）
- `weak_motion`（缺乏镜头运动与主体动作）
- `weak_shot_intent`（缺少明确景别/情绪意图）
- `typography_overreliance`（过度依赖大字卡片替代画面叙事）
- `unsupported_cinematic_claims`（脚本吹嘘复杂特效却无对应资产支撑）

六维均分映射四档结论：`< 2.0` 优秀、`< 3.0` 可接受、`< 4.0` 要求修订、**`>= 4.0` 直接 Fail 阻断合成**。
> **源码级局限提醒**：`OpenMontage` 在 `repetition` 维度中仅按前 50 字符前缀去重，很容易被微调句首词汇绕过；在弗淼实现时应升级为语义余弦相似度或 n-gram Jaccard 检测。

### 5.2 Fail-Closed 九阶段审批闸门与 Backlot 审计回放（`OpenMontage` `checkpoint.py` & `backlot/state.py`）
- 9 阶段制作管线通过 `_enforce_stage_prerequisites` 执行 **Fail-Closed（默认拒绝）校验**：进入下一阶段前必须逐项验证前置阶段的 JSON Schema 合法性、规范化产物存在性，且对门控阶段强制断言 `human_approved == True`；
- 任何被覆盖的历史检查点都会自动归档进 `history/`，使制片审计看板（`Backlot`）能够精确回放并揪出任何 `gate_skipped`（违规跳闸）记录；
- 所有外部文件引用强制通过 `Path.resolve().relative_to(project_dir)` 防止路径穿越读取宿主机任意文件。

### 5.3 状态未知严禁自动重提 + 成片硬核质检（`OpenMotion` `model-gateway.ts` & `verify-export.ts`）
- **杜绝双扣费铁律**：`model-gateway.ts` 显式定义集合 `OUTCOME_UNKNOWN_CODES = {'request_state_unknown', 'media_execution_unknown', 'audio_outcome_unknown'}`，一旦上游返回属于该集合的未知态，**框架层绝对禁止自动重试**，必须转交人工核对或状态轮询；
- **四重导出质检门禁（`verify-export.ts`）**：
  1. `ffprobe` 容器流元数据完整性校验；
  2. 全帧硬解码扫描：`ffmpeg -xerror -err_detect explode -fps_mode passthrough -f null -`，哪怕存在 1 帧码流损坏立即报错；
  3. 首/中/尾 **3 点随机 Seek + `-f framemd5`** 校验，验证关键帧索引可正常拖拽定位且非全黑/全同帧；
  4. 校验文件 `sha256` 及 `size / mtimeMs / ino` 落盘稳定性，杜绝未刷盘完成即交付。

---

## 6. 弗淼（Fumiao）架构适配蓝图

| 架构模块 | 弗淼现有基础 | 升级落地路径 |
| --- | --- | --- |
| **Fumiao MCP Server + 隔离会话** | NestJS API + 工作区租户隔离 | 提供 Streamable HTTP 端点 + 工作区级 Scoped Token；落地 PostgreSQL 支撑的 `mcp_edit_sessions`（`owners / orphans / recoveryClaims` + `baseRevision`），使外部 Cursor/Claude Code 的改图全部进入审校草稿再一键 Apply。 |
| **提案式画布 Agent + 审批闸门** | `packages/original-api/src/chat-runtime.ts`、`chat-tools.ts` | ① 内置 `BeefTV` 5 态计划机（`<= 1 doing`，遇 `needs_user` 暂停）与 `source.version` 漂移校验；② 提供工作区开关「助手只建图、人工触发烧费」；③ 画布工具走批内 `temp_id` 事务校验（见[专题 E](E-canvas-performance-and-dual-track-sync.md)）并预估积分，用户点击“采纳提案”才真正写入画布与扣费。 |
| **`SKILL.md` 工作区技能包与市场** | `.fmplugin.json` 插件体系 | 在工作区表新增版本化 `skills`（支持导入标准 `SKILL.md` / ZIP 与 `@技能` 显式触发），权限遵循 `effectiveEnabled = platformAvailable && userEnabled` 与最小权限声明；远程安装强制二次查询校验防 TOCTOU。 |
| **防 PPT 质检 + 成片硬校验** | `packages/platform/src/composition/renderer.ts` | 在分镜生成转成片前挂载改进版 6 维 Slideshow Risk 检测（n-gram/语义去重）；在导出落盘前挂载 `OpenMotion` 精简版质检（`ffprobe` + 首中尾 3 点解码校验 + 静音/黑帧告警），直接复用于 `#059` 质检门禁。 |
