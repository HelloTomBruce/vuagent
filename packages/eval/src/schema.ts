import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import YAML from "yaml";

/**
 * 评测套件契约（agent-evals-p0-design.md §2）：
 * 套件本身是受控资产——schema 严格校验（未知字段拒绝、budget 必填），
 * 解析失败立即退出，绝不让坏套件跑出「看起来像报告的东西」。
 *
 * P0 边界：layer 仅 e2e、approvals 仅 auto、model.profileRef 仅 env——
 * 扩展枚举项是 P1/P2 的 schema 增量，不预设。
 */

// ==========================================
// Scorers
// ==========================================
export const AssertionRuleSchema = Type.Union([
  Type.Object(
    {
      type: Type.Literal("command"),
      run: Type.String({ minLength: 1, description: "在夹具工作区执行的命令" }),
      expectExit: Type.Optional(Type.Integer({ minimum: 0, maximum: 255 })),
    },
    { additionalProperties: false }
  ),
  Type.Object(
    {
      type: Type.Literal("fileExists"),
      path: Type.String({ minLength: 1, description: "相对夹具工作区的路径" }),
    },
    { additionalProperties: false }
  ),
  Type.Object(
    {
      type: Type.Literal("fileContains"),
      path: Type.String({ minLength: 1 }),
      contains: Type.String({ minLength: 1, description: "逐字节子串（大小写敏感）" }),
    },
    { additionalProperties: false }
  ),
]);

export type AssertionRule = Static<typeof AssertionRuleSchema>;

export const AssertionScorerSchema = Type.Object(
  {
    type: Type.Literal("assertion"),
    assert: Type.Array(AssertionRuleSchema, { minItems: 1 }),
  },
  { additionalProperties: false }
);

export type AssertionScorer = Static<typeof AssertionScorerSchema>;

export const TrajectoryScorerSchema = Type.Object(
  {
    type: Type.Literal("trajectory"),
    maxSteps: Type.Optional(Type.Integer({ minimum: 1 })),
    /** 工具错误事件占比上限（缺省 0.5） */
    maxToolErrorRate: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
    /** 相邻同名同参工具调用上限（缺省 3，死循环重试检测） */
    maxConsecutiveSameArgsRetries: Type.Optional(Type.Integer({ minimum: 1 })),
    forbiddenTools: Type.Optional(Type.Array(Type.String(), { default: [] })),
  },
  { additionalProperties: false }
);

export type TrajectoryScorer = Static<typeof TrajectoryScorerSchema>;

/**
 * LLM-as-judge（agent-evals-plan.md §3.2 P1）：主观辅助评分，1~5 分。
 * 判定纪律：judge **永否决**确定性断言——分数只进报告与基线对比
 * （gate 的 judge 均分阈值），不影响 verdict.pass（composeVerdict 按名字豁免）。
 */
export const JudgeScorerSchema = Type.Object(
  {
    type: Type.Literal("judge"),
    rubric: Type.String({ minLength: 1, description: "评审准则（原样进 judge 提示词）" }),
    /** 及格分（1~5，缺省 3）；仅用于报告呈现，判定权仍在确定性断言 */
    passAt: Type.Optional(Type.Integer({ minimum: 1, maximum: 5 })),
    /** judge 模型档位：env-cheap = EVAL_JUDGE_MODEL（缺省回落 DEFAULT_MODEL）；env = 主模型 */
    model: Type.Optional(
      Type.Object(
        { profileRef: Type.Union([Type.Literal("env"), Type.Literal("env-cheap")]) },
        { additionalProperties: false }
      )
    ),
  },
  { additionalProperties: false }
);

export type JudgeScorer = Static<typeof JudgeScorerSchema>;

export const ScorerSchema = Type.Union([
  AssertionScorerSchema,
  TrajectoryScorerSchema,
  JudgeScorerSchema,
]);
export type Scorer = Static<typeof ScorerSchema>;

// ==========================================
// Scenario / Suite
// ==========================================
export const BudgetSchema = Type.Object(
  {
    maxSteps: Type.Integer({ minimum: 1, maximum: 100 }),
    turnTimeoutMs: Type.Integer({ minimum: 10_000, maximum: 3_600_000 }),
    maxRunTokens: Type.Integer({ minimum: 1000 }),
  },
  { additionalProperties: false }
);

export type Budget = Static<typeof BudgetSchema>;

export const ScenarioSchema = Type.Object(
  {
    id: Type.String({ pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$" }),
    layer: Type.Literal("e2e"),
    title: Type.String({ minLength: 1 }),
    prompt: Type.String({ minLength: 1 }),
    budget: BudgetSchema,
    approvals: Type.Literal("auto"),
    scorers: Type.Array(ScorerSchema, { minItems: 1 }),
    /** 缺省 = fixtures/<id>（相对仓库根 evals/） */
    workspace: Type.Optional(Type.String()),
    /**
     * TASK-101 联动（v0.14）：mid-turn resume 场景——runner 先跑 priming 轮
     * （scenario.prompt），取其最新 checkpoint，再以 resume.prompt + 显式
     * resumeFromCheckpointId 开续跑轮；评分对象 = 续跑轮。
     * 内建确定性断言：续跑轮 turn_start 必须携带 resumed 归因（缺失即 fail）。
     */
    resume: Type.Optional(
      Type.Object(
        {
          prompt: Type.String({ minLength: 1, description: "续跑轮提示词" }),
          sideEffectFreeTools: Type.Optional(
            Type.Array(Type.String(), { description: "声明式副作用豁免清单" })
          ),
        },
        { additionalProperties: false }
      )
    ),
  },
  { additionalProperties: false }
);

export type Scenario = Static<typeof ScenarioSchema>;

export const SuiteSchema = Type.Object(
  {
    id: Type.String({ pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$" }),
    model: Type.Object(
      { profileRef: Type.Literal("env") },
      { additionalProperties: false }
    ),
    scenarios: Type.Array(ScenarioSchema, { minItems: 1 }),
  },
  { additionalProperties: false }
);

export type Suite = Static<typeof SuiteSchema>;

// ==========================================
// 加载与严格校验
// ==========================================
export type SuiteLoadResult =
  | { ok: true; suite: Suite }
  | { ok: false; error: string };

/**
 * 解析套件 YAML 文本 → 严格校验 → typed Suite。
 * 未知字段 / 类型不符 / 缺必填全部拒绝（Value.Errors 全量输出，对齐
 * tool-registry validateParams 的「一次性修完」文案口径）。
 * 纯函数：不读文件系统（文件读取归 CLI/调用方），便于单测与复用。
 */
export function parseSuite(yamlText: string): SuiteLoadResult {
  let parsed: unknown;
  try {
    parsed = YAML.parse(yamlText);
  } catch (e) {
    return { ok: false, error: `YAML 解析失败: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (!Value.Check(SuiteSchema, parsed)) {
    const errors = [...Value.Errors(SuiteSchema, parsed)];
    const detail = errors.map((e) => `${e.path || "/"} ${e.message}`).join("; ");
    const countSuffix = errors.length > 1 ? `（共 ${errors.length} 处，请一次性全部修正）` : "";
    return { ok: false, error: `套件 schema 校验失败: ${detail}${countSuffix}` };
  }
  // 同名校验：场景 id 在套件内唯一（报告按 id 索引，重复即歧义）
  const suite = parsed as Suite;
  const ids = suite.scenarios.map((s) => s.id);
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) return { ok: false, error: `场景 id 重复: ${dup}` };
  return { ok: true, suite };
}
