# 领域 01 · 小说/剧本拆解与多集剧集管理（20 项深度剖析）

> **领域定位**：将弗淼（Fumiao）从“单次短片 / 最多 12 镜头”的轻量创作工具，升级为能够承载 **60–100 集连载漫剧、商业广告带货与专业编剧团队** 的工业化剧集内容入口。
>
> **梯队分布**：`P0` 1 项 · `P1` 5 项 · `P2` 7 项 · `P3` 7 项（共 20 项，均分 **79.9**）
>
> **关联技术专题**：[专题 C · Agent 提案、Skills 与防 PPT 质检](../tech-deep-dives/C-agent-mcp-proposals-and-skills.md) · [专题 E · 大画布性能与双轨同源架构](../tech-deep-dives/E-canvas-performance-and-dual-track-sync.md) · [专题 F · 角色一致性与长会话压缩](../tech-deep-dives/F-character-consistency-and-video-continuity.md)

---

## 一、本领域 20 项功能总览排序表

| 全榜排名 | 编号 | 梯队 | 总分 | V / U / F / E | 功能名称 | 弗淼接入方式 | 核心对标平台 |
| :---: | :---: | :---: | :---: | :---: | :--- | :--- | :--- |
| `#026` | `F026` | P0 | **89.5** | 9.6 / 9.5 / 8.8 / 7.5 | 解除12镜头上限并升级多集/分场项目树（项目→季→集→场） | 后端API+DB+画布前端 | DramaClaw, BigBanana, 影策, huobao-drama |
| `#048` | `F048` | P1 | **87.4** | 9.1 / 9.0 / 8.8 / 7.8 | 剧本角色/场景/道具智能提取与跨集自动去重合并 | 后端LLM+资产库联动 | huobao-drama, DramaClaw, 影策, LumenX |
| `#079` | `F079` | P1 | **85.4** | 8.3 / 8.0 / 9.0 / 9.0 | 自定义阶段系统提示词模板覆写（编剧/拆镜/生图9类可调） | 插件settingsPages+DB | LocalMiniDrama, huobao-drama |
| `#082` | `F082` | P1 | **85.1** | 8.6 / 8.2 / 8.8 / 8.4 | 剧情演绎与商业广告/带货双轨脚本模式分流 | 前端向导+Prompt模板 | ArcReel, printfilm |
| `#083` | `F083` | P1 | **85.0** | 9.2 / 9.0 / 8.2 / 7.2 | 长篇小说/网文导入自动拆集与开场钩子/悬念提取 | 后端Worker+LLM流水线 | 影策, DramaClaw, BigBanana, ViMax |
| `#086` | `F086` | P1 | **84.9** | 8.0 / 7.8 / 9.2 / 9.2 | 固定文案按段落/行/句粒度自由切分分镜模式 | 前端+AiStoryboard增强 | Pixelle-Video, MoneyPrinterTurbo |
| `#104` | `F104` | P2 | **82.7** | 8.4 / 8.0 / 8.6 / 8.0 | 前置世界观/时代/视觉基调圣经（World Bible）全局注入 | 后端DB+Prompt编译层 | BigBanana, DramaClaw |
| `#135` | `F135` | P2 | **81.1** | 8.2 / 7.8 / 8.4 / 8.0 | 剧本审校-修复循环（节奏、时长字数配比与合规自检） | 后端LLM校验器 | DramaClaw, OpenMontage |
| `#138` | `F138` | P2 | **80.4** | 9.0 / 8.6 / 7.8 / 6.2 | 参考视频/URL逆向拉片反推脚本与2-3套差异化翻拍提案 | Worker+VLM+FFmpeg | OpenMontage, OpenMotion, hypit |
| `#145` | `F145` | P2 | **79.8** | 8.3 / 7.9 / 8.0 / 7.6 | 商品图/产品网址自动调研提炼卖点与带货脚本生成 | 插件 chatTools+模板 | ClipForge, hypit, ArcReel |
| `#148` | `F148` | P2 | **79.5** | 7.9 / 7.5 / 8.4 / 8.0 | 多语种剧本一键本地化改编（保留笑点与口播时长匹配） | LLM工作流 | hypit, OpenCreator, MoneyPrinterTurbo |
| `#151` | `F151` | P2 | **79.2** | 8.0 / 7.5 / 8.0 / 8.2 | 剧本与原著段落双向高亮溯源防魔改视图 | 前端视图+DB索引 | Jellyfish, 影策 |
| `#152` | `F152` | P2 | **79.2** | 7.6 / 7.2 / 8.5 / 8.6 | Fountain / DOCX / Markdown / PDF 标准剧本解析与导出 | 插件/导入器 | DramaClaw, OpenCreator |
| `#163` | `F163` | P3 | **78.0** | 7.5 / 7.0 / 8.4 / 8.5 | 独立「文本实验室（Text Lab）」多版本台词与动作变体对比 | 画布前端+Chat复用 | Jellyfish |
| `#167` | `F167` | P3 | **77.5** | 7.8 / 7.4 / 8.0 / 7.8 | AI短剧无限续写（基于前集摘要与角色记忆续写新集） | 后端Agent+DB | VideoClaw, DramaClaw |
| `#169` | `F169` | P3 | **77.1** | 7.8 / 7.2 / 8.2 / 7.6 | 写剧本前联网实时调研（Web Research Brief）与引用防幻觉 | 插件 chatTools | OpenMontage |
| `#172` | `F172` | P3 | **76.8** | 7.6 / 7.0 / 8.2 / 8.0 | 用户自传图片/实拍视频VLM反推旁白解说脚本 | 后端VLM+上传资产 | Pixelle-Video |
| `#176` | `F176` | P3 | **75.7** | 8.1 / 7.6 / 7.5 / 6.8 | 长视频/播客/课程多模态理解自动拆解高光解说脚本 | Worker+VLM/ASR | NarratoAI, OpenCreator |
| `#184` | `F184` | P3 | **73.0** | 7.4 / 6.8 / 7.6 / 7.4 | 全自动节拍规划（Beat Sheet）与跨集情绪弧线可视化 | 前端可视化+LLM | DramaClaw |
| `#200` | `F200` | P3 | **61.2** | 6.8 / 5.5 / 7.2 / 4.5 | 可视化分支互动短剧剧本编排与离线HTML播放器导出 | 画布节点+导出器插件 | DramaClaw |

