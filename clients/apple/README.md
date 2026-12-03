# 弗淼 Apple 客户端

Mac、iPhone 和 iPad 共用一个 Xcode 工程。客户端打开弗淼工作台，账号、任务、积分和私有媒体都由所连接的弗淼实例管理。首次打开进入 [弗淼生产工作台](https://nvmes.com/studio)。

## Mac

在 [GitHub Releases](https://github.com/ninjaz0/fumiao/releases) 下载 `Fumiao-macOS.zip`，解压后将 Fumiao.app 拖到「应用程序」。支持 macOS 14 及以上的 Apple 芯片和 Intel Mac。

GitHub 发行包采用本地签名，尚无 Developer ID 公证。可以用同一 Release 的 `SHA256SUMS.txt` 核对下载包。首次打开若被 Gatekeeper 拦截，请先核对来源，再在「系统设置 → 隐私与安全性」中允许打开该应用。

## iPhone 和 iPad

下载同一 Release 的 `Fumiao-Xcode.zip`，解压后用 Xcode 16 或更高版本打开 `Fumiao.xcodeproj`。选择 Fumiao 方案和 iOS 17 或更高版本的模拟器，按 ⌘R 运行。在真机运行时，在 Fumiao target 的 Signing & Capabilities 选择自己的 Team 和可注册的 Bundle Identifier，再选择设备运行。

## 开发与验证

在本目录使用以下命令构建双端。Xcode 的目标设备菜单也可以直接选择 My Mac。选择一个已安装的 iPhone 模拟器后，按 ⌘U 运行客户端交互测试。

```sh
xcodebuild -project Fumiao.xcodeproj -scheme Fumiao -configuration Release -destination 'generic/platform=macOS' build
xcodebuild -project Fumiao.xcodeproj -scheme Fumiao -configuration Release -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
```

自部署站点使用 HTTPS 和有效证书。Debug 构建支持本机回环地址，便于连接开发环境。工作台界面随所连实例更新，原生导航和文件处理随客户端版本更新。

CI 在回环站点验证导航、确认对话框和会话隔离，还会打开模拟收银台，检查回执能否回到原工作台。Apple 客户端的拉取请求还会启动独立工作台，让 iPhone 模拟器登录、生成视频、播放并下载，再逐字节核对私有视频。

发布后手动运行 GitHub Actions 的 Apple clients，勾选生产入口检查，可以另外验证默认站点的登录页与注册回跳。模拟器截图保存在 `studio-iphone` 构建产物中。
