# 专题 B · 浏览器 3D 预演工作台与 3DGS 导演片场架构（源码级剖析）

> **关联排序功能**：`#171`（`F171` 2:1 全景图 360° 环境漫游取景）、`#188`（`F188` 浏览器轻量 3D 白模预演台节点）、`#190`（`F190` 3D 场景一键输出白模视频、深度图 Depth 与法线图）、`#196`（`F196` 3D 预演多机位监视器与数字键实切录制回传画布）、`#198`（`F198` Director World 单图生成 3D 高斯泼溅可漫游片场）、`#199`（`F199` 3D 预演自然语言 Agent 指挥）。
>
> **源码核验样本**：
> - `dramaclaw/dramaclaw`：`docs/en/concepts/architecture.md`、`src/novelvideo/director_world/{models,paths,store}.py`
> - `shijue-aid/aid-studio`：`frontend/web/types/previz.ts`、`frontend/web/types/threePreviz.ts`
> - `HBAI-Ltd/Toonflow-app`：`packages/nodes/trumanMap/readme.md`
> - 弗淼基准源码：`packages/original-api/src/canvases.ts`、`apps/web/canvas-editor/CanvasWorkspace.tsx`、`packages/plugin-sdk/src/chat-tools.ts`

---

## 1. 为什么头部平台开始引入「3D 预演 / 导演片场」？（以及为什么它排在 P3）

纯文生图/文生视频在连续多镜头叙事中有一个物理级天花板：**2D 模型无法稳定记住三维空间拓扑**（例如镜头 1 人物在桌左门右，镜头 2 切反打机位时门窗与家具就凭空瞬移、越轴穿帮）。

2026 年领先开源平台（`DramaClaw`、`AID Studio`、`Toonflow-app`）不约而同演化出**「轻量 3D 空间锁定 → 渲染白模/深度/占位参考图 → 喂给 I2I/I2V 模型出写实成片」**的三维前置管线。之所以在弗淼 200 项排序中将其定位为 **P3（长期护城河）**，是因为它的研发投入高且需要前置画布/模型/导出基座成熟；但在设计数据结构时提前看清竞品的源码边界，能避免未来推倒重来。

---

## 2. 竞品源码级三维架构对比

| 维度 | `DramaClaw`（Director World） | `AID Studio`（ThreePreviz） | `Toonflow-app`（TrumanMap） |
| --- | --- | --- | --- |
| **定位形态** | 剧集级片场世界 + 3DGS 点云重建 + 拍点走位层 | 独立 3D 预演编辑器 + AI 指挥命令流 | 画布嵌入式白模预演节点（即插即用） |
| **场景表示** | `world.json`（场景）+ `beat_XX.json`（每拍走位） | `PrevizScene`（`schemaVersion: 3\|4`，米制 Y-up，30fps） | `assets/<nodeId>/scene.json` |
| **空间真实度** | **3DGS（`.sog`/`.ply` 50万点）+ 强制 `collision.glb`** | 参数化原语 + 非破坏性 GLB 实例化 | 程序化白模 + Holodeck + Quaternius CC0 骨骼动画 |
| **与 2D 视频衔接** | 输出 `director_blocking_ref.png` + `tracked_marker` 锚定色块 | 多机位半开区间分镜 `[start, endExclusive)` | 输出 720p/1080p MP4、分镜通告单、**一键转画布图像节点** |
| **AI Agent 协同** | 9-Port 六边形端口驱动 | `PrevizAgentRequest`（带视觉标注 + 乐观锁）→ 7 种原子 `PrevizCommand[]` | 节点级输入输出协议 |

---

## 3. 核心实现细节剖析

### 3.1 `DramaClaw`：3DGS 片场 + 强制碰撞网格 + 色标追踪道具

在 `dramaclaw/dramaclaw/src/novelvideo/director_world/{models,paths,store}.py` 与 `architecture.md` 中，藏着三个极其务实的工程创新：

