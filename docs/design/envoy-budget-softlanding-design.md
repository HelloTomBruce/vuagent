# Envoy 预算软着陆设计（预警 → 挂起等加预算 → 续跑）

> 状态：**立项**（TASK-168~174，2026-12-28）
> 前置：envoy-design.md（P0）；envoy-orchestration-p1-design.md（P1 编排与观测面）；envoy-event-queue-design.md（auto-turn 通知链）
> 核心：把预算耗尽从「流中熔断 → 终态失败 → 结论丢失」改造为「80% 软预警 → budget_request 挂起等派发方加预算 → 同进程同会话续跑」，已完成执行零浪费。

---

## 0. 拍板记录（2026-12-28）

1. **加预算载体**：`answer_mission` 新增**显式 `budget` 增量参数**（不用 note 文本约定解析）；
2. **等待期计时**：挂起等预算裁决期间**暂停轮次 watchdog（timeoutMs）**，恢复后顺延剩余时间——与 `pause_mission` 冻结预算计时同语义；批准预算不自动顺延 wall-clock（增量走 `timeoutMs` 字段显式给）；
3. **实施节奏**：一次性全做（预警 + 询问机制 + 文案 + 测试 + 文档）。

## 1. 背景与问题

主 agent 使用特使的两个高频痛点（2026-12-28 用户实测反馈）：

1. **预算耗尽频发且全损**：`budget` 参数描述只说「保守默认」（实际 `maxSteps:30 / timeoutMs:30min / maxCostUsd:$2`，mission-tools.ts `BUDGET_DEFAULTS`），主 agent 无从预判；耗尽即终态 `budget_exhausted`，resumeOf 在文案里只挂在「429/限流」上——主 agent 不知道预算耗尽可续跑，更没有「原地加预算」的路。
2. **结论拿不到、去查 sqlite**：硬熔断（finishReason=truncated）时模型没机会走 finish_task，报告 summary 缺省（EnvoyReportSchema 允许 truncated 缺省）→ 通知行「预算耗尽…（无摘要）」→ `get_mission_report` 也只有空摘要 + metrics → 主 agent 只好去 missions.db 翻特使子会话 turns。

### 1.1 现状预算执行点盘点

| 维度 | 执行点 | 现状行为 | 问题 |
|---|---|---|---|
| `maxSteps` | agent-loop `while (currentStep < maxStepsLimit)` | 干净步边界退出 → truncated | 无预警；退出即终态 |
| `maxRunTokens` | agent-loop 流中累计（:1221） | **流中熔断**（watchdog abort）话说一半就断 | 无预警；截断处非步边界 |
| `timeoutMs` | agent-loop watchdog setTimeout（:953-957） | 到点 abort | 无预警；escalation 等待期间照跑 |
| `maxCostUsd` | **无运行时硬闸**——executor 仅事后从 cost_records 汇总进 report | 不生效（config-inherit.ts:36 声称「envelope 硬闸唯一」与实现不符） | 缺口：本设计顺带接上（软预警 + 硬线） |

### 1.2 现有可复用机制

- **escalation 管道**：ActionHub `waitForAction` → `onEscalate` 钩子（SuspendedActionInfo）→ channel-stdio 向 stdout 写 NDJSON 行 → supervisor 标记 escalation pending → `answer_mission` 写裁决行 → 子进程 resolveAction。挂起等待无超时（缺省），`policy.escalation.timeoutMs` 可设上限。
- **auto-turn 通知链**：MissionMailHub.append（escalation/settled/paused）→ session 级事件队列 → 空闲 maybeAutoTurn → `[系统：特使事件通知]` prose 注入父会话上下文。
- **checkpoint 续跑**：resumeOf 复用子会话最新 checkpoint（TASK-101），与本设计的「同进程续跑」互补（后者用于进程已死的场景）。
- **pause_mission**：SIGSTOP 进程级冻结 + 预算计时暂停——watchdog 暂停语义的先例。

## 2. 目标行为（前后对比）

