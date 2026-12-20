# 领域 08 · AI Agent 编排、MCP 协议与 Skills 生态（20 项深度剖析）

> **领域定位**：2026 年 AI 视频平台正经历从“人手点按钮工具”到 **“人机协同制片团队（MCP 开放接入 + 提案式画布 Agent + 可复用 `SKILL.md` 方法论 + 强预算/审批防线）”** 的范式跃迁。弗淼现网已具备多租户鉴权、乐观并发画布、`chat-runtime.ts` 与 `studio_plugin_audit`，只需精准升级协议与状态机即可跃升为 Agent-Native 视频工作台。
>
> **梯队分布**：`P0` 4 项 · `P1` 6 项 · `P2` 6 项 · `P3` 4 项（共 20 项，均分 **82.9**）
>
> **关联技术专题**：[专题 C · Agent 提案、MCP 隔离会话、Skills 与防 PPT 质检（源码级）](../tech-deep-dives/C-agent-mcp-proposals-and-skills.md) · [专题 E · 批内 `temp_id` 事务总线](../tech-deep-dives/E-canvas-performance-and-dual-track-sync.md) · [专题 F · 长会话上下文自动压缩](../tech-deep-dives/F-character-consistency-and-video-continuity.md)

---

## 一、本领域 20 项功能总览排序表

| 全榜排名 | 编号 | 梯队 | 总分 | V / U / F / E | 功能名称 | 弗淼接入方式 | 核心对标平台 |
| :---: | :---: | :---: | :---: | :---: | :--- | :--- | :--- |
| `#012` | `F012` | P0 | **91.5** | 9.5 / 9.4 / 9.4 / 8.0 | Fumiao MCP Server（Streamable HTTP + 工作区Scoped Token） | NestJS MCP网关 | OpenChatCut, DramaClaw, OpenMotion, BeefTV, basketikun |
| `#017` | `F017` | P0 | **90.8** | 9.2 / 9.0 / 9.4 / 8.6 | 工作区导入与在线编辑标准 `SKILL.md` / ZIP 技能包 | 后端DB+插件/Chat | DramaClaw, huobao-drama, WanGP, BeefTV, 影策 |
| `#018` | `F018` | P0 | **90.3** | 9.6 / 9.5 / 9.2 / 7.4 | 提案式画布 Agent（读取画布上下文→输出节点/连线+积分提案→审批落图） | ChatWorkspace+画布API | DramaClaw, BeefTV, 影策, OpenChatCut |
| `#031` | `F031` | P0 | **89.2** | 8.7 / 8.4 / 9.5 / 9.2 | 「助手只建图、人工触发烧费」安全执行模式开关 | 工作区设置+Agent策略 | AICON, 影策 |
| `#064` | `F064` | P1 | **86.6** | 9.0 / 8.6 / 9.0 / 7.8 | 外部 MCP 隔离草稿编辑会话（begin→draft→review→apply/reject） | 后端MCP会话状态机 | OpenChatCut |
| `#066` | `F066` | P1 | **86.4** | 8.7 / 8.4 / 9.0 / 8.4 | 对话中 `@技能` 显式调用与 GitHub 仓库/子目录一键安装技能 | 前端Chat+后端Git拉取 | 影策, DramaClaw |
| `#075` | `F075` | P1 | **85.6** | 8.6 / 8.2 / 9.0 / 8.4 | 强制阶段人工审批闸门（Checkpoint Sign-off 未签字禁续跑） | 后端状态机 | OpenMontage, 影策 |
| `#084` | `F084` | P1 | **84.9** | 8.5 / 8.2 / 9.0 / 8.2 | 流式 Agent 会话刷新/断线无缝续看与运行中纠偏/排队追问 | Redis Stream+ChatSSE | 融光 ai-fusion-video, OpenCreator |
| `#090` | `F090` | P1 | **84.4** | 8.0 / 7.5 / 9.6 / 8.8 | 工具调用与插件执行最小权限声明 + 细粒度审计查询台 | studio_plugin_audit可视化 | OpenChatCut, OpenCreator, 弗淼增强 |
| `#092` | `F092` | P1 | **84.2** | 8.3 / 7.8 / 9.2 / 8.4 | 版本化技能市场治理（启停、升级、历史回退、私有复刻改写） | 插件/技能管理后台 | BeefTV |
| `#101` | `F101` | P2 | **83.4** | 8.1 / 7.6 / 9.0 / 8.8 | 按 Agent 角色独立路由对话模型与推理强度（规划强模型/提取快模型） | Chat配置层 | DramaClaw, VideoClaw |
| `#124` | `F124` | P2 | **81.7** | 8.6 / 8.2 / 8.4 / 7.2 | 爆款视频工作流母版复刻与百变体批产 Agent（换Hook/SKU/语种） | 画布模板+批量Agent | hypit, OpenMotion |
| `#128` | `F128` | P2 | **81.4** | 8.4 / 7.8 / 8.6 / 7.6 | 长会话自动上下文压缩（Context Compaction）与三级持久记忆 | 后端ChatRuntime | ViMax, OpenCreator, 影策 |
| `#136` | `F136` | P2 | **80.7** | 8.2 / 7.6 / 8.6 / 7.8 | 外部 IM 机器人协同入口（飞书/企微/微信/Slack 派单与回传） | 插件 events+http | VideoClaw |
| `#147` | `F147` | P2 | **79.6** | 8.5 / 8.0 / 8.2 / 6.8 | 多角色协同子智能体（编剧/分镜师/美术指导/质检员Sub-agent委派） | 后端Agent编排器 | 融光 ai-fusion-video, ViMax, huobao-drama |
| `#154` | `F154` | P2 | **78.8** | 8.4 / 7.8 / 8.2 / 6.8 | Agent 自动质检修复循环（Deep Review 逐镜挑错并定位重拍） | Worker+VLM闭环 | WanGP (Showrunner), OpenMontage |
| `#161` | `F161` | P3 | **78.3** | 8.0 / 7.4 / 8.4 / 7.4 | Agent 运行轨迹可回放制片看板（Backlot Replay） | 前端看板+审计日志 | OpenMontage |
| `#168` | `F168` | P3 | **77.5** | 7.8 / 7.0 / 8.4 / 7.8 | 定时自动内容生产调度（Schedules：周期抓热点→出片→待审） | BullMQ Repeatable Jobs | OpenCreator |
| `#182` | `F182` | P3 | **73.1** | 7.5 / 6.8 / 8.0 / 6.8 | 受限代码沙箱工具（生成精准数据图表、SVG动效与排版卡片） | 隔离沙箱容器/QuickJS | WanGP (Deepy Apps), OpenMontage |
| `#192` | `F192` | P3 | **70.2** | 7.2 / 6.2 / 7.8 / 6.8 | A2A（Agent-to-Agent）开放协作协议支持 | NestJS协议适配器 | Toonflow-app |

