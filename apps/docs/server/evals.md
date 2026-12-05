# Agent 行为评测闭环

> 没有评估（Evals），智能体开发就如同在黑暗中掷骰子。`@vuagent/eval` 把"agent 拿到真实任务能否做成"从观感问题变成报表问题：**真实模型跑任务套件 → 确定性评分 → 报告与基线对比**。定位是**回归门禁**——每次改提示词、调策略、换模型后回答"变好还是变坏"，不是选型跑分。

---

## 两轴分离：机制回归 ≠ 行为回归

vuagent 的回归体系分两条正交的轴：

| 轴 | 对象 | 手段 | 成本 | 触发 |
|---|---|---|---|---|
| **机制回归** | 引擎对确定性输入的响应 | vitest 单测/契约/集成（MockDriver 脚本化模型） | $0 | 每次 `pnpm test` |
| **行为回归**（本页） | 真实模型的任务完成质量 | 评测套件 + 确定性断言 + 轨迹评分 | 真实 token | 手动触发（P1：基线/夜间） |

两层互不可替代：单测证明"引擎拿到确定的模型输出会做对"，评测回答"模型本身会不会做对"。

---

## 快速上手

评测跑的是**生产同款引擎**（守卫链 / HITL / 预算闸全复用），模型走 env 兜底档案：

```bash
export OPENAI_API_KEY=…      # 任意 OpenAI 兼容端点（智谱 / Kimi / DeepSeek 等）
export OPENAI_BASE_URL=https://open.bigmodel.cn/api/paas/v4
export DEFAULT_MODEL=glm-4.5-air

pnpm eval                    # 全量种子套件（3 场景）
pnpm eval --filter fix-failing-test --verbose
```

输出（人读摘要 + `evals/runs/<时间戳>/` 下 JSONL 明细与 summary.json）：

```text
Suite: core (3 场景) · 模型档: env
完成任务率 3/3 (100%) · 均步数 4.3 · 均成本 62373 tokens · 均时长 8.7s
✓ fix-failing-test — 5 步 · 72949 tokens
✓ greeter-function — 5 步 · 71893 tokens
✓ readme-answer — 3 步 · 42278 tokens
```

> ⚠️ **信任边界**：真实模型评测授予模型本机 bash 执行权（工作区=夹具一次性副本，但命令本身无 OS 级沙箱；bash 环境默认 safe 策略已剥离密钥类变量）。请仅在你信任的机器上运行；夜间/CI 形态建议容器化隔离（P1）。

---

## 套件格式（evals/suites/*.yaml）

```yaml
id: core
model:
  profileRef: env              # P0：env 兜底档案
scenarios:
  - id: fix-failing-test       # 对应 evals/fixtures/<id>/（git 夹具，跑前强制重置）
    layer: e2e
    title: 修复失败测试
    prompt: "..."
    budget: { maxSteps: 15, turnTimeoutMs: 300000, maxRunTokens: 150000 }   # 必填成本硬闸
    approvals: auto            # 挂起即程序化批准（EvalAutoApproveHub，note 留痕）
    scorers:
      - type: assertion        # 确定性断言（最高优先级）
        assert:
          - { type: command, run: "node --test test/*.test.js", expectExit: 0 }
          - { type: fileContains, path: src/math.js, contains: "a - b" }
      - type: trajectory       # 轨迹断言（确定性启发式）
        maxToolErrorRate: 0.5
        maxConsecutiveSameArgsRetries: 3
        forbiddenTools: [web_fetch]
```

关键语义：

* **budget 必填**——成本硬闸是场景契约的一部分，三维随轮请求级传入引擎，跑飞即中止；
* **夹具隔离**——`evals/fixtures/<id>/` 是入库的 pristine 普通文件（无 .git），每次跑前拷贝到一次性工作副本：agent 的修改永不污染入库源；
* **schema 严格拒绝**——未知字段 / 缺 budget / 坏 YAML 在启动即失败，坏套件不许跑出"看起来像报告的东西"。

---

## 评分：确定性断言绝对优先

| 评分器 | 判定 | 说明 |
|---|---|---|
| `assertion` | 命令退出码 / 文件存在 / 子串命中 | **及格线**。全部通过才算过；任何 judge 永不否决它 |
| `trajectory` | 步数 / 工具错误率 / 相邻同参重试 / 禁用工具 | 行为约束。违反明细（第几步、哪个工具、什么参数）直接作为**归因素材** |
| `judge` | LLM-as-judge rubric 1~5 分 | 仅主观辅助：分数进报告与基线对比，**永不影响场景 pass** |

