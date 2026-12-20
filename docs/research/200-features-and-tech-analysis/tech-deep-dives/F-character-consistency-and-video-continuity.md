# 专题 F · 跨镜头角色一致性（角色圣经/三视图/宫格/VLM 挑帧）与长会话压缩（源码级剖析）

> **关联排序功能**：`#009`（`F009` 角色标准三视图/定妆照）、`#011`（`F011` `@角色名` 自动挂载参考图）、`#019`（`F019` 九宫格/四宫格低成本选镜）、`#022`（`F022` 资产锁定跨集继承）、`#056`（`F056` 角色衣橱多造型）、`#061`（`F061` 角色圣经结构化编译注入）、`#088`（`F088` 上下文感知自动装配）、`#114`（`F114` VLM 多候选自动挑帧）、`#126`（`F126` N×N 首帧网格拼接）、`#128`（`F128` 长会话自动上下文压缩）。
>
> **源码核验样本**：
> - `MemeCalculate/moyin-creator`：`src/packages/ai-core/services/character-bible.ts`、`src/lib/storyboard/grid-calculator.ts`、`src/packages/ai-core/api/task-queue.ts`
> - `HKUDS/ViMax`：`agents/best_image_selector.py`、`agents/reference_image_selector.py`、`agent_runtime/context_compactor.py`
> - 弗淼基准源码：`packages/platform/src/packs.ts`、`apps/web/canvas-editor/AssetPacks.tsx`、`apps/web/canvas-editor/VideoVersions.tsx`、`packages/original-api/src/chat-runtime.ts`、`apps/worker/src/main.ts`

---

## 1. 角色圣经数据结构与结构化提示词编译（`moyin-creator`）

### 1.1 源码实证与宣传口径校对
研读 `MemeCalculate/moyin-creator/src/packages/ai-core/services/character-bible.ts`（303 行全文）后发现，其底层并非神秘黑盒，而是一个清晰的结构化实体编译器：
- **数据模型（`CharacterBible`）**：`id`、`screenplayId`、`name`、`type`、`visualTraits: string`、`styleTokens: string[]`、`colorPalette: string[]`、`personality: string`、`referenceImages: ReferenceImage[]`（含 `isPrimary`）、`threeViewImages?: { front?, side?, back? }`。
- **提示词编译**：
  - `buildCharacterPrompt(ids)` 按 `[${c.name}]: ${c.visualTraits}` 以 `"; "` 拼接出场多角色；
  - `buildStyleTokens(ids)` 用 `Set<string>` 去重聚合跨角色画风词；
  - `mergeCharacterAnalyses(analyses)` 合并多集提取结果：`visualTraits` 取字符最长项、`styleTokens`/`colorPalette` 取并集、`personality` 取首个非空值。

### 1.2 源码中暴露的 3 个真实工程坑（弗淼必须规避）
1. **隐蔽空指针 Bug**：`L132/L147` 中 `Map.get(id)` 未命中返回 `undefined`，代码却用 `c !== null` 过滤，导致缺 ID 时直接抛出运行时 `TypeError`；
2. **字段落空与信息丢失**：`generateConsistencyPrompt` 未将已存储的 `colorPalette` 与 `threeViewImages` 编入输出；合并取“最长字符串”会丢弃另一集提取的互补衣着/伤疤特征；
3. **进程级内存单例**：无法支撑多租户工作区隔离，重启即丢失。

---

## 2. N×N 宫格分镜几何计算算法与切图陷阱（`moyin-creator` `grid-calculator.ts`）

### 2.1 两级最优网格计算
`src/lib/storyboard/grid-calculator.ts` 解决了“1 张 2K/4K 画布一次画 N 个分镜格，如何让单格有效分辨率最大化”的问题：
1. **分辨率与容量上限**：`2K`（`1920×1080` / `1080×1920`）上限 `12` 格；`4K`（`3840×2160` / `2160×3840`）上限 `48` 格；
2. **静态近正方形最优表（`OPTIMAL_LAYOUTS`）**：直接硬编码 `4(2×2)`、`6(3×2|2×3)`、`8(4×2|2×4)`、`9(3×3)`、`10(5×2|2×5)`、`12(4×3|3×4)`，避免 12 格出现畸形扁长布局（`6×2`）；
3. **动态最大化最小边搜索**：对于非预设数 `N`，横屏遍历 `cols ∈ [1..N]`, `rows = ceil(N/cols)`，剔除空余一整行（`cols*rows - N >= cols`）、`cols < rows` 及总高溢出（`floor(floor(W/cols)*9/16) * rows > H`）的组合，挑选最大化 `min(cellWidth, cellHeight)` 的布局；无解时回退 `cols = ceil(sqrt(N))`。