---

## 二、逐项深度功能与技术实现剖析

### 1. P0 必做底座（4 项 — 跃迁 Agent-Native 工作台）

#### `#012` (`F012`) Fumiao MCP Server（Streamable HTTP + 工作区 Scoped Token）
- **战略价值**：2026 年开发者与高阶创作者正大量使用 Claude Code、Codex、Cursor 与 OpenClaw 驱动外部创作软件。对外暴露标准 MCP 协议等于零获客成本接入全球百万 AI Coding Agent 生态。
- **竞品实现机制**：`OpenChatCut`、`DramaClaw`、`OpenMotion`、`BeefTV` 均已标配 MCP Server，暴露读项目/读画布/改分镜/查资产/提交任务的最小工具集，并强制带租户权限范围。
- **弗淼落地方案**：在 `apps/api` 新增标准 Streamable HTTP MCP 网关端点（`/mcp`），复用工作区级 Scoped Token（细化 `canvas:read` / `canvas:propose` / `job:submit` 范围权限）与所有既有租户隔离、并发控制和审计落库逻辑，严禁旁路鉴权。

#### `#017` (`F017`) 工作区导入与在线编辑标准 `SKILL.md` / ZIP 技能包
- **战略价值**：2026 开源社区爆发了大量现成短剧与广告方法论包（如 `drama-skills`、`judian-skills`、`shuohao-skills`），均以标准 YAML Frontmatter + `SKILL.md` + 参考资源文件分发。兼容该标准能让弗淼一夜之间吸收整个社区的导演、编剧与分镜最佳实践。
- **弗淼落地方案**：新增 `workspace_skills` 表存储解析后的 Frontmatter（`name`、`description`、`allowed_tools`、`version`）、指令正文与附带参考卡；提供在线 Markdown 编辑器与 ZIP 拖拽导入，在 `chat-runtime.ts` 中按需延迟注入触发的技能指令（防全量塞爆 Context Window）。

