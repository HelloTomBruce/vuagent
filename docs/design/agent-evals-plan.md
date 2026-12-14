# Agent 行为评测闭环规划（Agent Evals Loop）

> 状态：草案（待评审）
> 关联：专题一 08「智能体评测体系与分层验证」、专题五 5.5「Prompt 回归评估体系」；首轮对照反思确认的 P0 级缺口
> 性质：总纲规划（评审通过后再出 P0 详细设计，对齐 retrieval 增强的两段式流程（总纲 → P0 详细设计））

---

## 0. 结论先行

1. vuagent 今天有 **955 个测试但 0 个评测**：全部测试用 MockDriver 脚本化模型，验证的是"harness 机制是否正确"；**"agent 拿到真实任务能否做成"没有任何度量**——改系统提示词、换策略后的"变好还是变坏"全靠感觉，正是专题一 08 说的"在黑暗中掷骰子"。
2. 评测闭环的关键设计是**两轴分离**：**轴 A · harness 行为回归**（脚本化模型、确定性、免费、每次 PR）已有测试体系覆盖，不重复建设；**轴 B · agent 行为质量**（真实模型、任务套件、花钱、非确定性）是真缺口，本规划的主体的。
3. 轴 B 的评分**确定性断言绝对优先**（测试通过/文件存在/命令退出码），LLM-as-judge 只做主观辅助——非确定性系统的回归判定不能用另一个非确定性系统当唯一裁判。
4. 落地形态：新增 `packages/eval`（依赖 `@vuagent/server` 程序化引导，复用全部守卫链/HITL/预算），**不塞进 server 测试体系**——评测是产品级工具链，不是单测。
5. 成本纪律：真实模型套件**默认不进 PR CI**（花钱），手动触发 + 可选夜间；PR CI 只跑零成本的套件 lint 与确定性层。

---

## 1. 背景与缺口映射

### 1.1 双层金字塔 → vuagent 现状

| 金字塔层 | 专题一 08 定义 | vuagent 现状 | 缺口 |
|---|---|---|---|
| 第一层：单步原子评测 | 单次工具选择/参数抽取准确率，静态断言，CI 高频 | 无（MockDriver 断言的是 harness 侧处理，不是模型选对没选对） | **轴 B·轻量档**：单步 scenario（给定上下文断言模型发起的工具调用） |
| 第二层：端到端完成率 | 限步内自主跑完多轮达成目标；**确定性断言优先**，judge 辅助 | 无 | **轴 B·主体**：任务套件 + 评分 + 基线 |
| 回归验证循环 | 失败案例入库 → 基线 → 改动后重跑对比 | 无基线设施 | **基线/门禁**（P1） |

### 1.2 已有资产（评测闭环的原料大半已在）

| 资产 | 在评测闭环中的角色 |
|---|---|
| `createHarnessServer` 程序化引导 | Runner 的执行底座——评测跑的就是生产同款守卫链/HITL/预算 |
| 三维预算（maxSteps / turnTimeout / maxRunTokens） | 评测的成本硬闸（防跑飞，也是评分维度） |
| `deliverableAssertion` 可插拔交付断言 | 已是一个微型 scorer——评测的 assertion scorer 与它同构 |
| TelemetryLedger 轨迹台账（lane/role/工具事件） | trajectory scorer 的数据源：步数、工具错误率、调用序 |
| ActionHub（挂起协程 + 编程式唤醒） | E2E 场景的 HITL 自动批准通道（评测专用注入） |
| MockDriver 脚本驱动 | 轴 A 已有；**P2 录制回放**可把真实跑出来的轨迹转成脚本，离线免费回归 |
| cli:smoke 冒烟 | 用户视角冒烟已有雏形——评测套件是它的系统化扩展 |

---

## 2. 两轴分离（核心设计决策）

```
轴 A：harness 行为回归（已有，不重建）
  脚本化 MockDriver → 断言 harness 机制 → 955 tests，每次 PR，$0
  边界：模型行为全部被脚本固定，验证的是"引擎拿到确定的模型输出会不会做对"

轴 B：agent 行为质量（本规划主体）
  真实模型 → 任务套件 → 评分 → 基线对比 → 门禁
  回答的问题是："换了这个提示词/策略/模型，agent 做成任务的成功率变了吗？"
  特性：花钱、非确定、慢 → 手动/夜间触发，分层定价（smoke / full）
```