### 2.2 切图错位陷阱（关键教训！）
源码中 `calculateLandscapeGrid` 仅按 `cellWidth` 推算 `cellHeight`——例如 6 格 `3×2` 16:9 横屏画布实际只占用了 `2/3` 画布高度，底部有整整 `1/3` 空白！**如果下游裁切器傻瓜式按 `canvasHeight / rows` 均分切割，切出来的分镜全部纵轴错位**。在弗淼落地九宫格/多宫格插件时，生图请求高度必须显式对齐 `rows * cellHeight`，且前端/Worker 切割器必须以精确 `cellWidth × cellHeight` 坐标（而非整图均分）裁切！

---

## 3. VLM 多候选自动挑帧 & 两阶段参考图漏斗路由（`HKUDS/ViMax`）

这是 2026 年解决“高成本抽卡废片”与“多参考模型选图超限”的两项极其优雅的源码级设计：

### 3.1 VLM 多候选自动挑帧（`agents/best_image_selector.py`）
- **三维精准评审 Rubric（L18–51）**：
  1. **角色 7 维一致性**：`gender / ethnicity / age / facial features / body shape / outlook / hairstyle`；
  2. **空间布局一致性**：人物左右相对站位、场景结构与透视方向不得左右镜像翻转；
  3. **目标描述还原度 + 废片排雷**：明确规则优先淘汰带**白边、黑边或额外画框**的候选图。
- **高鲁棒性结构化解析**：使用 `TrailingCommaTolerantPydanticOutputParser` 校验 `BestImageResponse(best_image_index: StrictInt(ge=0), reason: str)`；解析异常时依次执行去尾逗号 → `raw_decode` 定位首个 `{` → 自动解包某些非标代理网关误套的 JSON Schema `properties` 外壳；索引越界抛 `ValueError` 触发 `tenacity` 3 次指数退避重试（1–4s）。
- **需改进的源码短板**：原实现将全量原图 Base64 塞进单次 VLM 请求（Token 爆炸）且**没有最低及格分拒收阈值**（哪怕 2 张候全画崩也会强行硬选 1 张）——弗淼落地时应改用 `512px` 缩略图送检，并增加 `score >= threshold` 拒收机制（全不达标则标红提示重刷）。

### 3.2 两阶段参考图漏斗路由（`agents/reference_image_selector.py`）
当一部连载剧积累了几十张角色三视图、场景图与历史分镜帧，而 MiniMax H3 / Seedance 2.0 单次视频生成最多只能传入 `9–12` 张参考图时，如何自动选出最关键的参考图？

```mermaid
flowchart LR
  P["候选池（素材包+历史同机位帧）"] --> C{"总数 >= 8 张?"}
  C -- "是" --> S1["Stage 1: 纯文本粗排<br/>仅传 Image idx 文本描述 → 筛至 <= 8 张<br/>(避免视觉Token爆炸)"]
  C -- "否" --> S2
  S1 --> S2["Stage 2: 多模态 VLM 精排<br/>按4条导演连贯规则输出<br/>{ ref_image_indices, text_prompt }"]
  S2 --> V["弗淼加固层: TS确定性索引校验<br/>+ 强制重写 Image N 占位符防错位"]
```

**编码进 System Prompt 的 4 条导演级连贯性铁律（L64–112）**：
1. **同机位优先**：如镜头标注 `[Camera 1]`，优先复用之前同机位已生成帧锁定背景与角度；
2. **时序近邻优先**：历史序列靠后的帧权重高于早期帧，顺承服装与微状态变化；
3. **跨图去重**：若选中的历史帧已包含某角色清晰正脸，则剔除该角色独立正面立绘，省出参考槽位；
4. **三视图互斥单选**：同一角色的 `front / side / back` 三视图在单次生成中最多选 1 张，防止模型脸部朝向混淆。