---

## 二、逐项深度功能与技术实现剖析

### 1. P0 必做底座（1 项）

#### `#026` (`F026`) 解除 12 镜头上限并升级多集/分场项目树（项目 → 季 → 集 → 场）
- **痛点与价值**：弗淼当前 `apps/web/canvas-editor/AiStoryboard.tsx` 与文档校验将单画布限制在较短的分镜流（12 镜头以内），无法承接当下商业化程度最高的 60–100 集微短剧/漫剧连载。
- **竞品实现机制**：`DramaClaw`、`BigBanana`、`影策 (open-ai-canvas)` 与 `huobao-drama` 均把“项目（Project）”从“单画布”中剥离，形成 `Project → Season → Episode → Scene/Beat` 树形拓扑；单集绑定独立画布或分镜列表，共享项目级资产库与世界观配置。
- **弗淼落地方案**：
  - 在 `migrations/` 新增 `series_projects` 与 `episodes`（外键 `workspace_id`、`canvas_id`、`episode_no`、`status`、`revision`），保持现有独立画布向后兼容（`episode_id IS NULL` 视为单片画布）；
  - 取消 `AiStoryboard.tsx` 硬编码 12 镜头上限，配合领域 03 的大画布 LOD（`F038`）与分镜列表同步（`F036`）实现单集 60–120 镜头流畅编排，并在侧边栏提供项目树快速切集。

---

### 2. P1 高优迭代（5 项）

#### `#048` (`F048`) 剧本角色/场景/道具智能提取与跨集自动去重合并
- **痛点与价值**：长剧多集拆解时，同一角色在第 1 集叫“林清玄”，第 3 集叫“清玄”或“师尊”，若直接按字面建档会产出三个外观完全不同的角色卡，引发灾难性脸部漂移。
- **竞品实现机制**：`huobao-drama`、`DramaClaw` 与 `影策` 采用两步管线：① 结构化 LLM 抽取当前集实体候选（`name`, `aliases[]`, `category`, `first_appearance_desc`）；② 与项目既有实体库做规范化别名表（`alias_map`）+ 向量/编辑距离匹配，给出「复用已有 / 新增实体 / 合并为别名」确认列表。
- **弗淼落地方案**：在 `packages/platform/src/packs.ts` 扩展 `aliases: string[]` 字段与去重建议 API；解析剧本完成后先展示资产合并确认抽屉，确认后自动写入工作区全局 `AssetPack`。

#### `#079` (`F079`) 自定义阶段系统提示词模板覆写（编剧/拆镜/生图 9 类可调）
- **痛点与价值**：不同漫剧工作室、广告代理商均有自己的分镜语言与提示词黑话，写死在代码里的 System Prompt 难以满足专业团队定制。
- **竞品实现机制**：`LocalMiniDrama` 与 `huobao-drama` 将剧本大纲、分场、分镜词、图生词、视频运镜词等 9 类提示词从代码抽离进数据库，支持按项目/工作区覆写、变量占位符高亮（如 `{{world_bible}}`、`{{shot_duration}}`）及一键恢复默认版本。
- **弗淼落地方案**：新增 `workspace_prompt_templates(workspace_id, stage_key, version, template_text)`，复用插件 `settingsPages` 暴露可视化模板编辑器、变量自动补全与历史回滚。

