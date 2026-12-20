# 领域 05 · 多模型生态、视频编辑与特效微应用（20 项深度剖析）

> **领域定位**：模型生态决定了平台的**成片天花板与商业首发竞争力**。全榜总排名前 6 名中有 **4 项（`#001`、`#002`、`#004`、`#006`）** 均落在本领域！本领域充分利用弗淼极具优势的 **QuickJS `.fmplugin.json` 沙箱插件体系 + Pull GPU 算力池**，既能以极低成本极速补齐 2026 主流商业视频模型矩阵，又能以“微应用插件”形态承接超分、续写、换人、擦除、重打光等高客单价后期 VFX 能力。
>
> **梯队分布**：`P0` 7 项 · `P1` 2 项 · `P2` 7 项 · `P3` 4 项（共 20 项，均分 **84.2**，全榜平均分第 2 高）
>
> **关联技术专题**：[专题 D · ComfyUI 工作流即微应用与多机 GPU 池（源码级）](../tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md) · [专题 H · 多后端路由与账务防线（源码级）](../tech-deep-dives/H-durable-workflows-billing-and-guardrails.md)

---

## 一、本领域 20 项功能总览排序表

| 全榜排名 | 编号 | 梯队 | 总分 | V / U / F / E | 功能名称 | 弗淼接入方式 | 核心对标平台 |
| :---: | :---: | :---: | :---: | :---: | :--- | :--- | :--- |
| `#001` | `F001` | P0 | **96.4** | 9.8 / 9.8 / 9.8 / 9.0 | 火山方舟 Seedance 2.0/2.5 + Seedream 5.0/5.5 官方沙箱插件包 | 插件 .fmplugin.json | DramaClaw, Toonflow-app, huobao-drama, LumenX |
| `#002` | `F002` | P0 | **94.8** | 9.5 / 9.5 / 9.8 / 9.0 | 阿里云 DashScope 通义万相 Wan 2.7/3.0 + HappyHorse 官方插件包 | 插件 .fmplugin.json | LumenX, Pixelle-Video, VideoClaw, huobao-drama |
| `#004` | `F004` | P0 | **93.8** | 9.4 / 9.4 / 9.8 / 8.8 | 可灵 Kling V3/4.0（含Omni多参考）与 Vidu Q3 官方插件包 | 插件 .fmplugin.json | LumenX, LocalMiniDrama, OpenMotion, OpenMontage |
| `#006` | `F006` | P0 | **92.9** | 9.3 / 9.2 / 9.6 / 9.0 | OpenRouter / New API 统一多模态媒体聚合网关插件 | 插件 .fmplugin.json | waoowaoo, DramaClaw, printfilm, Open-Generative-AI |
| `#025` | `F025` | P0 | **89.7** | 9.0 / 8.8 / 9.4 / 8.6 | 模型能力感知动态表单引擎（自动联动合法画幅/分辨率/时长/参考槽） | plugin-sdk+Studio前端 | waoowaoo, huobao-drama, Pixelle-Video, LumenX |
| `#039` | `F039` | P0 | **88.0** | 8.9 / 8.6 / 9.2 / 8.4 | 同模型多上游渠道/多API Key 轮询负载均衡与故障自动转移 | 后端服务连接池 | moyin-creator, 影策 |
| `#040` | `F040` | P0 | **88.0** | 8.6 / 8.2 / 9.5 / 9.0 | 独立轻量 Playground 快速创作台（免建画布单页直出 + 画廊） | Studio前端优化 | LumenX, 影策 |
| `#053` | `F053` | P1 | **87.1** | 8.9 / 8.6 / 9.0 / 8.2 | AI 视频超分与高帧率补帧（SeedVR2 / FlashVSR+ / RIFE 2x/4x） | GPU节点池/云插件 | BeefTV, Freefield, WanGP, OpenMontage |
| `#057` | `F057` | P1 | **87.0** | 8.8 / 8.5 / 9.0 / 8.4 | 视频无缝续写（Video Extend：保留主体/动作/原声续写5-15s） | 插件模型能力+画布 | Open-Generative-AI, Freefield, WanGP |
| `#106` | `F106` | P2 | **82.6** | 8.5 / 8.0 / 8.6 / 7.8 | 参考视频动作迁移（Motion Transfer：图+动作参考视频驱动） | ComfyUI微应用/云插件 | Pixelle-Video, VideoClaw, Freefield |
| `#121` | `F121` | P2 | **81.8** | 8.3 / 7.9 / 8.6 / 7.8 | 智能画幅重构扩图（Reframe In/Outpainting 横竖互转） | ComfyUI微应用/云插件 | Freefield |
| `#123` | `F123` | P2 | **81.7** | 8.6 / 8.2 / 8.4 / 7.2 | 视频主体换人/换装（Recast / Character Swap，SCAIL-2 + SAM 3.1） | ComfyUI微应用/云插件 | Freefield, Open-Generative-AI, WanGP |
| `#133` | `F133` | P2 | **81.2** | 8.2 / 7.8 / 8.6 / 7.8 | 视频智能擦除与物体移除（Video Erase / Clean Plate） | ComfyUI微应用/云插件 | BeefTV, DramaClaw, Freefield |
| `#141` | `F141` | P2 | **80.4** | 8.0 / 7.4 / 8.6 / 8.2 | 逐帧视频自动去背与 Alpha 通道提取（BiRefNet） | ComfyUI微应用插件 | Freefield, OpenMontage |
| `#153` | `F153` | P2 | **78.9** | 8.3 / 7.8 / 8.2 / 7.0 | 关键帧重制视频（Remake：改1-4帧重绘全片并保留原动作与音轨） | GPU节点池/云插件 | WanGP, Maestro |
| `#155` | `F155` | P2 | **78.7** | 8.2 / 7.5 / 8.4 / 7.2 | 7 维度智能模型自动路由引擎（按质量/控制/成本/延迟自动选型） | 后端路由层 | OpenMontage |
| `#164` | `F164` | P3 | **77.9** | 7.9 / 7.2 / 8.4 / 7.6 | 视频风格化转绘与创意变身特效库（Mixed Media / Morph / 24+ LoRA） | ComfyUI微应用插件 | Freefield |
| `#170` | `F170` | P3 | **77.0** | 7.9 / 7.2 / 8.2 / 7.4 | 参考视频运镜复刻（Camera Copy IC-LoRA） | ComfyUI微应用插件 | Freefield |
| `#173` | `F173` | P3 | **76.6** | 7.8 / 7.0 / 8.2 / 7.6 | 视频重打光与昼夜转换 VFX（Relight / Day-to-Night） | ComfyUI微应用插件 | Freefield, DramaClaw, AID Studio |
| `#193` | `F193` | P3 | **70.1** | 7.6 / 6.8 / 7.5 / 5.8 | 跨视角三维重拍（Reshoot / CrossView 机位重投影） | GPU节点池微应用 | Freefield |

