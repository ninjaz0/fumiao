# 画布双标签实施计划

按 Superpowers 的 executing-plans 在现有任务 worktree 直接实施，完成后独立审查。

**目标**　中央保留「画布 / 文档」，移除导演台和右侧整组视图切换。
**架构**　在 React 工作区及其样式中删除退役视图，保留现有文档组件、画布序列化和服务端任务协议。
**技术栈**　React、TypeScript、React Flow、Playwright。
**设计**　[画布工作区精简](../specs/2026-11-29-canvas-surfaces-design.md)

## 共用约束

保留旧画布的镜头、导演台元数据、媒体与回执。右侧三个标签和面板专用导出入口全部移除。文档仍支持分栏、搜索、保存、恢复、同步以及双向定位。

## 审查重点

旧列表和分屏偏好首次打开；窄屏节点选中时切换文档；旧导演台画布编辑保存；源剧本有未保存改动或冲突；已经接单的任务与普通下载。

### Task 1: 删除退役视图并验证双标签

接口为 CanvasWorkspace 的 canvas 与 document 两种 surface。ScriptWorkspace 的 onChangeCanvasDoc、onFocusCanvasNode 和 onSwitchToCanvas 继续连接同一份画布文档。

- [ ] 在 tests/integration/canvas-surfaces-browser.ts 设置旧偏好，断言仅有中央两个标签、无面板或专用菜单、文档可往返。先在旧实现运行并观察失败。
- [ ] 在 CanvasWorkspace.tsx、ScriptWorkspace.tsx、ScriptSyncModal.tsx 中移除退役入口及面板，精简布局和专用组件。保留普通节点预检、下载及文档冲突处理。
- [ ] 更新 tests/integration/script-workspace-fusion-browser.ts 和原视图断言，复测文档分栏、编辑、同步和草稿恢复。保留后端结算和导出历史测试。
- [ ] 运行双标签浏览器回归、lint、类型检查、平台测试、构建和 test:studio；提交后在固定验收实例沿 /studio 复测。
