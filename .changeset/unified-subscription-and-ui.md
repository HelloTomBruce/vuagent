---
"@vuagent/ui": minor
---

**统一订阅架构 + 观测面与样式**（私有包 @vuagent/stream-domain / @vuagent/console-app
不参与 changesets 版本管理，版本随 workspace 依赖自动跟随，改动随本批次入库）

- stream-domain：聊天 = 会话实时视图（打开即挂持久 GET 流，POST 仅发起）；stop 不再杀死订阅（区分 detach/stop）；turn_start 按 turnId 重放去重；卸载 onScopeDispose 兜底；`isRunning`/`envoyAlive` 双真值；
- console：特使页签实时详情（事件流触发器，监听 `turn_end`/终态报告行——`turn_finish` 是 ops 遥测平面名字）、EnvoyReplayDialog 完整执行回放弹窗、侧栏「特使活跃」徽标、无选中自动选中第一个；
- ui：流式指示器/思考框/中止徽标紧凑化样式；`sessionTree.envoyAlive` 文案（特使活跃）。
