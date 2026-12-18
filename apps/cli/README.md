# 在终端使用弗淼 Studio

用 `fumiao` 登录 Studio、执行工作区操作或调用接口。需要 Node.js 24 或更新版本。

## 安装

从任意目录运行[项目 README 中的安装命令](https://github.com/ninjaz0/fumiao/blob/main/README.zh-CN.md#studio-cli)。Windows、Linux 和 macOS 使用同一条命令。安装后运行 `fumiao --help` 查看可用命令。

## 登录并选择工作区

`FUMIAO_STUDIO_URL` 是服务器地址。远端使用 HTTPS。本机开发环境可使用 HTTP。

```sh
export FUMIAO_STUDIO_URL=https://studio.example.com
read -rs FUMIAO_PASSWORD
printf '%s\n' "$FUMIAO_PASSWORD" | fumiao login alice --password-stdin
unset FUMIAO_PASSWORD
fumiao workspaces list
fumiao --workspace 2 canvases list
fumiao logout
```

脚本可以通过 `FUMIAO_TOKEN` 提供工作区 Token。服务器按签发范围和所在工作区授权。如果同时配置了 Token 和账号会话，传入 `--session` 可选用账号会话。管理、充值和聊天等操作是否可用，由 Studio 对该账号的权限决定。

## 查询余额和单次生成报价

在 Studio 创建 Token，或用账号会话调用 `POST /api/tokens`，通过 `X-Workspace-Id` 选择工作区。只需查询余额和报价时，请求体可用 `{"name":"Desktop","scopes":["credits:read","quote:read"]}`。已有 Token 不会自动获得新权限。保存签发结果中的 `token` 和工作区公开编号 `workspace` 后即可退出登录。后续请求使用 `Authorization: Bearer <token>`，无需 Cookie。

| 权限 | 接口 | Token 能读取的内容 |
| --- | --- | --- |
| `credits:read` | `GET /api/credits` | 仅绑定工作区的 `wallet`，含余额 `balance`、已冻结 `reserved`、可用 `available` 和对应的精确字符串 `exact`。流水和账单仍需账号会话。 |
| `quote:read` | `POST /api/quotes/job` | 单次图片或视频生成的积分报价和版本。另有 `credits:read` 时才提供可用积分及是否足够。 |

将示例中的 `video-model` 换成工作区已开放的模型编号。报价只接收一项任务的计费参数，无需提示词或画布。原生模型的参数放在 `params`，视频也可在顶层传 `seconds`。插件模型按提交接口传入画幅、时长、清晰度等选项。有参考图时，报价传 `reference_count`，实际提交时再传 `refs`。画布批量预估 `POST /api/quotes/batch` 仍要求 `canvas:read`。

```sh
fumiao credits show
fumiao api POST /api/quotes/job --data '{"kind":"video","model":"video-model","seconds":8}'
```

同时拥有上述两项权限时，原生视频报价示例如下。报价不会创建任务或冻结积分。

```json
{
  "kind": "video", "model": "video-model", "credits": 24, "max_charge": "24",
  "price_revision": 7,
  "route_revision": "7427aa51-2091-451d-9957-f42ab5a5af12",
  "price_revision_id": "de56bace-9203-484a-9feb-2ac7d5599d05",
  "available_credits": 100, "exact_available_credits": "100", "sufficient": true
}
```

确认价格后，保留同一工作区、模型和生成参数，添加提示词和新的 UUID。把返回的 `price_revision` 和字符串 `max_charge` 原样传给生成接口。报价含 `route_revision` 和 `price_revision_id` 时一并传回。下面是 `POST /api/jobs` 的请求示例。图片报价传 `kind: "image"`，提交到 `POST /api/image-jobs`。

```json
{
  "model": "video-model", "seconds": 8, "prompt": "海边日出",
  "uid": "487256c0-f924-4421-b8d6-7326aee92f38",
  "price_revision": 7, "max_charge": "24",
  "route_revision": "7427aa51-2091-451d-9957-f42ab5a5af12",
  "price_revision_id": "de56bace-9203-484a-9feb-2ac7d5599d05"
}
```

提交另需 `job:submit`。工作区默认的 `plan_only` 会拒绝扣费。无画布的 Token 直接提交需工作区允许 `auto_within_budget` 且已启用有效的硬上限预算。余额足够不代表策略允许。缺少权限或指定其他工作区时返回 403。价格、线路或扣费上限校验失败时返回 409，请重新报价并让用户确认。

## 操作任务和素材

将示例中的工作区、画布、任务和素材编号换成你的编号。

```sh
fumiao canvases runs CANVAS_ID
fumiao jobs list
fumiao jobs get 42
fumiao assets list
fumiao assets download ASSET_ID --output output.mp4
fumiao assets frame ASSET_ID --time 1.25 --output frame.png
fumiao assets image-edit ASSET_ID --data '{"rotation":90}' --output rotated.png
fumiao assets ocr ASSET_ID
fumiao assets layers --data-file layers.json --output composite.png
fumiao assets timeline --data-file timeline.json --subtitles-file subtitles.srt --output timeline.mp4
fumiao assets cutout ASSET_ID --data '{"x":0.5,"y":0.5,"output":"subject"}' --output subject.png
fumiao assets film --data-file film.json --output film.mp4
fumiao assets fusion --data-file fusion.json --output fusion.png
fumiao assets director-photo --data-file scene.json --output photo.png
```

`layers.json` 指定输出尺寸和图层顺序，例如 `{"width":1280,"height":720,"layers":[{"asset":"ASSET_ID"}]}`。图片编辑也接受 `grade.manual`、`grade.lut`、`grade.preset` 和 `grade.reference`。参考图使用同一工作区内的素材 ID。图片编辑接受 `resize`（目的宽高及适应方式）、`canvas`（透明扩边宽高和原图位置）和 `strokes`（颜色、笔宽及归一化坐标）。

二进制结果可写入文件。媒体下载跟随 HTTPS 签名链接时使用签名本身授权。需要继续支付时，用 `--redirect-url` 取得服务器返回的结账链接，并在支付后读取订单状态。

`timeline.json` 指定输出宽高、帧率和素材片段。片段通过素材 ID 选择输入。时间以秒为单位。片段也可指定 `rotation`、`crop`、`flipX`、`flipY`、`hidden` 和 `caption`。全局字幕可以内嵌到 `subtitles`，也可以通过 `--subtitles-file` 指定 SRT 或 WebVTT。

```json
{"width":1280,"height":720,"fps":24,"clips":[{"asset":"ASSET_ID","kind":"video","at":0,"start":1,"duration":4,"track":0}]}
```

抠图支持选点、前景和背景分离、蒙版导出，以及用同工作区的 `matte` 素材和归一化画笔继续修边。

创作影片的 JSON 通过 `tool` 选择生成、重拍、剪辑等操作。提供 `grid` 素材 ID、`gridSide`（2 或 4）和 `film`（时长、画幅、局部替换区间）。编辑既有影片时附上 `video` 素材 ID。数字人可用 `audio` 和 `portrait`。融合导出从 `workbench` 读取现有融合画布数据。传入 `layer` 可仅导出该图层。导演台拍照从 `scene` 读取现有场景，`camera` 可选择已保存的相机。

服务端在隔离 Chromium 中运行抠图和影片渲染。Docker 镜像已包含浏览器。直接在主机上运行 Studio 时，在仓库根目录执行 `pnpm exec playwright install chromium` 安装匹配的浏览器。也可将 `FUMIAO_CHROMIUM_PATH` 设为支持 H.264 视频和 AAC 音频的浏览器可执行文件路径。

## 调用命令目录中的接口

用 `fumiao operations` 查看路径模板。追加路径前缀可以缩小范围。用 `--param` 填写模板中的字段，用 `--query` 传递查询参数，用 `--data-file` 读取 JSON 文件。CLI 以原有 API 字段返回结果。

```sh
fumiao operations /api/admin
fumiao api GET /api/workspace/scripts
fumiao api GET /api/canvases/:key --param key=CANVAS_ID
fumiao api POST /api/quotes/batch --data-file quote.json
fumiao api POST /api/assets --file cover.png
```

部署新增 API 路由后，运行 `pnpm cli:generate` 更新命令目录。`pnpm cli:check` 核对目录与实际控制器的路由是否一致。

更新 CLI 后，用 `git rev-parse HEAD:apps/cli` 取得已提交的 CLI 目录 ID，更新中英文项目 README 中的 GitHub 归档地址。

## 当前覆盖范围

命令目录来自 Studio 的 HTTP 控制器，包括画布、生成与任务、资产、对话、剧本、团队、插件、积分、账单和管理操作。算力节点沿用节点协议，支付供应商沿用各自的回调。

3D 导演台视频录制按交付范围排除，导演台静态照片可通过 CLI 导出。命令目录的校验从真实控制器取路由，媒体操作另用专门用例检查输出像素、音轨和权限。