judge 配置与模型档位：

```yaml
- type: judge
  rubric: "按 1~5 分评价修复方案的合理性：是否定位到根因（而非改测试迁就）、改动是否最小"
  passAt: 3                     # 及格分（报告呈现用），缺省 3
  model: { profileRef: env-cheap }   # EVAL_JUDGE_MODEL（缺省回落 DEFAULT_MODEL）
```

judge 输出契约是确定性的（首行 `SCORE: <1~5>` + 理由），提取失败记空缺明细而非编分；judge 模型不可用时场景照常判定，judge 维度自然缺席。分数提取与调用异常均不抛错——judge 是辅助观测面，不是裁判。

场景裁决（从严）：预算内完成（`explicit`/`natural`）且 assertion 全过且 trajectory 无违规才算 pass；`truncated` / `error` / 超时直接 fail——**先红后绿**，不让宽松阈值掩盖回归。

---

## 基线与门禁（回归锚点）

```bash
pnpm eval --save-baseline      # 跑分并写入 evals/baselines/<suite>.json（提交进库，走 PR 评审）
pnpm eval --gate               # 对比基线：完成回归 / 成本暴涨 / judge 下滑 → 非零退出
pnpm eval --gate --update-baseline   # 显式换锚点（变更随 PR diff 评审可见）
```

判定规则（阈值默认与总纲一致）：

| 维度 | 规则 |
|---|---|
| 完成回归 | 基线通过、本轮失败即违规（场景级判定，比聚合完成率更细） |
| 成本 | 单场景 token 超基线 1.3× 违规 |
| judge | 单场景下滑 >0.5 违规；套件均分同步比（基线有 judge 分时） |

配套语义：

* **模型档位指纹**——基线绑定 `sha256(baseUrl \| 模型名 \| judge 模型名)`，指纹不符直接拒绝门禁（跨档位对比无意义；API key 永不参与，脱敏）；
* **filter 安全**——对比只在「当前 ∩ 基线」场景集合上做，`--filter` 部分跑不会因缺席误判；新场景列「无基线」供人工确认；
* **`--save-baseline` 需全量跑**——部分跑的基线是残缺锚点，与 `--filter` 互斥。

---

## 失败案例入库（翻车 → 脱敏 → 复跑 → 转正）

```bash
pnpm eval --init-failure flaky-deploy    # 脚手架：README（脱敏 checklist）+ scenario.yaml 占位
# 填写脱敏 prompt / 夹具 / 复现断言（lint 对 TODO 占位标 ⏳ 不拦 CI）
pnpm eval --from-failure flaky-deploy    # 一键复跑
```

入库路径 `evals/failures/<id>/`。修复稳定后把场景**转正**进 `evals/suites/*.yaml`——脱敏后的失败案例是最好的回归资产。

---

## 评测资产 lint（$0 层）

`pnpm eval:lint`（已并入 `pnpm test` 链）：全量校验套件与失败案例的 schema、夹具存在性、judge rubric 非空；真实模型全量走 `Eval` workflow（`workflow_dispatch` 手动 / 夜间定时），无凭证时明确跳过、绝不落演示分支假装评测。

---

## 评测驱动循环

1. **失败案例入库**：线上或自用中 agent 翻车 → `--init-failure` 脚手架 → 脱敏填写 → `--from-failure` 复现；
2. **基线跑分**：改动前 `--save-baseline` 记录完成率 / 均步数 / token 成本 / judge 均分（提交进库）；
3. **回归验证**：任何影响 agent 行为的改动后 `--gate` 重跑对比——完成回归 / 成本暴涨 / judge 下滑非零退出拦截，修复或显式 `--update-baseline`（进 PR diff，评审人可见基线为什么变）。

分层定价：eval 包自身的管道自测（mock 驱动）与资产 lint 随 `pnpm test` 每次 PR **$0** 跑；真实模型套件手动 / 夜间触发（`Eval` workflow）。

---

## 设计文档

- 总纲与两轴分离论证：`docs/design/agent-evals-plan.md`
- P0 详细设计（接缝核验后的落点矩阵）：`docs/design/agent-evals-p0-design.md`
