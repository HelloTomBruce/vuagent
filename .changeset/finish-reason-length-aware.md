---
"@vuagent/server": minor
---

模型输出截断诚实标记（finish_reason=length）：OpenAI 兼容与 Anthropic 双驱动解析并归一完成原因（done chunk 携带 finish: stop/length/tool_calls）。此前「length」（输出被 max_tokens/推理预算耗尽截断）与正常「stop」不可区分——推理模型在长上下文下思考预算大量消耗后只吐出少量正文即被截断，会被静默标记为自然完成（finishReason=natural），任务看似 done 实则中断。

现在 length 截断会：turn 以 finishReason=truncated 诚实落库、正文追加可操作的截断说明（调大 maxTokens / 降低推理档位）、轨迹时间线记录截断告警。正常 stop 行为零变化。
