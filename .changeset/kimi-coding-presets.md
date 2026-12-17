---
"@vuagent/protocol": patch
"@vuagent/server": patch
---

补全主流供应商的编程订阅、区域双站与 Anthropic 兼容端点预设：

- **Kimi / Moonshot**：新增编程订阅 `kimi-coding`（`https://api.kimi.com/coding/v1`，`KIMI_API_KEY`）及 Anthropic 变体 `kimi-coding-anthropic`，并补开放平台 `moonshot-anthropic`。
- **智谱 GLM / Z.ai**：新增 GLM Coding Plan（`zhipu-coding` / `zhipu-coding-anthropic`）与国际站 Z.ai（`zai` / `zai-coding` / `zai-coding-anthropic`）。
- **通义千问 / 百炼**：新增 Coding Plan（`qwen-coding` / `qwen-coding-anthropic`，`coding.dashscope.aliyuncs.com`）与 Token Plan 国内/国际网关（`qwen-token-plan` / `qwen-token-plan-intl`）。
- **MiniMax**：新增国内站 OpenAI 协议 `minimax-openai`、国际站 `minimax-global`（Anthropic）与 `minimax-global-openai`。
- **豆包 / 火山方舟**：新增 Coding Plan `doubao-coding` 与 `doubao-coding-anthropic`（`ark-code-latest`）。
- **DeepSeek**：新增 `deepseek-anthropic`（`https://api.deepseek.com/anthropic`）。

同时修复同域双协议（如 `api.kimi.com`、`open.bigmodel.cn`）在拉取模型列表与能力验证时的鉴权头判定：优先按供应商协议选择 `x-api-key` 或 `Authorization: Bearer`，避免同主机下 OpenAI 网关误发 Anthropic 头。

预设表新增 `category` 分组字段并按「国内厂商 → 国际厂商 → 聚合与编程订阅网关 → 本地部署 → 自定义」重排，同厂商家族变体相邻；Console 供应商下拉启用 `VaSelect` 分组标题与「预填模型 · 协议」辅助描述，并在表单下方展示预设 `note` 提醒。
