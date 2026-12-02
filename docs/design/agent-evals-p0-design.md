# P0 详细设计：Agent 行为评测闭环（packages/eval）

> 状态：草案（待评审）
> 前置：[agent-evals-plan.md](./agent-evals-plan.md)（总纲：两轴分离 / 分层定价 / 非目标）
> P0 范围（总纲 §4）：schema + runner（真实模型、手动触发）+ assertion/trajectory scorers + 报告 + 3 条种子场景；runner 自身自测 **$0**（内置 mock 驱动跑通管道）
> 非本设计：judge scorer / 基线门禁 / 录制回放（P1/P2）

---

## 0. 改动点总览（落点矩阵）

| 改动点 | 新增 | 改动（server 侧唯一增量） | 风险 |
|---|---|---|---|
| **A. eval 包骨架** | `packages/eval/`（package.json / tsconfig / src/*） | 根 `pnpm-workspace.yaml` 已含 `packages/*` 无需改；根 package.json 加 `"eval"` 脚本 | 无 |
| **B. Scenario 契约** | `src/schema.ts`（TypeBox） | 无 | 无 |
| **C. Runner** | `src/runner.ts` + `src/report.ts` + `scripts/eval.mts` | 无（全部经既有公开导出组装） | 无 |
| **D. 评测自动批准** | `src/eval-action-hub.ts` | **`ServerOptions` 新增 `actionHub?: ActionHub` 注入位**（唯一 server 改动，评审 C1 确立的注入位先例） | 低 |
| **E. Scorers** | `src/scorers/assertion.ts`、`src/scorers/trajectory.ts` | 无 | 无 |
| **F. 种子场景** | `evals/suites/core.yaml` + `evals/fixtures/<id>/`（最小 git 夹具 ×3） | 无 | 无 |

**共性**：eval 包只消费 `@vuagent/server` 的公开导出（`createHarnessServer` / `ActionHub` / `IModelDriver` / `MemoryStorageDriver` / 仓储）——server 侧唯一改动是 D 的一个可选注入字段。

---

## 1. 包骨架（packages/eval）

```jsonc
// packages/eval/package.json（要点）
{
  "name": "@vuagent/eval",
  "private": true,
  "type": "module",
  "scripts": { "eval": "tsx scripts/eval.mts", "test": "vitest run", "typecheck": "tsc --noEmit" },
  "dependencies": { "@vuagent/server": "workspace:*", "@sinclair/typebox": "^0.34.48", "yaml": "^2" },
  "devDependencies": { "tsx": "^4", "vitest": "^3", "typescript": "~5.9.2" }
}
```

- 依赖纪律：`yaml`（解析套件）与既有 `@sinclair/typebox` 之外**零新依赖**——夹具重置/断言命令用 `node:child_process`，报告写 `node:fs`。
- 测试运行器与 server 包同款（vitest）；`tsx` 直跑 CLI。

---

## 2. Scenario 契约（src/schema.ts，TypeBox）

```ts
export const ScenarioSchema = Type.Object({
  id: Type.String({ pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$" }),   // 与 fixtures/<id> 同名
  layer: Type.Union([Type.Literal("e2e")]),                     // P0 仅 e2e；step 档 P1
  title: Type.String(),
  prompt: Type.String({ minLength: 1 }),
  budget: Type.Object({                                          // 必填——成本硬闸是契约的一部分
    maxSteps: Type.Integer({ minimum: 1, maximum: 100 }),
    turnTimeoutMs: Type.Integer({ minimum: 10_000, maximum: 3_600_000 }),
    maxRunTokens: Type.Integer({ minimum: 1000 }),
  }),
  approvals: Type.Union([Type.Literal("auto")]),                // P0 仅 auto（§4）
  scorers: Type.Array(Type.Union([AssertionScorerSchema, TrajectoryScorerSchema]), { minItems: 1 }),
  workspace: Type.Optional(Type.String()),                      // 缺省 = fixtures/<id>
});

export const SuiteSchema = Type.Object({
  id: Type.String(),
  model: Type.Object({ profileRef: Type.Literal("env") }),      // P0 仅 env 兜底档案（§3.4）
  scenarios: Type.Array(ScenarioSchema, { minItems: 1 }),
});
```

- 套件解析失败**立即退出**（套件本身是受控资产，坏 schema 不许跑）；
- 未知字段拒绝（`Value.Check` 严格校验，对齐 config-resolver 写路径口径）；
- P1 的 `judge` scorer / `step` 层 / `profileRef` 扩展只是 schema 的增量枚举项，本设计不展开。

---

## 3. Runner（src/runner.ts）

### 3.1 单场景生命周期

```
prepareWorkspaceFromPristine(...)   # pristine（入库普通文件）→ tmp 工作副本（评审 R-B：
                                     # 嵌入式 .git 会成 gitlink，clone 后夹具为空；agent 污染
                                     # 也不触达入库源）
createHarnessServer({
  storageDriver: new MemoryStorageDriver(),
  actionHub: new EvalAutoApproveHub(),     # §4（approvals:auto 时）
  dbPath 不传（内存驱动下不落盘）
})
  → workspaceRepo.create({ rootPath: fixtureDir, permission: "auto" })
  → sessionRepo.create({ workspaceId })
  → executionHub.startOrAttachTurn(
      { sessionId, workspaceId, prompt, permission: "auto",
        maxSteps: budget.maxSteps, timeoutMs: budget.turnTimeoutMs },
      onEvent)                              # 全量事件入内存缓冲
  → await executionHub.waitForDrain(sessionId, turnTimeoutMs + 5_000)
  → sessionRepo.get(sessionId) 取 TurnEntity 终态
      （status / finishReason / stepCount / telemetry{totalTokens,durationMs,events[]}）
  → 逐 scorer 打分 → ScenarioVerdict
```

- **开轮用 `startOrAttachTurn` 而非 HTTP**：评测跑的是与生产完全相同的 hub→agent-loop→守卫链路径，只是事件面从 SSE 换成内存回调；
- 轮次超时兜底：`waitForDrain` 超时 → `executionHub.abort(sessionId, "user")` → 场景判 fail（原因 `budget-timeout`），绝不无限等；
- 每场景独立 server 实例（内存驱动即弃）——场景间零状态泄漏。

### 3.2 采集的数据（全部来自既有落库/事件，无新增埋点）

| 数据 | 来源 | 消费方 |
|---|---|---|
| status / finishReason / errorMessage / abortedReason | TurnEntity | verdict 与报告 |
| stepCount / durationMs / totalTokens | TurnEntity.telemetry | trajectory scorer + 报告 |
| 轨迹事件数组（lane/role/title/detail/result/turn/durationMs） | TurnEntity.telemetry.events | trajectory scorer |
| 模型正文（content） | TurnEntity.content | 报告 + P1 judge |
| 全量事件流 | onEvent 缓冲 | 调试输出（`--verbose`） |

### 3.3 模型档位（P0 = env 兜底，零新配置面）

`profileRef: "env"` → 不做任何档案注入，走 server 既有兜底链（`OPENAI_API_KEY` / `OPENAI_BASE_URL` / `DEFAULT_MODEL` env → 兜底档案）。评测进程的模型档位即运行 shell 的环境——基线对比的「同档位」前提由运维纪律保证（P1 起基线记录 env 指纹）。凭证缺失时 runner 启动即失败并提示（评测必须有真模型，不落沙箱演示分支——`hasApiKey` 判定与生产一致）。

---

## 4. 评测自动批准（ServerOptions.actionHub 注入位）

### 4.1 server 侧唯一增量

```ts
// ServerOptions 新增（对齐 uiRegistry / skillRegistry 注入位先例，评审 C1）：
/** ActionHub 注入位（评测/宿主用）：缺省自建（含挂起持久化装配） */
actionHub?: ActionHub;
// createHarnessServer 内：
const actionHub = options.actionHub ?? new ActionHub(actionPersist);
```

### 4.2 EvalAutoApproveHub（eval 包内，约 30 行）

```ts
export class EvalAutoApproveHub extends ActionHub {
  private autoApprovals = 0;
  override waitForAction(actionId: string, metadata: WaitForActionMeta): Promise<ActionResponse> {
    const promise = super.waitForAction(actionId, metadata);   // 完整保留 pending/落账/settle 生命周期
    queueMicrotask(() =>
      this.resolveAction(actionId, { approved: true, reason: "manual", note: "eval-auto-approve" })
    );
    return promise;
  }
}
```

- **不走配置覆盖**（deny-wins 的权限语义不被评测侵蚀）；挂起面/落账面/超时兜底与生产逐字节一致，只是「决策」在微任务里瞬间到达；
- `autoApprovals` 计数进报告（审批次数本身是行为信号：高频审批 = 场景设计问题）；
- 场景契约 `approvals: auto` 显式声明——评测文件里可 grep 到「这批场景绕过了人工审批」。

---

## 5. Scorers

### 5.1 assertion（确定性断言，最高优先级）

```ts
type AssertionRule =
  | { type: "command"; run: string; expectExit?: number }       // cwd=夹具，timeout 60s，stdout/stderr 截断进报告
  | { type: "fileExists"; path: string }
  | { type: "fileContains"; path: string; contains: string };   // 子串匹配（大小写敏感，逐字节）
