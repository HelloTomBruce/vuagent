---
"@vuagent/protocol": patch
"@vuagent/ui": patch
"@vuagent/stream-domain": patch
"@vuagent/console-app": patch
"@vuagent/server": minor
---

模型重试/降级状态实时可见 + 韧性参数可配置：
- `agent-loop` 在模型请求退避重试（`onRetry`）与降级切换备用档案（`onFallback`）时，即时下发带 `noticeKind` 的 `traj` 事件；前端轮尾流式指示器显示具体状态（如「模型请求异常，1.4s 后重试（第 1/2 次）」），正文/思考/工具事件到达或出错时自动清除，避免终端卡渲染后静默等待看似卡死。
- 配置中心「执行」新增 `execution.modelRequestTimeoutMs`（默认 60000，范围 5000–300000）与 `execution.modelMaxRetries`（默认 2，范围 0–5），同时透传至 OpenAI 兼容与 Anthropic 驱动。