---

## 二、逐项深度功能与技术实现剖析

### 1. P0 必做底座（7 项 — 决定平台即战力）

#### `#001` (`F001`) 火山方舟 Seedance 2.0/2.5 + Seedream 5.0/5.5 官方沙箱插件包
- **战略价值（全榜 #1）**：2026 年中文漫剧、广告短片与音画同步视频的绝对主力组合。Seedance 2.0/2.5 原生支持多图+视频+音频混合参考及带原声输出，Seedream 5.0/5.5 擅长中文文字渲染与多图角色一致性。
- **竞品实现机制**：`DramaClaw`、`Toonflow-app`、`huobao-drama`、`LumenX` 均将其置于一级官方接入位，并显式做上游配额校验（如 `<=9图 / <=3视 / <=3音`、参考视频总时长上限与 `@imageN` 占位映射）。
- **弗淼落地方案**：作为标准版本化插件放于 `plugins/volcengine-ark/`（完全遵循 `@fumiao/plugin-sdk` 依赖边界），QuickJS 沙箱内实现参数规范化、参考槽数量校验、异步任务提交/状态轮询与结构化 `ProviderError(certainty)` 映射，并附带官方多档分辨率/时长定价模板与回执单次结算快照。

#### `#002` (`F002`) 阿里云 DashScope 通义万相 Wan 2.7/3.0 + HappyHorse 官方插件包
- **战略价值（全榜 #2）**：国内企业合规采购最稳定的主力云渠道之一，一把 API Key 即可覆盖 T2V、I2V、R2V（参考生视频）、V2V、T2I、LLM 与音频全栈。
- **弗淼落地方案**：在 `plugins/dashscope-wan/` 提供版本化 `.fmplugin.json` 插件，封装 DashScope 异步提交/轮询契约与 `X-DashScope-Async: enable` 头校验，支持按分辨率（480p/720p/1080p）与带声开关差异计价，内置上游限流 429 指数退避识别。

#### `#004` (`F004`) 可灵 Kling V3/4.0（含 Omni 多参考）与 Vidu Q3 官方插件包
- **战略价值（全榜 #4）**：Kling V3/4.0 在写实人物微表情与动作控制上占据影视级高地，Vidu Q3 则是二次元动漫漫剧与高速高性价比多主体参考的头部王者。
- **弗淼落地方案**：在 `plugins/kling/` 与 `plugins/vidu/` 实现独立官方插件——Kling 插件在 QuickJS 沙箱内用纯 JS HS256 签发短时 JWT（不引入外部非白名单依赖），暴露标准/专家模式、首尾帧、运动笔刷与 Omni 主体槽；Vidu 插件完整映射多主体参考、动漫风格与首尾帧参数。

