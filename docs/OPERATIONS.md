# 运行与验收

## 验收与发布职责

开发者在隔离环境复现并验证原操作，记录实际执行的检查和未验证项。从待验收提交的干净副本更新固定验收实例 `fumiao-acceptance`，保留该实例配置和数据卷。负责人在 `http://localhost:3000/studio` 验收该版本后再开 PR；改变已验收行为需重新验收。生产发布由负责人另行批准。涉及数据、在途任务、账本或媒体的变更需说明兼容性与恢复方案。

任务结束或取消后，只清理本任务的隔离环境；除非负责人要求保留预览，不保持其在线。固定验收环境和其他任务不属于本次清理范围；永久删除数据另需批准。

### 夜间验证

[Nightly verification](../.github/workflows/nightly.yml) 每天 02:23 UTC 运行，也可在 GitHub Actions 手动触发。除与 PR 共用的[不变量验证与复验](../.github/workflows/invariants.yml)和[提交审计](../verification/regressions/README.md)外，三个独立任务用合成数据演练停写还原、多副本结算和 [HTTPS 反向代理入口](STUDIO.md#https-入口)。

演练仅使用临时服务，无需部署凭据。还原和多副本使用 SeaweedFS 4.58，HTTPS 通过 NSS `certutil` 将临时 CA 导入独立的 Firefox 配置。实际备份的完整性仍需按下文流程定期还原核对。

## 进程拓扑

```mermaid
flowchart LR
 B[浏览器] --> W[Next.js]
 W --> A[NestJS API]
 A --> P[(PostgreSQL)]
 A --> S[(私有对象存储)]
 P --> D[任务调度器]
 D --> R[(Redis / BullMQ)]
 R --> E[执行 Worker]
 E --> P
 E --> S
 E --> M[Muse / Flow / 远程插件]
 G[GPU 节点] --> A
```

API、worker、Web 可分别扩容。数据库保存可恢复任务状态；Redis 队列只负责分发。启用多副本前改用共享 S3，统一所有实例的 `ENCRYPTION_KEY`，并控制数据库连接总量（当前每进程连接池上限 15）。不要让单个插件的并发超过其上游许可。

## 启动顺序

Compose 启动 Studio 协议的 NestJS。先运行 `docker compose build` 和 `docker compose up migrate`，然后初始化管理员或导入旧实例。API 启动检查 PostgreSQL、活跃管理员、配置中的导入标识、私有磁盘路径及 BullMQ Redis；Web 和 worker 在 API 健康后启动。Web 在运行时读 `API_INTERNAL_URL`，镜像无需包含环境配置。详见 [Docker 初始化](../README.md#docker-compose-启动) 和 [导入步骤](MIGRATION.md#导出与导入)。

`WORKER_CONCURRENCY` 控制单个 worker 处理数，默认 8。连接的并发是所有 worker 合计的数据库约束。GPU 连接的并发同样跨节点生效。

## 升级 Flow、Muse 和兼容对话

1. 记录当前宿主和已安装插件版本，按下文的停写流程备份数据库、私有媒体和加密密钥。
2. 更新宿主并完成迁移。管理员在「设置 → 插件」导入相应的 2.0.0 包，核对服务地址、密钥注入和媒体域名权限后确认更新。
3. 检查每个服务。保留公网 HTTPS 地址的服务沿用原设置。显示暂停提示的服务保留原地址和启用状态，更换为可解析的公网 HTTPS 地址后保存。更换服务源时重新输入对应密钥。
4. 核对升级前受理任务的状态、作品和账本。Worker 按接单时的版本、加密配置和价格继续处理。需要恢复原生版时，在停止写入后恢复升级前的宿主和同一时间点的备份。先核对备份点之后已发生的扣费及上游回执，再恢复派发。

## 凭据与媒体

密钥使用 AES-256-GCM 加密写入 PostgreSQL，连接 API 不返回明文。旧任务保留加密配置快照，用于避免管理员换密钥时改变在途任务。加密密钥和数据库应独立备份并一同恢复。生产数据库和 Redis 只允许内部网络访问，站点由 HTTPS 入口提供服务。Flow、Muse 和兼容对话的沙箱连接需要配置获准的公网 HTTPS 服务。

Studio 媒体请求先验证会话和工作区权限。创作、资产和详情的展示元素可以使用 `?delivery=direct`，由 S3 签名地址直接向浏览器返回媒体。视频列表优先加载 JPEG 封面，封面尚未生成时显示占位。客户端编辑、同源回退和磁盘存储继续通过 API 读取，支持 Range 和浏览器私有缓存。普通刷新会重新鉴权，素材未变时返回 304。上传会实际解析内容。工作区默认 20 GiB 配额，数据库触发器原子计量，避免并发上传超额。修改配额可通过受控数据库迁移操作 `workspaces.storage_limit`。当前没有管理页配额编辑。

备份包含 PostgreSQL、对象存储、加密密钥和部署配置。定期演练还原，禁止仅备份 Redis。上传后数据库提交失败可能产生未引用媒体对象，清理应以数据库引用核对并保留宽限期；当前未附带自动对象垃圾回收器。

## OliverBuild 账号

在 API 服务的环境变量中配置 OliverBuild。将 `FUMIAO_OLIVERBUILD_ISSUER` 设为签发方的 HTTPS 地址，留空则关闭账号集成。`FUMIAO_OLIVERBUILD_AUDIENCE` 默认是 `fumiao`，须与断言中的 `aud` 一致。

网页登录和绑定已有账号使用公共客户端 `fumiao-web`。

| 环境变量 | 设置 |
| --- | --- |
| `FUMIAO_OLIVERBUILD_WEB_CLIENT_ID` | 填写 `fumiao-web`。 |
| `FUMIAO_OLIVERBUILD_WEB_REDIRECT_URI` | 填写与登记值完全一致的回调地址，例如 `https://studio.example.org/api/v1/auth/oliverbuild/callback`。 |
| `FUMIAO_OLIVERBUILD_WEB_CLIENT_SECRET` | 留空。`fumiao-web` 使用 PKCE（S256），无需客户端密钥。 |

**通过 OliverBuild 自动开通的新账号，其个人工作区默认使用 `auto_unlimited`。** Agent 使用此账号的应用令牌即可在可用余额内直接消费，无需审批，也没有单独的预算上限。可将 `FUMIAO_OLIVERBUILD_DEFAULT_SPEND_POLICY` 改为 `plan_only`、`propose_and_confirm` 或 `auto_within_budget`（需要生效中的硬预算上限）。此设置只影响之后自动开通的账号。绑定已有账号或再次登录都不会改变原有策略。

`FUMIAO_OLIVERBUILD_TRUST_REAL_IP` 默认为 `false`。仅在确认所有请求都经过可信入口代理，且代理会用真实客户端地址覆盖每个请求的 `X-Real-IP` 后，才能设为 `true`。开启后，API 按该地址对断言兑换和令牌刷新限流。

## 从私有磁盘卷切换到腾讯云 COS

创建与服务器同地域的私有桶。迁移目标桶保持关闭版本控制，使 COS 的同键防覆盖条件生效。用独立服务身份授权当前桶的对象读取、元数据查询、写入及删除。把以下配置放在镜像构建目录之外的受限环境文件中，`AWS_ACCESS_KEY_ID` 和 `AWS_SECRET_ACCESS_KEY` 分别使用该身份的 SecretId 和 SecretKey。

```dotenv
S3_BUCKET=your-bucket-APPID
S3_ENDPOINT=https://cos.ap-seoul.myqcloud.com
S3_REGION=ap-seoul
S3_PATH_STYLE=false
AWS_REQUEST_CHECKSUM_CALCULATION=WHEN_REQUIRED
AWS_RESPONSE_CHECKSUM_VALIDATION=WHEN_REQUIRED
STUDIO_MEDIA_ORIGIN=https://your-bucket-APPID.cos.ap-seoul.myqcloud.com
```

1. 上线前从生产服务器验证桶的写入、读回、Range、签名下载和匿名拒绝。保持现有 API 与 Worker 使用磁盘。以包含迁移命令的新镜像启动一次性的容器，在该容器提供 `DATABASE_URL`、私有 COS 配置，并只读挂载现有媒体卷到 `MEDIA_DIRECTORY`。运行 `pnpm media:migrate-s3 --copy`。命令读取数据库中的资产、头像、已完成的派生对象及已提交大小和 MIME 的在途暂存对象，按原键和 MIME 发送。它逐个流式比对字节数及 SHA-256，遇到同键不同内容时退出并保留两边文件。
2. 记录库、卷、运行中的镜像和配置，检查在途任务并暂停 API、调度器、Worker 和 GPU 回传。此时备份 PostgreSQL，保留同一时点的磁盘媒体卷。停写期间重跑 `--copy` 补齐增量，再运行 `pnpm media:migrate-s3 --verify`。核对两份输出的总对象数、视频数、字节数和 `manifestSha256`。校验命令不写桶。遇到缺失、大小或哈希不符时停止切换。
3. 用同一套 COS 设置启动 API 和 Worker，Web 使用匹配的 `STUDIO_MEDIA_ORIGIN`。先验证旧 URL、退出登录及跨工作区拒绝、Range、视频播放及下载，再验收一次新的媒体写入。保留旧卷和旧镜像。若在重新开放写入前回退，可以还原切换前的存储设置。开放写入后若要改回磁盘，先停写，把新建或修改的 COS 对象按数据库记录反向同步到磁盘，验证原键、大小和 SHA-256 后再切换。回退应用版本和回退存储应分别判断，避免丢失发布后的数据库变更。

若桶已开启 COS 全球加速，可设 `S3_DOWNLOAD_ENDPOINT=https://cos.accelerate.myqcloud.com`。在 Web 的 `STUDIO_MEDIA_ORIGIN` 中同时配置地域和加速域名，用空格隔开，例如 `STUDIO_MEDIA_ORIGIN="https://your-bucket-APPID.cos.ap-seoul.myqcloud.com https://your-bucket-APPID.cos.accelerate.myqcloud.com"`。API 签发的下载直链有效期为 5 分钟；站内展示直链按 2 小时时间窗口对齐签名并允许 4 小时浏览器私有缓存（鉴权 `307` 响应自身保持 `no-store`）。全球加速用于视频播放及下载，封面、图片、音频和 Worker 使用地域端点。展示请求失败时回到同源路径，播放器尝试恢复进度。新入库的 MP4 视频自动无损前置 `moov` 索引（`faststart`）；历史存量视频可在线运行 `pnpm media:faststart --dry-run` 检查、`pnpm media:faststart --apply` 无损重排（默认保留旧对象键以免影响 4 小时有效期内的预签名链接与在途读取；停机维护窗口可显式传入 `--delete-replaced` 立即移除被替换的旧对象键）。启用前应在目标浏览器验证封面、视频首播、拖动、下载和长会话。COS 全球加速会与外网下行叠加按流量计费。使用备案域名接入中国大陆 CDN 时，需另行配置私有回源和边缘鉴权，并验证缓存遵循工作区权限。

## 目标栈停写备份与恢复

1. 关闭写入入口，停止 API、调度器和 worker，并停止 GPU 节点回传。记录 PostgreSQL 中待处理任务的状态、上游任务 ID、回执及租约。计划停机时可先排空任务再停进程。
2. 使用匹配服务器版本的 `pg_dump --format=custom --file=studio.dump --dbname="service=studio-source"`。保持停写，按原对象键导出私有桶的对象内容、MIME 类型及元数据，核对清单、大小和 SHA-256。单独保管 `ENCRYPTION_KEY` 与部署配置，并将它们关联到同一份备份。
3. 启动独立 PostgreSQL 实例、新 Redis 和新私有桶。使用 `pg_restore --single-transaction --exit-on-error --no-owner --no-privileges --dbname="service=studio-target" studio.dump` 写入空数据库，按目标部署角色配置数据库权限。按对象清单还原至新桶并复核字节。上述 `service` 名须在 PostgreSQL 客户端连接配置中分别指向源和目标。
4. 使用目标 PostgreSQL、Redis 和对象存储连接配置，保留备份对应的 `ENCRYPTION_KEY`。将 `STUDIO_MEDIA_ORIGIN` 指向可供浏览器访问的目标 S3 签名地址源。先对账钱包余额、冻结额、最后一笔账本及充值记录，再启动同版本 Next、Nest 和 worker。验收原会话和重新登录、公开编号、私有媒体、画布和对话，复核待处理任务和重复提交后再恢复写入。

合成演练入口为 `pnpm build` 后运行 `pnpm test:studio:restore`。需要 Node 24、pnpm、PostgreSQL 的 `initdb`、`postgres`、`pg_dump`、`pg_restore`，以及 `redis-server`、SeaweedFS `weed`、`openssl`、`ffmpeg` 和 `ffprobe`。可用 `PG_BINDIR`、`REDIS_SERVER`、`STUDIO_WEED` 指定路径。脚本在随机回环端口和临时目录启动两套数据服务，使用模拟商户、模型端点和普通 GPU 节点。对话和请求型任务等待实际租约过期。GPU 过期场景将合成任务的租约截止时间设为已过期，由现有协议执行回收。退出时清理数据。

### 新增画布音频节点前的备份与恢复

旧版 `b8f319a9` 的画布解析器会拒绝 `audio` 节点，即使它尚未生成或上传音频。该版 `OriginalCanvases.list` 逐份解析查询结果。实际 PostgreSQL 验证中，同一工作区原有两张可列出的画布。用新版在其中一张保存空音频节点后，旧版列表整体报 422，错误类型为 `literal_error`，位置为 `nodes.0.type`。归档这张画布后，旧版归档列表报同样的错误。新版仍可列出两张画布。换回旧镜像需要配套使用升级前的快照。

1. 上线前按本节的停写流程备份，并记录停写时间和 Web、API、Worker 的镜像索引或提交 SHA。在 PostgreSQL 客户端配置中确认 `studio-source` 指向待备份库。备份目录应位于权限受控的存储中。

   ```sh
   umask 077
   studio_backup_dir="studio-pre-audio-$(date -u +%Y%m%dT%H%M%SZ)"
   mkdir -p "$studio_backup_dir"
   pg_dump --format=custom --file="$studio_backup_dir/studio.dump" --dbname="service=studio-source"
   pg_restore --list "$studio_backup_dir/studio.dump" > "$studio_backup_dir/database-contents.txt"
   sha256sum "$studio_backup_dir/studio.dump" > "$studio_backup_dir/studio.dump.sha256"
   ```

2. 在同一停写窗口复制私有媒体，保留对象键、内容类型和元数据，记录对象大小及 SHA-256。将媒体清单、对应密钥和配置的存放位置与数据库备份关联。记录各工作区余额、冻结额、最后一笔账本与充值记录，以及在途任务的业务 UID、上游任务号和回执。
3. 保存了新版数据后，优先在支持音频节点的版本上修复。若确需退回旧版，先对当前状态再做一份停写备份，单独保管上线后的音频、画布、私有媒体和账本，用于恢复与对账。退回发布前快照会缺少该时间点之后的写入。
4. 在隔离环境演练旧版恢复。核对 `studio-target` 指向独立空库，然后将发布前同一时间点的数据库与私有媒体恢复到该库和独立私有桶，使用空 Redis、对应密钥和记录的旧版镜像。用模拟提供方与商户核对在途任务和充值，演练期间禁用生产回调。按工作区验证 `/studio` 画布及归档列表、既有画布、媒体 Range 和成员权限。对照上线前后的备份检查媒体与账本，明确待处理任务、退款及快照之后的写入，再由负责人决定是否切换。

新版启动前运行迁移 `064_canvas_batch_media_fallback.sql`。它为画布任务关联新增可空的旧素材编号，只记录批量接单时已有的素材。现有任务、账本及画布 JSON 无需迁移内容。

迁移 `065_canvas_assistant_video_retry.sql` 为已有批量回执增加可空的助手重试编号。助手确认卡片只在上一轮明确未接单时分配新编号。恢复时一并保留原批量回执、重试编号、任务关联和账本，用当前确认卡片核对恢复后的任务。

## 故障语义

- 排队任务尚未调用上游，可安全取消并释放积分。
- 支持续查的插件可根据上游任务 ID 继续查询。支持恢复落盘的插件可凭已保存的回执继续保存媒体。
- 提交结果未知且插件没有专用恢复规则时，执行器将任务标记为 `uncertain` 并保留冻结积分。具有原协议请求生命周期的插件可将任务结算为失败并记录 `request_uncertain`。这两种路径都避免自动重发这次未知提交。
- 普通 GPU 使用 180 秒租约。第一次租约被回收后任务可再次领取。原节点在尚未重新分配且其槽位空闲时可按原协议续租。任务换票或耗尽重试机会后，旧票据不能续租或提交结果。
- 队列丢失后从 PostgreSQL 重新分发。数据库租约和任务状态防止重复执行已结算任务。
- 对话的未领取任务由 PostgreSQL outbox 重新投递。已领取的对话在租约过期后标记为 `interrupted` 并退回冻结积分。
- 管理员核对任务须记录理由。远程同步插件若没有查询能力，应先核对提供方后台，再选择结束并释放积分。

## 多实例验证

构建后执行 `pnpm test:studio:replicas` 验证两个 Next/Nest 实例共用数据库、队列和私有桶时的权限、幂等和结算。需要 SeaweedFS，可通过 `STUDIO_WEED` 指定其二进制文件。

## 内置模型的空间预算与恢复对账

接单时固定公开模型、线路、协议版本、凭据修订、售价和最大扣款。停写备份应覆盖完整数据库，包括对话账单、媒体提交记录、已保存的上游任务号、成品回执和暂存分片。把同一时间点的私有对象及密钥一并恢复，再启动支持两类来源的 Worker。[上线顺序](MIGRATION.md#已有-postgresql-实例启用内置模型)

每个内置媒体输出最多 64 MiB。单个图像订单最多暂存 16 份原始图像，在 PostgreSQL 中最多占用 1 GiB 原始分片，另需预留 WAL、备份和私有对象的空间。按并行在途订单数规划峰值。终态事务清理原始图像分片。恢复前保留这些分片，便于从已有回执继续交付。

- 对话按回合核对账单的四项用量、当时单价和工作区流水。成功回复中缺少可信用量的调用记零费，保留原回复。整轮均缺失时实扣为零。检查「模型接入」对应线路的缺失次数与最近发生时间，并向上游核对该协议的最终用量事件。
- 图片按通过校验且交付的张数计费。视频核对私有文件实测毫秒数、单价、预留、实扣及超额减免。按原业务 UID 重放后应只有一笔终态结算。对比十二位小数的精确余额及冻结额，与最后一笔流水逐项核对。
- 发现待核查的提交时，按原任务号、线路和发生时间核对上游记录。已有任务号时续查原单，已有成品回执时重试取件。提交结果未知时保留冻结与证据。管理员在任务核对操作中记录原因并按实际结果处理退款，防止重复提交产生额外成本。
- `pnpm test:studio:restore` 将真实 API/Worker 创建的原固定价回合、插件回执、内置对话账单、已交付图片及已获上游任务号的视频一起恢复到新 PostgreSQL 和空私有桶。用原会话核对成员账单、私有文件的 Range 字节、换线前的订单以及 Worker 的单次结算。演练需要安装 Chromium。