**判定纪律（从专题一 08 直接落地）**：E2E 评分中**确定性断言绝对优先**——
`测试通过` / `目标文件存在且含预期内容` / `命令退出码 0` 是及格线；LLM-as-judge 只对
开放式产物（注释质量、方案合理性）给 1~5 分辅助分，**永否决确定性断言的结果**。

---

## 3. 目标架构

### 3.1 目录布局（新增 packages/eval）

```
packages/eval/
  src/
    schema.ts        # Scenario / Suite / ScorerResult 的 TypeBox 定义（对齐 protocol 风格）
    runner.ts        # 套件执行器：引导 server → 跑轮次 → 采集轨迹与产物
    scorers/
      assertion.ts   # 确定性断言（command / fileExists / fileContains）
      trajectory.ts  # 轨迹断言（步数 / 工具错误率 / 预算未爆 / 调用序约束）
      judge.ts       # LLM-as-judge（P1：rubric 打分，独立评分模型档位）
    report.ts        # 运行报告（JSONL 明细 + 汇总）与基线对比
  scripts/eval.mts   # CLI 入口：pnpm eval --suite … --filter … --save-baseline --gate
evals/               # 仓库根（用例是工程资产，与产品代码同库受控）
  suites/*.yaml      # 场景定义
  fixtures/<id>/     # 最小 git 夹具工作区（每场景独立、跑前重置）
  baselines/*.json   # 基线报告（提交进库，作为对比锚点）
```

### 3.2 Scenario 契约（YAML，示意）

```yaml
id: fix-failing-test          # kebab-case，与 fixtures 目录同名
layer: e2e                    # e2e | step（P1 轻量档）
prompt: "跑测试，修复失败用例，不得破坏其他测试"
model: { profileRef: env }    # 解析链：套件显式 > env 默认档案（与运行时同源）
budget: { maxSteps: 20, turnTimeoutMs: 600000, maxRunTokens: 200000 }
approvals: auto               # 评测专用自动批准（见 §3.4）
scorers:
  - type: assertion           # 确定性断言（最高优先级）
    assert:
      - { type: command, run: "pnpm test", expectExit: 0 }
      - { type: fileContains, path: src/auth.ts, contains: "rate limit" }
  - type: trajectory          # 轨迹断言（确定性、便宜）
    maxToolErrorRate: 0.3
    forbiddenTools: [web_fetch]
  - type: judge               # 主观辅助（P1）
    model: { profileRef: env-cheap }
    rubric: |
      按 1~5 分评价修复方案的合理性：是否定位到根因（而非改测试迁就）、
      改动是否最小。3 分及格。
```

### 3.3 Runner 数据流

```
pnpm eval --suite evals/suites/core.yaml [--filter fix-failing-test]
  → 加载套件（schema 校验，失败即退出——套件本身是受控资产）
  → 每个场景：
      重置夹具工作区（git fixture，跑前恢复干净态）
      → createHarnessServer（内存驱动 + 专用评测存储目录）
      → 注入评测自动批准（approvals: auto，见 §3.4）
      → 按解析链构造真实模型驱动 → runTurn（budget 硬闸随轮生效）
      → 采集：turn 终态 / 轨迹台账 / token 与成本 / 产物 diff
  → 逐 scorer 打分 → 场景 verdict（pass/fail + 分数明细）
  → 汇总报告：JSONL 明细（每场景一行）+ 汇总 JSON（完成率/均步数/均成本/分项得分）
```

### 3.4 评测自动批准（approvals: auto 的实现边界）

生产安全模型是 deny-wins 的（覆盖只能升不能降）——评测的自动批准**不走配置覆盖**，
而是 **Runner 作为受信宿主注入 ActionHub 的评测实现**（`ServerOptions.actionHub` 已可
注入）：挂起即程序化批准并留痕。语义与权限 `auto` 档一致，但显式声明在场景契约里、
只在 eval 进程存在——生产路径零改动。

### 3.5 基线与门禁（P1）

```
pnpm eval --suite core.yaml --save-baseline   # 跑分并写入 evals/baselines/core.json（提交进库）
pnpm eval --suite core.yaml --gate            # 对比基线：完成率下降 / 成本暴涨超阈值 → 非零退出
```

- 基线绑定**模型档位标识**——跨模型比较无意义，对比只在同档位内进行；
- 阈值默认：任务完成率不得下降、均成本上涨 ≤ 30%、judge 均分下降 ≤ 0.5；
- 门禁失败输出差异表（哪个场景、哪项指标、基线 vs 当前），修复或显式 `--update-baseline`（进 PR diff，评审人可见）。

