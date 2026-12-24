import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY, PolicySpecSchema, PolicyInputSchema } from "../src/policy.js";
import { Value } from "@sinclair/typebox/value";

describe("策略 DSL 契约（红线：default 仅 deny）", () => {
  it("DEFAULT_POLICY 是全 deny 安全缺省", () => {
    expect(DEFAULT_POLICY.default).toBe("deny");
    expect(DEFAULT_POLICY.rules).toEqual([]);
    expect(DEFAULT_POLICY.escalation?.onTimeout).toBe("deny");
  });

  it("default: auto 不被 schema 接受（放宽是未来主版本契约增量）", () => {
    const ok = Value.Check(PolicySpecSchema, {
      default: "auto",
      rules: [],
    });
    expect(ok).toBe(false);
  });

  it("合法策略：规则带 commandPrefix 与缺省 id", () => {
    const policy = {
      default: "deny",
      rules: [
        { tools: ["read_file"], decision: "auto" },
        { id: "build", tools: ["bash"], commandPrefix: ["pnpm ", "npm run "], decision: "auto" },
        { tools: ["bash"], decision: "escalate" },
      ],
      escalation: { onTimeout: "deny" },
    };
    expect(Value.Check(PolicySpecSchema, policy)).toBe(true);
  });

  it("onTimeout 仅允许 deny（fail-closed）", () => {
    expect(
      Value.Check(PolicySpecSchema, { default: "deny", escalation: { onTimeout: "deny" } })
    ).toBe(true);
    expect(
      Value.Check(PolicySpecSchema, { default: "deny", escalation: { onTimeout: "approve" } })
    ).toBe(false);
  });

  it("escalation.timeoutMs 是 §3.1 白名单覆盖键（信封路径地板 1s；引擎直注入不受此限）", () => {
    expect(
      Value.Check(PolicySpecSchema, { default: "deny", escalation: { onTimeout: "deny", timeoutMs: 1_000 } })
    ).toBe(true);
    expect(
      Value.Check(PolicySpecSchema, { default: "deny", escalation: { timeoutMs: 999 } })
    ).toBe(false);
    expect(
      Value.Check(PolicySpecSchema, { default: "deny", escalation: { timeoutMs: 601_000 } })
    ).toBe(false);
  });

  it("rules 空数组合法（显式全 deny）", () => {
    expect(Value.Check(PolicySpecSchema, { default: "deny", rules: [] })).toBe(true);
  });

  it("规则 id 必须是 kebab-case（审计标识口径）", () => {
    expect(
      Value.Check(PolicyInputSchema, { inline: { default: "deny", rules: [{ id: "Bad_ID", tools: ["x"], decision: "auto" }] } })
    ).toBe(false);
    expect(
      Value.Check(PolicyInputSchema, { inline: { default: "deny", rules: [{ id: "read-only", tools: ["x"], decision: "auto" }] } })
    ).toBe(true);
  });

  it("空 rules 数组满足 minItems 语义（无 minItems 约束，显式空合法）", () => {
    expect(Value.Check(PolicyInputSchema, { ref: "ci-safe" })).toBe(true);
    expect(Value.Check(PolicyInputSchema, { inline: { default: "deny" } })).toBe(true);
  });
});