| 场景 | 现状 | 目标 |
|---|---|---|
| 特使预算用到 80% | 无感知，继续跑到熔断 | 步边界注入系统提醒「预算将尽，立即收尾」+ 发 `budget_request` 询问挂起等裁决 |
| 主 agent 收到预算询问 | （不存在） | auto-turn 通知：「特使 X 有询问待裁决：预算将尽（已用 24/30 步、$1.6/$2、tokens 120k/150k）——approve 携带增量 budget 续跑，或 deny 让它立即收尾总结」 |
| 主 agent 批准 | （不存在） | `answer_mission { decision:"approve", budget:{ maxSteps:20, maxCostUsd:1 } }` → 特使**同进程同会话**继续，之前执行零浪费 |
| 主 agent 拒绝 | （不存在） | `answer_mission { decision:"deny", note:"用现有发现收尾" }` → 注入软着陆提醒 → 优雅 finish_task → 落 `completed` + 完整 summary |
| 预警被无视 / 询问管道断 | 硬截断 | 仍硬截断（`budget_exhausted` 保留为兜底终态，罕见路径） |
| 派发侧无人值守 | — | envelope 增设 `budget.escalationTimeoutMs`（可选，缺省无限等）：超时按 deny 软着陆 |

## 3. 三层防线

```
预算 0% ──── 80% 软预警 ──── 100% 硬线
              │
              ├─ 注入系统提醒（步边界，下一步上下文携带）：
              │   「预算将尽（已用 X/Y）：停止扩展性工作，立即 finish_task
              │    写全已有发现与产物路径」
              │
              └─ budgetGate 询问钩子 → budget_request 挂起等裁决
                   ├─ approve + budget patch → 同进程续跑（watchdog 顺延）
                   ├─ deny → 软着陆收尾（completed + summary）
                   └─ 超时（显式配置时）→ 按 deny 软着陆
```

- **第一层软预警的价值独立成立**：即使部署方禁用询问（§6.1 开关），预警提醒也让 truncated 前 summary 有内容——直接消解「查 sqlite」痛点的大半。
- **硬线兜底语义不变**：`budget_exhausted` 终态保留，报告契约不变（truncated 时 summary 可缺省）。

> **实现注记（2026-12-28 落地口径）**：v1 预警与询问合并为单事件——越 80% 线即挂起询问
> （无独立「仅提醒不询问」形态与开关）；approve 路径静默 patch（模型不感知），deny 注入
> 软着陆提醒。§4 的 `onSoftWarning` 可选钩子未实现（loop 内注入文案，gate 为纯决策面）；
> §2/§6 的 `budget.escalationTimeoutMs` 延后（envelope budget 段严格拒绝未知键，扩展需
> 契约评审）。
>
> **运维前提与无人值守兜底（2026-12-28 二轮评审后接线）**：预算询问缺省无超时
> （要求派发方在环）；`budget.escalationTimeoutMs`（dispatch BUDGET_PARAM 同键透传，
> 0 = 无超时）显式设置时经 **policy 通道**生效（编进 PolicyActionHub 的 escalation
> 上限——`effectiveEscalationTimeoutMs(policy)` 覆盖调用方 metadata，是唯一真实生效
> 通道），超时按 deny 软着陆。drain 死线已修复：waitForDrain 超时但轮次仍 running
> （挂起等裁决）时续等而非误判 failed 杀进程。等待答复期间的 abort 响应：gate 挂起点
> 不消费 abort 信号（cancel 链路靠 SIGKILL 兜底）——接线为后续增量。

## 4. budgetGate 接口契约（agent-loop 侧）

`packages/server/src/core/agent-loop.ts` 新增可选接口（**不传 = 普通会话，行为零变化**）：

```ts
/** 预算用量快照（预警/询问 payload 数据源） */
export interface BudgetUsageSnapshot {
  steps: { used: number; limit: number };
  runTokens?: { used: number; limit: number }; // limit 0/undefined = 不限
  costUsd?: { used: number; limit: number };   // 仅部署方配置了计价表时有效
  wallMs: { used: number; limit?: number };    // timeoutMs
}

export interface BudgetGateDecision {
  decision: "approve" | "deny";
  /** approve 时携带的预算增量（与 answer_mission budget 参数同构；绝对值上限） */
  budgetPatch?: Partial<Pick<MissionBudget, "maxSteps" | "maxRunTokens" | "timeoutMs" | "maxCostUsd">>;
}

export interface BudgetGate {
  /** 任一维度越过预警线（缺省 80%）时在步边界调用一次（幂等去重：每次触发只问一次） */
  onRequestBudgetTopUp(usage: BudgetUsageSnapshot): Promise<BudgetGateDecision>;
  /** 软预警文案注入（步边界系统提醒）；询问被批准后不再注入 */
  onSoftWarning?(usage: BudgetUsageSnapshot): void;
}
```

