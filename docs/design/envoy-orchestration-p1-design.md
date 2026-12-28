# Envoy 编排与观测面 P1 设计（console + agent 统筹）

> 状态：**已实施**（TASK-157~162，2026-12-24）
> 前置：envoy-design.md（P0 已实施）；本篇覆盖 P1 的**递归编排**（§9 P2 提前）与**console 观测/操作面**。
> 核心：父会话 agent 派发特使、统筹监控、主动答复询问；人在 console 观测全程并可暂停/取消/删除。
>
> **P1 落地注记：**
> - 七件套编排工具注册进 tool-registry（`dispatch/wait/get/answer/pause/resume/cancel_mission`，requiresApproval=false，`tools:["*"]` 通配为 eval/CI 全自动批准的合法表达）；
> - MissionSupervisor 落 server（spawn 池/事件缓冲/wait 四出口/裁决回写/SIGSTOP 暂停/级联删除/并发硬闸），`ServerOptions.missionSupervisor` 注入位 + `close()` 时 SIGTERM 收割；
> - 观测/操作 API 六条 + **完整回放**（复用会话装配链换 missionsDb 数据源）；
> - console 特使面板：主区第四页签条件出现 + 动态角标 + 主从六态 + 详情五区块（询问卡纯展示无代批）+ showEnvoys 交互设置；
> - 设置中心 `envoy` 命名空间（maxConcurrentMissions，PATCH 即时热更新）；
> - 端到端：server 测试内全链自动化（真实轮次 dispatch(await) → 特使挂起 → 父审批卡 → 裁决 note 透传 → 子终态 → 父显式收尾），真实模型手工验收清单见 tasks/todo.md。

---

## 0. 拍板记录（2026-12-24）

1. **特使默认策略**：`default deny`（只读类工具 requiresApproval=false 天然不进审批门，无需规则）；
   预算补充（2026-12-24）：`budget.maxRunTokens` 未传 = 走设置链 execution.maxRunTokens（0=不限），不再填充 150k 模型侧默认；
2. **子 workspace 缺省继承父会话工作区**；
3. **并发上限进配置中心**：新增 `envoy` 命名空间（`maxConcurrentMissions`，默认 4）；
4. **answer_mission 可放宽子任务权限**（父对子有主权=委托语义），每条答复落审计。

## 0.1 待拍板（2026-12-28 立项）

**编排工具组与入口解析的层次归位（控制流回环消解）**：

- **问题**：当前 `dispatch_mission` 等编排工具与 `MissionSupervisor` 住在 server（kernel）里，
  但它们 spawn 的执行体（envoy runner）位于依赖图**上一层**（cli → envoy → server）。
  运行时控制流因此成环：server ──spawn──▶ cli ──import──▶ envoy ──import──▶ server。
  进程边界在这里一半是崩溃/资源隔离的产品需求，一半是**绕开库循环依赖（server→envoy→server）
  的权宜**——代价是 server 面对一个"逻辑上不该知道、物理上又必须找到"的 CLI 入口，
  入口解析（envoy-design.md §5.3）被迫维护多布局启发式；0.23.0 的 ENTRY_NOT_FOUND
  正是该错位的第一次显性爆雷。
- **不能简单修的部分**：server 不能 peerDep `@vuagent/cli`（packages/eval 只用 server
  不需要 cli，会把安装负担强加给全部库消费者）；也不能直接 import envoy（真循环）。
  已落地的缓解 = Node 模块解析兜底（布局无关）+ 安装树冒烟门禁（smoke-runtime 断言 7）。
- **候选方向**（动公开 API 面，均为 breaking，需单独拍板）：
  1. **编排工具组随 envoy 包上移**：`mission-tools` + supervisor 移入 `packages/envoy`，
     server 回归纯 kernel（不再 spawn 上层）；console/cli 显式注册工具组。
     消除回环，代价是包职责重划 + 注册链路改造。
  2. **维持现状 + 契约加固**：层次不动，把"安装树必须含 @vuagent/cli"写成
     mission-tools 的显式前置校验（启动期探测并降级为"不注册编排工具"而非运行期报错）。
     零 breaking，回环仍在但失败面前移。
  3. **server 内置 envoy 入口**（消灭外部查找）：把最小 envoy 执行器随 server 发布，
     CLI 壳只做参数面——与"能力包下沉"路线冲突，列出仅为完整性。
- **建议**：方向 2 短期做（低风险），方向 1 随"能力包下沉"P2 阶段一并评审。
  拍板前不动任何代码。

## 1. 编排工具组（父会话系统工具，注册进 tool-registry）

