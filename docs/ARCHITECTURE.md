# Studio 架构与状态所有权

本文从正式入口追踪到持久状态。具体请求字段以路由、解析器和契约测试为准。治理批次、决策和待办见 [治理记录](GOVERNANCE.md)。

## 运行与写入路径

```mermaid
flowchart LR
  browser[浏览器 /studio] --> web[Next 路由与同源代理]
  apple[Mac、iPhone 与 iPad 原生客户端] -->|URLSession /api 与 /media| web
  web --> api[Nest 控制器]
  api --> studio[original-api 工作区用例]
  studio --> platform[platform 事务与存储]
  platform --> pg[(PostgreSQL)]
  platform --> media[(私有磁盘或 S3)]
  pg --> worker[Worker 回收与分派]
  worker --> queue[(BullMQ / Redis)]
  queue --> worker
  worker --> platform
  platform --> registry[版本化插件注册表]
  registry --> providers[远程提供方 / 沙箱 / 节点]
  browser -. 已鉴权的限时读取 .-> media
```

| 改动对象 | 逻辑入口与所有者 | 写入、读模型与并发边界 |
| --- | --- | --- |
| 账号、会话、Token、空间成员 | API 请求适配、original-api 的 identity、tokens，platform 的 workspace 权限 | PG 用户、会话、成员、Token 绑定空间。每次请求解析 actor 与当前空间，UI 的选择只决定请求的目标。 |
| Apple 客户端 | `clients/apple` 的 SwiftUI 界面与 Studio API 客户端 | 会话按站点隔离。业务请求携带当前工作区，草稿同时区分站点、账号和空间。生成与报价沿用服务端契约，原生播放器与导出读取已授权的媒体。[构建与安装](../clients/apple/README.md) |
| 创作台和设置 | web/studio 的 Studio、state 和各设置表单，original-api 的 state、state-records | 服务端按角色、空间投影 state。前端管理选中项、待提交输入及轮询生命周期。管理操作经过服务端权限检查。 |
| 画布与剧本 | web/canvas、canvas-editor 的 useDocument、CanvasWorkspace、ScriptWorkspace。original-api 的 canvases、canvas-draft、script-documents、canvas-runs | PG 保存画布文档、引用、剧本及版本。保存提交 expected revision，冲突保留浏览器草稿。运行按空间和请求 UID 绑定版本与任务。 |
| 对话、工具、提案 | original-api 的 chats、chat-runtime、chat-execution、chat-tools、proposals。platform 的 chat-providers | PG 管理消息、轮次、工具快照、账单与 outbox。Worker 在租约内执行，浏览器通过流和刷新读取进度。 |
| 模型可见性、接单、价格 | platform 的 catalog、model-access、prepare-input、accept。original-api 的 generation、estimate | PG 保存发布版本、可用配置和修订。接单事务冻结路由、价格、插件版本、输入和账务信息。展示报价和结算适用不同时间点。 |
| 队列、重试、GPU、分镜导出 | apps/worker、platform 的 executor、queue-health、node-agent，original-api 的 storyboard-exports、storyboard-queue | PG 的 job、receipt、lease、outbox 记录可恢复进度。Redis 投递任务。回调、重启与重复提交必须复用既有结果。 |
| 积分、预算和充值 | platform 的 credit-amount、budgets、payment、subscriptions 与结算事务。original-api 的 credits、recharge、billing-extras | PG 钱包、冻结额、账本、订单与回执。按交易/任务标识幂等，金额精度由领域代码与数据库共同保证。 |
| 素材、引用和派生文件 | original-api 的 uploads、media、library。platform 的 storage、capacity、derivatives。image-import、media-runtime | 对象存储保存字节，PG 保存归属、对象键、MIME、派生状态和配额。先校验归属再处理 Range 或签发直链。转换临时文件属于单次操作。 |
| 插件安装、更新与恢复 | platform 的 studio-packages、plugins、studio-updates、plugin-host、plugin-settings。plugin-sdk 定义版本契约 | PG 保存安装态、不可变发行包、设置修订和审计。当前包、远程协议、历史 TS 适配器分别服务不同发行物。恢复已接单任务要按冻结版本加载。 |
| 配置、初始化、旧数据 | Compose 注入配置。platform 的 runtime、studio-runtime。scripts 下的 migrate、bootstrap、import-legacy | 启动验证连接与存储。迁移记录和旧数据指纹落 PG。私有媒体、数据库与密钥配套恢复。操作步骤见 [运维手册](OPERATIONS.md)。 |

## 当前包图

图中的箭头由调用方指向依赖。普通实线表示直接 workspace 依赖，虚线是注册表仍需支持的历史加载路径。用 `pnpm -r list --depth=0 --only-projects --json` 可以从当前安装重新读取包关系。源码允许的目标由 `scripts/workspace-boundaries.mjs` 维护。