#### `#018` (`F018`) 提案式画布 Agent（读取画布上下文 → 输出节点/连线 + 积分提案 → 审批落图）
- **战略价值**：弗淼当前 `ChatWorkspace` 与 `CanvasWorkspace` 偏松耦合，用户需手动复制粘贴对话产物去建节点。升级为「提案式画布 Agent」后，创作者在画布侧栏说一句“把第 2 场改写成雨夜追逐戏并搭好 6 镜首帧+视频节点”，Agent 直接给出可视化节点增删改 Diff 预览 + 预计冻结积分卡片，点击「批准落图」一键原子执行。
- **源码级工程支撑**（详见[专题 C §3](../tech-deep-dives/C-agent-mcp-proposals-and-skills.md)与[专题 E §3](../tech-deep-dives/E-canvas-performance-and-dual-track-sync.md)）：
  - 集成 `BeefTV` 5 态计划机（`<= 1 doing`，遇 `needs_user` 自动交还人类）与 `source.version` 漂移拦截（防拿旧资产烧新片）；
  - 底层通过 `LocalMiniDrama` 式 **批内 `temp_id` 事务命令总线**一次性校验整批 40 步建节点+连线+自动布局操作，任一步违背 DAG 无环/合法边规则即整批原子回滚。

#### `#031` (`F031`) 「助手只建图、人工触发烧费」安全执行模式开关
- **战略价值**：企业客户和新手团队对 AI Agent 最大的心理顾虑是“怕它发疯自己提交 50 个高价视频生成把余额烧光”。
- **竞品实现机制**：`AICON` 与 `影策` 将“结构编排权限”与“计费执行权限”彻底解耦。
- **弗淼落地方案**：在工作区安全设置增加 `agentExecutionPolicy: 'plan_only' | 'propose_and_confirm' | 'auto_within_budget'`，默认开启安全策略——当设为 `plan_only` 时，Agent 可任意编排画布节点、填写分镜词和绑定资产，但任何触发扣费的 `job.submit` 工具调用在后端硬拒绝并返回“已就绪待人工一键触发”。

---

### 2. P1 高优迭代（6 项 — 协作安全与技能生态闭环）

- **`#064` (`F064`) 外部 MCP 隔离草稿编辑会话（`begin → draft → review → apply/reject`）**：源码级剖析见[专题 C §2](../tech-deep-dives/C-agent-mcp-proposals-and-skills.md)（`OpenChatCut/edit-session-ownership.ts`）。在 PostgreSQL 落地 `mcp_edit_sessions`（`owners` / `orphans` / `recoveryClaims` + `baseRevision` 锁），外部 Agent 的一切写操作先落隔离草稿并在 UI 高亮待审，用户点 Apply 原子合并，断连或版本漂移优雅降级为孤儿恢复态，绝不静默写坏正式画布。
- **`#066` (`F066`) 对话中 `@技能` 显式调用与 GitHub 仓库/子目录一键安装技能**：对标 `影策` / `DramaClaw` / `Toonflow`（见[专题 C §4.2](../tech-deep-dives/C-agent-mcp-proposals-and-skills.md) 防 TOCTOU 校验）。对话框支持 `@技能名` 自动补全定向触发；复用弗淼现有 Git 插件源拉取机制，支持粘贴 GitHub Repo/Subpath URL 经 Commit SHA 锁定安全安装技能包。
- **`#075` (`F075`) 强制阶段人工审批闸门（Checkpoint Sign-off 未签字禁续跑）**：源码级剖析见[专题 C §5.2](../tech-deep-dives/C-agent-mcp-proposals-and-skills.md)（`OpenMontage/lib/checkpoint.py`）。长流程划分为可持久化检查点（剧本定稿 → 角色定妆 → 首帧定稿 → 批量生视频），后端执行 **Fail-Closed 门禁**：未写入显式 `human_approved = true` 签字记录的阶段严禁下游续跑，覆盖历史自动归档可查。
- **`#084` (`F084`) 流式 Agent 会话刷新/断线无缝续看与运行中纠偏/排队追问**：对标 `融光 ai-fusion-video` / `OpenCreator` 与[专题 H §2.2](../tech-deep-dives/H-durable-workflows-billing-and-guardrails.md) 1s 低延迟取消。将 `chat-runtime.ts` 的流式事件写入 Redis Stream（携带单调游标 `eventId`），页面刷新自动从断流处无损重放；运行中支持用户发送 Steering 纠偏指令（在下一工具步边界即时注入上下文）或排队追加任务。
- **`#090` (`F090`) 工具调用与插件执行最小权限声明 + 细粒度审计查询台**：对标 `OpenChatCut` / `OpenCreator`。将弗淼现网已记录的 `studio_plugin_audit` 表升级为管理台可检索审计视图，支持按时间、工作区、Agent 会话、插件 ID 与权限作用域筛选，完整展示每次宿主调用入参摘要、耗时与放行/拒绝结果。
- **`#092` (`F092`) 版本化技能市场治理（启停、升级、历史回退、私有复刻改写）**：对标 `BeefTV` / `open-ai-canvas`（见[专题 C §4.3](../tech-deep-dives/C-agent-mcp-proposals-and-skills.md)）。采用 `effectiveEnabled = platformAvailable && userEnabled` 双层治理，支持管理员版本灰度发布/一键回退（不中断在途会话）及成员 Fork 公共技能为工作区私有版本魔改。

