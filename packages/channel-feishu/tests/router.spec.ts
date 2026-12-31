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
    expect(r.parse("进入 2")).toEqual({ name: "use", arg: 2 });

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

  it("开口即对话：无工作区时抛错（transport 兜底回执给用户）", async () => {
    const api = fakeApi({ listWorkspaces: async () => [] });
    const r = new CommandRouter(api, CFG);
    await expect(r.handle(msg("你好"))).rejects.toThrow("未配置管家工作区");
  });

  it("未配置管家工作区但服务上有工作区：报错并列出可用清单（绝不静默落第一个）", async () => {
    const api = fakeApi();
    const r = new CommandRouter(api, CFG); // CFG 无 steward
    await expect(r.handle(msg("你好"))).rejects.toThrow(/未配置管家工作区[\s\S]*demo/);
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

describe("投递语义（契约 2）", () => {
  it("并发两条无聚焦消息只建一个会话（in-flight 合并），两条消息进同一会话", async () => {
    let created = 0;
    const chatCalls: Array<[string, string]> = [];
    const api = fakeApi({
      createSession: async () => {
        created++;
        await new Promise((r) => setTimeout(r, 20)); // 模拟创建延迟（竞态窗口）
        return { id: "s3", title: "新会话", workspaceId: "w1" };
      },
      chat: async (...a: unknown[]) => {
        chatCalls.push([String(a[0]), String(a[1])]);
        return { text: "done", suspended: false };
      },
    });
    const r = new CommandRouter(api, { ...CFG, steward: { workspace: "w1", mode: "steward" } });
    const [r1, r2] = await Promise.all([r.handle(msg("第一条")), r.handle(msg("第二条"))]);
    expect(created).toBe(1); // 只建一个会话
    expect(chatCalls.map(([id]) => id)).toEqual(["s3", "s3"]); // 两条消息进同一会话
    expect(r1[0].text).toContain("done");
    expect(r2[0].text).toContain("done");
  });

  it("管家工作区不匹配时抛错（由 transport 兜底回执），不再静默落第一个", async () => {
    const api = fakeApi({
      listWorkspaces: async () => [{ id: "w1", name: "demo", rootPath: "/tmp" }],
    });
    const r = new CommandRouter(api, { ...CFG, steward: { workspace: "不存在的目录" } });
    await expect(r.handle(msg("随便聊"))).rejects.toThrow("不存在的目录");
  });
});

describe("落点策略唯一化（契约 3）", () => {
  it("/new 落配置的管家工作区（不是列表第一个）；无参「会话」不再隐式改写落点", async () => {
    const created: Array<{ ws: string; mode?: string }> = [];
    const api = fakeApi({
      listWorkspaces: async () => [
        { id: "w1", name: "第一个", rootPath: "/a" },
        { id: "w2", name: "管家目录", rootPath: "/b" },
      ],
      createSession: async (...a: unknown[]) => {
        created.push({ ws: String(a[0]), mode: a[2] as string | undefined });
        return { id: "s9", title: "新", workspaceId: String(a[0]) };
      },
    });
    const r = new CommandRouter(api, { ...CFG, steward: { workspace: "管家目录", mode: "steward" } });
    await r.handle(msg("会话")); // 列表（旧行为会隐式把落点写成 w1）
    const reply = await r.handle(msg("新建"));
    expect(reply[0].text).toContain("管家目录"); // /new 落管家目录而非第一个
    expect(created).toEqual([{ ws: "w2", mode: "steward" }]);
  });

  it("/new 未配置管家工作区 → 显式报错文本（不静默）", async () => {
    const r = new CommandRouter(fakeApi(), CFG);
    const reply = await r.handle(msg("新建"));
    expect(reply[0].text).toContain("未配置管家工作区");
  });
});

describe("「结论」命令", () => {
  it("无聚焦 → 引导；不带轮号 → 各轮清单；带轮号 → 完整结论", async () => {
    const r = new CommandRouter(fakeApi(), { ...CFG, steward: { workspace: "w1" } });
    await expect(r.handle(msg("结论"))).resolves.toEqual([
      { kind: "text", text: expect.stringContaining("没有聚焦") },
    ] as never);

    // 聚焦 s1 后：注入 SessionState（宿主职责，router 只读）
    await r.handle(msg("会话"));
    await r.handle(msg("进入 1"));
    const { SessionState } = await import("../src/session-state.js");
    const st = new SessionState();
    st.observe({ type: "text_delta", delta: "第一轮：完成了 A" });
    st.observe({ type: "turn_end" });
    st.observe({ type: "text_delta", delta: "第二轮：完成了 B，细节很多很多" + "x".repeat(200) });
    st.observe({ type: "turn_end" });
    r.sessionStates.set("s1", st);

    const list = await r.handle(msg("结论"));
    expect(list[0].text).toContain("共 2 轮");
    expect(list[0].text).toContain("第一轮：完成了 A");
    expect(list[0].text).toContain("…"); // 截断标记

    const detail = await r.handle(msg("结论 2"));
    expect(detail[0].text).toContain("第 2 轮结论");
    expect(detail[0].text).toContain("完成了 B");

    const miss = await r.handle(msg("结论 9"));
    expect(miss[0].text).toContain("没有结论");
  });
});

describe("自然语式命令归一（否则会被当对话发给 agent）", () => {
  it("「看第 2 轮的结论」/「第2轮结论」/「看结论」→ 结论命令；「看到结果了吗」仍是对话", () => {
    const r = new CommandRouter(fakeApi(), { ...CFG, steward: { workspace: "w1" } });
    const p = (text: string) => r.parse(text);
    expect(p("看第 2 轮的结论")).toEqual({ name: "conclusion", arg: 2 });
    expect(p("第2轮结论")).toEqual({ name: "conclusion", arg: 2 });
    expect(p("看结论")).toEqual({ name: "conclusion" });
    expect(p("查看第 3 轮的结论")).toEqual({ name: "conclusion", arg: 3 });
    expect(p("看进展")).toEqual({ name: "progress" });
    expect(p("看会话")).toEqual({ name: "sessions" });
    expect(p("看到结果了吗")).toEqual({ name: "chat", text: "看到结果了吗" });
    expect(p("看一下进展")).toEqual({ name: "chat", text: "看一下进展" }); // 中缀动词不吞，安全侧
  });
});

describe("「结论」冷会话兜底（REST 持久轮次）", () => {
  it("SSE 聚合为空（冷会话）时从 GET /api/sessions/:id 的 turns 重建轮结论", async () => {
    const api = fakeApi({
      getSession: async () => ({
        id: "s1",
        title: "老会话",
        workspaceId: "w1",
        turns: [
          { id: "t1", content: "历史第一轮结论", status: "done", stepCount: 2 },
          { id: "t2", content: "", status: "done", stepCount: 1 }, // 空内容轮过滤
          { id: "t3", content: "历史第三轮结论", status: "done", stepCount: 4 },
        ],
      }),
    });
    const r = new CommandRouter(api, { ...CFG, steward: { workspace: "w1" } });
    await r.handle(msg("会话"));
    await r.handle(msg("进入 1")); // 聚焦但无 SSE 聚合（未注入 sessionStates）
    const list = await r.handle(msg("结论"));
    expect(list[0].text).toContain("历史第一轮结论");
    expect(list[0].text).toContain("历史第三轮结论");
    const detail = await r.handle(msg("结论 3"));
    expect(detail[0].text).toContain("历史第三轮结论");
  });
});
