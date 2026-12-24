import { describe, expect, it, vi } from "vitest";
import {
  PolicyActionHub,
  effectiveEscalationTimeoutMs,
  matchPolicy,
  type PolicySpec,
} from "../src/index.js";
import type { SuspendedActionInfo } from "@vuagent/server";

const autoPolicy: PolicySpec = {
  default: "deny",
  rules: [
    { id: "read-only", tools: ["read_file", "grep"], decision: "auto" },
    { id: "build", tools: ["bash"], commandPrefix: ["pnpm ", "npm run ", "node "], decision: "auto" },
    { id: "risky", tools: ["bash"], decision: "escalate" },
  ],
  escalation: { onTimeout: "deny" },
};

const flushMicrotasks = () => new Promise<void>((r) => setTimeout(r, 0));

describe("matchPolicy：规则匹配", () => {
  it("顺序首个命中生效", () => {
    const m = matchPolicy(autoPolicy, "read_file", {});
    expect(m.decision).toBe("auto");
    expect(m.ruleId).toBe("read-only");
  });

  it("commandPrefix 命中：bash 命令以前缀开头按规则裁决", () => {
    const m = matchPolicy(autoPolicy, "bash", { command: "pnpm test" });
    expect(m.decision).toBe("auto");
    expect(m.ruleId).toBe("build");
  });

  it("管道感知：每段首词都命中白名单才通过（find | wc 双段全中）", () => {
    const m = matchPolicy(
      { default: "deny", rules: [{ tools: ["bash"], commandPrefix: ["find", "wc"], decision: "auto" }] },
      "bash",
      { command: "find src -name '*.ts' | wc -l" }
    );
    expect(m.decision).toBe("auto");
  });

  it("管道感知：管道尾部计数词未列白名单 → 不通过（实测改进①场景）", () => {
    const m = matchPolicy(
      { default: "deny", rules: [{ tools: ["bash"], commandPrefix: ["find"], decision: "auto" }] },
      "bash",
      { command: "find src -name '*.ts' | wc -l" }
    );
    expect(m.decision).toBe("deny");
  });

  it("串联分段：cd && find → cd 未列白名单 → 拒（fail-closed）", () => {
    const m = matchPolicy(
      { default: "deny", rules: [{ tools: ["bash"], commandPrefix: ["find", "wc"], decision: "auto" }] },
      "bash",
      { command: "cd packages && find . -name '*.ts'" }
    );
    expect(m.decision).toBe("deny");
  });

  it("重定向不分段（已知限制）：find 2>/dev/null | wc 整段按首词判定", () => {
    const m = matchPolicy(
      { default: "deny", rules: [{ tools: ["bash"], commandPrefix: ["find", "wc"], decision: "auto" }] },
      "bash",
      { command: "find src 2>/dev/null | wc -l" }
    );
    expect(m.decision).toBe("auto");
  });

  it("commandPrefix 不命中：落到下一条规则（escalate）", () => {
    const m = matchPolicy(autoPolicy, "bash", { command: "rm -rf /" });
    expect(m.decision).toBe("escalate");
    expect(m.ruleId).toBe("risky");
  });

  it("commandPrefix 规则对无 command 入参的调用跳过", () => {
    const m = matchPolicy(autoPolicy, "bash", {});
    expect(m.decision).toBe("escalate");
  });

  it("无规则命中 → policy.default（仅 deny）", () => {
    const m = matchPolicy(autoPolicy, "terminal", {});
    expect(m.decision).toBe("deny");
    expect(m.ruleId).toBeUndefined();
  });

  it("escalate 等待语义（2026-12-24 定案）：缺省无超时，显式 cap 生效", () => {
    // 缺省：0 = 无超时（无限期等待派发方答复；整轮看门狗 budget.timeoutMs 是总闸）
    expect(effectiveEscalationTimeoutMs(autoPolicy)).toBe(0);
    // 显式 cap 生效（无人值守兜底出口）
    expect(
      effectiveEscalationTimeoutMs({
        default: "deny",
        escalation: { onTimeout: "deny", timeoutMs: 1_000 },
      })
    ).toBe(1_000);
  });
});

