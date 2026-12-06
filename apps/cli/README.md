# 在终端使用弗淼 Studio

用 `fumiao` 登录 Studio、执行工作区操作或调用接口。需要 Node.js 24 或更新版本。

## 打包和安装

在仓库根目录运行以下命令。

```sh
pnpm --filter @fumiao/cli pack --pack-destination /tmp
npm install --global /tmp/fumiao-cli-0.1.0.tgz
fumiao --help
```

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
fumiao assets timeline --data-file timeline.json --output timeline.mp4
```

`layers.json` 指定输出尺寸和图层顺序，例如 `{"width":1280,"height":720,"layers":[{"asset":"ASSET_ID"}]}`。图片编辑也接受 `grade.manual`、`grade.lut`、`grade.preset` 和 `grade.reference`。参考图使用同一工作区内的素材 ID。

二进制结果可写入文件。媒体下载跟随 HTTPS 签名链接时使用签名本身授权。需要继续支付时，用 `--redirect-url` 取得服务器返回的结账链接，并在支付后读取订单状态。

`timeline.json` 指定输出宽高、帧率和素材片段。片段通过素材 ID 选择输入。时间以秒为单位。

```json
{"width":1280,"height":720,"fps":24,"clips":[{"asset":"ASSET_ID","kind":"video","at":0,"start":1,"duration":4,"track":0}]}
```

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

## 当前覆盖范围

命令目录来自 Studio 的 HTTP 控制器，包括画布、生成与任务、资产、对话、剧本、团队、插件、积分、账单和管理操作。算力节点沿用节点协议，支付供应商沿用各自的回调。

浏览器仍负责部分创作工具的渲染，包括时间线字幕和旋转裁切、创作影片的补帧与局部编辑、3D 导演台场景录制，以及依赖浏览器模型的前景分割。支持相同结果需要这些工具的服务端处理接口。路由目录校验只核对现有 HTTP 路由，发布前要用对应角色执行目标流程。