1. **为什么 3DGS 必须成对绑定 `scene.collision.glb`？**
   - `DramaClaw` 通过单张场景图生成 360° 全景 / 6 面体并结合 `DepthAnything v2` 重建约 500,000 个高斯点云，且优先交付高压缩比的 `.sog` 格式而非笨重的 `.ply`；
   - **致命痛点**：纯高斯点云没有显式三角面，前端无法对其做物理射线拾取（raycast）、角色贴地吸附（floor snapping）和相机防穿墙碰撞；
   - **解法**：后端重建流水线**强制同步生成轻量化碰撞网格 `scene.collision.glb`** 与 `.sog` 成对存储——前端渲染看 `.sog` 享受写实光影，交互拾取与相机防穿模全跑在透明的 `collision.glb` 上。
2. **世界与拍点分离（World / Beat 分层）+ 原子落盘**：
   - 场景静态资产落盘 `director_worlds/<scene>/world.json`，每一场每一拍的演员站位、道具位移落盘 `director_blockings/ep{ep:03d}/beat_{beat:02d}.json`；
   - 写入全部走 `.json.tmp` → `os.replace` 原子替换，避免半写损坏；每个拍点同时产出渲染条件参考图 `director_blocking_ref.png` 供下游视频模型做构图/走位锚定。
3. **专为视频生成模型设计的语义数据结构（`models.py`）**：
   - 采用地平面 `Vector3` + 单轴旋转 `yaw`（剔除导演几乎不用的 Pitch/Roll 降低 LLM 与 UI 控制复杂度）；
   - `DirectorActor` 内置 `identity_id`、`state`、`seat_id`、`attached_to` 与 `gaze_target: str | Vector3`（让角色目光自动锁向另一个演员或道具）；
   - `DirectorProp` 区分 `prop_hero`（剧情关键道具）与 `prop_staging`（陈设），自带 8 种 `shape_hint`、`affordances`（可坐/可握）、`attachment_points` 及极具巧思的 **`marker_color` + `tracking: ordinary_prop | tracked_marker`**——验证器 `infer_global_asset_fields` 会为全局关键道具强制锁死 `tracked_marker` 且 `preserve_marker_color=True`，用高对比度纯色占位块引导下游扩散模型稳定追踪小物件不丢失。

### 3.2 `AID Studio`：SSOT 持久化边界、半开帧区间与提案式 Agent 命令流

`shijue-aid/aid-studio` 的 `previz.ts` 与 `threePreviz.ts` 在前端数据建模与 AI 协同安全上堪称范本：

```mermaid
flowchart TB
  SSOT["持久化唯一真相源<br/>ThreePrevizModeling<br/>(PrevizScene v3/v4: 13类Node + Track + Shot)"]
  TMP["运行态瞬时投影 (严禁序列化落库)<br/>ThreePrevizDirectorLayer<br/>(Gizmo / 选中态 / 实时相机缓冲)"]
  SSOT -->|"派生投影"| TMP
  USER["导演视觉批注 PrevizAnnotation<br/>+ expectedRevision"] --> REQ["PrevizAgentRequest"]
  REQ --> LLM["3D 导演 Agent"]
  LLM --> CAND["PrevizCandidate<br/>(7种原子 PrevizCommand[])"]
  CAND -->|"用户审批确认 (非静默改图)"| SSOT
```