---

### 3. P2 差异化增强（6 项 — 智能提效与规模批产）

- **`#101` (`F101`) 按 Agent 角色独立路由对话模型与推理强度**：对标 `DramaClaw` / `VideoClaw`。允许工作区为不同环节绑定差异化 LLM（例如「导演剧本规划」用旗舰深度思考模型，「实体/别名抽取与 JSON 清洗」用低价极速小模型），兼顾导演智商同时压降 60–80% LLM 账单。
- **`#124` (`F124`) 爆款视频工作流母版复刻与百变体批产 Agent（换 Hook / SKU / 语种）**：对标 `hypit` / `OpenMotion`。锁定已跑出高 ROI 的爆款画布作为母版，上传 CSV/飞书多维表格批量映射商品图、前 3 秒钩子台词与目标语种，仅重跑受变量影响的下游节点并复用未变节点（依赖图缓存命中），直击信息流广告投手与跨境电商刚需。
- **`#128` (`F128`) 长会话自动上下文压缩（Context Compaction）与三级持久记忆**：源码级剖析见[专题 F §4](../tech-deep-dives/F-character-consistency-and-video-continuity.md)（`HKUDS/ViMax/agent_runtime/context_compactor.py`）。当对话 Token 逼近阈值时自动摘要折叠早期轮次并保护关键资产/修订 ID 不丢失，同时沉淀「全局 / 工作区 / 项目」三级结构化偏好记忆（画风禁忌、固定称谓、常用模型），解决长剧越聊越贵、越聊越忘设定的通病。
- **`#136` (`F136`) 外部 IM 机器人协同入口（飞书/企微/微信/Slack 派单与回传）**：对标 `VideoClaw`。利用弗淼插件 `events + http` 能力，在办公群 `@弗淼制片` 下发图文需求自动拉起项目并把待审分镜/成片卡片回传群聊，老板/运营在群里即可点按钮审批通过。
- **`#147` (`F147`) 多角色协同子智能体（编剧 / 分镜师 / 美术指导 / 质检员 Sub-agent 委派）**：对标 `融光 ai-fusion-video` / `ViMax` / `huobao-drama`。总控导演 Agent 按阶段委派隔离上下文与最小工具白名单的专业子智能体，消除超长单 Prompt 角色串台问题。
- **`#154` (`F154`) Agent 自动质检修复循环（Deep Review 逐镜挑错并定位重拍）**：对标 `WanGP (Showrunner)` / `OpenMontage`。成片前由视觉质检 Agent 逐镜抽帧比对脚本与角色三视图，标记穿帮、多指、崩脸或偏离构图的异常镜头，输出精准修复 Prompt 提案供导演一键勾选重拍。

---

### 4. P3 长期护城河（4 项）

- **`#161` (`F161`) Agent 运行轨迹可回放制片看板（Backlot Replay）**：源码级参考 `OpenMontage/backlot/state.py`（[专题 C §5.2](../tech-deep-dives/C-agent-mcp-proposals-and-skills.md)）。以时间轴回放 Agent 每步计划变化、工具入出参、单步扣费、门禁审批签字与产物快照，精准复盘复杂项目花费与排障。
- **`#168` (`F168`) 定时自动内容生产调度（Schedules：周期抓热点 → 出片 → 待审）**：对标 `OpenCreator`。基于 BullMQ Repeatable Jobs 实现工作区定时内容生产（支持 `queue / skip` 防重叠策略与硬预算封顶），产出自动进入审片队列待人工确认发布。
- **`#182` (`F182`) 受限代码沙箱工具（生成精准数据图表、SVG 动效与排版卡片）**：对标 `WanGP (Deepy Apps)` / `OpenMontage`。在强隔离无网沙箱内让 Agent 编写轻量脚本生成像素级精准的 SVG 图标、ECharts 数据图表与信息卡落盘入画布，补足扩散模型画精准图表文字易乱码的天然短板。
- **`#192` (`F192`) A2A（Agent-to-Agent）开放协作协议支持**：对标 `Toonflow-app`。暴露标准 `Agent Card`（`/.well-known/agent.json`）与任务委派接口，使弗淼能够作为专业“视频生产节点”无缝融入企业级多智能体编排中枢。
