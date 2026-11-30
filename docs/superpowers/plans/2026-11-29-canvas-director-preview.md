# 画布导演参数取景预览实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在画布图片节点、视频节点和镜头列表里打开同一个六项导演参数取景器。

**Architecture:** 由 `CinematographyPanel` 持有未应用的草稿，复用 `OptionSelect`。`CinematographyPreview` 把草稿映射为示例视角、构图、色调和动态。应用通过现有节点编辑回调写入一次。

**Tech Stack:** React、原生 `dialog`、CSS、WebP、Playwright。

**Spec:** [画布导演参数取景预览](../specs/2026-11-29-canvas-director-preview-design.md)

## 约束

- 固定的原创站台场景，取景器比例为 16:9。
- 使用现有六项参数及序列化格式，沿用画布版本校验和私有素材路径。
- 应用一次保存；重置、关闭、Esc 都先处理面板草稿。

## 检查重点

- 短视口可滚动到全部参数，浮层菜单可点击，键盘焦点返回原入口。
- 历史自定义参数可读回、可继续选择，未知参数使用默认预览效果。
- 减少动态效果时仅手动播放启动运镜，重播从起点开始。
- 调参和取消不调用编辑回调。应用后重开、刷新读回已保存的值。
- 从镜头列表应用时仅更新对应镜头。

## 工作项

### 1. 取景器和参数草稿

涉及 `CinematographyPanel.tsx`、`CinematographyPreview.tsx`、`canvas-overrides.css`、`apps/web/public/director-preview/` 和 `tests/integration/composer-option-select-keyboard-browser.ts`。

- [ ] 浏览器组件测试覆盖六项可观察变化、重置、应用、Esc、历史值、窄屏菜单点击和手动重播。先跑 `pnpm exec tsx --test tests/integration/composer-option-select-keyboard-browser.ts`，预期缺少取景预览。
- [ ] 实现 `CinematographyPanel({ value, onChange, onClose })`，并使用 `CinematographyPreview({ value })` 渲染本地示例。原生对话框在打开时持有草稿；只有「应用」写回。
- [ ] 同一浏览器组件测试全部通过。

### 2. 画布入口与验收

涉及 `CanvasWorkspace.tsx`、`ShotList.tsx`、原浮层定位相关代码和 `tests/integration/smoke-studio-nest.ts` 的画布链路。

- [ ] 在 Studio 浏览器链路覆盖图片节点、视频节点和镜头列表，核对取消、应用、刷新读回和生成提示词。
- [ ] 两处入口挂载同一个 `CinematographyPanel`，删除已经没有调用方的旧浮层定位。同步更新针对旧布局的测试。
- [ ] 运行 lint、类型检查、平台测试、构建及 Studio 验收，提交本次改动。
