# Envoy：agent 派发任务的 headless 执行器（特使）

> `@vuagent/envoy` 是**同一 Agent 内核的第二入口**：控制面从 console（面向人）切换到 agent / 派发方。subprocess 形态、零端口零监听、审批由派发方治理——console 聊天是「人驱动 agent」，Envoy 是「agent 驱动 agent」。

---

## 为什么需要第二入口？

主 agent 面对大型任务（跨目录调研、批量改造、长时任务）时，单轮上下文容易被中间过程填满。Envoy 把「拆解后的子任务」交给独立的 headless harness 进程：

```text
console 会话（主 agent）                       Envoy 子进程（特使）
      │                                              │
      │  dispatch_mission（mission envelope）         │
      ├─────────────────────────────────────────────▶│ 同一 ReAct 内核（@vuagent/server
      │                                              │ createHarnessServer 进程内组装）
      │  权限三档 · HITL 挂起 · 预算闸门 · checkpoint    │
      │                                              │
      │◀─────────────────────────────────────────────┤ 完成后 auto-turn prose 通知
      │  summary / artifacts / exit code              │ （或 get_mission_report 主动取）
```

关键属性：

* **同核同构**：权限三档、工具守卫、HITL 协程挂起、检查点落库——与主会话走同一套内核纯函数，不存在两套安全语义；
* **零端口零监听**：子进程形态，stdout 走 NDJSON 协议通道、stdin 回写裁决，不引入任何网络监听面；
* **审批外置**：特使里需要人拍的决策（`review` 档动作），经 escalate 通道问**派发方**——人在主会话的审批卡上点，不需要另开终端。

---

## 快速开始

```bash
# 最小派发（信封从文件或 stdin 读入；exit code 即 mission 语义，见下文）
vuagent envoy run --spec /tmp/mission.json --data-dir /tmp/vuagent
```

信封最小形状（完整 schema 见 `@vuagent/envoy` 的 `src/envelope.ts`，未知字段白名单剥离、非法值 fail-closed 拒绝）：

```jsonc
{
  "specVersion": "1",
  "missionId": "mission-optional-but-recommended", // 父子同键：暂停/取消/取报告都靠它
  "mission": {
    "prompt": "自包含任务指令（特使看不到派发会话上下文，背景必须写全）",
    "workspace": "/abs/path",                  // 工作目录即边界，必须绝对路径
    "budget": { "maxSteps": 30, "timeoutMs": 1800000, "maxCostUsd": 2 },
    "permission": "auto"                        // 权限三档，缺省 review
  },
  "llm": { "profileId": "..." },               // 或 BYO 内联档案；缺省继承父会话当前模型
  "resumeOf": "原 missionId",                   // 可选：换 modelProfileId 从 checkpoint 断点续跑
  "tools": { "mcp": ["server-name"] }           // 可选：MCP 白名单——缺省不启用任何 server
}
```

字段要点：

| 字段 | 说明 |
| :--- | :--- |
| `mission.prompt` / `mission.promptFile` | 任务指令正文或文件路径，**恰好其一**（长文本走 `promptFile`，不进 argv/stdin） |
| `mission.budget` | **必填（无预算不启动）**：`maxSteps`（与设置中心取 min）、`timeoutMs`（整轮看门狗）、`maxCostUsd`（成本硬闸，0/缺省不允许）、可选 `maxRunTokens` 与 `escalationTimeoutMs` |
| `llm` | 三级来源：BYO 内联档案 > `profileId` 引用数据目录档案 > 环境变量兜底；console 配置的模型档案与安全地板全部继承 |
| `resumeOf` | 引用原 missionId 续跑（见下文续跑一节） |
| `tools` | 工具面白名单（见下文工具面一节） |

---

## 权限三档与部署地板

权限在**派发时一次性设定**，与主 agent 同构：

| 档 | 语义 |
| :--- | :--- |
| `auto` | kernel 免批（硬底线除外）——适合可信只读调研等高频场景 |
| `review`（缺省） | 需审批动作挂起 → escalate 问派发方（`answer` 经 stdin 回写后继续） |
| `read-only` | kernel 机械移除写工具，只留读取面 |