#### `#006` (`F006`) OpenRouter / New API 统一多模态媒体聚合网关插件
- **战略价值（全榜 #6）**：自部署用户最头疼的是去 8 家云厂商分别充钱填 8 把 Key。支持 OpenRouter / New API（One API 生态）一键聚合，填 1 把 Key 就能同时解锁 Veo 3、Sora 2、Runway、FLUX、Gemini Image、Claude/GPT 全家桶。
- **弗淼落地方案**：在 `plugins/openai-compat-media/` 实现通用标准协议插件，支持拉取上游 `/v1/models` 动态同步能力目录，允许管理员在后台按模型单独绑定上游单价倍率并启用 `F096` URL 快捷导入与 SSRF 体检。

#### `#025` (`F025`) 模型能力感知动态表单引擎（自动联动合法画幅/分辨率/时长/参考槽）
- **痛点与价值**：不同视频模型参数约束千差万别（有的只支持 5s/10s，有的选 1080p 时禁选 15s，有的不支持尾帧）。若前端静态铺开所有控件，用户点提交才被上游 400 打回体验极差。
- **竞品实现机制**：`waoowaoo`（拥有独立 CI 校验 `check:capability-catalog`，见[专题 H §2.1](../tech-deep-dives/H-durable-workflows-billing-and-guardrails.md)）、`huobao-drama`、`Pixelle-Video`、`LumenX` 均用声明式能力矩阵驱动表单联动禁用与解释文案。
- **弗淼落地方案**：强化 `@fumiao/plugin-sdk` 现有 `model-form` Schema，增加声明式条件约束规则（`constraints: [{ when, disableOptions, reason }]`），前端在用户切换模型/模式瞬间自动纠正非法值、置灰不可选档位并悬浮提示原因。

#### `#039` (`F039`) 同模型多上游渠道/多 API Key 轮询负载均衡与故障自动转移
- **痛点与价值**：商业团队批量并发跑 50 个分镜时，单把 API Key 极易撞上上游并发限额（RPM/Concurrency 429），引发整集任务大面积排队或失败。
- **竞品实现机制**：`moyin-creator` 与 `影策` 支持为同一逻辑模型挂载多个上游账号/中转站连接，按权重轮询派发并在连续 429/5xx 时半开熔断切备线。
- **弗淼落地方案**：升级弗淼现网 `equivalentModels` 与 `connections` 机制：支持同一模型绑定有序/加权连接池，结合 `Executor` 并发配额动态挑选剩余配额最宽裕的健康连接；若主连接在提交前（`!job.remote_id`）遭遇 429/503，自动故障转移至备线并记录实际命中的渠道 ID 与真实成本（联动 `F087`）。

#### `#040` (`F040`) 独立轻量 Playground 快速创作台（免建画布单页直出 + 画廊）
- **痛点与价值**：并非所有灵感都要先建项目→建画布→拖节点。轻度用户或快速试模型效果时，需要“打开网页 10 秒直接输入文字出图/出视频”的极简快感。
- **竞品实现机制**：`LumenX` 与 `影策` 将 Playground 首页与画布工作台做成双入口，且两者底层资产完全打通。
- **弗淼落地方案**：直接打磨现网 `/studio` 首页为全能 Playground：左侧图/视/音/对话切换与灵感模板，底部统一参数输入条，右侧无限瀑布流画廊，任意满意成片点一下「发送到画布」即可瞬间带完整参数转入无限画布继续深度编排。

---

### 2. P1 高优迭代（2 项 — 影视终片闭环双翼）

#### `#053` (`F053`) AI 视频超分与高帧率补帧（SeedVR2 / FlashVSR+ / RIFE 2x/4x）
- **机制与落地**：对标 `BeefTV` / `Freefield` / `WanGP` / `OpenMontage`。480p/720p 草稿定稿后一键升级 2K/4K 60fps 终片的必备后处理节点！在 GPU 节点池封装 `SeedVR2` / `FlashVSR+` + `RIFE` ComfyUI 微应用（配合[专题 D §4](../tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md) `WanGP` 同余分窗防 OOM，并无损保留原片音轨），同时支持挂载云端超分 API 供无本地 GPU 用户使用。

