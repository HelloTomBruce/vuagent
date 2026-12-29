---
"@vuagent/console": minor
"@vuagent/ui": minor
---

审批收件箱条目标明归属「工作区-会话」（跨会话面板消歧义）：

- **@vuagent/ui**：`Decision` 增可选 `source` 字段——VaDecisionInbox 将来源渲染为**独占一行、与标题/详情左对齐**的中性软 chip（折叠态内联在单行标题后），`fit-content` 贴内容 + 超宽省略；缺省不渲染，纯增可选字段，既有宿主零影响。
- **@vuagent/console**：审批收件箱（跨会话轮询 `/api/action/suspended`）为每条挂起标注来源——server 数据本就携带 `sessionId`（`SuspendedActionInfo`），此前 UI 丢弃未用，用户误以为所有条目都属于当前会话。`mapSuspendedToDecisions` 增 `sessionTitleOf` 解析器参数，Console 组装「工作区名-会话名」（会话无归属工作区时退会话名，会话已删回退 id 前 8 位），L1 决策与 L2/L3 指引条目统一携带。

