# 专题 E · 大画布性能优化、实体增量保存、像素蒙版融合与双轨同源架构（源码级剖析）

> **关联排序功能**：`#007`（`F007` 画布工作流组局部重跑）、`#036`（`F036` 列表↔画布双视图同源双向同步）、`#038`（`F038` 大画布 LOD 与缩略图派生）、`#047`（`F047` 自动整理布局）、`#080`（`F080` 实体级增量保存 Document Patch）、`#102`（`F102` 画布成果提交剧集/反向投影）、`#132`（`F132` 大文件并发分片与流式落盘）、`#150`（`F150` 无原生蒙版模型的本地像素级蒙版融合）。
>
> **源码核验样本**：
> - `glanderness/BeefTV`：`backend/internal/canvas/document_patch.go`、`backend/internal/generation/image_local_mask.go`、`backend/cmd/desktop/batch_media_save.go`、`backend/internal/app/generation_dispatch_bridge.go`
> - `xuanyustudio/LocalMiniDrama`：`backend-node/src/services/freeCanvas/document.js`、`commands.js`、`backend-node/src/routes/storyboards_tail_link.js`
> - 弗淼基准源码：`packages/original-api/src/canvases.ts`、`apps/web/canvas-editor/useDocument.ts`、`apps/web/canvas-editor/performance.ts`、`apps/web/canvas-editor/videoFrame.ts`

---

## 1. 实体级增量保存与无感并发合并（`BeefTV` `document_patch.go`）

### 1.1 为什么全量 `PUT` 会卡死大型 AI 视频画布？
当画布扩展至 50–200 个视频/图像节点且多人或 Agent 并发操作时，传统全量整包 `PUT`（包括弗淼当前 `useDocument.ts` 的 800ms 防抖整包提交）面临三大痛点：
1. **无意义的 409 锁死**：成员 A 调整镜头 1 的坐标，成员 B 修改镜头 8 的旁白，或后台异步生成完成写回镜头 3 的媒体 ID——三者互不重叠却因共享单一文档 `revision` 频繁触发 409 冲突；
2. **过期状态覆盖服务端权威产物**：前端本地草稿仍停留在 `uploading` / `queued` 态，自动保存一提交就把服务端刚刚回写的生成结果覆盖；
3. **Undo/带宽膨胀**：每次移动一个节点都要 `structuredClone` 整份大 JSON 并全量落库。

### 1.2 `BeefTV` 的真实源码实现机制
在 `glanderness/BeefTV/backend/internal/canvas/document_patch.go` 中，作者设计了一套带三方重叠判定与字段契约保护的实体级 Patch 引擎：

```go
// BeefTV: backend/internal/canvas/document_patch.go (简化结构示意)
type DocumentPatch struct {
    BaseRevision          int64
    UpsertNodes           []map[string]any
    DeleteNodeIDs         []string
    UpsertConnections     []map[string]any
    DeleteConnectionIDs   []string
    UpsertChatSessions    []map[string]any
    DeleteChatSessionIDs  []string
    Fields                map[string]any
    // 三方合并基线：记录客户端修改前看到的实体状态
    ExpectedNodes         map[string]map[string]any
    ExpectedConnections   map[string]map[string]any
    ExpectedChatSessions  map[string]map[string]any
    ExpectedFields        map[string]any
    ForceHistorySnapshot  bool
}
```

**核心算法流水线（`PatchUserCanvasDocument` → `patchUserCanvasDocumentOnce`）**：
1. **内部 CAS 自旋重试**：外层重试 `bindRevisionAttempts` 次，仅在遭遇修订号竞争（`isCanvasRevisionConflict`）时重读最新文档重新合并——因此**操作互不相交实体的并发编辑永不向前端抛 409**。
2. **三套权威字段保护白名单**：
   - `boundGenerationOutputFields`（38 个键，如 `storageKey`、`assetId`、`imageHistory`、`storyboard`、`task*`）；
   - `boundGenerationClearedErrorFields`（15 个键，如 `error`、`fileUpload`、`fileUploadProgress`）；
   - `settledUploadOutputFields`（15 个键）。
   - `mergePatchedNode(prev, incoming)` 合并同一节点时，**永远以服务端已落定的生成产物与上传终态为准**，同时无损保留客户端修改的坐标、尺寸、标题与 Prompt；一旦触发保护即置 `mediaPreserved = true, overlapped = true`。
