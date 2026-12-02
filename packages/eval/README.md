# @vuagent/eval — Agent 行为评测闭环

vuagent 的行为评测工具链：**真实模型跑任务套件 → 确定性评分 → 报告与基线**。定位是**回归门禁**（改提示词/策略/模型后回答"变好还是变坏"），不是选型跑分。设计：`docs/design/agent-evals-plan.md`（总纲）与 `agent-evals-p0-design.md`（P0 详细设计）。

## 用法

```bash
# 全量种子套件（真实模型，需 OPENAI_API_KEY / OPENAI_BASE_URL / DEFAULT_MODEL）
pnpm eval

# 单场景 / 指定套件 / 事件流调试
pnpm eval --filter fix-failing-test
pnpm eval --suite evals/suites/core.yaml --verbose
```

退出码：套件解析失败或任一场景 fail → 非零（P1 的 `--save-baseline` / `--gate` 复用同一语义）。

## 套件格式（evals/suites/*.yaml）

```yaml
id: core
model:
  profileRef: env          # P0：env 兜底档案
scenarios:
  - id: fix-failing-test   # 对应 evals/fixtures/<id>/（git 夹具，跑前强制重置）
    layer: e2e
    title: 修复失败测试
    prompt: "..."
    budget: { maxSteps: 15, turnTimeoutMs: 300000, maxRunTokens: 150000 }   # 必填成本硬闸
    approvals: auto         # 挂起即程序化批准（EvalAutoApproveHub，note 留痕）
    scorers:
      - type: assertion     # 确定性断言（最高优先级，永不被 judge 否决）
        assert:
          - { type: command, run: "node --test test/", expectExit: 0 }
          - { type: fileContains, path: src/math.js, contains: "a - b" }
      - type: trajectory    # 轨迹断言（确定性启发式：错误率/同参重试/禁用工具）
        maxConsecutiveSameArgsRetries: 3
```

## 分层定价

| 层 | 触发 | 成本 |
|---|---|---|
| eval 包自身 vitest（管道自测，mock 驱动） | 每次 `pnpm test` | $0 |
| 真实模型套件（本 CLI） | 手动触发 | 真实 token（P1：基线对比/夜间） |

> ⚠️ **信任边界**：真实模型评测授予模型本机 bash 执行权（工作区=夹具 tmp 副本，但命令本身无 OS 级沙箱；bash 环境默认 safe 策略已剥离密钥类变量）。请仅在你信任的机器上运行；夜间/CI 形态建议容器化隔离（P1）。

## 新增场景

1. `evals/fixtures/<id>/` 建最小 git 夹具（≤10 文件，锁依赖，跑前强制重置）；
2. `evals/suites/*.yaml` 加场景（budget 必填；assertion 确定性断言优先，trajectory 管行为约束）；
3. 本地跑 `pnpm eval --filter <id>` 验证；发现线上翻车时按「脱敏 → 入库」转化为新场景（评测驱动循环）。
