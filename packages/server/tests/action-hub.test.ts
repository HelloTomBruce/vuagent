import { describe, it, expect, vi } from "vitest";
import { ActionHub } from "../src/core/action-hub.js";

describe("ActionHub (HITL Interruption & Resume)", () => {
  it("should suspend and resolve when external action submitted", async () => {
    const hub = new ActionHub();
    const actionId = "call-123";

    const promise = hub.waitForAction(actionId, {
      toolName: "ui_approval_card",
      args: { title: "Deploy to Prod" },
      timeoutMs: 5000,
    });

    const suspended = hub.getSuspended(actionId);
    expect(suspended).toBeDefined();
    expect(suspended?.toolName).toBe("ui_approval_card");

    const resolved = hub.resolveAction(actionId, {
      approved: true,
      note: "LGTM",
    });
    expect(resolved).toBe(true);

    const result = await promise;
    expect(result.approved).toBe(true);
    expect(result.note).toBe("LGTM");
    expect(hub.getSuspended(actionId)).toBeUndefined();
  });

  it("should auto-resolve with timeout when no decision made", async () => {
    vi.useFakeTimers();
    const hub = new ActionHub();
    const actionId = "call-timeout";

    const promise = hub.waitForAction(actionId, {
      toolName: "bash_run",
      args: { command: "rm -rf /" },
      timeoutMs: 1000,
    });

    vi.advanceTimersByTime(1050);

    const result = await promise;
    expect(result.approved).toBe(false);
    expect(result.reason).toBe("timeout");

    vi.useRealTimers();
  });

  it("should abort suspended action with custom reason", async () => {
    const hub = new ActionHub();
    const actionId = "call-abort";

    const promise = hub.waitForAction(actionId, {
      toolName: "bash_run",
      args: {},
      timeoutMs: 5000,
    });

    const aborted = hub.abortAction(actionId, "User cancelled conversation");
    expect(aborted).toBe(true);

    const result = await promise;
    expect(result.approved).toBe(false);
    expect(result.reason).toBe("aborted");
    expect(result.note).toBe("User cancelled conversation");
  });

  it("TASK-089：envelope 字段随 resolveAction 流转（formData 已标注退役）", async () => {
    const hub = new ActionHub();
    const actionId = "call-envelope";

    const promise = hub.waitForAction(actionId, {
      toolName: "deploy_form",
      args: {},
      timeoutMs: 5000,
    });

    const envelope = {
      kind: "submit" as const,
      values: { env: "prod", replicas: 3 },
      meta: { editedFields: ["replicas"] },
    };
    hub.resolveAction(actionId, { approved: true, envelope });

    const result = await promise;
    expect(result.envelope).toEqual(envelope);
    expect(result.formData).toBeUndefined();
  });
});

describe("waitForAction 无超时形态（envoy 编排语义，2026-12-24）", () => {
  it("timeoutMs=0 → 不设超时定时器，无限期等待直到 resolve", async () => {
    const hub = new ActionHub();
    const promise = hub.waitForAction("act-0", {
      toolName: "bash_run",
      args: { command: "x" },
      timeoutMs: 0,
    });
    // 300ms 内不得自动 deny（旧默认 180s 的即时性此处用短窗证伪）
    let settled = false;
    void promise.then(() => (settled = true));
    await new Promise((r) => setTimeout(r, 300));
    expect(settled).toBe(false);
    expect(hub.hasPending("act-0")).toBe(true);

    hub.resolveAction("act-0", { approved: true, reason: "manual", note: "dispatcher" });
    const response = await promise;
    expect(response.approved).toBe(true);
  });
});
