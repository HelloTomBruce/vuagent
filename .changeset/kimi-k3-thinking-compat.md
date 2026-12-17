---
"@vuagent/protocol": patch
"@vuagent/server": patch
---

对齐 Kimi K3 官方 API 契约，修复思考过程卡空白与请求参数冲突：
- `openai-driver` 对 Kimi K3 / 思考模型清洗固定参数（剔除冲突的 `temperature: 0.2`、`top_p`、惩罚项与 K3 不支持的 `thinking` 字段），`reasoning_effort` 将 OpenAI 风格的 `minimal`/`medium` 映射为 K3 支持的 `low`/`high`；
- 内联 `<think>...</think>` 解析升级为跨 chunk 缓冲状态机，标签被流式拆分时不再泄漏到正文或丢失思考内容，并兼容 `reasoning_details` / `thinking` 字段；
- `agent-loop` 在多轮工具调用的 assistant 历史消息中保留 `reasoning_content`（满足 K3 保留式思考要求）；
- `moonshot` / `moonshot-global` 预设默认模型更新为 `kimi-k3`（上下文窗口 1M）。
