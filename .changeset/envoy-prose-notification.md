---
"@vuagent/protocol": minor
"@vuagent/server": minor
---

**特使事件通知解耦（TASK-166 拍板修订）——协议面收敛 + prose 通信**（BREAKING：`mission_notification` 流事件、`MissionNotificationItem`、`AgentTurnRequest.notifications`、`TurnEntity.notifications`、`TurnStartEvent.source` 字段链全部移除）

- 特使 ↔ 主 agent 唯一通信载体 = auto-turn prompt prose 行（`[系统：特使事件通知]`），settled 行附 429/限流 → `resumeOf` 换模型续跑行动提示；auto-turn 轮不出用户气泡（`[系统：` 前缀数据层跳过）；
- **会话权限档位语义修正**：req 未声明 = 继承会话信任档（旧语义 req 缺省 review 导致会话改档 auto 死键）；双声明仍取更严者，fail-closed 保留；
- **编排工具九件**：`wait_mission` → `check_missions`（事件自动推送），新增 `list_models`（apiKey 脱敏）、`get_mission_report`；`dispatch_mission` 增 `modelProfileId`（缺省继承父会话模型）与 `resumeOf` 续跑引用；
- **监督面强化与拆分**：MissionSupervisor 拆分四模块（events/process/mailbox/persistence，公开 API 不变）；裁决 `action_ack` 送达闭环；escalation 悬挂一次性提醒（防「等人」静默死锁）；事件缓冲有界（控制面永不淘汰）；管道事件统一 pv stamp；
- **缺陷修复**：广播 seq 会话级跨 run 单调（修复心跳全量重放致消息重复）；`/api/sessions` 的 `isRunning`/`envoyAlive` 分维度；done run 内存缓冲回放（429 快速失败轮不再静默丢失）；`role: "envoy"` 工具面白名单起步。
