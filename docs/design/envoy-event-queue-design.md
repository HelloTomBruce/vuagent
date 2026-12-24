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