describe("PolicyActionHub：三道门第二道裁决", () => {
  it("auto 规则：立即批准 + 审计落账（ruleId/reason 可 grep）", async () => {
    const hub = new PolicyActionHub({ policy: autoPolicy });
    const response = await hub.waitForAction("a1", { toolName: "read_file", args: {} });
    expect(response.approved).toBe(true);
    expect(response.note).toBe("policy:auto:read-only");
    const audit = hub.drainPolicyDecisions();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actionId: "a1",
      tool: "read_file",
      decision: "auto",
      ruleId: "read-only",
      reason: "rule:read-only",
    });
  });

  it("deny 规则：立即驳回", async () => {
    const denyPolicy: PolicySpec = {
      default: "deny",
      rules: [{ id: "no-terminal", tools: ["terminal"], decision: "deny" }],
    };
    const hub = new PolicyActionHub({ policy: denyPolicy });
    const response = await hub.waitForAction("a2", { toolName: "terminal", args: {} });
    expect(response.approved).toBe(false);
    expect(response.note).toBe("policy:deny:no-terminal");
  });

  it("default deny：无规则命中时驳回且不带 ruleId", async () => {
    const hub = new PolicyActionHub({ policy: { default: "deny" } });
    const response = await hub.waitForAction("a3", { toolName: "write_file", args: {} });
    expect(response.approved).toBe(false);
    expect(response.note).toBe("policy:deny:default");
    const audit = hub.drainPolicyDecisions();
    expect(audit[0]).toMatchObject({ decision: "deny", reason: "default" });
    expect(audit[0].ruleId).toBeUndefined();
  });

  it("escalate：onEscalate 产出 suspended 信息，派发方回写批准 → 放行", async () => {
    const hub = new PolicyActionHub({ policy: autoPolicy });
    const escalations: SuspendedActionInfo[] = [];
    hub.onEscalate = (info) => escalations.push(info);

    const promise = hub.waitForAction("a4", {
      toolName: "bash",
      args: { command: "curl example.com" },
      timeoutMs: 0,
    });
    await flushMicrotasks();

    expect(escalations).toHaveLength(1);
    expect(escalations[0]).toMatchObject({
      actionId: "a4",
      toolName: "bash",
      timeoutMs: 0,
    });

    hub.resolveAction("a4", { approved: true, reason: "manual", note: "dispatcher:approve" });
    const response = await promise;
    expect(response.approved).toBe(true);

    const audit = hub.drainPolicyDecisions();
    expect(audit[0]).toMatchObject({
      actionId: "a4",
      decision: "escalate",
      ruleId: "risky",
      reason: "escalate:approved",
    });
  });

  it("escalate：派发方回写拒绝 → 驳回", async () => {
    const hub = new PolicyActionHub({ policy: autoPolicy });
    hub.onEscalate = () => {};
    const promise = hub.waitForAction("a5", {
      toolName: "bash",
      args: { command: "curl example.com" },
      timeoutMs: 0,
    });
    await flushMicrotasks();
    hub.resolveAction("a5", { approved: false, reason: "manual", note: "dispatcher:deny" });
    const response = await promise;
    expect(response.approved).toBe(false);
    expect(hub.drainPolicyDecisions()[0]?.reason).toBe("escalate:denied");
  });

  it("escalate：派发方无回写 → 策略超时收紧生效，fail-closed 驳回", async () => {
    const tightPolicy: PolicySpec = {
      default: "deny",
      rules: [{ id: "risky", tools: ["bash"], decision: "escalate" }],
      escalation: { onTimeout: "deny", timeoutMs: 50 },
    };
    const hub = new PolicyActionHub({ policy: tightPolicy });
    const escalations: SuspendedActionInfo[] = [];
    hub.onEscalate = (info) => escalations.push(info);

    const start = Date.now();
    const response = await hub.waitForAction("a6", {
      toolName: "bash",
      args: { command: "anything" },
      timeoutMs: 60_000,
    });
    const elapsed = Date.now() - start;

    expect(response.approved).toBe(false);
    expect(response.reason).toBe("timeout");
    // 收紧生效：50ms 超时而非调用方 60s
    expect(escalations[0]?.timeoutMs).toBe(50);
    expect(elapsed).toBeLessThan(2_000);
    expect(hub.drainPolicyDecisions()[0]?.reason).toBe("escalate:timeout");
  });

  it("escalate：管道关闭（abortAction）→ 驳回落账 escalate:aborted", async () => {
    const hub = new PolicyActionHub({ policy: autoPolicy });
    hub.onEscalate = () => {};
    const promise = hub.waitForAction("a7", {
      toolName: "bash",
      args: { command: "x" },
      timeoutMs: 60_000,
    });
    await flushMicrotasks();
    hub.abortAction("a7", "stdin-closed");
    const response = await promise;
    expect(response.approved).toBe(false);
    expect(response.reason).toBe("aborted");
    expect(hub.drainPolicyDecisions()[0]?.reason).toBe("escalate:aborted");
  });

  it("drainPolicyDecisions 取后清空（EnvoyReport 组装口径）", async () => {
    const hub = new PolicyActionHub({ policy: autoPolicy });
    await hub.waitForAction("a8", { toolName: "read_file", args: {} });
    expect(hub.drainPolicyDecisions()).toHaveLength(1);
    expect(hub.drainPolicyDecisions()).toHaveLength(0);
  });

  it("onEscalate 钩子抛异常不阻断挂起（fail-open）", async () => {
    const hub = new PolicyActionHub({ policy: autoPolicy });
    const errSpy = vi.fn(() => {
      throw new Error("channel broken");
    });
    hub.onEscalate = errSpy;
    const promise = hub.waitForAction("a9", {
      toolName: "bash",
      args: { command: "x" },
      timeoutMs: 0,
    });
    await flushMicrotasks();
    hub.resolveAction("a9", { approved: true, reason: "manual", note: "dispatcher:approve" });
    const response = await promise;
    expect(response.approved).toBe(true);
    expect(errSpy).toHaveBeenCalled();
  });
});
