import { Type, type Static } from "@sinclair/typebox";

/**
 * 策略 DSL 契约（envoy-design.md §6.2）。
 *
 * 三道门串联中的第二道门：per-tool requiresApproval（第零道，server 既有配置）
 * → defaultPermissionMode（第一道）→ 本策略（第二道裁决）。
 * 红线：default 仅允许 "deny"——未声明的危险动作一律拒绝；无策略 =
 * normalizePolicy 得到全 deny，mission 至多使用不进审批流的只读工具。
 * 放宽 default 是未来的契约增量（需升 specVersion 主版本），不预设。
 */

export const PolicyDecisionSchema = Type.Union([
  Type.Literal("auto"),
  Type.Literal("deny"),
  Type.Literal("escalate"),
]);

export type PolicyDecision = Static<typeof PolicyDecisionSchema>;

export const PolicyRuleSchema = Type.Object(
  {
    /** 审计用规则标识（policyDecisions.ruleId 透传）；缺省由引擎按 "rule-<index>" 生成 */
    id: Type.Optional(
      Type.String({ pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$", maxLength: 64 })
    ),
    /** 规则命中的工具名集合（与 requiresApproval/permissionMode 判定同名空间） */
    tools: Type.Array(Type.String({ minLength: 1, maxLength: 128 }), {
      minItems: 1,
      maxItems: 64,
    }),
    /**
     * 可选命令前缀白名单（仅 bash 类工具有意义）：工具入参命中任一前缀才按本规则
     * 裁决，否则继续向下匹配规则表 / 落 default。
     */
    commandPrefix: Type.Optional(
      Type.Array(Type.String({ minLength: 1, maxLength: 256 }), {
        minItems: 1,
        maxItems: 32,
      })
    ),
    decision: PolicyDecisionSchema,
  },
  { additionalProperties: false }
);

export type PolicyRule = Static<typeof PolicyRuleSchema>;

export const PolicySpecSchema = Type.Object(
  {
    /** 未命中任何规则时的裁决。红线：仅 "deny"。 */
    default: Type.Literal("deny"),
    rules: Type.Optional(Type.Array(PolicyRuleSchema, { maxItems: 64 })),
    escalation: Type.Optional(
      Type.Object(
        {
          /**
           * escalate 等待派发方裁决的超时出口。P0 仅 "deny"（fail-closed）；
           * "approve" 之类放宽项是未来契约增量，不预设。
           */
          onTimeout: Type.Optional(Type.Literal("deny")),
          /**
           * escalate 等待上限（ms）——§3.1 白名单覆盖键之一：与调用方传入的
           * approvalTimeoutMs 取 min（只收紧不放宽），超时按 onTimeout 裁决。
           */
          timeoutMs: Type.Optional(Type.Integer({ minimum: 1_000, maximum: 600_000 })),
        },
        { additionalProperties: false }
      )
    ),
  },
  { additionalProperties: false }
);

export type PolicySpec = Static<typeof PolicySpecSchema>;

/** 无策略时的安全缺省：全 deny + 超时 deny（红线 fail-closed，不依赖调用方记得声明）。
 *  satisfies 保持字面量窄化——经 Object.freeze 泛型不会被拓宽为 string。 */
export const DEFAULT_POLICY = Object.freeze({
  default: "deny",
  rules: [],
  escalation: { onTimeout: "deny" },
} satisfies PolicySpec);

/** envelope 里 policy 字段的两种形态：预注册引用 或 内联 DSL */
export const PolicyInputSchema = Type.Union([
  Type.Object(
    { inline: PolicySpecSchema },
    { additionalProperties: false, required: ["inline"] }
  ),
  Type.Object(
    { ref: Type.String({ minLength: 1, maxLength: 128 }) },
    { additionalProperties: false, required: ["ref"] }
  ),
]);

export type PolicyInput = Static<typeof PolicyInputSchema>;
