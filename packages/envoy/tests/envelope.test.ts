import { describe, expect, it } from "vitest";
import { SPEC_VERSION, parseEnvelope, type MissionBudget } from "../src/envelope.js";

/** 合法最小 envelope 构造器（测试正例基线）
 *  budget 覆盖为【整体替换】而非 spread——预算缺字段的反例必须真的缺。 */
export function validEnvelope(overrides: {
  mission?: Partial<Record<string, unknown>>;
  budget?: Partial<MissionBudget>;
  extra?: Record<string, unknown>;
} = {}): Record<string, unknown> {
  const mission: Record<string, unknown> = {
    prompt: "修复登录重试的竞态",
    workspace: "/tmp/repo",
    budget: {
      maxSteps: 40,
      maxRunTokens: 200_000,
      timeoutMs: 1_800_000,
      maxCostUsd: 1.0,
    },
    ...overrides.mission,
  };
  if (overrides.budget) mission.budget = overrides.budget;
  return {
    specVersion: SPEC_VERSION,
    mission,
    ...overrides.extra,
  };
}

describe("parseEnvelope：正例", () => {
  it("最小合法 envelope 解析通过，policy 缺省归一为全 deny", () => {
    const result = parseEnvelope(validEnvelope());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.envelope.specVersion).toBe("1");
    expect(result.envelope.mission.budget.maxSteps).toBe(40);
    expect(result.policy).toEqual({ default: "deny", rules: [], escalation: { onTimeout: "deny" } });
    expect(result.warnings).toEqual([]);
  });

  it("specVersion 次版本兼容放行（'1.2' vs 主版本 '1'）", () => {
    const raw = validEnvelope();
    raw.specVersion = "1.2";
    const result = parseEnvelope(raw);
    expect(result.ok).toBe(true);
  });

  it("顶层未知键剥除放行并记 warning（主版本内前向兼容）", () => {
    const raw = validEnvelope({ extra: { futureHint: { anything: true } } });
    const result = parseEnvelope(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings.some((w) => w.includes("futureHint"))).toBe(true);
    expect((result.envelope as Record<string, unknown>).futureHint).toBeUndefined();
  });

  it("mission 段未知键剥除放行", () => {
    const raw = validEnvelope();
    (raw.mission as Record<string, unknown>).newField = 1;
    const result = parseEnvelope(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect((result.envelope.mission as Record<string, unknown>).newField).toBeUndefined();
  });

  it("promptFile 形态合法（长文本不进 argv 的通道）", () => {
    const result = parseEnvelope(
      validEnvelope({ mission: { prompt: undefined as unknown as string, promptFile: "/tmp/mission.md" } })
    );
    expect(result.ok).toBe(true);
  });

  it("policy inline 形态解析通过并透传策略", () => {
    const raw = validEnvelope({
      extra: {
        policy: {
          inline: {
            default: "deny",
            rules: [{ id: "read-only", tools: ["read_file", "grep"], decision: "auto" }],
            escalation: { onTimeout: "deny" },
          },
        },
      },
    });
    const result = parseEnvelope(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.policy.rules?.[0]?.decision).toBe("auto");
    expect(result.policy.rules?.[0]?.id).toBe("read-only");
  });

  it("policy ref 形态解析通过（预注册解析归引擎层）", () => {
    const raw = validEnvelope({ extra: { policy: { ref: "ci-safe" } } });
    const result = parseEnvelope(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // ref 形态本层回落安全缺省；真实策略由引擎按 ref 解析
    expect(result.policy.default).toBe("deny");
  });

  it("budget 无 maxRunTokens 合法（2026-12-24 语义定案：走设置链，不设模型侧上限）", () => {
    const raw = validEnvelope({ budget: { maxSteps: 10, timeoutMs: 60_000, maxCostUsd: 1 } });
    const result = parseEnvelope(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.envelope.mission.budget.maxRunTokens).toBeUndefined();
  });

  it("missionId 注入保留（ID 统一：supervisor 注入 → executor 采用）", () => {
    const raw = validEnvelope();
    raw.missionId = "mission-1798099999999-unit";
    const result = parseEnvelope(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.envelope.missionId).toBe("mission-1798099999999-unit");
    // 缺省时无该键（直跑形态自造 id，互不干扰）
    const bare = parseEnvelope(validEnvelope());
    expect(bare.ok && bare.envelope.missionId).toBe(false || undefined);
  });

  it("Windows 盘符绝对路径合法", () => {
    const result = parseEnvelope(validEnvelope({ mission: { workspace: "C:\\repos\\demo" } }));
    expect(result.ok).toBe(true);
  });
});

describe("parseEnvelope：反例（全部 exit 4 出口）", () => {
  it("specVersion 主版本不兼容 → INCOMPATIBLE_SPEC_VERSION", () => {
    const raw = validEnvelope();
    raw.specVersion = "2";
    const result = parseEnvelope(raw);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("INCOMPATIBLE_SPEC_VERSION");
  });

  it("specVersion 缺失（旧调用方）→ 不兼容 fail-closed", () => {
    const raw = validEnvelope();
    delete raw.specVersion;
    const result = parseEnvelope(raw);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("INCOMPATIBLE_SPEC_VERSION");
  });

  it("budget 未知键严格拒绝（红线：护栏不容 fail-open）", () => {
    const raw = validEnvelope();
    (raw.mission as Record<string, unknown>).budget = {
      maxSteps: 10,
      maxRunTokens: 100_000,
      timeoutMs: 60_000,
      maxCostUsd: 0.5,
      escalationTimeoutMs: 600_000, // 预算询问等待上限（合法键，不误伤）
      maxWallhack: 999, // 未知键
    };
    const result = parseEnvelope(raw);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toContain("maxWallhack");
    expect(result.code).toBe("INVALID_SPEC");
  });

  it.each([
    ["缺 maxSteps", { maxRunTokens: 200_000, timeoutMs: 60_000, maxCostUsd: 1 }],
    ["缺 timeoutMs", { maxSteps: 10, maxRunTokens: 200_000, maxCostUsd: 1 }],
    ["缺 maxCostUsd", { maxSteps: 10, maxRunTokens: 200_000, timeoutMs: 60_000 }],
    ["maxCostUsd=0", { maxSteps: 10, maxRunTokens: 200_000, timeoutMs: 60_000, maxCostUsd: 0 }],
  ])("budget %s → INVALID_SPEC（无预算不启动）", (_name, budget) => {
    const raw = validEnvelope({ budget: budget as Partial<MissionBudget> });
    const result = parseEnvelope(raw);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("INVALID_SPEC");
  });

  it("prompt 与 promptFile 均缺省 → INVALID_SPEC", () => {
    const raw = validEnvelope({ mission: { prompt: undefined as unknown as string } });
    const result = parseEnvelope(raw);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("INVALID_SPEC");
    expect(result.errors[0]).toContain("恰好提供其一");
  });

  it("prompt 与 promptFile 同时提供 → INVALID_SPEC", () => {
    const raw = validEnvelope({ mission: { promptFile: "/tmp/mission.md" } });
    const result = parseEnvelope(raw);
    expect(result.ok).toBe(false);
  });

  it("workspace 相对路径 → INVALID_SPEC", () => {
    const result = parseEnvelope(validEnvelope({ mission: { workspace: "relative/path" } }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]).toContain("绝对路径");
  });

  it("channel.report=file 而缺 reportFile → INVALID_SPEC", () => {
    const raw = validEnvelope({
      extra: { channel: { report: "file", progress: "none" } },
    });
    const result = parseEnvelope(raw);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]).toContain("reportFile");
  });

  it("policy 同时给 inline 与 ref 的越界形态 → 校验拒绝（Union 无匹配）", () => {
    const raw = validEnvelope({
      extra: { policy: { ref: "ci-safe", inline: { default: "deny" } } },
    });
    const result = parseEnvelope(raw);
    expect(result.ok).toBe(false);
  });

  it("policy 非法 decision 字面量 → INVALID_SPEC", () => {
    const raw = validEnvelope({
      extra: {
        policy: {
          inline: { default: "deny", rules: [{ tools: ["bash"], decision: "yolo" }] },
        },
      },
    });
    const result = parseEnvelope(raw);
    expect(result.ok).toBe(false);
  });

  it("非对象输入 → INVALID_SPEC", () => {
    expect(parseEnvelope("string").ok).toBe(false);
    expect(parseEnvelope([1, 2]).ok).toBe(false);
    expect(parseEnvelope(null).ok).toBe(false);
  });
});

describe("mission.permission 三档（2026-12-24 派发时设定）", () => {
  it("合法值透传 mission.permission", () => {
    for (const permission of ["auto", "review", "read-only"] as const) {
      const env = validEnvelope({ mission: { ...(validEnvelope().mission as Record<string, unknown>), permission } });
      const parsed = parseEnvelope(env);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(parsed.envelope.mission.permission).toBe(permission);
    }
  });

  it("缺省无 permission 字段（向后兼容 review 语义）", () => {
    const parsed = parseEnvelope(validEnvelope());
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.envelope.mission.permission).toBeUndefined();
  });

  it("非法值 → INVALID_SPEC fail-closed", () => {
    const env = validEnvelope({
      mission: { ...(validEnvelope().mission as Record<string, unknown>), permission: "yolo" },
    });
    const parsed = parseEnvelope(env);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.code).toBe("INVALID_SPEC");
  });
});