| 工具 | 契约 | 说明 |
|---|---|---|
| `dispatch_mission` | `{ prompt, title?, workspace?, budget?, policy?, mcp?, skills?, await? }` → `{ missionId, sessionId }` | **async 语义立即返回**（主路径）；`await:true` = 简化模式，子 escalate 时复用父会话 ActionHub 挂起卡（人兜底）；envelope 由执行器代编译（模型只给意图），workspace 缺省继承，lineage 自动挂 `parentSessionId` |
| `wait_mission` | `{ missionId, timeoutMs? }` → `completed{report}` \| `failed{error}` \| `suspended{actionId, tool, args}` \| `paused` \| `timeout` | **统筹主循环**；suspended 出口 = 特使询问作为工具结果进入父上下文 → 父 agent 思考后答复（"主动答复"的实现机制） |
| `get_missions` | `{ parentSessionId? }` → 列表（状态/标题/耗时） | 父视角的特使台账 |
| `answer_mission` | `{ missionId, actionId, decision, note? }` | note 顺 stdio 管道写进子任务上下文（**答复可携带指导语**）；放宽权限合法但落审计 |
| `pause_mission` / `resume_mission` | `{ missionId }` | SIGSTOP/SIGCONT（POSIX；Windows 禁用），预算看门狗一并冻结 |
| `cancel_mission` | `{ missionId }` | abort 信号 → 优雅收尾 → cancelled（exit 130 链路复用） |

**无删除工具**：mission 记录是审计事实源，删除仅 console 人。

## 2. MissionSupervisor（server 侧，`core/mission-supervisor.ts`）

- **spawn 池**：子进程 = `envoy run`（P0 形态复用）；入口解析（2026-12-28 定案，详见 envoy-design.md §5.3 部署布局矩阵）：显式 entry（env 选项）→ **Node 模块解析 `@vuagent/cli` 包根**（布局无关，零目录形状假设）→ 包根有 src 且 tsx 可解析则 dev 直跑源码，否则 dist 入口 → fail-closed 报错；`spawnFn` 可注入（测试替身）。spec 落临时文件。
- **事件缓冲**：stdout NDJSON 逐行解析 → 事件缓冲 + 等待器队列；suspended 事件 → 未决 escalate 表；**stderr 捕获**。
- **回写**：`answer()` 向子进程 stdin 写 approval-response 行（P0 管道复用）。
- **状态机**：`running ⇄ paused → completed/failed/budget_exhausted/approval_denied/cancelled`；paused 为 supervisor 侧状态（子进程被 OS 冻结不自知），落 missions.db mission 记录（同属 envoy 平面库，非主库）。
- **级联删除**：仅终态；missions.db 内 mission 记录 + sessions + session_turns（前缀）+ session_checkpoints（前缀）全链删除。
- **并发上限**：`envoy.maxConcurrentMissions`（进程级硬闸，超限 dispatch 报错）。
- **数据面纪律**：父不写 server 主库；对 missions.db 仅 supervisor 的 paused 标记与终态级联删除。

## 3. 观测/操作 API（server 路由，跨库只读 missions.db）

```
GET    /api/envoy/missions?parentSessionId=     列表（状态徽标/标题/工作区/耗时/角标计数）
GET    /api/envoy/missions/:id                  详情（envelope 摘要 + report + policyDecisions + turns 摘要）
GET    /api/envoy/missions/:id/replay           完整回放（复用 server 会话装配/回放链路，数据源换 missionsDb——
                                                mission 会话由同款仓储落库，数据一件不少）
POST   /api/envoy/missions/:id/pause|resume|cancel
DELETE /api/envoy/missions/:id                  级联清理（仅终态）
```

刷新策略：tab 激活时 3s 轮询；SSE 转推后置。

## 4. 界面设计（定稿）

**入口**：主区 tab 条「对话 | 轨迹 | 上下文 | ✦特使」第四位——**条件出现**（当前会话派发过特使才显示），动态角标 = 运行中数量（询问中时琥珀脉冲）；交互设置加 `showEnvoys`（TASK-047 模式）。不做常驻空态。

**tab 内容**：主从布局（与轨迹同款交互）。

- **列表行六态徽标**（排序：询问中 > 运行中 > 最近终态）：

| 状态 | 徽标 |
|---|---|
| 运行中 | 蓝 spinner |
| 询问中 | 琥珀脉冲「待答复」（展示 tool+args，标注"已转交派发 agent 裁决"——console 无代批按钮，纯展示） |
| 已完成 | 绿 ✓ |
| 失败 | 红 ✗（error 悬浮） |
| 预算耗尽 | 琥珀沙漏 |
| 已取消 / 已暂停 | 灰 ⊘ / 蓝灰「已暂停」 |