接线约定：

- `TurnRunOptions` 增加 `budgetGate?: BudgetGate`；**只有 envoy executor 传入**，普通会话/eval 路径不传、零行为变化（测试钉死）。
- 检查时机统一为**步边界**（每次 `currentStep++` 后、下一模型调用前）：流中熔断不可挂起（不能悬停半截流式响应），因此 `maxRunTokens` 的预警线提前介入——80% 阈值在步边界检查 `runTokensUsed`。
- **watchdog 协调**：进入 `onRequestBudgetTopUp` await 前清掉 `watchdogTimer`（记录剩余 ms），返回后重启剩余计时；`budgetPatch.timeoutMs` 生效时按 patch 后的 limit 重算剩余。派发方长时间不答复也不被 watchdog 杀（拍板 2）。
- **maxCostUsd 硬闸补接**：步边界用 cost_records 累计（envoy 已有汇总逻辑下沉为 loop 可注入的 costProvider）对照 `budget.maxCostUsd`，越过预警/硬线与 steps/tokens 同链路处理。

## 5. budget_request 协议（envoy 侧）

- **伪工具询问**：executor 把 budgetGate 实现为一等询问——经 ActionHub `waitForAction(actionId, { toolName: "budget_request", args: usage })` 挂起（与工具审批同一挂起生命周期/审计面），`onEscalate` 照常产出 SuspendedActionInfo → channel-stdio NDJSON → supervisor。
- **supervisor 视角**：budget_request 就是一条普通 escalation（`tool: "budget_request"`），复用 pendingAnswers / suspended / auto-turn 全链路，**不改状态机**；mission `status` 保持 `running`（与工具审批挂起一致）。
- **裁决回写**：`answer_mission` 的 `decision + budget` 增量经裁决行（ActionResponse.note 通道扩展或专用字段，实施时定）回传子进程。
- **询问 payload**（usage 快照）即通知行数据源：
  `已用 24/30 步、$1.6/$2、tokens 120k/150k、wall 18m/30m`。
- **去重与上限**：每个预算维度每次触发只问一次（gate 内幂等）；整个 turn 至多 N 次询问（N = 预算维度数，防止主 agent 反复小额加钱造成询问轰炸——patch 后按新 limit 重算 80% 线，不会立即再触发同一维度）。

## 6. answer_mission budget 参数（server 侧）

```ts
budget?: Type.Optional(Type.Object({
  maxSteps: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000 })),
  maxRunTokens: Type.Optional(Type.Integer({ minimum: 1000 })),
  timeoutMs: Type.Optional(Type.Integer({ minimum: 10_000, maximum: 86_400_000 })),
  maxCostUsd: Type.Optional(Type.Number({ exclusiveMinimum: 0 })),
}));
```

- **增量语义**：字段给出的是**patch 后的新绝对上限**（非 "+N" 相对量），校验/钳制与 dispatch 的 BUDGET_PARAM 同规则；仅 `budget_request` 挂起期间允许携带（对非 budget 询问携带 → 400 拒绝，防误用）。
- **审计**：budget patch 双路落账——①supervisor escalation.budgetPatch（内存，实时统筹面）；②PolicyActionHub policyDecisions.budgetPatch（TASK-177，随 EnvoyReport 落盘 missions.db）——「谁在何时给特使加了多少预算」可回放。
- **console 审批卡**：budget_request 的询问卡沿用现有挂起卡展示（询问卡纯展示），人工代批走既有 console 操作面（不扩 UI，本设计范围内文案够用）。

## 7. 软着陆收尾（deny / 超时路径）

裁决 `deny`（或显式超时）时，loop 注入最后一条系统提醒后**给模型一个收尾步**（不再发起新的工具调用步）：

> 「预算追加被拒：立即 finish_task——summary 写全已有发现、结论与产物路径，deliverables 列出全部产物文件」

收尾步产出走正常 finish_task 契约 → status `completed`、finishReason `explicit`、summary/deliverables 完整——「预算不够了」不再是「结论丢了」。

若收尾步本身超时/异常（罕见），回退现状行为（truncated → `budget_exhausted`）。

## 8. 通知文案（mission-notify.ts）