```mermaid
flowchart TD
  A["apps/api"] --> S["original-api"]
  A --> P["platform"]
  A --> SDK["plugin-sdk"]
  A --> W["web-compat"]
  B["apps/web"] --> W
  B --> SDK
  B -->|"仅 asset-limits"| S
  C["apps/worker"] --> P
  C --> S
  S --> P
  S --> W
  S --> SDK
  S --> I["image-import"]
  P --> SDK
  P --> I
  P --> M["media-runtime"]
  P -. 冻结适配器 .-> Chat["plugin-chat"]
  P -. 冻结适配器与配对 .-> GPU["plugin-gpu"]
  P -. 冻结适配器 .-> FM["plugin-flow / plugin-muse"]
  P -. 冻结适配器 .-> Img["plugin-images"]
  GPU --> M
  FM --> M
  Img --> I
  Chat --> SDK
  GPU --> SDK
  FM --> SDK
  Img --> SDK
  M --> SDK
  M --> I
```

payments 和 storyboard 是两个独立发行包，清单没有 workspace 依赖。GPU 的历史发行加载和现役节点配对使用两个不同入口。五条历史发行入口及一条配对入口只允许在 platform 的注册表按字面量延迟导入。

基线 `7dff1af1` 有 17 个子包、37 条直接 workspace 依赖。541 个业务源码模块中，启动路径有两组循环，分别含 14 个平台模块与 2 个聊天模块。计入字面量动态导入后，还存在 3 个画布和素材模块的环。在代码提交 `624579a` 上复核了 16 个子包、32 条直接依赖与 547 个源码模块。按 TypeScript 实际发射的运行时导入建图，静态环、包含字面量动态导入的环和未解析的仓库内模块引用均为零。这里的统计覆盖 apps、packages、plugins 里的应用源码，独立发行物、模板与固定静态资源由各自契约验证。

## 按业务概念定位

| 需要修改 | 权威位置 | 一起验证 |
| --- | --- | --- |
| 画布版本、草稿和轮询 | 持久版本在 original-api 的 canvases。浏览器的 useDocument 持有串行保存与冲突，script-drafts 管理剧本恢复和本地存储，canvas-runs 处理过期轮询响应。 | 保存时继续编辑、冲突与撤销、刷新后恢复、两页并行编辑 |
| 剧本与画布输入契约 | web-compat 的 script-documents 定义剧本 DTO 与目录签名。plugin-sdk 的 canvas-limits 和 canvas-clip 定义画布容量与剪辑请求。 | Unicode 替换、导入、目录成员并发变化、剪辑的多音轨和取消 |
| 生成与参考素材 | platform 的 packs 定义引用顺序与合计限制。original-api 的 generation-inputs 保持公开编号和收费锁。job-output 解析原生多输出、已采纳产物及旧回退记录。 | 报价与接单、旧版本任务、图片顺序、存储引用保护 |
| 请求与身份 | original-api 的 request 提取客户端选择及 Token 绑定工作区，identity 执行成员资格判断。web 的 workspace-api 组装画布请求。 | 同一用户切换空间、匿名读取、Token 绑定、错误与重试 |
| 解码和成品交付 | image-import 持有参考图像素与字节上限。media-runtime 的 provider-output 校验文件。各提供方按自身协议把故障映射为重试、恢复或最终失败。 | 忙时响应、无效成品、实际可计费时长、取消和回执恢复 |
| 插件扩展与运行时 | SDK 定义 Schema 校验与插件契约。platform 的 plugins 按安装配置或接单快照加载适配器，remote-provider 解释远程协议。 | 安装、卸载、待结算任务、作者 tarball、配对和远程沙箱 |
| 展示与可观测性 | web-compat 的 status-page 负责无脚本错误页与 CSP。业务控制器保留 HTTP 状态、重试间隔及公开文案。任务事件、审计与账本按持久业务标识关联。 | API 故障后的工作台、支付导航与 JSON 协商、已接单任务的状态与结算 |

## 技术方案与验证入口

| 领域 | 选型或边界 | 行为证据 |
| --- | --- | --- |
| 交互与视觉 | Next / React，画布采用 XYFlow，3D 预览使用 Three。共享布局、控件与设计变量在 web/app、studio、canvas-editor。浏览器本地持有临时编辑状态。 | ui-design-consistency、canvas-interactions、移动端、键盘、草稿与冲突浏览器用例 |
| HTTP 与数据契约 | Nest / Express 保留 Studio 的错误、字段别名、公开编号和原始请求体。web-compat 提供同源代理和浏览器可用的纯契约。 | baseline/contracts、web-compat、正式入口路由测试 |
| 模型与插件 | SDK 的 Zod 定义声明式契约，Ajv 校验插件提供的 JSON Schema。QuickJS 执行受限包程序。旧版本和远程协议由注册表解析。 | installed-packages、plugin-host、插件作者套件、remote-provider |
| SQL、缓存与文件 | pg 的显式事务和增量 SQL 迁移。PGlite 支持快速用例，真实 PG/Redis 验证锁和并发。签名 URL、HTTP 缓存和预览派生物都有独立有效期。 | 原库导入、重放、真实并发、private media、COS、Range 和 restore 套件 |
| 错误与可观测性 | 协议层选择公开错误，执行器区分临时故障、确定失败和未知提交。持久化任务事件、插件审计和账单，worker 仅记录诊断上下文。 | original-generation、provider-media、model-access、observability 与恢复验证 |
| 工具链与发布 | pnpm catalog 固定依赖来源，ESLint 约束边界和 Promise，TypeScript 分 Web/服务端两套配置。CI 运行平台测试、生产构建、Chromium、作者验证和镜像构建。 | 根 package.json、eslint.config.mjs、.github/workflows、Dockerfile。固定资源见 baseline/production/manifest.json |