两条治理规则：

* 🔒 **部署地板 `envoy.maxPermission`**（设置中心）按 min_privilege 钳制派发值——派发侧声明只能收紧、不可放宽部署方给的信任上界；
* 旧 policy DSL 已退役：`deny` 规则编译为 `tools.deny`（禁止 = 工具面直接移除），`escalate` / `auto` 规则随档位语义覆盖。

无人值守兜底：`budget.escalationTimeoutMs`（缺省 0 = 无超时，与工具审批同口径、要求派发方在环）——设置后，预算询问等待超过该时长按 **deny 软着陆**处理，不会永久悬挂。

---

## 工具面（白名单起步）

子进程的工具面默认最小化，逐项显式开启：

* **技能（skills）**：缺省关闭；仅 `tools.skills: ["*"]` 显式开启（按名收紧暂不支持，诚实拒绝）；
* **MCP servers**：缺省关闭；仅 `tools.mcp: [名称]` 白名单开启；
* **编排工具**：子进程**不注册**——派发/统筹是父会话职责，子 harness 的编排工具指向自己的 supervisor 语义全错，嵌套派发被结构性禁止。

---

## 预算：三层防线与软着陆

派发预算与设置中心 `execution` 命名空间 **min-merge（只能收紧）**；`maxRunTokens` 未传时完全走设置链（`0 = 不限`）。成本维度有真实硬闸：`costProvider` 经存储层按会话聚合成本记录（`aggregateCostRecords`），轮次内实时校验。

预算触发不再是「流中熔断终态失败」，而是三层防线（让已完成的工作保值）：

```text
步边界用量检查（每步）
   │
   ├─ ① 某维度越过 80% 预警线（未问过） ──▶ budget_request 伪工具挂起询问
   │      （复用 ActionHub 挂起生命周期；watchdog 在等待答复期间暂停，恢复顺延）
   │
   ├─ ② 派发方 approve（answer_mission 携带预算 patch，patch 后为绝对上限）
   │      ──▶ 同进程同会话原地续跑，已完成工作零浪费
   │
   ├─ ②' 派发方 deny ──▶ 注入软着陆提醒 + 2 步收尾窗
   │      ──▶ completed + 完整结论摘要（模型走 finish_task 正常收尾）
   │
   └─ ③ 兜底硬线截断 ──▶ budget_exhausted（退化为罕见路径）
          无人值守时由 escalationTimeoutMs 按 deny 软着陆兜底
```

审计可回放：approve 的预算 patch 记入 `policyDecisions.budgetPatch` 随 EnvoyReport 落盘——「谁在什么时候加了多少预算」有据可查。

---

## 续跑（resumeOf）：换模型从断点继续

特使因 429 / 限流等失败后，父 agent 可换 `llm.profileId` 并引用原 `missionId` 重新派发：

* 复用原 mission 的**子会话与工作区**，从最新 checkpoint 消息快照继续执行，已完成工作不重做；
* 校验 fail-closed：原 mission 不存在 / 工作区不一致 / 旧行缺 workspacePath 快照 / 无可续跑 checkpoint → 拒绝并返回 FAILED；
* 续跑产生**新 mission 行**（台账可见 lineage，原行不被覆盖）。

通知联动：429 / 限流失败的 settled 通知行自带「换 `modelProfileId` 续跑」的行动提示，主 agent 无需翻库即可决策。

---

## 退出码与复命契约

`vuagent envoy run` 的退出码即 mission 粗语义（与顶层 CLI `vuagent start` 的退出码是**不同作用域**，互不影响；编排器按本表粗路由，细粒度以 `EnvoyReport.status` 为准）：

| code | status | 语义 |
| :--- | :--- | :--- |
| `0` | `completed` | deliverable 断言通过 |
| `1` | `failed` | 模型 / 基础设施错误（重试候选） |
| `2` | `budget_exhausted` | 步数 / token / 超时 / 成本任一预算耗尽（软着陆后罕见） |
| `3` | `approval_denied` | 策略拒绝关键动作且不可绕过（人工介入） |
| `4` | — | envelope 校验失败 / spec 不兼容（调用方 bug） |
| `130` | `cancelled` | SIGINT / 派发方 kill |

