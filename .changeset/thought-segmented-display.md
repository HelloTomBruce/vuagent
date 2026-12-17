---
"@vuagent/stream-domain": minor
"@vuagent/ui": minor
"@vuagent/console-app": patch
"@vuagent/workbench-ui": patch
---

思考过程按工具边界分段交错展示：思考₁ → 工具₁ → 思考₂ 按真实时序穿插，不再全部堆在轮次开头。首段仍由顶部思考框承载，后续分段以可折叠内联框渲染（流式活跃段自动展开，完成默认收起）；块模型新增 per-message streaming 字段（多轮宿主按轮携带，runtime 未携带时回落全局契约）；宿主过程折叠口径经 hideInlineThoughtBlocks 统一——「已完成」摘要条收起时思考分段与工具卡一并隐藏。已知取舍：服务端持久化 thought 为平铺字符串，刷新后恢复顶部平铺样式（段落边界持久化留作后续增强）。