#### `#057` (`F057`) 视频无缝续写（Video Extend：保留主体/动作/原声续写 5–15s）
- **机制与落地**：对标 `Open-Generative-AI` / `Freefield` / `WanGP`。在画布视频节点的上下文菜单提供「续写 +5s」快捷操作：对支持原生 Extend 端点的模型（如 Kling/Veo/Wan/LTX）传入原视频末段上下文与音频上下文无缝续拍；对不支持原生 Extend 的模型自动降级为末帧抽图+去重叠无缝拼接（联动 `F028`）。

---

### 3. P2 差异化增强（7 项 — ComfyUI 微应用与智能路由）

本组中 6 项视频编辑 VFX 能力全部推荐遵循[专题 D §2](../tech-deep-dives/D-comfyui-workflow-as-app-and-gpu-pool.md)的 **「一文件夹一微应用（`app.json` + 版本化 ComfyUI 工作流）」** 规范，以零侵入插件形式挂载到弗淼画布精修条（`F097`）与 Pull GPU 节点池，同时支持对应云 API 兜底：
- **`#106` (`F106`) 参考视频动作迁移（Motion Transfer）**：对标 `Pixelle-Video` / `VideoClaw` / `Freefield`。静态角色图 + 真人舞蹈/武打动作参考视频 → 经 `Wan Animate 2` / Kling 动作控制精准复刻肢体动作。
- **`#121` (`F121`) 智能画幅重构扩图（Reframe In/Outpainting 横竖互转）**：对标 `Freefield`。基于 LTX In/Outpainting IC-LoRA 把 16:9 横屏电影画面自然延展补全为 9:16 竖屏（而非粗暴裁切掉两侧人物），一套成片多平台通发。
- **`#123` (`F123`) 视频主体换人/换装（Recast / Character Swap）**：对标 `Freefield` / `Open-Generative-AI` / `WanGP`。前端在首帧点击目标人物 → 后端跑 `SAM 3.1` 全帧追踪遮罩 → 送入 `SCAIL-2` / Recast 替换为指定模特或服装，极具电商与短剧商业变现价值。
- **`#133` (`F133`) 视频智能擦除与物体移除（Video Erase / Clean Plate）**：对标 `BeefTV` / `DramaClaw` / `Freefield`。画笔涂抹穿帮路人、多出来的手指或水印 → 追踪 Mask 送 `LTX Clean Plate` / 云擦除接口一键净化画面。
- **`#141` (`F141`) 逐帧视频自动去背与 Alpha 通道提取（BiRefNet）**：对标 `Freefield` / `OpenMontage`。逐帧运行 `BiRefNet` 抠像并输出纯色绿幕或 WebM/ProRes Alpha 透明通道视频（严格保留原音轨），供后期叠层合成（联动 `F180`）。
- **`#153` (`F153`) 关键帧重制视频（Remake：改 1–4 帧重绘全片）**：对标 `WanGP` / `Maestro`。抽取视频 1–4 个关键帧在画布图生图精修，再送入 Remake 模型保持原视频运镜、运动轨迹与原声重绘整段。
- **`#155` (`F155`) 7 维度智能模型自动路由引擎**：对标 `OpenMontage`。后台基于模型静态能力标签（清晰度、可控性、支持音频/多参考）+ 近 24 小时真实运行指标（成功率、P95 延迟、单秒积分成本）加权打分，前端提供「极速省钱 / 平衡推荐 / 电影旗舰」三档策略一键帮用户选模。

---

### 4. P3 长期护城河（4 项 — 电影级前沿 VFX 微应用）

全部沉淀为社区/官方可插拔的 ComfyUI 微应用插件包（基于 `Freefield` 源码已验证可行）：
- **`#164` (`F164`) 视频风格化转绘与创意变身特效库（Mixed Media / Morph / 24+ LoRA）**：内置 16 种风格化首帧重绘 + Canny/Depth 结构跟随，及 Bullet Time、Dolly Zoom、液体变身等 24+ 爆款社媒特效模板。
- **`#170` (`F170`) 参考视频运镜复刻（Camera Copy IC-LoRA）**：基于 LTX-2.5 `Cameraman v2` IC-LoRA 从爆款电影参考片中提取精确相机运动轨迹，一键迁移到用户目标首帧上。
- **`#173` (`F173`) 视频重打光与昼夜转换 VFX（Relight / Day-to-Night）**：提供光源方位球与色温滑块（或 `LTX Day-to-Night` IC-LoRA），一键将相邻镜头的白天/黄昏/霓虹环境光影拉齐消除跳戏。
- **`#193` (`F193`) 跨视角三维重拍（Reshoot / CrossView 机位重投影）**：组合 `MoGe` 深度估计 + `CrossView` / H3，在无需重新抽卡的情况下把现有镜头切换到新三维视角（如低角度仰拍或过肩反打）并自动补全遮挡空洞。