---

## 4. 分阶段落地

| 阶段 | 内容 | 验收 |
|---|---|---|
| **P0** | schema + runner（真实模型、手动触发）+ assertion/trajectory scorers + JSONL/汇总报告；2~3 条种子场景（修 failing test / 写带测试的小函数 / 文档问答） | 一条场景端到端跑通出报告；runner 自身有单测（MockDriver 注入跑通管道，不花钱） |
| **P1** | 基线保存/对比/`--gate` + judge scorer + 失败案例入库模板（脱敏 checklist）+ CI：PR 只跑套件 lint（schema/夹具/rubric 非空），workflow_dispatch 手动全量 | 基线对比在种子套件上产出有效差异表；故意劣化提示词能被门禁拦下 |
| **P2** | ✅ 已落地（2026-12-14）：夜间套件（eval.yml 每日 schedule + runs artifact 留存 30 天 + trend.jsonl 趋势行）+ **录制回放**（packages/eval/src/replay.ts：RecordingDriver/ReplayDriver，--record-out / --replay，MockScript 格式与 server 替身对齐）；**system-prompt PaC 化转留档**（见下方注记） | 夜间趋势 trend.jsonl 逐 run 追加；录制回放端到端测试（tool_call 多 turn verdict 一致 + 往返保真不变式） |

> **PaC 化留档注记**（2026-12-14）：提示词块已是 TS 常量 + golden 快照逐字节钉死（system-prompt.test.ts）——PaC 三原则中的「版本化 + 可评审」实际已达成。「外置 .md 文件」的增量收益（非工程师可编辑）在当前维护形态（agent 维护）下≈0，而成本真实（tsx 直跑的 fs 路径解析 + 构建链改造）。触发条件：非工程师参与提示词维护时，把 builtin 块文本外置为 prompts/*.md 并加 fs 读取层。

> **录制回放实现注记**：录制通道在 driver 层（RecordingDriver 包装，generateStream 逐字节透明）而非轨迹台账——TrajectoryEvent 只有 title/detail/result 文本粒度，不含模型原始决策。格式为 MockScript JSON（与 server tests 替身同形状；thought step 是 eval 扩展，server 替身对未知 step 静默跳过兼容）。用法：真实跑 `pnpm eval --suite core.yaml --record-out evals/replays/core.json` → CI/本地 `pnpm eval --suite core.yaml --replay evals/replays/core.json`（$0）。

**远期（非本规划承诺）**：5.5 的自动变异演化（爬山/锦标赛）——基线数据积累充分后再议。

---

## 5. 非目标

1. **Prompt 自动变异优化器**：5.5 的爬山引擎依赖大规模黄金测试集，当前套件规模不够，后置；
2. **RAG Triad 评测**：依赖文档 RAG 后端（P2 未做），随其落地再规划；
3. **多模型横评排行榜**：评测定位是**回归门禁**不是选型跑分——先单档位闭环，横评是顺带产出而非目标；
4. **生产流量评测**：本地单用户形态没有线上流量采样，失败案例靠自用脱敏入库。

---

## 6. 风险与对策

| 风险 | 对策 |
|---|---|
| 真实模型非确定导致门禁抖动 | 判定以确定性断言为主；judge 分带 ±0.5 容差；flaky 场景标记重跑取中位 |
| 评测跑真实 bash 的安全面 | 夹具为独立最小 git 仓库、专用存储目录、预算三维硬闸；评测进程与生产配置隔离 |
| 成本失控 | 套件分层（smoke ≤3 场景 / full）；budget 是场景契约必填项，runner 强制 |
| 夹具随依赖漂移 | 夹具锁依赖（提交 lockfile），eval 前强制重置；夹具变更走 PR 评审 |
| 基线被随手覆盖 | `--update-baseline` 产生 diff 进 PR，评审人可见"基线为什么变了" |

---

## 参考

- 专题一 08「智能体评测体系与分层验证」、专题五 5.5「PaC 与回归评估」（`/Users/zhangbei/code/prd/agent/modules/`）
- vuagent 现有资产衔接：`MockDriver` / `TelemetryLedger` / `deliverableAssertion` / `ActionHub` / 三维预算
- 前置规划：同段式节奏（总纲 → P0 详细设计 → 拆任务）
