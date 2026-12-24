# @vuagent/envoy

Headless mission harness——同一 Agent 内核的**第二入口**：控制面从 console（human）切换到 agent/派发方。subprocess 形态、零端口零监听、审批由派发方治理。

> 设计文档：`docs/design/envoy-design.md`（P0）、`envoy-orchestration-p1-design.md`（P1 编排）、`envoy-event-queue-design.md`（事件队列）

## 快速开始

```bash
pnpm --filter @vuagent/envoy test        # 全量测试（143）

# 最小派发（信封从文件或 stdin 读入）
pnpm cli:dev -- envoy run --spec /tmp/mission.json --data-dir /tmp/vuagent
```

信封最小形状（详见 `src/envelope.ts` 与设计文档 §2）：

```jsonc
{
  "specVersion": "1",
  "missionId": "mission-optional-but-recommended", // 父子同键：暂停/取消/取报告都靠它
  "mission": {
    "prompt": "自包含任务指令（特使看不到派发会话上下文，背景必须写全）",
    "workspace": "/abs/path",                  // 工作目录即边界
    "budget": { "maxSteps": 30, "timeoutMs": 1800000, "maxCostUsd": 2 },
    "permission": "auto"                        // 权限三档，缺省 review
  },
  "llm": { "byo": { "model": "...", "baseUrl": "..." } }  // 或 profile 引用主库
}
```

## 权限三档（派发时设定，与主 agent 同构）

| 档 | 语义 |
|---|---|
| `auto` | kernel 免批（硬底线除外）——适合可信只读调研等高频场景 |
| `review`（缺省） | 需审批动作挂起 → escalate 问派发方（`answer` 经 stdin 回写后继续，无超时） |
| `read-only` | kernel 隐藏写工具，只留读取面 |

🔒 部署地板 `envoy.maxPermission`（设置中心）按 min_privilege 钳制派发值——派发侧不可放宽。旧 policy DSL 已退役：deny 规则编译为 `tools.deny`（禁止=工具面移除），escalate/auto 规则随档位语义覆盖。

## 预算

派发值与设置中心 `execution` 命名空间 **min-merge（只能收紧）**；`maxRunTokens` 未传时完全走设置链（0 = 不限）。`maxCostUsd` 为 envelope 唯一硬闸（定价集成待接）。触发上限 → 终态 `budget_exhausted`。

## 退出码与复命

| code | status |
|---|---|
| 0 | completed |
| 1 | failed |
| 2 | budget_exhausted |
| 3 | approval_denied |
| 4 | spec 不兼容/非法 |
| 130 | cancelled |

stdout 末行为单行 JSON `EnvoyReport`（status / finishReason / **summary** / **artifacts** 产物清单 / metrics / policyDecisions / error）；`channel.report=file` 时写文件。**结论契约**：`finish_task` 的 summary/deliverables 即结论——派发方经通知或 `get_mission_report` 消费，无需查询数据库。

## 包结构

```
src/
├── envelope.ts        信封 schema/parse（白名单剥离 + fail-closed 校验）
├── executor.ts        单进程执行器（createHarnessServer 组装 + 终态映射 + report 编译）
├── policy.ts/hub.ts   策略 schema + PolicyActionHub（「问派发方」通道）
├── channel-stdio.ts   NDJSON 出站 + stdin 裁决回写
├── routing-driver.ts  分库路由（配置读主库 / 会话写 missions.db；harness_config 写即抛）
├── config-inherit.ts  配置继承（min-merge + tighten-only resolver）
├── llm-source.ts      LLM 三级来源（BYO env > profile > env）
├── mission-store.ts   missions.db 数据层
├── report.ts          EnvoyReport 契约与序列化
└── exit-codes.ts      退出码映射
```

> 编排面（MissionSupervisor / 编排工具 / 事件队列 / auto-turn）在 `@vuagent/server`——
> 本包只承载**被派发的子进程侧**；父进程消费入口见 server 包与设计文档 P1。

## 边界与已知限制

- 零运行时依赖（`dependencies: {}`）；依赖 `@vuagent/server`（peer 形态，进程内组装）
- skills 按名收紧未支持（诚实拒绝，仅 `["*"]`）
- `maxCostUsd` 记录不熔断（定价集成待接）
- redirect 不分段校验（`commandPrefix` 只覆盖显式管道段）
- BYO 无主库模式 provider 硬编码 OpenAI 兼容协议

## 测试

```bash
pnpm --filter @vuagent/envoy test        # 143（envelope/policy/executor 集成/report/store/...）
```
