import { describe, expect, it } from "vitest";
import { parseSuite } from "../src/schema.js";

/** 合法最小套件（两条场景，覆盖两种 scorer） */
const VALID_YAML = `
id: core
model:
  profileRef: env
scenarios:
  - id: fix-failing-test
    layer: e2e
    title: 修复失败测试
    prompt: "跑测试，修复失败用例，不得破坏其他测试"
    budget: { maxSteps: 20, turnTimeoutMs: 600000, maxRunTokens: 200000 }
    approvals: auto
    scorers:
      - type: assertion
        assert:
          - { type: command, run: "pnpm test", expectExit: 0 }
          - { type: fileContains, path: src/auth.ts, contains: "rate limit" }
  - id: greeter-function
    layer: e2e
    title: 从零实现
    prompt: "实现 greet 函数并写测试"
    budget: { maxSteps: 15, turnTimeoutMs: 300000, maxRunTokens: 150000 }
    approvals: auto
    scorers:
      - type: assertion
        assert:
          - { type: fileExists, path: src/greet.ts }
      - type: trajectory
        maxToolErrorRate: 0.3
        forbiddenTools: [web_fetch]
`;

describe("parseSuite（套件契约严格校验）", () => {
  it("合法套件解析为 typed Suite（budget/scorers 字段齐备）", () => {
    const result = parseSuite(VALID_YAML);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.suite.id).toBe("core");
    expect(result.suite.model.profileRef).toBe("env");
    expect(result.suite.scenarios).toHaveLength(2);
    expect(result.suite.scenarios[0].budget).toEqual({
      maxSteps: 20,
      turnTimeoutMs: 600000,
      maxRunTokens: 200000,
    });
    // union scorer 按字面量收窄
    expect(result.suite.scenarios[0].scorers[0].type).toBe("assertion");
    expect(result.suite.scenarios[1].scorers[1].type).toBe("trajectory");
  });

  it("坏 YAML → 拒绝并带原因", () => {
    const result = parseSuite("id: [unclosed");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("YAML 解析失败");
  });

  it("未知字段拒绝（additionalProperties: false）——场景级与顶层各验一处", () => {
    // 场景级未知字段（缩进正确的 YAML 层合法，schema 层拒绝）
    const scenarioExtra = VALID_YAML.replace(
      "    approvals: auto",
      "    approvals: auto\n    extraScenarioField: 1"
    );
    const r1 = parseSuite(scenarioExtra);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.error).toContain("schema 校验失败");
    // 顶层未知字段（顶格追加，YAML 层合法）
    const r2 = parseSuite(`${VALID_YAML}\nextraTopLevel: 1\n`);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error).toContain("schema 校验失败");
  });

  it("缺 budget 拒绝（成本硬闸是必填契约）", () => {
    const noBudget = VALID_YAML.replace(/budget: \{ maxSteps: 20, turnTimeoutMs: 600000, maxRunTokens: 200000 \}\n/, "");
    const result = parseSuite(noBudget);
    expect(result.ok).toBe(false);
  });

  it("未知 layer / 非 auto approvals 拒绝（P0 枚举边界）", () => {
    expect(parseSuite(VALID_YAML.replace("layer: e2e", "layer: step")).ok).toBe(false);
    expect(parseSuite(VALID_YAML.replace("approvals: auto", "approvals: manual")).ok).toBe(false);
  });

  it("无 scorer 场景拒绝（minItems 1）", () => {
    const noScorer = VALID_YAML.replace(
      /      - type: assertion\n        assert:\n          - \{ type: fileExists, path: src\/greet\.ts \}\n      - type: trajectory\n        maxToolErrorRate: 0\.3\n        forbiddenTools: \[web_fetch\]\n/,
      "      scorersPlaceholder: true\n"
    );
    expect(parseSuite(noScorer).ok).toBe(false);
  });

  it("场景 id 重复 → 拒绝（报告按 id 索引）", () => {
    const dup = VALID_YAML.replace("id: greeter-function", "id: fix-failing-test");
    const result = parseSuite(dup);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("场景 id 重复");
  });
});
