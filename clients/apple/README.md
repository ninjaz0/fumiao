# 弗淼 Apple 客户端

Mac、iPhone 和 iPad 共用一个 Xcode 工程。客户端是原生 SwiftUI 应用，通过 URLSession 直接调用所连弗淼实例的 Studio API，不嵌入网页。账号、工作区、积分、任务和私有媒体都由该实例管理。首次打开连接 [弗淼生产站点](https://nvmes.com)。

## 能做什么

- 原生登录与注册，重新打开应用时恢复会话。会话按站点（协议、主机和端口）分别保存；iPhone 和 iPad 存在钥匙串，团队签名的 Mac 版本存在数据保护钥匙串，本地签名的 Mac 版本存在应用沙盒容器内的私有文件。
- 登录后自动进入上次使用的工作区，按服务端模型表单选好可用的默认模型和参数。只有一个合法值的规格显示为摘要，不显示无用的选项。
- 编辑提示词，从“照片”、文件或拖放添加参考素材；支持首尾帧和视频续写的模型显示对应输入。草稿按站点、账号和工作区分别保存在本机，每次修改立即写入。载入历史版本或图生视频前会暂存原草稿，可以一键恢复。
- 生成前取得服务端报价，提交携带报价版本和幂等编号，网络中断后再次点击不会重复创建任务。任务列表实时显示排队和进度；尚未开始的任务可以撤回并退回积分，失败或取消后可以修改重试。按需报价的任务再次生成前会确认最高冻结积分和当前余额。
- 资产库按视频、图片、音频、收藏和参考素材筛选。详情里可以播放、收藏、分享、保存，前后翻页只在当前筛选内进行，返回后保留筛选和滚动位置。
- 私有视频用 AVKit 播放。播放器、缩略图和导出都经由客户端自己的请求读取，会话只发给站点本身，跳转到对象存储签名地址时不携带凭据，同一主机的其他端口也收不到。Mac 保存到“下载”，iPhone 和 iPad 保存到“文件” › 弗淼 › 下载，也可以存入“照片”或分享。

充值、管理后台等页面在系统浏览器中打开对应站点。

## Mac

在 [GitHub Releases](https://github.com/ninjaz0/fumiao/releases) 下载 `Fumiao-macOS.zip`，解压后将 Fumiao.app 拖到“应用程序”。支持 macOS 14 及以上的 Apple 芯片和 Intel Mac。

GitHub 发行包采用本地签名，尚无 Developer ID 公证。可以用同一 Release 的 `SHA256SUMS.txt` 核对下载包。首次打开若被 Gatekeeper 拦截，请先核对来源，再在“系统设置 → 隐私与安全性”中允许打开该应用。

Mac 使用侧栏在创作、任务和资产库之间切换，⌘1–⌘3 切换栏目，⌘↩ 生成，空格播放或暂停，⌘↑/⌘↓ 在详情里翻页，⌘. 撤回排队中的任务。“站点”菜单可以切换或添加自部署站点。

## iPhone 和 iPad

下载同一 Release 的 `Fumiao-Xcode.zip`，解压后用 Xcode 16 或更高版本打开 `Fumiao.xcodeproj`。选择 Fumiao 方案和 iOS 17 或更高版本的模拟器，按 ⌘R 运行。在真机运行时，在 Fumiao target 的 Signing & Capabilities 选择自己的 Team 和可注册的 Bundle Identifier，再选择设备运行。

iPhone 使用底部标签页，生成按钮固定在拇指可及的位置；iPad 与 Mac 一样使用侧栏。登录页的站点按钮和“我的”页可以切换站点，主屏幕上长按应用图标也有“切换站点”。

## 开发与验证

在本目录使用以下命令构建双端。Xcode 的目标设备菜单也可以直接选择 My Mac。选择一个已安装的 iPhone 模拟器后，按 ⌘U 运行客户端交互测试。

```sh
xcodebuild -project Fumiao.xcodeproj -scheme Fumiao -configuration Release -destination 'generic/platform=macOS' build
xcodebuild -project Fumiao.xcodeproj -scheme Fumiao -configuration Release -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
```

自部署站点使用 HTTPS 和有效证书。Debug 构建支持本机回环地址，便于连接开发环境；`-FumiaoServerOrigin <地址>` 启动参数可以直接指定站点。原生界面中的控件带有稳定的辅助功能标识（如 `login.username`、`composer.prompt`、`composer.submit`、`job.<编号>`、`player.play`、`result.save`），供 UI 测试和读屏使用。

CI 启动独立的工作台服务，让 Mac 和 iPhone 模拟器用原生控件登录、恢复草稿、生成视频、播放并保存，再逐字节核对保存的私有视频。