#### `#082` (`F082`) 剧情演绎与商业广告/带货双轨脚本模式分流
- **痛点与价值**：商业广告与电商短视频不需要“三幕式人物小传 + 场景设定”，强走剧情流程会让广告客户觉得繁琐冗长。
- **竞品实现机制**：`ArcReel` 与 `printfilm` 在建项向导第一步即分流模式：**剧情模式**走「大纲 → 分场 → 资产审校 → 分镜」，**商业/广告模式**走「卖点/痛点/钩子/CTA 结构 → 直出正式分镜与产品锚点」。
- **弗淼落地方案**：在新建项目与 `AiStoryboard.tsx` 增加 `workflow_mode: 'narrative' | 'commercial'` 字段，动态切换向导步骤、默认时长分布与 LLM JSON Schema。

#### `#083` (`F083`) 长篇小说/网文导入自动拆集与开场钩子/悬念提取
- **痛点与价值**：网文漫剧赛道的标准输入是一整本几十万字 `.txt`/`.docx` 小说，人工切集和挑每集前 3 秒“黄金钩子（Hook）”耗时极长。
- **竞品实现机制**：`影策`、`DramaClaw`、`BigBanana` 与 `ViMax` 使用滑动窗口分章（控制每片 4K–8K 字防上下文截断），通过严格 JSON Schema 输出每集梗概、`opening_hook`、`cliffhanger`（结尾卡点）与场次切分建议，并在任务中断时按章节断点续跑。
- **弗淼落地方案**：在 `apps/worker/` 新增异步拆书作业（划入低并发 `fumiao-analysis` 池，见[专题 H](../tech-deep-dives/H-durable-workflows-billing-and-guardrails.md)），支持流式进度回报与拆集结果批量生成 `episodes` 记录。

#### `#086` (`F086`) 固定文案按段落/行/句粒度自由切分分镜模式
- **痛点与价值**：政企宣传片、知识付费口播、品牌合规广告的文案往往经过法务一字不改定稿，创作者最讨厌 AI 擅自改写台词。
- **竞品实现机制**：`Pixelle-Video` 与 `MoneyPrinterTurbo` 提供完全绕过 LLM 改稿的确定性切分器，支持按空行、换行、句号/感叹号或自定义标记（如 `---`）直出镜头旁白数组，并仅用 LLM 补齐画面提示词。
- **弗淼落地方案**：在 `AiStoryboard.tsx` 增加「锁定原文模式」开关，前端纯确定性分词预览每个镜头旁白及估算口播时长（按 2.8 字/秒），再异步只生成视觉分镜描述。

---

### 3. P2 差异化增强（7 项）

#### `#104` (`F104`) 前置世界观/时代/视觉基调圣经（World Bible）全局注入
- **机制与落地**：对标 `BigBanana` / `DramaClaw`。在 `series_projects` 增加结构化 `world_bible` JSON（朝代/地理/建筑材质/主副色板/镜头基调/全局禁忌词），下游编剧、拆镜、生图编译器（复用[专题 F](../tech-deep-dives/F-character-consistency-and-video-continuity.md)的编译注入管线）自动将其拼装至提示词最前段，确保跨 50 集不穿帮。

#### `#135` (`F135`) 剧本审校-修复循环（节奏、时长字数配比与合规自检）
- **机制与落地**：对标 `DramaClaw` / `OpenMontage`。结合[专题 C](../tech-deep-dives/C-agent-mcp-proposals-and-skills.md)的质量门禁思想，在拆镜完成后自动跑确定性规则（中文 2.5–3 字/秒、英文 2.2 词/秒校验旁白是否撑爆镜头时长，检查是否存在无画面动作的空镜头）+ 合规敏感词检测，超标镜头自动标红并提供一键 AI 压缩重写。

#### `#138` (`F138`) 参考视频/URL 逆向拉片反推脚本与 2–3 套差异化翻拍提案
- **机制与落地**：对标 `OpenMontage` / `OpenMotion` / `hypit`。Worker 侧用 `FFmpeg` / `PySceneDetect` 自动切镜 + `WhisperX` 转写语音 + VLM 对每个镜头的首/中/尾帧识别景别、运镜、时长与叙事功能，生成结构化拉片表，再驱动 LLM 产出 2–3 套避开版权雷同的差异化翻拍分镜提案供用户一键导入画布。

#### `#145` (`F145`) 商品图/产品网址自动调研提炼卖点与带货脚本生成
- **机制与落地**：对标 `ClipForge` / `hypit` / `ArcReel`。利用弗淼 `.fmplugin.json` 的 `chatTools` 能力（受域名白名单与 SSRF 防护约束）解析商品详情页或商品实拍图，抽取核心卖点、使用痛点、目标人群与行动号召（CTA），一键输出 15s / 30s / 60s 商业分镜并自动将商品主图注册为道具 `AssetPack`。