| 事件 | 文案（模型侧行） |
|---|---|
| budget_request 询问 | `- 特使 {missionId} 有询问待裁决：预算将尽（已用 {usage}）——用 answer_mission approve 并携带 budget 增量继续执行，或 deny 让它立即收尾总结` |
| approve 后续跑 | settled 行不适用（未终态）；无额外行（下一步进展自然可见） |
| 软着陆完成 | `- 特使 {missionId} 已完成：{summary}`（现有 settled 行，status 已是 completed） |
| budget_exhausted 兜底 | `- 特使 {missionId} 预算耗尽（任务未完成）：{summary 或（无摘要）}——可用 resumeOf 断点续跑（已完成工作不重做），或 get_mission_report 查看已有产物`（settledHintLine 增加 budget_exhausted 分支） |

`missionNotificationPrompt` 头部不变；`settledHintLine` 的 429/限流分支保留。

## 9. 工具描述文案（mission-tools.ts，与机制同批落地）

1. `dispatch_mission`：预算默认值显式化（30 步/30 分钟/$2，maxRunTokens 未传走设置链）；软着陆机制一句话；resumeOf 触发面扩为「429/限流/**预算耗尽/超时**」（checkpoint 断点续跑）。
2. `PROMPT_PARAM`：加「要求特使结论自包含：中间发现持续落盘，finish_task 的 summary 写全结论与产物路径」。
3. `BUDGET_PARAM`：默认值 + 「预算将尽时特使会询问追加（approve 续跑 / deny 优雅收尾）；硬线兜底才截断」。
4. `get_mission_report`：补「预算耗尽的特使摘要可能为空——优先 resumeOf 续跑补交总结，不要手工查数据库」。
5. `check_missions` hint：完成分支补「摘要不够用时 get_mission_report 拿完整结论与产物路径」。

## 10. 改动文件清单

| 文件 | 改动 |
|---|---|
| `packages/server/src/core/agent-loop.ts` | budgetGate 接口 + 步边界检查 + watchdog 暂停/顺延 + maxCostUsd 硬闸（costProvider 注入） |
| `packages/server/src/core/types.ts` | AgentTurnRequest.budgetGate/budgetCostUsd/costProvider + Budget* 接口 |
| `packages/envoy/src/executor.ts` | budgetGate 实现（ActionHub 询问 + patch 消费 + 软着陆注入）+ costProvider |
| `packages/server/src/core/mission-supervisor.ts` | 裁决行透传 budget patch；watchdog 无改动（暂停在 loop 侧） |
| `packages/server/src/core/mission-notify.ts` | §8 文案（settledHintLine budget 分支 + escalation 行增强） |
| `packages/server/src/tools/system/mission-tools.ts` | answer_mission budget 参数 + §9 五处文案 |
| 测试 | server：agent-loop gate 零影响/预警/询问/watchdog 顺延；envoy：approve patch 续跑 / deny 软着陆 / 审计；notify 文案快照；answer_mission 校验 |

## 11. 测试计划

- **零影响钉子**：不传 budgetGate 的普通会话路径快照不变（既有 agent-loop 测试全绿即证）。
- **预警**：steps/tokens/cost 各维度 80% 触发一次提醒，patch 后不重复触发。
- **询问全路径**：approve+patch（计数器生效、watchdog 顺延）/ deny（软着陆 completed+summary）/ 超时（escalationTimeoutMs → 按 deny）。
- **watchdog**：已补 fake-timer 用例（挂起 2h 狂飙不开火→按剩余顺延；approve timeoutMs patch 全新窗口；默认 10min 窗口兼负对照）。
- **escalationTimeoutMs**：已补端到端（无人答复 200ms 超时 → deny 软着陆 completed+摘要，escalate:timeout 审计可达）。
- **maxCostUsd**：无计价表时 cost 维度静默跳过（不误报）。
- **审计**：budget patch 落决策记录；resumeOf 与本机制并存不冲突（进程死后仍走 resumeOf）。

## 12. 不做的事（边界）

- **不改**普通（非 envoy）会话的预算行为——无 budgetGate 即现状。
- **不做**流中挂起：maxRunTokens 硬线仍在流中熔断（预警线提前到步边界已覆盖绝大多数场景）。
- **不做** console UI 扩展：询问卡/操作面沿用现状，budget patch 值在审计记录可查。
- **不动** resumeOf / pause_mission / maxConcurrentMissions 语义。
- 层次归位（orchestration-p1 §0.1 server→envoy→server 回环）不在本设计范围；budgetGate 接口由 server 定义、envoy 实现，依赖方向与现状一致，不加深回环。
