import { describe, expect, it } from "vitest";
import { CommandRouter } from "../src/router.js";
import type { VuagentApiClient } from "../src/api-client.js";
import type { ChannelConfig, ImMessage } from "../src/types.js";

const CFG: ChannelConfig = {
  baseUrl: "http://x",
  allowedUserIds: ["u1"],
  feishu: { appId: "a", appSecret: "s" },
};

function msg(text: string, userId = "u1"): ImMessage {
  return { userId, chatId: "c1", text };
}

function fakeApi(overrides: Partial<Record<string, (...a: unknown[]) => unknown>> = {}) {
  const base = {
    listWorkspaces: async () => [{ id: "w1", name: "demo", rootPath: "/tmp" }],
    listSessions: async () => [
      {
        id: "s1",
        title: "修 bug",
        workspaceId: "w1",
        isRunning: true,
        envoyAlive: false,
        updatedAt: 2,
      },
      {
        id: "s2",
        title: "写文档",
        workspaceId: "w1",
        isRunning: false,
        envoyAlive: true,
        updatedAt: 1,
      },
    ],
    createSession: async () => ({ id: "s3", title: "新会话", workspaceId: "w1" }),
    getSession: async () => ({ id: "s1", title: "修 bug", workspaceId: "w1" }),
    abortSession: async () => undefined,
    sessionCost: async () => ({ totalTokens: 1000, totalCost: 0.2 }),
    listSuspended: async () => [
      {
        actionId: "a1",
        toolName: "bash_run",
        args: { command: "pnpm test" },
        sessionId: "s1",
        createdAt: Date.now(),
      },
    ],
    chat: async () => ({ text: "done", suspended: false, usage: "tokens 10" }),
    resolveAction: async () => undefined,
  };
  return Object.assign({}, base, overrides) as unknown as VuagentApiClient;
}

describe("CommandRouter", () => {
  it("白名单 fail-closed：空名单全拒、名单外静默忽略", async () => {
    const strictCfg = { ...CFG, allowedUserIds: [] };
    const r = new CommandRouter(fakeApi(), strictCfg);
    expect(await r.handle(msg("帮助"))).toEqual([]);
    expect(r.isAllowed("u1")).toBe(false);
  });

  it("帮助 / 工作区 / 会话命令", async () => {
    const r = new CommandRouter(fakeApi(), CFG);
    expect(r.parse("帮助").name).toBe("help");
    expect(r.parse("/ws").name).toBe("workspaces");
    expect(r.parse("进入 2")).toEqual({ name: "use", index: 2 });

    const wsReply = await r.handle(msg("工作区"));
    expect(wsReply[0].text).toContain("工作区概览");
    expect(wsReply[0].text).toContain("运行中 2");

    const listReply = await r.handle(msg("会话"));
    expect(listReply[0].text).toContain("🟢 运行中");
    expect(listReply[0].text).toContain("🚀 特使在跑");
  });

  it("进入 + 直接文本 = chat 到聚焦会话", async () => {
    let chatted: unknown;
    const api = fakeApi({
      chat: async (...a: unknown[]) => {
        chatted = a;
        return { text: "ok", suspended: false };
      },
    });
    const r = new CommandRouter(api, CFG);
    await r.handle(msg("会话"));
    const useReply = await r.handle(msg("进入 1"));
    expect(useReply[0].text).toContain("已聚焦");
    const chatReply = await r.handle(msg("继续吧"));
    expect(chatReply[0].text).toBe("ok");
    expect(chatted).toEqual(["s1", "继续吧"]);
  });

  it("无聚焦时发文本 = 开口即对话（自动建会话落管家工作区并发送）", async () => {
    const created: unknown[] = [];
    const api = fakeApi({
      listWorkspaces: async () => [{ id: "w1", name: "steward-ws", rootPath: "/tmp" }],
      createSession: async (...a: unknown[]) => {
        created.push(a);
        return { id: "s-new", title: "你好", workspaceId: "w1" };
      },
      chat: async (...a: unknown[]) => {
        // 断言发送到新会话
        expect(a[0]).toBe("s-new");
        return { text: "已开工", suspended: false };
      },
    });
    const r = new CommandRouter(api, { ...CFG, steward: { workspace: "steward-ws", mode: "steward" } });
    const reply = await r.handle(msg("你好"));
    expect(reply[0].text).toContain("已开工");
    expect(created.length).toBe(1);
    // 聚焦已建立：第二条文本直接进同一会话（不再新建）
    await r.handle(msg("继续"));
    expect(created.length).toBe(1);
  });

  it("开口即对话：无工作区时给引导回复", async () => {
    const api = fakeApi({ listWorkspaces: async () => [] });
    const r = new CommandRouter(api, CFG);
    const reply = await r.handle(msg("你好"));
    expect(reply[0].text).toContain("暂无工作区");
  });

  it("挂起命令列出待审批及摘要", async () => {
    const r = new CommandRouter(fakeApi(), CFG);
    const reply = await r.handle(msg("挂起"));
    expect(reply[0].text).toContain("待审批 1 项");
    expect(reply[0].text).toContain("pnpm test");
  });

  it("审批卡回调透传 resolveAction", async () => {
    const calls: unknown[] = [];
    const api = fakeApi({ resolveAction: async (...a: unknown[]) => { calls.push(a); } });
    const r = new CommandRouter(api, CFG);
    const reply = await r.handle({
      userId: "u1",
      chatId: "c1",
      text: "",
      action: { kind: "approval", actionId: "a1", approved: true, note: "ok" },
    });
    expect(reply[0].text).toContain("已批准");
    expect(calls).toEqual([["a1", true, "ok"]]);
  });

  it("stop 中止聚焦会话", async () => {
    const aborted: string[] = [];
    const api = fakeApi({
      abortSession: async (...a: unknown[]) => {
        aborted.push(String(a[0]));
      },
    });
    const r = new CommandRouter(api, CFG);
    await r.handle(msg("会话"));
    await r.handle(msg("进入 1"));
    const reply = await r.handle(msg("停"));
    expect(reply[0].text).toContain("中止");
    expect(aborted).toEqual(["s1"]);
  });
});
