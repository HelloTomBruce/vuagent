---
"@vuagent/protocol": minor
"@vuagent/ui": patch
---

protocol 新增流消费件类型契约（SSEParseResult / SSEConsumeOptions / SSEConsumeResult / DeltaBuffer*），ui 的 sse 与 useDeltaBuffer 改为从其引用类型（实现仍在 ui 内联，导出面不变）——console 能力下沉 P1 的类型真源归位，消除 ui 已发布类型面对 private 包的悬空引用。
