---
"@vuagent/ui": minor
---

feat(ui)!: useAgentChat 迁移 HarnessStreamEvent 词表 + thought 思考链 + 挂起面

事件词表从已退役的 UIStreamEvent 切换至 server SSE 直发的 HarnessStreamEvent
（TASK-056 退役计划条件 1）——此前 runtime 消费的 component_* 事件 server 已不
再直发，本迁移让 runtime 与真实管线重新对齐，宿主接入零转换。

- runtime：消费 18 事件词表。tool_call_start/args_delta/executing/result 驱动
  组件块四态生命周期；tool_call_result 携带 UiComponentRenderResult（rendered）
  时组件名替换为 render 结果、props 落 result（对齐 console reducer 口径）
- thought 思考链：thought_delta → 独立 thought 块（MessageBlock 新成员），
  专属 rAF 合帧缓冲，与正文交错到达各归各位（VaAssistantTurn 既有 thought
  props 直连数据通路）
- 挂起面 suspensions：suspended/resumed 事件收敛为响应式列表（pending/
  submitted/approved/denied/cancelled/timeout），审批/表单卡宿主渲染数据源；
  submitAction 终态信封乐观推进（resumed 随后确认）；新增 `kind` 归类字段
  （approval/form/collab，按 agent registry 交互声明归一）——宿主渲染分轨
  不再各自按 toolName 猜（L3 协作挂起此前会被误渲染成审批卡）；
  error/aborted/流异常收尾路径复位当前助手消息引用（跨轮 delta 不再串写到
  上一轮终结消息）
- aborted 归因落值（abortedReason）/ usage 计量（lastUsage + onUsage 回调）
- SendMessageOptions 新增 permission 透传；formFieldErrors（422 就地回显
  store）升为包公开导出（宿主直读渲染）
- MessageBlock 新增 thought 块成员（同步 protocol lifecycle.ts 契约）

BREAKING CHANGE：`UIStreamEvent` 类型移除（改用 `HarnessStreamEvent`）；
handleStreamEvent/playMockEvents 入参随之切换。mock 序列的 turn_end 需补
stepCount/durationMs 必填字段
