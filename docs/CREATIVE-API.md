# 接入外部创作客户端

## 安装和设置

1. 备份数据库并在更新服务时运行 `pnpm db:migrate`。确认已应用 `070_agent_auto_unlimited.sql`、`071_creative_job_cursor.sql` 和 `072_metered_video_remote.sql`，再启动同版本的 API、Worker 和 Studio。后两项迁移会在任务表上建立索引，升级大库时应预留建索引的时间。
2. 管理员在「设置 → 插件」导入 [volcengine 1.0.0](../plugins/volcengine/volcengine.fmplugin.json)。确认对方舟服务的 HTTPS 访问和 `https://*.volces.com` 成品下载权限。服务地址填包含 `/api/v3` 的方舟根地址。填写 Ark API Key、Seedream 4.0 和 Seedance 2.0 各自的模型或接入点 ID。密钥和两个 ID 为只写配置，服务端加密保存。服务测试只读取模型列表。
3. 启用插件和连接，向目标工作区开放模型。图片按 1K、2K、4K 配置每张积分，视频按 480p、720p、1080p 配置每秒积分。空白档位拒绝受理，0 表示免费。客户端用能力接口确认模型和报价。
4. 工作区负责人或管理员可在「设置 → API 与 MCP」选择策略。默认 `plan_only`。选择 `auto_unlimited` 后，所有具备相应提交权限的工作区 Token 都能直接消费，跳过提案审批和空间、项目的预算上限，仍会检查可用积分并冻结最高费用。未使用工作区 Token 的内置 Agent 仍须引用人工批准的提案，且受提案、空间和项目预算限制。切回其他策略可停止新的不限额委托。切换策略和不限额受理分别记录到审计事件。只有浏览器会话能管理策略。

## 请求流程

工作区 Token 应留在调用方服务端，使用 Bearer 认证。接口定义见 `GET /api/v1/openapi.json`。本文的价格、编号和素材均为示例。

| 请求 | Scope | 用途 |
| --- | --- | --- |
| `GET /api/v1/creative/capabilities` | `canvas:read` | 获取 `price_revision` 和当前工作区可用的图片、视频模型 |
| `GET /api/v1/creative/wallet` | `canvas:read` | 查询余额、冻结、可用积分、策略和预算 |
| `POST /api/assets` | `asset:write` | 上传工作区参考图 |
| `POST /api/image-jobs`、`POST /api/jobs` | `job:submit` | 分别提交图片、视频任务 |
| `GET /api/jobs/by-uid/:uid`、`GET /api/jobs/:id`、`GET /api/jobs` | `job:read` | 找回、查看和增量同步任务 |
| `GET /media/:key` | `asset:read` | 读取私有成品 |

模型的 `params` 是表单字段数组。根据 `key`、`type`、`options`、`min`、`max` 和 `default` 构建输入。即梦的 `parameter_object` 为 true，提交时把参数放入 `params` 对象。旧模型若为 false 则用顶层字段。参考素材看 `refs.kinds`、`refs.max` 和 `refs.conditional_limits`，帧角色看 `frames.first`、`frames.last`。即梦的 `pricing_hint.tiers` 用 `when` 匹配分辨率，`amount` 为字符串单价，null 表示未定价。按 `pricing_hint.multiplier` 指定的 `n` 或 `seconds` 乘单价。提交时带上最新 `price_revision`，遇到 409 先核对价格、余额和已有任务。

钱包中的积分是十进制字符串。预算模式下，`budget` 显示剩余额度最小的有效工作区硬预算，`used` 包含已冻结的金额。不适用时返回 null。

```json
{"balance":"100.000000000001","held":"12","available":"88.000000000001","currency_unit":"credits","policy":"auto_unlimited","budget":null}
```

### 图片

`POST /api/image-jobs` 提交后返回 `{"id":101}`。省略 `refs` 即文生图。参考图使用已有的 32 位工作区素材编号。最多 14 张不同的参考图，张数与组图上限 `n` 之和不超过 15。直接引用支持 14 张，素材包仍遵循工作台原有限制。