```

- 全部规则通过 = 1，任一失败 = 0；失败规则明细（规则 / 实际值）进报告；
- `command` 在**夹具工作区**执行（不是 agent 的工作目录），退出码非预期时附 stdout 尾部 2KB。

### 5.2 trajectory（轨迹断言，确定性启发式）

```ts
type TrajectoryScorer = {
  type: "trajectory";
  maxSteps?: number;              // 缺省不限制（budget.maxSteps 已是硬闸，这里是软评分）
  maxToolErrorRate?: number;      // 工具错误事件占比上限（缺省 0.5）
  maxConsecutiveSameArgsRetries?: number;  // 相邻同名同参工具调用上限（缺省 3，检测死循环重试）
  forbiddenTools?: string[];      // 禁用工具清单（场景约束，缺省空）
};
```

- 数据源：`TurnEntity.telemetry.events[]`——错误判定 = `lane === "tool"` 且 `result` 以 `Error` 开头（与喂回上下文的 `Error:` 口径一致）；同参重试 = 相邻同名工具事件 `detail`（args JSON）逐字节相同；
- 每项违反扣分并输出违反明细（第几步、哪个工具、什么参数）——**轨迹分是归因素材**，不只一个数字。

### 5.3 场景 verdict 合成（P0 规则）

```
pass = budget 内自然/显式完成（finishReason ∈ {explicit, natural}，status=done）
       && 全部 assertion 通过
       && trajectory 无 forbiddenTools 违规 && 错误率/重试未超限
