import { describe, it, expect } from "vitest";
import { createHarnessServer } from "../src/server.js";

/**
 * M5 自主权阶梯——审批路由写入会话级 allowlist（sandbox-hardfloor-plan §8）。
 *
 * 语义：
 * - 用户点「本会话总是允许」→ 回传 scope=session → 服务端把工具名写入
 *   `session.approvalAllowlist`，后续同类调用免挂起（守卫链查表）；
 * - **硬底线永不进白名单**：即使客户端伪造 scope=session，服务端在写前用
 *   evaluateHardFloor 复判（纵深防御，不依赖 UI 是否渲染第三按钮）；
 * - 普通「批准」（无 scope）不写白名单。
 */

const H = { "content-type": "application/json" };

async function setupWithSession() {
  const server = createHarnessServer({ dbPath: ":memory:" });
  const ws = await server.workspaceRepo.create({
    name: "Ladder WS",
    rootPath: "/tmp/vuagent-ladder",
    permission: "read-write",
  });
  const session = await server.sessionRepo.create({
    workspaceId: ws.id,
    title: "Ladder Session",
    permission: "review",
  });
  return { ...server, session };
}

describe("POST /api/action：scope=session 写会话白名单（M5）", () => {
  it("scope=session 批准普通工具 → 工具名写入 session.approvalAllowlist", async () => {
    const { app, actionHub, sessionRepo, session } = await setupWithSession();
    const promise = actionHub.waitForAction("act-ladder-ok", {
      toolName: "bash_run",
      args: { command: "echo hi" },
      timeoutMs: 5000,
      sessionId: session.id,
    });

    const res = await app.request("/api/action/act-ladder-ok", {
      method: "POST",
      headers: H,
      body: JSON.stringify({
        kind: "submit",
        values: { approved: true, scope: "session" },
        meta: { editedFields: [] },
      }),
    });
    expect(res.status).toBe(200);
    const resolved = await promise;
    expect(resolved.approved).toBe(true);

    const after = await sessionRepo.get(session.id);
    expect(after?.approvalAllowlist).toEqual(["bash_run"]);
  });

  it("scope=session 但命令命中硬底线 → 拒绝写入（服务端复判，纵深防御）", async () => {
    const { app, actionHub, sessionRepo, session } = await setupWithSession();
    const promise = actionHub.waitForAction("act-ladder-floor", {
      toolName: "bash_run",
      args: { command: "rm -rf /" },
      timeoutMs: 5000,
      sessionId: session.id,
    });

    const res = await app.request("/api/action/act-ladder-floor", {
      method: "POST",
      headers: H,
      body: JSON.stringify({
        kind: "submit",
        values: { approved: true, scope: "session" },
        meta: { editedFields: [] },
      }),
    });
    expect(res.status).toBe(200);
    await promise;

    const after = await sessionRepo.get(session.id);
    expect(after?.approvalAllowlist).toBeUndefined();
  });

  it("非执行类工具（声明 interaction 的 ui_approval_card）→ 不写白名单（评审 O1 闸门）", async () => {
    const { app, actionHub, sessionRepo, session } = await setupWithSession();
    const promise = actionHub.waitForAction("act-ladder-ui", {
      toolName: "ui_approval_card",
      args: {},
      timeoutMs: 5000,
      sessionId: session.id,
    });

    await app.request("/api/action/act-ladder-ui", {
      method: "POST",
      headers: H,
      body: JSON.stringify({
        kind: "submit",
        values: { approved: true, scope: "session" },
        meta: { editedFields: [] },
      }),
    });
    await promise;

    const after = await sessionRepo.get(session.id);
    expect(after?.approvalAllowlist).toBeUndefined();
  });

  it("普通批准（无 scope）→ 不写白名单", async () => {
    const { app, actionHub, sessionRepo, session } = await setupWithSession();
    const promise = actionHub.waitForAction("act-ladder-once", {
      toolName: "bash_run",
      args: { command: "echo hi" },
      timeoutMs: 5000,
      sessionId: session.id,
    });

    await app.request("/api/action/act-ladder-once", {
      method: "POST",
      headers: H,
      body: JSON.stringify({ kind: "submit", values: { approved: true }, meta: { editedFields: [] } }),
    });
    await promise;

    const after = await sessionRepo.get(session.id);
    expect(after?.approvalAllowlist).toBeUndefined();
  });

  it("驳回（scope=session 但 approved=false）→ 不写白名单", async () => {
    const { app, actionHub, sessionRepo, session } = await setupWithSession();
    const promise = actionHub.waitForAction("act-ladder-deny", {
      toolName: "bash_run",
      args: { command: "echo hi" },
      timeoutMs: 5000,
      sessionId: session.id,
    });

    await app.request("/api/action/act-ladder-deny", {
      method: "POST",
      headers: H,
      body: JSON.stringify({
        kind: "submit",
        values: { approved: false, scope: "session", note: "no" },
        meta: { editedFields: [] },
      }),
    });
    await promise;

    const after = await sessionRepo.get(session.id);
    expect(after?.approvalAllowlist).toBeUndefined();
  });
});