```json
{
  "uid":"10a6f105-2065-480a-a383-694509058f78",
  "model":"jimeng-seedream",
  "price_revision":7,
  "prompt":"同一座灯塔在晨雾中，三种视角",
  "refs":["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"],
  "params":{"ratio":"16:9","resolution":"2K","n":3,"seed":-1}
}
```

[Seedream 4.0](https://docs.volcengine.com/docs/ark/image-generation-api?lang=zh) 直接返回图片回执。上游可交付少于请求上限的张数。按验收通过并写入私有存储的图片数结算。种子为 -1 时省略上游字段，指定非负整数时透传给兼容端点。正式启用固定种子前需确认所选端点接受且实际使用该参数。

### 视频

`POST /api/jobs` 提交后返回 `{"id":102}`。文生视频省略两帧，图生视频只传 `first_frame`。首尾帧也可用 `refs` 按顺序传入，两种写法互斥，单独提交尾帧会被拒绝。

```json
{
  "uid":"421beb22-b9d4-4988-8ba7-6b31b8d8eb71",
  "model":"jimeng-seedance",
  "price_revision":7,
  "prompt":"镜头从海面缓慢上升，最后停在灯塔顶部",
  "first_frame":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "last_frame":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "params":{"ratio":"16:9","resolution":"720p","seconds":6,"seed":23}
}
```

[Seedance 2.0](https://docs.volcengine.com/docs/ark/create-video-generation-task-api?lang=zh) 采用独立的首尾帧映射。固定时长为 4–15 秒。按冻结的单价和成品实测时长结算，最高不超过冻结金额。提交后由 Worker 保存上游编号并轮询，再下载和验收成品。两种模型的参考图均接受 PNG、JPEG 和 WebP，每张小于 30 MB，合计最多 46 MiB。投用前应在目标区域确认接入点版本、分辨率、种子和成品域名。

### 恢复和同步

每次新提交生成唯一 UUID。网络中断后先用相同 UID 查询。如 `GET /api/jobs/by-uid/421beb22-b9d4-4988-8ba7-6b31b8d8eb71` 与 `GET /api/jobs/102` 返回同一任务。UID 查询仅限本工作区内由本人提交的任务，缺失返回 404，同一个 UID 匹配多个任务返回 409。重试同一请求使用原 UID。

`GET /api/jobs?limit=50` 开始增量同步，此后使用 `GET /api/jobs?since=<next_cursor>&limit=50`。游标应原样保存并做 URL 编码。按更新时间和任务编号升序返回，每页 1–100 条。客户端按任务编号更新本地记录。游标只推进到本页最后一条任务，空页保留旧游标。增量页只包含未删除的任务，不提供删除事件。

增量结果约延迟 5 秒，给已写入更新时间的事务留出提交时间。无参数的 `GET /api/jobs` 仍返回实时完整列表，但同步游标也会留出这 5 秒，后续增量页可能重复返回最近更新的任务。事务耗时超过窗口时仍可能漏掉更新，请定期用 `GET /api/jobs/:id` 复查仍在进行中的任务。按编号或 UID 查询不受该窗口限制。下例省略其他任务字段。

```json
{"jobs":[{"id":102,"model":"jimeng-seedance","kind":"video","status":"running","phase":"uncertain","result":null,"updated":1767225600}],"next_cursor":"2026-01-01T00:00:00.123456Z_102"}
```

`phase` 取值为 `queued`、`dispatching`、`running`、`finalizing`、`uncertain`、`completed`、`failed` 或 `cancelled`。旧版 `status` 保留原有映射，完成时为 `done`。组图的 `results` 包含全部已交付素材编号，`result` 是首张。

明确失败后释放冻结。进入 `uncertain` 表示无法确认上游受理或远端状态，仍保留冻结。不要换 UID 自动重发。管理员先核对原单，视频可用原上游编号恢复查询，确认失败可退款。同步图片没有远端任务编号，已持久化回执的下载中断由 Worker 恢复。