#### `#148` (`F148`) 多语种剧本一键本地化改编（保留笑点与口播时长匹配）
- **机制与落地**：对标 `hypit` / `OpenCreator` / `MoneyPrinterTurbo`。不仅做直译，而是带目标语种平均语速（音节/秒）约束的意译与文化梗替换，按镜头比对新台词时长与原镜头长度，必要时给出镜头变速或裁剪建议，配合[专题 G](../tech-deep-dives/G-declarative-video-rendering-and-timeline.md)词级字幕实现出海短剧一键多语版本。

#### `#151` (`F151`) 剧本与原著段落双向高亮溯源防魔改视图
- **机制与落地**：对标 `Jellyfish` / `影策`。拆集与分场时记录每个分场对应的原文字符起止偏移 `(source_char_start, source_char_end)`；前端提供左右双栏对照视图，点击任意分镜自动平滑滚动并高亮对应小说原段，防止 AI 遗漏关键剧情或魔改核心台词。

#### `#152` (`F152`) Fountain / DOCX / Markdown / PDF 标准剧本解析与导出
- **机制与落地**：对标 `DramaClaw` / `OpenCreator`。通过弗淼插件体系实现无损导入/导出器：内置标准 Fountain 语法状态机解析器（准确识别 `INT./EXT.` 场号、角色名、括注与对白 AST），同时通过 `mammoth` / `pdf-parse` 导入 Word/PDF 剧本并支持反导为行业标准剧本文档交付剧组。

---

### 4. P3 长期护城河（7 项）

- **`#163` (`F163`) 独立「文本实验室（Text Lab）」多版本台词与动作变体对比**：对标 `Jellyfish`。复用弗淼现有 `ChatWorkspace` 并发生成 2–3 组不同张力/风格的台词与镜头动作描述，支持并排高亮 Diff 与一键回填目标分镜，低成本打磨剧本后再烧高价视频积分。
- **`#167` (`F167`) AI 短剧无限续写（基于前集摘要与角色记忆续写新集）**：对标 `VideoClaw` / `DramaClaw`。每集完结后持久化结构化剧情摘要、未解伏笔表与角色状态变更日志，依托[专题 F](../tech-deep-dives/F-character-consistency-and-video-continuity.md)的分级记忆检索机制，在续写第 N+1 集时自动喂入长期伏笔不失忆。
- **`#169` (`F169`) 写剧本前联网实时调研（Web Research Brief）与引用防幻觉**：对标 `OpenMontage`。通过 `contributes.chatTools` 声明受限 HTTP 搜索工具，面向科普、财经与热点短片先生成带 URL 来源引用的结构化研究简报，再基于简报写稿。
- **`#172` (`F172`) 用户自传图片/实拍视频 VLM 反推旁白解说脚本**：对标 `Pixelle-Video`。对用户上传的旅游/探店/产品实拍素材按间隔抽帧送 VLM 理解画面逻辑，自动串联出带时间节奏的解说文案，直接衔接配音与成片。
- **`#176` (`F176`) 长视频/播客/课程多模态理解自动拆解高光解说脚本**：对标 `NarratoAI` / `OpenCreator`。结合 ASR 语音转写与并发 VLM 抽帧摘要定位长片高能片段，自动产出解说剪辑脚本与时间戳区间，切入影视解说与知识切片商业赛道。
- **`#184` (`F184`) 全自动节拍规划（Beat Sheet）与跨集情绪弧线可视化**：对标 `DramaClaw`。按三幕式/短剧爽点节拍生成结构化 Beat 节点，前端绘制单集及跨集冲突强度折线图，辅助编剧一眼发现“中段注水/结尾缺卡点”。
- **`#200` (`F200`) 可视化分支互动短剧剧本编排与离线 HTML 播放器导出**：对标 `DramaClaw`。在 React Flow 画布上支持条件分支节点与变量状态机，附带图论可达性与死胡同检测，最终通过自定义导出器打包为可离线播放的交互式单页 HTML 影游包。

---

## 三、本领域推荐分期落地路径

```mermaid
flowchart LR
  P0["Phase 1 (P0)<br/>F026 解除12镜限制<br/>建立 Project→Episode 树"] --> P1["Phase 2 (P1)<br/>F048 跨集实体去重<br/>F083 网文自动拆集<br/>F079/F082/F086 模板与双轨"]
  P1 --> P2["Phase 3 (P2)<br/>F104 世界观圣经<br/>F135 审校循环<br/>F138 拉片翻拍 / F145 电商脚本"]
  P2 --> P3["Phase 4 (P3)<br/>F167 长期记忆续写<br/>F176 长片解说 / F200 互动剧"]
```
