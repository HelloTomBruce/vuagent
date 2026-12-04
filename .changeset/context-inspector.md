---
"@vuagent/ui": minor
"@vuagent/server": minor
"@vuagent/console": minor
---

上下文审视面（Context Inspector）：回答「当前会话的上下文里到底装了什么」

Console 主区新增第三个视图 tab（对话 · 轨迹 · 上下文），宽幅呈现水位带 + 分区清单 + 主从详情。

新组件 `VaContextView`（Agent-Ops）：

- 水位带复用 `VaContextWindow`（分段格 + 压缩入口），头部补剩余 / 预算占比 / 采样滞后 / 口径漂移提示；
- 四组清单：系统提示（逐块：身份 / 环境 / 权限 / 纪律 / UI 交互 / 技能目录 / 延迟工具 / 参考源 /
  完成协议 / 上下文自管 / 工作区·会话·用户指令，未注入块标「已关闭/未使用」并说明原因）、
  工具定义（已下发 schema 逐个计 token，延迟候选标「仅目录可见」且不计入合计）、
  历史轮次（块口径与模型 `context_status` 同源：形态 / tokens / 预览 / 已归档 / 已压缩）、
  其他（图片占位、归档库存、压缩摘要，均作指路信息不重复计数）；
- 首屏行预算：超过 12 行时折叠成「目录」，一屏看到四组占比，配合「展开全部/折叠全部」；
- 主从详情按需拉正文（系统提示原文 / 工具 schema JSON / 轮次消息原文），支持复制与「在轨迹中定位」；
- 右栏空态直接列「最占空间」前 5 项，回答「谁在吃窗口」；键盘树内漫游（↑↓←→）、`prefers-reduced-motion` 降级。

服务端（只读、无副作用）：

- `GET /api/sessions/:id/context`：从最近 checkpoint 快照重建（取数口径与压缩端点同源），
  返回 capacity/budget/used/remaining、三段 parts、四组清单、`samplingStep`（执行中如实标注滞后）
  与 `systemDrift`（清单按当前配置组装 vs 快照当时注入，显著不一致时上报，不让数字对不上账）；
- `GET /api/sessions/:id/context/items/:itemId`：明细正文按需拉（上限 256KB，超出标截断）；
- `GET /api/sessions/:id/context/system-prompt`：完整系统提示（「复制完整系统提示」的单一取数口，
  与模型收到的字节一致）。

重构（行为不变，逐字节等价由 golden 测试与既有 1087 条服务端用例钉住）：

- `buildSystemPrompt` 拆出 `buildSystemPromptBlocks`：块化是审视面的唯一事实源，
  `buildSystemPrompt` 只做「滤空 + 双换行 join」；
- `LiveContextHandle.listBlocks` 的划分逻辑抽为纯函数 `listTurnBlocks`（`context-blocks.ts`），
  模型 `context_status` 与审视面共用，杜绝两处口径分叉；
- 工具曝光度（finish_task/context.*/只读隐藏 + 延迟加载决策）抽为 `tool-exposure.ts`，
  agent-loop 与审视面同源，避免「视图报的工具 ≠ 实际下发的工具」；
- 上下文策略（终结协议 / 自管模式 / 预算比例及其钳制）抽为 `context-policy.ts`，
  agent-loop 与审视面共用一份——预算条不再靠「手抄同源」；
- 事实组装抽为 `context-material.ts`（`createContextMaterialBuilder`）+ `context-snapshot.ts`：
  按「env / promptView / snapshot」三级取数，明细端点不再为看一个提示词块去读整份历史
  （实测 220–480ms → 70ms），`server.ts` 仅 +49 行（构造器 + 3 个薄路由）。

已知边界（已在设计文档与界面注明）：分段/块均为本地分词估算（主数字优先取服务端上报）；
执行中的清单读到的是最近 checkpoint（滞后经 `samplingStep` 标注）；新会话无快照时给空态，
「下一轮将携带什么」的 dry-run 预览留待后续。