核心源码设计亮点：
1. **严格划分 SSOT 与瞬时运行态（`threePreviz.ts`）**：明确规定 `ThreePrevizModeling` 是唯一持久化状态，而 `ThreePrevizDirectorLayer` 在类型注释中**明令禁止序列化**，防止编辑器 Gizmo、预览缓存、选中状态污染数据库导致版本漂移。
2. **非破坏性 GLB 资产实例化（`previz.ts`）**：13 种 `PrevizNode` 中，`GLB` 节点通过 `assetObjectIds`、`assetPivotId`、`assetPlayback` 与动画后覆写表 `assetOverrides`（按子物体 ID 覆盖变换/材质）实现“同源模型多实例独立控姿”，无需在服务端克隆整份二进制 GLB 文件。
3. **无重叠半开镜头区间 + 跟踪相机**：`PrevizShot` 使用 `[startFrame, endFrameExclusive)` 半开区间，彻底消除传统闭区间首尾 1 帧重叠或漏帧的经典 Bug；`CAMERA` 节点原生支持 `followNodeId` + `followOffset` 轻松实现跟拍与车拍。
4. **提案式 3D Agent + 信任边界防线**：
   - 用户可在 3D 视口直接标点画框生成 `PrevizAnnotation`，连同当前 `expectedRevision` 发给 Agent；
   - Agent 不允许直接篡改场景 JSON，只能输出 `PrevizCandidate` 包裹的 7 种强类型原子命令 `PrevizCommand[]`，经前端预览并由用户确认后才原子提交；
   - `buildOrigin` 字段显式标注为 *“provenance hint only”*——提醒后端**绝不能信任客户端声称的归属字段**，必须重新核验工作区/项目所有权（与弗淼的租户隔离铁律高度一致）。

### 3.3 `Toonflow-app`：画布原生白模节点与 100% 商用安全 FOSS 栈

`HBAI-Ltd/Toonflow-app/packages/nodes/trumanMap/readme.md` 展示了一条**最适合弗淼画布优先落地（Phase 1）**的轻量路线：
- **节点即片场**：作为一个普通画布节点内嵌白模场景（`assets/<nodeId>/scene.json`），零额外项目心智；
- **三条直出管线**：① 渲染 720p/1080p 白模预演 MP4；② 导出可打印 HTML 分镜通告单；③ **“Storyboard to Canvas（分镜回画布）”**——自动为每个预设机位渲染构图关键帧，并在画布下游批量创建图像节点直接接入 I2I / I2V 生成链；
- **全套商用无忧开源资产栈**：程序化白模 + Holodeck（MIT/CC0 家具布局）+ Quaternius Universal Animation 1 & 2（CC0 人偶骨骼动作）+ SunCalc 2.1.1（BSD-2 真实太阳角度布光）+ `fzstd`（MIT 轻量解压）。

---

## 4. 弗淼（Fumiao）架构适配蓝图

| 设计决策 | 明确红线 / 落点 | 具体工程实现 |
| --- | --- | --- |
| **独立文档表，严禁塞入画布字节流** | `packages/original-api/src/canvases.ts` & DB 迁移 | 弗淼当前 `canvas_documents` 面向最多 200 个轻量节点的 JSON 文档保存。3D 场景含大量轨道关键帧与子物体覆写，**绝对不可内联进画布 JSON**。应单建 `documents(kind='previz')`（独立 `FOR UPDATE` + `expectedRevision` 乐观锁），画布节点仅存 `previz_doc_id` 与预览缩略图 `media_id`。 |
| **Phase 1：懒加载白模预演节点 + 回画布** | `apps/web/canvas-editor/` + `.fmplugin.json` | 采用 `Toonflow` 路线，仅在用户双击打开 3D 节点时动态 `import('three')` 懒加载 Three.js 与 Quaternius CC0 人偶库，保证主画布首屏零包体积膨胀；支持一键将多机位白模帧 + Depth/Normal 图渲染写入私有存储并在画布生成下游图像参考节点。 |
| **Phase 1.5：提案式 3D Agent 指挥** | `packages/plugin-sdk/src/chat-tools.ts` | 复用弗淼现有 `chatTools` 协议输出 `AID Studio` 风格的强类型 `PrevizCommand[]` 提案，前端实时预览相机路径（`[startFrame, endFrameExclusive)`），审批后再提交 `expectedRevision` 落库。 |
| **Phase 2：3DGS 片场 + Range 流式传输** | 私有对象存储 `Storage.stream` + GPU 节点池 | 通过弗淼 Pull 模式 GPU 节点池异步生成 `.sog` 点云与成对 `scene.collision.glb`，存入私有媒体库；前端通过现网已支持工作区鉴权的 `/media/*` HTTP Range 接口流式拉取，无需新增静态服务暴露面。 |