**复命契约**：stdout 末行为单行 JSON `EnvoyReport`（`status` / `finishReason` / **`summary`** / **`artifacts`** 产物清单 / `metrics` / `policyDecisions` / `error`）；`channel.report=file` 时写文件。

`finish_task` 的 `summary` / `deliverables` 就是结论。派发方消费结论有两条路，都**无需查询数据库**：

* **被动**：server 自动以 prose 通知开新轮次送达主 agent（auto-turn，聊天区呈现主 agent 对事件的回应）；
* **主动**：`get_mission_report` 工具直接取报告。

---

## 编排（P1）：主 agent 的九件编排工具

console 会话内的主 agent 持有九件编排工具，把「派发 → 观测 → 答复 → 收割」闭环在对话里：

| 工具 | 职责 |
| :--- | :--- |
| `dispatch_mission` | 派发特使（信封即上文契约；`modelProfileId` 缺省继承父会话模型，可并行多路） |
| `check_missions` / `get_missions` | 查询特使状态与列表（台账） |
| `get_mission_report` | 取完整报告（summary / artifacts / metrics / policyDecisions） |
| `answer_mission` | 对特使询问主动答复（`budget_request` 的 approve 可携带预算 patch；`timeoutMs` 契约 30s..1h，与内核 watchdog 对齐） |
| `pause_mission` / `resume_mission` / `cancel_mission` | 生命周期管控 |
| `list_models` | 列出可用模型档案（供换模型续跑选择） |

配套机制：

* **事件送达**：特使事件由 server 自动以 prose 通知开新轮次送达主 agent（无需轮询；通知不做面向人的渲染面，auto-turn prompt 的 prose 行是唯一通信载体，聊天区只呈现主 agent 的回应）；
* **console 观测面**：会话「特使」页签提供实时详情与完整回放（replay），支持暂停 / 取消 / 删除；侧栏「特使活跃」徽标与主轮次运行态分维度呈现。

---

## 包结构与边界

```
src/
├── envelope.ts        信封 schema/parse（白名单剥离 + fail-closed 校验）
├── executor.ts        单进程执行器（createHarnessServer 组装 + 终态映射 + report 编译）
├── policy.ts/hub.ts   策略 schema + PolicyActionHub（「问派发方」通道）
├── channel-stdio.ts   NDJSON 出站（统一 pv 协议 stamp）+ stdin 裁决回写 + action_ack 回执
├── routing-driver.ts  分库路由（配置读主库 / 会话写 missions.db；harness_config 写即抛）
├── config-inherit.ts  配置继承（min-merge + tighten-only resolver）
├── llm-source.ts      LLM 三级来源（BYO > profile > env）
├── mission-store.ts   missions.db 数据层
├── report.ts          EnvoyReport 契约与序列化
└── exit-codes.ts      退出码映射
```

边界声明：

* 编排面（MissionSupervisor / 编排工具 / 事件队列 / auto-turn 通知）在 `@vuagent/server`——本包只承载**被派发的子进程侧**；
* 运行时依赖 `@sinclair/typebox` + `@vuagent/server`（进程内组装内核）；npm 发布版经 `publishConfig` 把入口从 TS 源码切换到 `dist`；
* 已知限制：skills 按名收紧暂不支持（仅 `["*"]`）；命令重定向不分段校验（`commandPrefix` 只覆盖显式管道段）；BYO 无主库模式下 provider 固定 OpenAI 兼容协议。

---

## 参考

* 设计文档：`docs/design/envoy-design.md`（P0 契约）、`envoy-orchestration-p1-design.md`（P1 编排）、`envoy-budget-softlanding-design.md`（预算软着陆）、`envoy-event-queue-design.md`（事件队列）
* 包 README 与 schema 单一事实源：`packages/envoy/README.md`、`packages/envoy/src/envelope.ts`
* 相关页面：[权限模型与 HITL 协程挂起](/server/permissions-and-hitl)、[Token 预算与上下文治理](/server/context-management)
