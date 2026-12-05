---
"@vuagent/server": minor
"@vuagent/protocol": minor
"@vuagent/ui": minor
---

feat(server,protocol,ui): mid-turn resume 转正——checkpoint 续跑 + 声明式副作用豁免 + 归因面（TASK-101）

`VUAGENT_EXPERIMENT_RESUME` 门控移除，续跑成为一等请求能力（诚实语义不变：
续跑永远是叠加选项，缺省路径行为逐字节不变）。

- server：`/api/chat` 接受 `resumeFromCheckpointId` / `resumeSideEffectFreeTools`
  （程序化字段同步保留）；快照命中 → 快照重建续跑 + ops `TURN_RESUMED` +
  turn_start `resumed` 归因字段 + 诚实续跑注释注入上下文；快照缺失回落常规口径
- 副作用豁免（重放策略声明化）：豁免清单内工具在续跑中被重发且 (name, args)
  与快照一致时，回放快照原值、不重发执行器（`toolReplayKey` 规范化键构建与
  查询两端共用）；缺省空 = 全部真实重发（保守默认）
- protocol：turn_start 事件新增可选 `resumed` / `resumedCheckpointId`（向后兼容）
- ui：runtime 新增 `resumedFromCheckpointId` 续跑归因数据面（宿主徽标数据源）；
  `SendMessageOptions` 新增 `resumeFromCheckpointId` / `resumeSideEffectFreeTools`
  透传（官方 runtime 可直接发起续跑，此前仅 HTTP 裸调可用）
- eval：Scenario 契约新增 `resume` 字段（priming 轮 → checkpoint 续跑两阶段
  编排 + 内建确定性归因断言）；种子套件 `evals/suites/resume.yaml`；
  runner 支持 `customTools` 透传