> **关键防坑**：`ViMax` 把 `Image N` 索引重映射完全寄托于 LLM 自觉，实测偶发越界或指鹿为马；弗淼必须在 TypeScript 后端用确定性映射表强校验并重写最终 Prompt 中的 `@图N` 引用！

---

## 4. 长程 Agent 上下文自动压缩（`HKUDS/ViMax` `context_compactor.py`）

当导演 Agent 在长剧项目中连续对话 50+ 轮时，`context_compactor.py` 给出了一套无重依赖的上下文压窗工程模板：
- **双阈值预检**：有效窗口 = `context_window(200k) × 0.90 - buffer(20k) = 160k`，结合 `messages + system + tools` 估算总 Token 触发预检压缩；
- **滑窗保活 + 8 节固定交接格式**：完整保留尾部 `preserve_last_n = 6` 条原消息，将较早消息送 LLM 压缩为上限 `6000` 字符的 8 节固定交接文档（`Reference Context Only` / `Active Task` / `Completed Actions` / `Important Files` / `Decisions` / `Errors & Risks` / `Remaining Work` / `Critical Context`）；
- **故障优雅降级与防提示词注入**：LLM 不可用时自动切本地正则 `_fallback_summary` 抽取文件路径/报错/决策行；输出以 `role: "system"` 包装并显式声明仅为历史参考而非新指令，防止旧消息中的文本劫持后续 Agent 行为。
- **针对弗淼中文场景必须修复的 3 处短板**：
  1. 原估算用 `\w+` 会把整段连续中文算成 1 个词，严重低估中文 Token——必须为 CJK 字符按 `~1.5 chars/token` 单独计数；
  2. 超过 `max_messages = 48` 条直接切片丢弃早期消息——必须改为滚动增量合并进 `previous_summary`，避免丢弃早期角色/世界观设定；
  3. 降级正则必须同时覆盖中文关键词（`失败/报错/超时/决定/改用/锁定`）。

---

## 5. 反面教材警示：为什么绝不能照搬内存任务队列（`moyin-creator` `task-queue.ts`）

审查 `moyin-creator/src/packages/ai-core/api/task-queue.ts`（155 行）暴露了单机桌面内存队列的典型隐患：失败重试**无指数退避/无抖动**且原地置回队首（瞬间引发上游 429 重试风暴）；`resume()` 方法忘记调用 `tryExecuteNext()` 导致恢复后队列永久假死；重启即丢单。
**结论**：弗淼现有的 **PostgreSQL `outbox` + BullMQ（`fumiao-jobs`）+ 指数退避 + 租约 + 不可变计费快照** 架构远胜于此，所有新增的宫格分镜、VLM 优选、三视图批产任务都必须严格接入既有 BullMQ 体系。

---

## 6. 弗淼（Fumiao）架构直接适配蓝图

1. **升级 `AssetPacks` 为持久化「角色/场景圣经」**（`packages/platform/src/packs.ts` + `apps/web/canvas-editor/AssetPacks.tsx`）：
   - 在 `documents.body` 扩展向后兼容的可选字段：`anchors: { visual_traits: {...}, style_tokens: string[], color_palette: string[], views: { front?, side?, back? }, voice_profile?: { plugin, voice_id, ref_asset_id } }` + `variants[]`（衣橱多造型）+ `locked: boolean`；
   - 任务接单时将解析后的文本锚点、三视图引用与声线配置冻结进执行快照，严格遵循弗淼不可变快照与计费一致性原则。
2. **H3 / Seedance 12 槽位两阶段智能参考图路由**：
   - 在 `packages/original-api/src/references.ts` 与 `H3Prompt.tsx` 中，当镜头关联素材包 + 历史帧超过 8 张时自动触发两阶段路由（纯文本粗排 → VLM 精排），并用 TypeScript 确定性重写 `@图1..@图N`。
3. **九宫格分镜 & VLM 自动优选插件节点**：
   - 借助 `contributes.canvasNodes` + BullMQ 实现 `storyboard-grid`（修正 6/10 格画布高度与精准坐标裁切）与可选 VLM 裁判节点（512px 缩略图送检 + 最低分拒收阈）。
4. **中文增强上下文压缩落盘 `packages/original-api/src/chat-runtime.ts`**：
   - 为长剧对话与画布 Agent 启用 CJK 感知滚动压缩器，显著压降长对话 Token 账单同时零遗忘角色设定。