3. **删除保护与级联清边**：删除节点前检查 `ExpectedNodes[id]` 与服务端当前值是否一致，且若 `serverAdvanced && nodeHasBoundOutput(item)`（节点已产出媒体或 `status=="success"`）则标为重叠冲突；确认删除节点后自动用 `deleteEdgeSet[id] || deleteNodeSet[from] || deleteNodeSet[to]` 级联清理悬空连线。
4. **字段黑名单与空操作短路**：禁止 `Fields` 改写 `id/revision/createdAt/updatedAt/remoteContentHash/viewport/nodes/connections/chatSessions`；经 `sameEffectiveCanvasDoc` 判定净变更为空时（如仅传被过滤的 `viewport`）不自增 revision 直接返回。
5. **双轨同步与回滚快照**：落库前调用 `reconcileStoryboardDocument(currentRaw, mergedRaw)` 同步分镜数据；一旦发生 `overlapped`，自动以 `reason = "before_merge"` 写入历史快照供用户回滚。

### 1.3 源码级工程权衡与缺陷
- 每次 Patch 仍会全量反序列化两份完整 JSON 文档（`currentDoc` 与 `doc`）做对比，百节点高频并发时存在 GC 压力；
- 3 份共 68 个保护键名靠人工在前后端同步维护，契约易漂移。

---

## 2. 脱离模型原生接口的像素级局部重绘（`BeefTV` `image_local_mask.go`）

### 2.1 痛点与设计思路
2026 年大量顶尖图像编辑模型（如部分 Seedream / GPT Image / Flux Kontext 通道）仅支持「参考图 + 文字编辑」，不支持标准 `mask` 参数，导致传统局部重绘会连带改变背景或人物五官。`BeefTV` 在 `backend/internal/generation/image_local_mask.go` 用纯确定性图像处理绕开了这一限制：

```mermaid
flowchart LR
  A["原图 + 16-bit Alpha 蒙版<br/>(40MP安全解码 + EXIF归一)"] --> B["步骤1: 半透明红膜叠加<br/>alpha<65535 区域50%叠红"]
  B --> C["Prompt前缀注入:<br/>仅修改红色半透明区域并彻底移除红标"]
  C --> D["调用任意参考图编辑模型<br/>(剔除原生mask字段防误判)"]
  D --> E["步骤2: Catmull-Rom缩放至原图尺寸<br/>+ 16-bit定点Alpha像素回贴"]
  E --> F["标记 localMaskComposited=true<br/>崩溃恢复幂等补合成不重复扣费"]
```

### 2.2 精确像素数学公式（源码实证）
- **安全护栏（`localMaskImage`）**：先用 `image.DecodeConfig` 校验 `W × H <= 40,000,000`（40MP 防内存炸弹），再解码执行 EXIF 旋转归一化，并断言原图与蒙版尺寸严格一致。
- **步骤 1 · 红膜标记叠加**：蒙版 16-bit Alpha 中 `alpha == 65535` 表示保护区跳过，`alpha < 65535` 表示待重绘区：
  - 全选区（`alpha == 0`）：`R' = (R + 255) / 2, G' = G / 2, B' = B / 2`
  - 羽化边缘（`0 < alpha < 65535`）：`redWeight = (65535 - alpha) / 2`, `keep = 65535 - redWeight`，采用 16-bit 定点四舍五入（`+32767`）：
    `R' = (R*keep + 255*redWeight + 32767) / 65535`
  - **体积降级**：默认编码 PNG（上限 `min(4MiB, MaxImageBytes)`），超限且图片不透明时依次降级 JPEG `Quality=92 → 82`。
- **步骤 2 · 像素级精确回贴（`compositeLocalMaskResult`）**：
  - 将生成图经 `xdraw.CatmullRom.Scale` 精确缩放到原图 `targetRect`；
  - 对所有 `alpha < 65535` 像素四通道混合：
    `out = (original * alpha + edited * (65535 - alpha) + 32767) / 65535`
  - 仅在未选区 100% 保留原图像素，羽化边自然过渡；清理下游原始 URL 并打标 `localMaskComposited = true`，配合 `PrepareLocalMaskTaskCompletion`（2 分钟超时）实现崩溃重启后的幂等补合成。

### 2.3 需规避的工程陷阱
1. 弱指令遵循模型可能在选区边缘残留轻微红晕，建议在 Prompt 模板增加模型适配或可选纯亮绿/洋红标记；
2. `BeefTV` 将回贴后无损 PNG 直接编码为 `dataUrl` 塞进结果 JSON——**在多租户 Web 平台中绝对禁止**，必须直接写入私有对象存储（S3/磁盘）仅在任务记录存 `asset_id`。

---

## 3. 强类型 DAG 约束、批内 `temp_id` 事务总线与双轨同步（`LocalMiniDrama`）

在 `xuanyustudio/LocalMiniDrama/backend-node/src/services/freeCanvas/document.js` 与 `commands.js` 中，揭示了**如何让“分镜列表、画布 UI 与 AI Agent”共享同一份零损坏图数据**：

