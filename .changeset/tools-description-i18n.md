---
"@vuagent/server": minor
---

工具描述展示层 i18n（设置弹窗 → Tools tab 缺口补齐）：

- `/api/tools` 按 `Accept-Language` 返回工具描述：命中 en 且目录已迁移时返回英文，否则原文（zh 原文同时是模型词汇表单一事实来源，**模型侧零变化**）。未迁移工具（MCP/自定义等外部描述）两态都回原文。
- 内置 32 个第一方工具描述全量双语化：zh 镜像入 `s.tools.<name>.description` 目录（与定义处逐字一致，漂移由新增守卫测试 `tool-descriptions.test.ts` 钉住）+ EN 译文入 en-US 目录。
- 配套：`@vuagent/stream-domain` client 的 `httpGet`/`httpSend` 默认挂载 `Accept-Language` 头（此前仅 config 拉取显式传——listTools 等未传导致 EN 界面下工具描述恒中文；未装配 Provider 时为空头零行为变化。stream-domain 为 private 包不随发）。
- 已知边界：MCP 外部工具描述与用户数据（会话标题等）不随界面语言；EN 覆盖面 = 32 个第一方工具。
