# 本地工作台

## AI 工具

在 `/studio?page=tools` 可以进入原有的工作区 AI 对话，或启动视频复刻、数字人、视频改画幅、图片复刻、妆造焕新、图片翻译和广告海报复刻。上传或选择当前工作区的素材后，创作工具会创建可继续编辑的画布。重试会返回同一份草稿。生成前沿用工作区的模型权限、报价和积分确认。

在普通画布中新建节点可生成图片和视频，也可打开 3D 导演台。选中图片或视频后，工具栏提供智能编辑、超清、抠图、视频局部重拍等操作。商品摄影和产品海报可在图片的「营销 → 商品套图」中选择。

下表记录画布和独立工具支持的操作，也适用于从旧链接或渲染插件打开的工作流。在已登录的工作室中核对了图片与视频生成参数、数字人的台词或音频输入，以及导演台的白模运镜示例。[即梦 AI 工具](https://jimeng.jianying.com/ai-tool/tools)

| 工具 | 弗淼中的操作和交付 |
| --- | --- |
| 图片生成、图片复刻、妆造焕新、广告海报复刻 | 用文字、构图参考和独立的主体图创建官方图片任务。官方 GPT Image 2.5/2.6 线路可在画布选择 1–10 张及输出画质，按张数报价。复刻可选内置模板，人物与主体最多 10 张，超过模型的单次参考数时使用拼图。 |
| 智能编辑、图片编辑、局部重绘、消除笔、扩图 | 在原画面上标记修改位置或调整边界，按选区生成。局部重绘可将生成结果与原尺寸模板合成，保留选区外像素。智能编辑也接受视频。 |
| 图片去背景、图层分离、图片多尺寸、图片翻译、智能超清 | 生成主体蒙版后调整边缘并导出透明图层。多尺寸按不同规格出图，翻译按目标语言重排译文并恢复原图尺寸。超清可选择图片生成或本地基础放大，视频使用本地放大导出。 |
| 商品套图、商品摄影、商品广告、商品替换 | 用商品图制作一组平台规格的图片，或选择摄影风格、广告样式。商品替换保留场景参考，摄影和广告支持图片与短片。 |
| 提示词反推、深度动作捕捉 | 视觉对话读取原图或视频采样。动作捕捉按九个时点估计人物位置和关节，结果可应用到导演台并逐帧调整。 |
| 图片多角度、智能打光、720全景图、3D导演台 | 调整机位、灯位和全景取景，或从空白场景与 15 秒运镜示例中选择，摆放演员、设置关键帧并录制镜头。 |
| 视频生成、视频复刻、视频编辑、视频局部重拍、视频延长、视频改画幅、数字人 | 已接入的官方 GPT Image 2.5/2.6 原生线路可生成 16 帧连续动画。浏览器对相邻帧进行运动补间并导出 480p、720p 或 1080p。此前的四格关键帧仍可合成。重拍保留区间外原片和音轨，延长从片尾接续，改画幅保留动态前景。视频生成可组合最多 50 份视觉参考与音轨。数字人可用录音，或输入台词、选择音色并通过官方语音 API 生成配音，再依据配音频段切换四种口型，适合固定机位的正面人像。[OpenAI 动画输出说明](https://developers.openai.com/api/docs/guides/image-generation#generate-animated-gif-output) |

管理员可在「设置 → 模型接入」复用已配置、具有图像权限的 OpenAI 官方连接，给图片模型设定可用尺寸、参考图上限和积分售价。视觉对话复用既有官方聊天服务。台词驱动的数字人使用指向 OpenAI 的多引擎 TTS 配音插件及其单段报价。普通成员只看到工作区可用的模型。实际执行时再次校验模型目的地。

「接入与插件」提供工作区 MCP 配置及 Python CLI 下载。CLI 支持上传、建图、读任务和积分预检。例如，`python3 fumiao_studio.py run <画布ID> tool-output --max-credits 1 --uid <请求UUID>` 会在报价满足上限时提交任务。Blender 插件和 Maya 菜单共用同一脚本，支持发送静帧和动画，上传后在对应编辑工具中打开原素材。

可安装的 `fumiao` 命令支持账号会话和工作区 Token。从命令目录查找 Studio 操作，也可以直接查询任务、下载素材、截取视频画面和识别图片文字。 [终端客户端使用说明](../apps/cli/README.md)

## 外部创作客户端

管理员可以安装[即梦工作台插件](../plugins/volcengine/volcengine.fmplugin.json)。工作区负责人或管理员在「设置 → API 与 MCP」管理外部 Agent 的付费权限。默认只允许规划。启用「不限额委托」后，本工作区所有具备提交权限的 API Token 都能用完全部可用积分。详见[即梦接入、计费与任务找回](CREATIVE-API.md)。

## 持久预览

先准备专用于这套工作台的 PostgreSQL 数据库和持久 Redis 实例，Redis 启用持久化并使用 `noeviction`。使用 Node 24 和项目的 pnpm。创建本机专用配置 `.env.studio-nest`，权限设为 0600。以下为配置格式，连接地址和密钥按自己的实例填写。

```dotenv
DATABASE_URL=postgresql://studio:替换为专用数据库密码@127.0.0.1:55432/studio
REDIS_URL=redis://127.0.0.1:56379
ENCRYPTION_KEY=替换为固定的32字节Base64密钥
MEDIA_DIRECTORY=.runtime-advanced/studio-nest/objects
STUDIO_RUNTIME_DIRECTORY=.runtime-advanced/studio-nest
# 迁移已有工作区时必须设置，值与导出时的 --source 一致。
# STUDIO_LEGACY_SOURCE=旧实例标识
```

可用 `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"` 为新库生成密钥，重启和恢复时继续使用同一密钥。磁盘目录需提前创建并由运行用户访问，权限设为 0700。使用 S3 时设置私有 `S3_BUCKET`，按需配置 `S3_ENDPOINT`、`S3_REGION`、`S3_PATH_STYLE` 和凭据，签名 URL 的主机须可被浏览器访问，并将 `STUDIO_MEDIA_ORIGIN` 设为对应的源地址。生产配置保存在版本库和镜像之外。多副本和对象存储验收见 [运维说明](OPERATIONS.md)。

```sh
mkdir -m 700 -p .runtime-advanced/studio-nest/objects
STUDIO_ENV_FILE=.env.studio-nest pnpm dev:web
# 生产构建预览，先停止开发预览
pnpm build
STUDIO_ENV_FILE=.env.studio-nest pnpm start:studio
```

启动器读取 `STUDIO_ENV_FILE` 或仓库根目录的 `.env`，当前进程变量优先。它应用 PostgreSQL 迁移并初始化实例的插件目录。全新实例由管理员在「设置 → 插件」安装模型包，升级实例在设置页显示已安装的插件及已接入的旧服务模型。原有定价保留，接入相应插件后可继续编辑。启动器确认存在活跃管理员、指定导入已完成、私有磁盘目录可用且 Redis 可连接后，再启动工作台。通过 `http://localhost:3000/studio` 访问；可配置 `STUDIO_PORT`、`LEGACY_API_PORT` 和浏览器 origin `STUDIO_PUBLIC_URL`（也可使用 `PUBLIC_URL`）。配置或服务错误会退出并提示检查项。网关遇到后端连接错误返回 502，写请求只有一个固定上游。

已有工作区按 [备份和导入步骤](MIGRATION.md#迁移前) 操作。全新安装才运行以下命令，先将自己的 `ADMIN_PASSWORD` 注入当前进程。积分和提供方连接随后由管理员配置。

```sh
node --env-file=.env.studio-nest --import tsx scripts/migrate.ts
node --env-file=.env.studio-nest --import tsx scripts/bootstrap.ts
```

### HTTPS 入口

将 TLS 反向代理的上游指向 Next 的 HTTP 监听地址。保留公开的 `Host` 和浏览器发来的 `Origin`，由反向代理覆盖转发头，将 `X-Forwarded-Proto` 设为 `https`，并逐段转发 SSE 响应。Nest 的 `PUBLIC_URL` 必须与浏览器 origin 完全一致，包括 `https://` 和非默认端口。直接访问 HTTP 时使用相应的 HTTP origin。启动器会自动为 Next 设置 `LEGACY_API_INTERNAL_URL`。分开启动时，将该变量指向内网的原协议 Nest，Compose 默认使用 `http://api:4000`。

回环复跑使用 `pnpm exec playwright install firefox`、`pnpm build` 和 `pnpm test:studio:https`。需要 `openssl`、NSS `certutil`、PostgreSQL 和 Redis，可用 `STUDIO_CERTUTIL`、`PG_BINDIR`、`REDIS_SERVER` 指定路径。脚本创建临时 Firefox profile，只在该 profile 中导入本次生成的 CA，使用临时私有磁盘和模拟聊天 provider。

同一实例由多处受信任入口访问时，将 `PUBLIC_URL` 设为用户访问的主 HTTPS 源地址，支付回跳使用这个地址。其他入口可在 API 的 `STUDIO_ADDITIONAL_ORIGINS` 中显式指定，例如 `http://localhost:3000`。多个源用逗号分隔，每项包括协议、主机和实际使用的端口。只添加由本实例控制的页面来源。

### 插件注册设置页

可导入的 `.fmplugin.json` 包可选声明 `settingsPages`。管理员确认安装后，这些页面出现在「设置 → 插件设置」。每页使用包 ID 和页 ID 标识，字段值使用字段 ID 保存。升级时保留这三个 ID 即可修改标题或字段标签。已有 GPU 包继续使用 `settingsPage` 声明节点管理面板。只提供模型的包沿用模型目录和定价入口。

以下为包清单中的字段片段：

```json
{
  "settingsPages": [{
    "id": "defaults",
    "title": "默认导出格式",
    "view": "fields",
    "fields": [{ "id": "format", "label": "字幕格式", "options": ["SRT", "WebVTT"] }]
  }]
}
```

字段取值限于声明的选项，首次打开或旧值已不在选项中时使用第一项。设置按已安装插件全站保存，适用于管理员可读的非敏感选项。服务密钥继续通过服务配置保存。插件停用后仍可配置，等待移除期间只读；完成移除时清除该包的页面设置。保存包含包修订号，遇到并发更新时保留本地草稿并提示重新载入。