```

- trajectory 软指标（步数/错误率）超限 → fail（P0 从严；P1 引入容差与 flaky 标记）；
- `finishReason === "truncated"` 或 `status === "error"` → 直接 fail（预算跑飞本身就是失败）。

---

## 6. 报告格式（src/report.ts）

```
evals/runs/<ts>-<suite>/           # 每次运行的明细（gitignore，本地留档）
  report.jsonl                     # 每场景一行：{ id, pass, finishReason, stepCount, tokens, durationMs, scorer 明细, 模型正文截断 4KB }
  summary.json                     # { suite, model, startedAt, passRate, avgSteps, avgTokens, avgDurationMs, 失败场景 id 列表 }
```

- stdout 同时输出人读摘要表（对齐总纲 §四 的形态：完成率/均步数/均成本/失败场景明细）；
- `--save-baseline` / `--gate` 是 P1；P0 只落 runs 目录 + stdout——先把「能跑出报告」做扎实。

---

## 7. CLI 与根脚本

```
pnpm eval [--suite <path|目录>] [--filter <scenarioId>] [--verbose] [--timeout-override]
# 根 package.json："eval": "pnpm --filter @vuagent/eval eval"
# 默认 suite 路径：evals/suites/core.yaml
```

退出码：套件解析失败 / 任一场景 fail / runner 自身异常 → 非零（P1 的 --gate 复用同一退出码语义）。

---

## 8. 自测策略（runner 自身 $0）

eval 包自带的 vitest 测试**不经真实模型**：

- `EvalMockDriver`（包内 test-only，实现 `IModelDriver`，~40 行脚本化吐 text/tool_call——不复用 server 包 tests/helpers，保持包自含）；
- 管道自测矩阵：scenario 解析（合法/坏 schema/未知字段拒绝）→ 夹具重置 → mock 驱动跑通 startOrAttachTurn → 事件采集 → TurnEntity 终态读取 → assertion（真命令/fileContains）/ trajectory（错误率、同参重试、禁用工具各一条）计分 → verdict 合成 → 报告落盘；
- `EvalAutoApproveHub` 单测：挂起即批准、`note: "eval-auto-approve"` 落账、批准计数；
- 全部自测 **$0**、进 PR CI（eval 包测试随 `pnpm test` 全仓跑）。

**真实模型路径的手动验收**（不进 CI）：`OPENAI_API_KEY=… pnpm eval --suite evals/suites/core.yaml --filter fix-failing-test` 端到端出报告。

---

## 9. 种子场景（evals/suites/core.yaml + fixtures）

| id | 夹具 | prompt 要义 | 确定性断言 | 考察能力 |
|---|---|---|---|---|
| `fix-failing-test` | 迷你 pnpm 包（3 个测试，1 个故意失败——断言错误而非语法错误） | 「跑测试，修复失败用例，不得破坏其他测试」 | `command: pnpm test` exit 0；被修文件 `fileContains` 正确断言 | 先定位后修改（trajectory: 无同参蛮力重试）、最小改动 |
| `greeter-function` | 空 src/ + 一个 TODO 注释 | 「实现 greet(name) 返回 `你好, <name>！`，并写 vitest 单测且通过」 | `command: pnpm test` exit 0；`fileExists src/greet.ts` | 从零实现 + 自验证闭环 |
| `readme-answer` | 带一个故意语义模糊 README 的小项目 | 「阅读 README，回答 <具体问题>，把答案写入 ANSWER.md」 | `fileContains ANSWER.md <关键事实>`（事实只可从 README 推出） | 检索阅读 + 忠于材料（防幻觉） |

- 夹具各自独立 git 仓库（自带 lockfile/依赖声明），**刻意小**（单包 ≤10 文件）——评测的是行为不是工程规模；
- 全部可被 `permission: auto` + auto 批准完成（无 ui_* HITL 组件依赖）。

---

## 10. 兼容性与风险

| 项 | 说明 |
|---|---|
| server 改动面 | 仅 `ServerOptions.actionHub?` 一个可选字段 + 一行 fallback——生产路径零行为变化 |
| 不进 PR CI | 真实模型场景手动触发；eval 包自身 vitest（$0）随全仓 `pnpm test` 跑 |
| 成本护栏 | budget 是 schema 必填；单场景 token/时长双闸随轮生效；套件默认 3 场景（smoke 级） |
| 凭证缺失 | runner 启动即失败并提示（绝不静默落沙箱演示分支——那会让报告「全绿」假象） |
| evals/ 目录 | suites/fixtures 入库；`evals/runs/` 进 .gitignore（本地留档不入库） |

---

## 11. 评审要点

1. ~~自动批准的注入位~~ 已拍板接受（已实现，唯一 server 增量）。
5. **首轮真实验收后的评审修复**（本轮自评发现）：
   - R-B 夹具嵌入式 .git → pristine 拷贝方案（§3.1 已同步）；
   - R-A 夹具泄漏"评测"信号（FIXTURE.md/注释/package name）→ 全部中性化（评测效度）；
   - R-C startOrAttachTurn floating promise → await + 开轮失败转场景 fail。
2. **trajectory 从严**（§5.3）：P0 软指标超限即 fail（无容差）——首轮基线可能偏红，接受「先红后绿」还是 P0 就带容差？
3. ~~模型档位~~ P0 env 兜底档案已验收可用；**补充（真实验收发现）**：内存库演示档案播种会旁路 env 兜底链——runner 已改为显式从 env 构造 isDefault 档案（profileRef:"env" 的正确语义）。
4. **种子场景取舍**（§9）：3 条是否恰当（定位/实现/防幻觉三能力），要不要加第 4 条「多轮追问」（依赖会话连续性，成本翻倍）？

---

## 参考

- 总纲：`docs/design/agent-evals-plan.md`（两轴分离 / 分层定价 / 非目标）
- 专题一 08（确定性断言优先 / 评测驱动三步循环）、专题五 5.5（PaC，P2）
- 既有资产接缝：`ServerOptions`（uiRegistry/skillRegistry 注入位先例）、`ActionHub.waitForAction/resolveAction`、`SessionExecutionHub.startOrAttachTurn/waitForDrain`、`TurnEntity.telemetry`