1. **显式拓扑不变式（`document.js`）**：
   - 定义 13 种节点类型（`TYPES`）、字段可写白名单（`WRITABLE`）与长度上限（`text: 20000`, `prompt: 2000`, `action: 500`, `dialogue: 300`）；
   - 限定 22 种合法连接三元组 `PAIRS`（`sourceType|relation|targetType`，涵盖 `prompt_for` / `media_input_for` / `context_for` / `composition_input_for` 4 种语义边）；
   - `addEdge` 强制 4 条图论不变式：① DFS `reaches(graph, target, source)` 严禁成环；② 每张图最多 1 条分镜 `prompt_for`；③ 每个分镜最多连 1 剧本；④ 每个视频节点最多连 9 张 `media_input_for` 参考图。
2. **原子事务命令总线 + 批内 `temp_id` 解析（`commands.js`）**：
   - `applyOps` 单批上限 40 步，全部在副本上执行，任一步校验失败即整批原子回滚；
   - **批内 `tempMap` 映射**：允许 Agent 在单次工具调用中先创建 `temp_id: "n1"`，紧接着在同一批后续步骤用 `"n1"` 连线、建组与填参数，大幅减少多轮 LLM 交互往返与半成品脏图；
   - **不可逆动作安全围栏**：`apply_ops` 直接禁用 `delete_node`/`run_node`；显式 `delete_nodes` 缺少 `approved === true` 时返回 `{ ok: false, pending: true }` 挂起审批；删除连线前检验 `storyboardHasMedia`，已产出媒体的分镜禁止直接断线；存在未定位新节点自动调用 `layoutGraph` 排布。
3. **缺陷警示**：`LocalMiniDrama` 在每步子操作都执行 `JSON.parse(JSON.stringify(graph))` 深拷贝，40 步批处理做 40 次整图拷贝——在弗淼中应改为**批前一次性 `structuredClone` 克隆事务副本 + 批末一次性提交**。

---

## 4. 大媒体零内存堆积批量流式落盘（`BeefTV` `batch_media_save.go`）

针对多镜头高清视频导出与批量下载，`BeefTV` 展示了极为严谨的文件安全工程：
- **两阶段单次消费目录令牌**：原生目录选择器仅签发 `5 分钟` TTL 的 16 字节随机 Hex Token，提交导出后立即销毁令牌，杜绝任意路径写入漏洞；
- **大媒体磁盘直拷**：支持最多 5,000 个条目，绕过前端 WebView 内存拷贝直接从存储目录流式复制；
- **防穿越 + 大小写不敏感重名自增**：`SanitizeSaveFileName` + `filepath.Dir(dest) != cleanDir` 校验 + `usedLower` 集合适配 macOS/Windows 文件系统，遇冲突自动加后缀重试最多 10,000 次。

---

## 5. 弗淼（Fumiao）架构直接适配蓝图

| 改造目标 | 落点代码位置 | 具体工程方案 |
| --- | --- | --- |
| **1. 实体级 `PATCH` 增量保存** | `packages/original-api/src/canvases.ts` + `apps/web/canvas-editor/useDocument.ts` | 保留原 `PUT` 兼容；新增 `PATCH /api/canvases/:id/document` 在 PG `FOR UPDATE` 内执行实体级合并，服务端保护 `active_job`/`narration_job`/`narration_pending`/`extension.result`，仅在同节点字段重叠或删已成片节点时返回冲突节点 Diff 保留本地草稿 |
| **2. 事务式 `apply_ops` + `temp_id`** | `packages/original-api/src/chat-canvas.ts` + `useDocument.ts` | 重构 Chat 回写与 `AiStoryboard` 落盘为单事务批量操作，批前单次克隆、校验 DAG 无环与端口类型，支持 1 步完整撤销与自动布局（dagre/ELK） |
| **3. 列表 ↔ 画布双轨同源 + 服务端抽末帧** | `canvases.ts`（`reconcileShots`）+ `apps/worker` | `saveLocked` 自动同步孤儿 `shots` 并保护已成片镜头防误断线；新增服务端 FFmpeg 末帧抽取 API 入库 `assets(original_kind='ref')` 并直绑下镜 `params.h3.first_frame` |
| **4. 通用像素级局部重绘插件** | `plugins/` + `apps/worker` + `packages/image-import` | 前端蒙版存 `ref` 资产；Worker 消费执行 40MP 校验 + EXIF 归一 + 50% 红膜叠加 + 缩放回贴写私有 S3/Disk，结果打 `localMaskComposited: true` 确保崩溃重试幂等单次结算 |
| **5. 大画布 LOD 与缩略图派生** | `apps/worker` + `CanvasWorkspace.tsx` | 入库媒体异步派生 `400px` WebP 缩略图与 `poster.jpg`，配合现有 `VIRTUALIZATION_NODE_THRESHOLD = 24` 在低缩放比切换纯缩略图卡片 |
