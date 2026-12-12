# Studio 不变量

每组符号命题先检查前提可满足（`sat`），再寻找违反结论的输入（预期 `unsat`）。[有限复验](../../verification/invariants/studio-replay.mjs)调用当前检出的 TypeScript 函数，把返回值与同一 SMT 文件中的函数代入具体输入逐项比较。Z3 必须把每组等式化简为 `true`。失败信息包含模型名、输入和含实际返回值的等式。符号结论适用于模型的整个输入域，TypeScript 的对应关系只在下列样本中核对。

| 模型与符号结论 | TypeScript 复验范围 |
| --- | --- |
| [资产批量选择](asset-selection.smt2)要求上限为正、两组键各自唯一、当前选择未超限。切换会选满剩余可见名额，已满时清空可见选择。 | [选择函数](../../apps/web/studio/library-selection.ts)使用产品上限 200。47 个组合覆盖隐藏 0、1、199、200 项，核对容量、勾选状态及两次切换后的数量，还检查隐藏项和键的唯一性。[键顺序和 API 上限测试](../advanced/studio-library-selection.test.ts) |
| [聊天修订](chat-revisions.smt2)对单个会话从空状态归纳。每一步保留最大正 `int4` 修订，同修订时删除优先。 | [chatFreshness](../../apps/web/canvas-editor/chat/freshness.ts)接收更新或删除。修订取 1、2 和 2147483647，每个三事件序列都从新实例开始，共 216 条，逐步比较是否接受。多会话、列表合并和排序另有[专门测试](../advanced/chat-freshness.test.ts)。 |
| [画布首屏](first-canvas-view.smt2)针对无保存镜头的超大画布。可用区域至少为 80 × 80，候选节点缩放后至少为 72 × 45。若边界框左上角附近有节点则取该节点作可见性见证，否则以首个显示节点为锚。模型在实数坐标上保证交叠至少为 40 × 32。 | [firstCanvasView](../../apps/web/canvas-editor/selection.ts)在 5 个视口和 78 个布局、尺寸组合中返回实际镜头。将各文本节点投影到屏幕，核对交叠和两个分支的锚点，含 760 和 761 像素两侧，以及交叠恰好达标、横向或纵向差 1 像素的样本。范围限于合成矩形和函数返回值。[其他布局测试](../advanced/canvas-selection.test.ts) |
| [剧本草稿与目录重命名](script-draft-recovery.smt2)对正文只比较相等性，修订单调且在正 `int4` 范围内。未解决的恢复冲突经过编辑、关闭、再开，保留本地草稿、备份中的保存正文和基线。重命名拿到远端正文后按下文规则处理。 | [草稿函数](../../apps/web/canvas-editor/script-drafts.ts)对 228 个打开输入核对会话、存储动作和下一份备份，另有 405 个重命名输入。每个输入再用 3 种正文调用编辑状态、生成备份和重开函数，核对正文、保存正文、基线、已见修订和状态。错误文案、时间戳和存储 I/O 在这个模型之外。[存储与恢复测试](../advanced/script-canvas-fusion.test.ts) |
| [按量积分](token-cost.smt2)假设数量非负，价格已解析为非负整数部分及六位以内的小数。以万亿分之一积分为单位，费用精确，合并与分开计量等价，正用量和正单价产生正费用。 | [tokenCost](../../packages/platform/src/credit-amount.ts)直接解析价格字符串。180 组合法价格及用量对各比较两笔和合计的费用，含前导零、尾随零、六位小数、大于安全整数的值。另查 4 个非法输入抛出 `RangeError`。余额和数据库存储另有[积分测试](../advanced/original-credits.test.ts)。 |

## 目录重命名

模型从[重命名处理函数](../../apps/web/canvas-editor/ScriptWorkspace.tsx)已取得远端正文、调用 `reconcileRenamedOpenScriptSession` 时开始。每个 `saved`、`dirty`、`saving`、`error` 和 `conflict` 输入状态都核对了三种草稿、三种保存正文、三种远端正文和三组修订，共 405 个输入。部分组合仅用于检验函数契约。

- 本地干净且无冲突，或远端等于本地草稿时，采用远端正文和修订，状态为 `saved`。
- 有草稿、没有既有冲突且远端仍等于保存正文时，保留草稿和输入状态，基线提升到重命名修订。这里包括 `saving` 和 `error`。
- 其余有分歧的情况保留草稿和旧基线，记录最新远端正文和修订，进入 `conflict`。再关闭和打开会保留这份远端正文供比较。

目录子项的纯路径单步修订直接更新元数据。需要重新读取正文时，界面可能先把有修改的子项标为 `conflict`，再把当时的状态传给上述函数。此时远端等于原保存正文也可能保留冲突。该模型不覆盖目录树刷新、这两个调用方分支的选择、请求失败、在途保存回调与读取交错，或跨标签页存储。

## 串行复验

在仓库根目录运行。第一条处理全部符号命题，包含[画布保存模型](../../verification/invariants/canvas-saves.md)、钱包、积分、媒体和网格。第二条在一个 TypeScript 进程中复验表内五项，再用 Z3 化简具体等式。可在 `--replay` 后传入表中任一 SMT 文件的不带扩展名的文件名，例如 `script-draft-recovery`。

```sh
~/.local/bin/fumiao-test uv run --no-project --isolated --with z3-solver==4.13.4.0 sh tests/proofs/check.sh
~/.local/bin/fumiao-test uv run --no-project --isolated --with z3-solver==4.13.4.0 sh tests/proofs/check.sh --replay
```

复验默认使用工作区已安装的 `node_modules/.bin/tsx`。在没有安装依赖的 worktree，可将 `FUMIAO_TSX` 指向已有的 `tsx` 可执行文件。[路径配置](../../verification/invariants/studio-tsconfig.json)让被测产品模块及其工作区依赖均来自当前检出。Z3 已缓存时可在 `uv run` 后加 `--offline`。

## 具体反例

- 资产选择的 47 组对照只覆盖固定键集合的一次同步切换。UX 在 `e4cc0a12` 的实际收藏操作上报告了两个时序反例。选中 A 后延迟取消收藏，在等待期间选择 B 或全选，然后让请求返回 503，A 的选区丢失。另一条路径是延迟取消收藏、撤销、打开画布，导航开始后撤销写回被跳过。两条路径涉及在途键的身份、跨视图 200 个名额及操作顺序，均列在[待验证清单](../../verification/invariants/scope.json)中。
- 两个文本节点位于 `(0, 10000)` 和 `(10000, 0)`。旧算法始终对准边界框左上角，1440 × 900 和 390 × 844 的首屏都为空。
- 1 个隐藏素材已经入选，200 个可见素材中最多再选 199 个。旧规则要求 200 个可见素材全选才允许清除，第二次点击会原地不动。
- 保存中的剧本以修订 1 的 `base` 为基线，本地为 `local`，重命名后修订 3 的远端为 `collaborator`。此时草稿仍基于修订 1。剧本模型最后的 `sat` 显式验证这个反例，否定“重命名总能提升草稿基线”。每个模型的预期求解结果列在[检查清单](../../verification/invariants/scope.json)。
