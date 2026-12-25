# Envoy 事件队列 + 空闲自动触发设计

> 状态：已评审（2026-12-24 对话定稿）
> 前置：envoy-orchestration-p1-design.md（已实施）
> 核心：特使状态变更自动入队 → 主 agent 空闲时 server 自动触发后续轮次处理事件——
> 不依赖模型主动 check_missions，主任务不被阻塞。

---

## 0. 拍板记录

1. **触发时机**：主 agent 轮次结束（isRunning true→false）→ 检查事件队列 → 非空则自动启动后续轮次
2. **防无限循环**：连续 auto-turn 计数器（每 session 上限 3 次），用户主动发消息重置
3. **优先级**：特使事件 auto-turn 优先于 console 用户消息队列 flush（事件通常更紧急——特使在等裁决）

## 1. 事件队列

```ts
// server 内存，session 作用域
interface SessionMissionEvent {
  seq: number;
  missionId: string;
  kind: "escalation" | "settled" | "paused";
  payload: Record<string, unknown>;
  at: number;
}
// Map<sessionId, SessionMissionEvent[]>
```

投递点：supervisor `handleLine`(escalation) + `finalize`(settled) + `pause`(paused)。
消费点：auto-turn 构造 prompt 后 **drain 清空**（事件即消费，防重复触发）。

## 2. 空闲自动触发

```
轮次结束（turnPromise resolve）
  │
  ▼
missionEventQueue.has(sessionId)?
  ├─ false → 正常结束
  └─ true → 连续计数 < 3?
       ├─ false → 强制结束（防循环）
       └─ true → drain 队列 → 格式化 prompt → startOrAttachTurn
              → agent 处理事件（answer/收报告）→ 轮次结束 → 递归检查
```

用户主动发消息 → 重置连续计数（新意图优先于事件处理）。

## 3. prompt 格式

```
[系统：特使事件通知]
以下特使有状态变更需要处理：
- 特使 fix-login（mission-xxx）已完成：修复了登录竞态
- 特使 research（mission-yyy）有询问待裁决：bash_run command="rm -rf /"（用 answer_mission 裁决）
请处理以上事件（答复询问、确认结果），完成后正常收尾。
```

模型看到后自然调用 answer_mission / 确认完成 / 决定后续动作。

## 4. 实施面

- MissionSupervisor 增 `drainEvents(sessionId)` + `hasEvents(sessionId)` + 事件投递
- server.ts：executionHub 轮次结束路径挂 auto-turn 触发（连续计数器 + 防循环）
- 编排工具组描述更新（提示模型事件会自动推送）

---

## 5. TASK-166 执行记录（2026-12-25 拍板修订：通知链已删，通信面最小化）

§2/§3 的 auto-turn 机制保持不变（主 agent 仍需真实轮次处理事件）。**拍板：通知不做面向人的
渲染面——特使 ↔ 主 agent 的唯一通信载体 = auto-turn prompt 的 prose 行**（事件到达 → 队列 →
`core/mission-notify.ts` 格式化 → 模型上下文 + `TurnEntity.prompt` 落库）。

- 结构化通知链（`mission_notification` 协议事件 / `MissionNotificationItem` /
  `TurnEntity.notifications` / `ActiveExecution.notifications` / `source` 字段链）全部删除——
  auto-turn 轮以 `[系统：` prompt 前缀在数据层跳过用户气泡（useSessions 水合 + live 窗口），
  聊天区只呈现主 agent 对事件的 prose 回应；
- 观测面 = 特使页签（轮询 + 详情流触发器 + replay 弹窗）与 agent 的 check_missions 按需快照；
- settled 行携带 429/限流 → `resumeOf` 换 modelProfileId 续跑的行动提示（主 agent 决策，
  内核不自动切换）；
- **裁决送达闭环**（2026-12-25 增补）：子进程消费裁决行后回 `action_ack` 事件，supervisor 记
  `escalation.ackAt`；answer 后超时无 ack → stderr 留痕 + `deliveryUnconfirmed` 标记（不触发
  auto-turn）；escalation 悬挂超阈值 → **一次性**提醒入队（防"等人"静默死锁，受 AUTO_TURN_MAX
  约束，不周期轰炸）。

### 协作边界留痕（架构评审记录，2026-12-25）

- **委托语义**：`answer_mission` 可放宽子任务权限（父对子有主权）——父 agent 一次 dispatch
  决策即代理了人的审批权；审计面 `policyDecisions` 兜底，escalation 在详情页的显眼标记是
  后续增量。
- **部署模型边界**：本子系统按本地单用户/单实例设计（observatory API 按 id 直取无鉴权隔离、
  事件队列 in-memory、auto-turn 成本不跨会话核算）；多租户化为 P3 非目标，不可直接外推。
- **监督面拆分**（2026-12-25）：`MissionSupervisor` facade 拆出 `mission-events`（契约）/
  `mission-process`（spawn/入口）/ `mission-mailbox`（信箱/队列/防循环计数）/
  `mission-persistence`（missions.db 读写）——事件缓冲有界（控制面事件永不淘汰，delta 级
  超限先删）；管道事件统一带 `pv` stamp，版本漂移 stderr 留痕（前向兼容不拒收）。
- **auto-turn 成本护栏**：评审曾建议预算维度，拍板不做（AUTO_TURN_MAX=3 防循环已足够）。
