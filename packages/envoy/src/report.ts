import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

/**
 * EnvoyReport 契约（envoy-design.md §4.2）——mission 终态复命。
 * 结束前向 channel.report 指定通道输出一行 JSON（serializeReport 保证单行 + 换行）。
 * 红线：密钥永不入 report；模型侧只出现 provider/model 名 + token 数 + 成本。
 */

export const ReportStatusSchema = Type.Union([
  Type.Literal("completed"),
  Type.Literal("failed"),
  Type.Literal("budget_exhausted"),
  Type.Literal("approval_denied"),
  Type.Literal("cancelled"),
]);

export type ReportStatus = Static<typeof ReportStatusSchema>;

/** 复用 server finish-task 的 finishReason 口径，补 cancelled（exit 130 伴随态） */
export const FinishReasonSchema = Type.Union([
  Type.Literal("explicit"),
  Type.Literal("natural"),
  Type.Literal("truncated"),
  Type.Literal("cancelled"),
]);

export type FinishReason = Static<typeof FinishReasonSchema>;

export const ReportMetricsSchema = Type.Object(
  {
    steps: Type.Integer({ minimum: 0 }),
    tokensIn: Type.Integer({ minimum: 0 }),
    tokensOut: Type.Integer({ minimum: 0 }),
    costUsd: Type.Number({ minimum: 0 }),
    wallMs: Type.Integer({ minimum: 0 }),
    toolCalls: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false }
);

export type ReportMetrics = Static<typeof ReportMetricsSchema>;

export const PolicyDecisionRecordSchema = Type.Object(
  {
    actionId: Type.String({ minLength: 1 }),
    tool: Type.String({ minLength: 1 }),
    decision: Type.Union([
      Type.Literal("auto"),
      Type.Literal("deny"),
      Type.Literal("escalate"),
    ]),
    ruleId: Type.Optional(Type.String({ maxLength: 128 })),
    reason: Type.Optional(Type.String({ maxLength: 1_000 })),
    /**
     * 预算追加载荷（budget-softlanding-design §6，TASK-177 审计持久化）：
     * budget_request 询问 approve 时随裁决落账——report/policyDecisions 可回放
     * 「谁在何时给特使加了多少预算」（patch 后的绝对上限）。
     */
    budgetPatch: Type.Optional(
      Type.Object(
        {
          maxSteps: Type.Optional(Type.Integer({ minimum: 1 })),
          maxRunTokens: Type.Optional(Type.Integer({ minimum: 1_000 })),
          timeoutMs: Type.Optional(Type.Integer({ minimum: 1_000 })),
          maxCostUsd: Type.Optional(Type.Number({ exclusiveMinimum: 0 })),
        },
        { additionalProperties: false }
      )
    ),
  },
  { additionalProperties: false }
);

export type PolicyDecisionRecord = Static<typeof PolicyDecisionRecordSchema>;

export const EnvoyReportSchema = Type.Object(
  {
    reportVersion: Type.Literal("1"),
    mission: Type.Object(
      {
        title: Type.Optional(Type.String({ maxLength: 200 })),
        workspace: Type.String({ minLength: 1 }),
      },
      { additionalProperties: false }
    ),
    status: ReportStatusSchema,
    finishReason: FinishReasonSchema,
    /** 模型自述（finish_task args 透传；natural/truncated/cancelled 时可缺省） */
    summary: Type.Optional(Type.String({ maxLength: 20_000 })),
    deliverables: Type.Optional(Type.Array(Type.Unknown(), { maxItems: 256 })),
    artifacts: Type.Optional(
      Type.Array(
        Type.Object(
          {
            path: Type.String({ minLength: 1, maxLength: 4_096 }),
            kind: Type.Optional(Type.String({ maxLength: 64 })),
          },
          { additionalProperties: false }
        ),
        { maxItems: 256 }
      )
    ),
    /** mission 会话在 missions.db 的 id——P1 观测面回放入口 */
    sessionId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    metrics: ReportMetricsSchema,
    policyDecisions: Type.Optional(
      Type.Array(PolicyDecisionRecordSchema, { maxItems: 1_000 })
    ),
    error: Type.Optional(
      Type.Object(
        {
          code: Type.String({ minLength: 1, maxLength: 128 }),
          message: Type.String({ maxLength: 4_000 }),
        },
        { additionalProperties: false }
      )
    ),
  },
  { additionalProperties: false }
);

export type EnvoyReport = Static<typeof EnvoyReportSchema>;

/** 序列化：单行 JSON + 换行（stdout 消费方按行切分） */
export function serializeReport(report: EnvoyReport): string {
  return `${JSON.stringify(report)}\n`;
}

/** 派发方侧解析：永不抛异常；校验失败给出行级错误（不假设残缺行的原因） */
export function parseReport(raw: string): { ok: true; report: EnvoyReport } | { ok: false; errors: string[] } {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    return { ok: false, errors: [`report 不是合法 JSON: ${(err as Error).message}`] };
  }
  if (Value.Check(EnvoyReportSchema, json)) {
    return { ok: true, report: json as EnvoyReport };
  }
  return {
    ok: false,
    errors: [...Value.Errors(EnvoyReportSchema, json)].map((e) => `${e.path}: ${e.message}`),
  };
}
