# Studio 架构与状态所有权

本文从正式入口追踪到持久状态。具体请求字段以路由、解析器和契约测试为准。治理批次、决策和待办见 [治理记录](GOVERNANCE.md)。

## 运行与写入路径

```mermaid
flowchart LR
  browser[浏览器 /studio] --> web[Next 路由与同源代理]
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
| 创作台和设置 | web/studio 的 Studio、state 和各设置表单，original-api 的 state、state-records | 服务端按角色、空间投影 state。前端管理选中项、待提交输入及轮询生命周期。管理操作经过服务端权限检查。 |
| 画布与剧本 | web/canvas、canvas-editor 的 useDocument、CanvasWorkspace、ScriptWorkspace；original-api 的 canvases、canvas-draft、script-documents、canvas-runs | PG 保存画布文档、引用、剧本及版本。保存提交 expected revision，冲突保留浏览器草稿。运行按空间和请求 UID 绑定版本与任务。 |
| 对话、工具、提案 | original-api 的 chats、chat-runtime、chat-execution、chat-tools、proposals；platform 的 chat-providers | PG 管理消息、轮次、工具快照、账单与 outbox。Worker 在租约内执行，浏览器通过流和刷新读取进度。 |
| 模型可见性、接单、价格 | platform 的 catalog、model-access、prepare-input、accept；original-api 的 generation、estimate | PG 保存发布版本、可用配置和修订。接单事务冻结路由、价格、插件版本、输入和账务信息。展示报价和结算适用不同时间点。 |
| 队列、重试、GPU、分镜导出 | apps/worker、platform 的 executor、queue-health、node-agent，original-api 的 storyboard-exports、storyboard-queue | PG 的 job、receipt、lease、outbox 记录可恢复进度；Redis 投递任务。回调、重启与重复提交必须复用既有结果。 |
| 积分、预算和充值 | platform 的 credit-amount、budgets、payment、subscriptions 与结算事务；original-api 的 credits、recharge、billing-extras | PG 钱包、冻结额、账本、订单与回执。按交易/任务标识幂等，金额精度由领域代码与数据库共同保证。 |
| 素材、引用和派生文件 | original-api 的 uploads、media、library；platform 的 storage、capacity、derivatives；image-import、media-runtime | 对象存储保存字节，PG 保存归属、对象键、MIME、派生状态和配额。先校验归属再处理 Range 或签发直链。转换临时文件属于单次操作。 |
| 插件安装、更新与恢复 | platform 的 studio-packages、plugins、studio-updates、plugin-host、plugin-settings；plugin-sdk 定义版本契约 | PG 保存安装态、不可变发行包、设置修订和审计。当前包、远程协议、历史 TS 适配器分别服务不同发行物；恢复已接单任务要按冻结版本加载。 |
| 配置、初始化、旧数据 | Compose 注入配置；platform 的 runtime、studio-runtime；scripts 下的 migrate、bootstrap、import-legacy | 启动验证连接与存储。迁移记录和旧数据指纹落 PG。私有媒体、数据库与密钥配套恢复。操作步骤见 [运维手册](OPERATIONS.md)。 |

## 包图

下表为基线 `7dff1af1` 的实际直接依赖。调查覆盖 17 个子包的清单以及 541 个应用、库和适配器源码模块。源码统计排除模板、静态资源和独立发行包内的程序。发布产物与迁移另由版本及字节契约验证。

| 源包 | 基线中的 workspace 目标 |
| --- | --- |
| apps/web | web-compat、plugin-sdk、original-api 的 asset-limits 子路径 |
| apps/api | original-api、platform、plugin-sdk |
| apps/worker | original-api、platform |
| original-api | platform、plugin-sdk、web-compat、image-import |
| platform | original-api、image-import、media-runtime、plugin-sdk，以及 chat、flow、gpu、images、muse、remote 插件 |
| image-import | platform 的 DomainError |
| media-runtime | plugin-sdk |
| plugin-sdk、web-compat | 无 |
| plugins/chat、flow、gpu | 均用 plugin-sdk。Flow 另用 Muse 成品校验，GPU 另用 media-runtime |
| plugins/images、muse、remote | 均用 plugin-sdk。Images 另用 image-import 和 Muse JSON。Muse 另用 image-import 和 platform 错误。Remote 另用 platform 的 Ajv 实例。 |
| plugins/payments、storyboard | 无，交付版本化包文件 |

静态启动图中，平台目录有一组 14 个相互可达的模块，涉及注册表、节点、目录、执行器和内置模型；Web 对话工作区与视频操作也互相导入。计入字面量动态导入后，画布、素材库和媒体再形成一组。进展见 [依赖治理](GOVERNANCE.md)。类型引用、运行时导入和读取插件归档具有不同的生命周期。

## 技术方案与验证入口

| 领域 | 选型或边界 | 行为证据 |
| --- | --- | --- |
| 交互与视觉 | Next / React，画布采用 XYFlow，3D 预览使用 Three。共享布局、控件与设计变量在 web/app、studio、canvas-editor。浏览器本地持有临时编辑状态。 | ui-design-consistency、canvas-interactions、移动端、键盘、草稿与冲突浏览器用例 |
| HTTP 与数据契约 | Nest / Express 保留 Studio 的错误、字段别名、公开编号和原始请求体。web-compat 提供同源代理和浏览器可用的纯契约。 | baseline/contracts、web-compat、正式入口路由测试 |
| 模型与插件 | SDK 的 Zod 定义声明式契约，Ajv 校验插件提供的 JSON Schema；QuickJS 执行受限包程序；旧版本和远程协议由注册表解析。 | installed-packages、plugin-host、插件作者套件、remote-provider |
| SQL、缓存与文件 | pg 的显式事务和增量 SQL 迁移。PGlite 支持快速用例，真实 PG/Redis 验证锁和并发。签名 URL、HTTP 缓存和预览派生物都有独立有效期。 | 原库导入、重放、真实并发、private media、COS、Range 和 restore 套件 |
| 错误与可观测性 | 协议层选择公开错误，执行器区分临时故障、确定失败和未知提交；持久化任务事件、插件审计和账单，worker 仅记录诊断上下文。 | original-generation、provider-media、model-access、observability 与恢复验证 |
| 工具链与发布 | pnpm catalog 固定依赖来源，ESLint 约束边界和 Promise，TypeScript 分 Web/服务端两套配置。CI 运行平台测试、生产构建、Chromium、作者验证和镜像构建。 | 根 package.json、eslint.config.mjs、.github/workflows、Dockerfile；固定资源见 baseline/production/manifest.json |
