---
"@vuagent/protocol": minor
---

feat(protocol)!: 退役 UIStreamEvent 词表（TASK-056 退役计划兑现）

events.ts（UIStreamEvent，FROZEN）删除，事件契约全链路收敛至
HarnessStreamEvent（stream-schema.ts 单一事实来源）。退役条件 1 兑现：
@vuagent/ui runtime 已迁移至本词表。

- lifecycle.ts：MessageBlock 新增 `thought` 独立块成员（思考链承载，
  与 text/component 并列，块序语义统一）
- stream.ts：头注释更新退役事实；守卫函数不变（isToolCallEvent/isUsageEvent）
- 迁移指引：消费 UIStreamEvent 的宿主改用 HarnessStreamEvent——
  text_delta/turn_end/error 同名兼容；component_* 对应 tool_call_*；
  suspended/resumed/aborted/usage 为新增可消费事件

BREAKING CHANGE：`UIStreamEvent` / `isTextDeltaEvent` / `isComponentEvent`
从 @vuagent/protocol 移除（0.x minor 按 breaking 处理，随版本注释迁移）