- **详情区块**（自上而下）：头部（徽标 + title + workspace + 源自本会话链接 + **操作按钮**：运行行 ⏸/⊘、暂停行 ▶/⊘、终态行 🗑，删除二次确认）→ 任务（prompt 折叠 + 预算徽标行）→ 询问卡（询问中）→ 结果（summary/交付物/metrics/error）→ **轨迹（完整回放，复用主区轨迹视图体验）** → 策略审计表（policyDecisions 含父答复 note）。

**数据域**：envoy API client 放 stream-domain（数据域下沉路径），组件放 console。

## 5. 设置项

配置中心新增 `envoy` 命名空间：`maxConcurrentMissions`（默认 4，0=不限）。console 交互设置加 `showEnvoys`（localStorage，TASK-047 同款）。

## 6. 任务映射（TASK-001~006）

1. MissionSupervisor 核心（spawn 池/事件/wait/answer/pause-resume-cancel/级联删除/上限）
2. 观测/操作 API（列表/详情/replay/pause/resume/cancel/delete）
3. 编排工具组注册 + tighten-only 默认策略
4. 设置中心 envoy 命名空间 + supervisor 接线
5. console 特使面板（tab/角标/主从/六态/详情/完整回放/操作 + showEnvoys）
6. 端到端集成验证 + 文档收尾

---

## 修订记录（2026-12-25，P1 落地后增补）

本节为增量事实源；上文为当时的定稿记录，不再就地改写。

- **编排工具九件**：`wait_mission` 已被事件队列（auto-turn 自动推送）替代为
  `check_missions`（按需快照，工具描述明确「不要周期性轮询」）；新增
  `list_models`（dispatch_mission 的 modelProfileId 取值来源，apiKey 脱敏）与
  `get_mission_report`。全名单以 `MISSION_TOOL_NAMES` 为权威（role=envoy
  不注册——嵌套派发结构性禁止）。
- **dispatch_mission 契约扩展**：`modelProfileId`（缺省继承父会话当前模型）、
  `resumeOf`（换 modelProfileId 引用原 missionId 从 checkpoint 续跑，已完成
  工作不重做）。
- **观测面**：新增 `GET /api/envoy/missions/:id/stream`（NDJSON 事件流，回放
  缓冲 + 实时订阅，终态后补 [DONE]）；详情页 = 3s 轮询 + 事件流触发器（监听
  `turn_end`/`aborted`/终态报告行，注意 `turn_finish` 是 ops 遥测平面名字，
  子进程 stdout 不存在）；「完整回放」独立为 EnvoyReplayDialog 弹窗；
  `GET /api/sessions` 列表与详情增加 `envoyAlive`（与 `isRunning` 分维度，
  合并会让「特使在跑」伪装成主 agent 在跑）。
- **监督面**：MissionSupervisor 拆分四模块（mission-events 契约 /
  mission-process spawn / mission-mailbox 信箱 / mission-persistence
  missions.db），facade 公开 API 不变；裁决 `action_ack` 送达闭环 +
  escalation 悬挂一次性提醒（5min）+ 事件缓冲有界（控制面永不淘汰）+
  管道事件统一 pv stamp（版本漂移 stderr 留痕）；广播 seq 会话级跨 run
  单调（修复心跳全量重放致消息重复——详见 event-queue 设计 §5）。
- **通知载体**：结构化通知链（mission_notification 协议事件等）删除，
  auto-turn prompt prose 行为唯一通信载体——详见 envoy-event-queue-design.md §5。
- **权限语义**：`resolveEffectivePermissionMode` 修正——req 未声明 = 继承
  会话信任档（旧语义 req 缺省 review 导致会话改档 auto 死键）；双声明仍取
  更严者，fail-closed 保留。
- **入口解析契约定案（2026-12-28，0.23.0 事故复盘）**：npm 全局非 hoist 嵌套安装
  （`@vuagent/*` 整族嵌进 `cli/node_modules/@vuagent/`）下硬编码兄弟目录走查落空
  → 派发即 `ENTRY_NOT_FOUND`。重构为**单机制**：全部目录形状假设删除，
  Node 模块解析定位 `@vuagent/cli` 包根（server 增 devDep workspace 链接支撑
  monorepo dev 形态；tsx 同机制 + 自声明 bin，零 `.bin` 探测），
  `resolveEnvoyLaunch` 新增 `resolveFrom` 注入点，布局 monorepo/hoist/nested/
  pnpm-store/dev-fixture 参数化单测；安装树冒烟门禁（smoke-runtime 断言 7）。
  §2 入口解析描述同步修订；层次归位（控制流回环消解）立项待拍板，见 §0.1。
