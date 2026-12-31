import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarnessServer, SQLiteStorageDriver } from "../src/index.js";
import { filterByRefSet, filterMcpBriefsByRef, resolveModeOverlay, resolveModeRefs } from "../src/core/mode-resolver.js";

/** 模式体系路由级验收（mode-profile-design.md §5/§7/§9）：临时库 + app.fetch */

let dir: string;
let harness: ReturnType<typeof createHarnessServer>;

const call = async (p: string, init?: RequestInit) =>
  harness.app.fetch(new Request(`http://localhost${p}`, init));

/** 确保存在一个工作区（新库无默认工作区，sessions 路由要求 workspaceId 存在） */
async function ensureWorkspace(): Promise<string> {
  const list = (await (await call("/api/workspaces")).json()) as Array<{ id: string }>;
  if (list[0]) return list[0].id;
  const created = await call("/api/workspaces", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "demo", rootPath: dir, permission: "read-write" }),
  });
  return ((await created.json()) as { id: string }).id;
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "mode-api-"));
  harness = createHarnessServer({
    dbPath: path.join(dir, "harness.db"),
    storageDriver: new SQLiteStorageDriver(path.join(dir, "harness.db")),
  });
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("/api/modes", () => {
  it("GET 懒播种 global/steward；global 无 staleRefs", async () => {
    const res = await call("/api/modes");
    expect(res.status).toBe(200);
    const modes = (await res.json()) as Array<{ id: string; staleRefs?: unknown }>;
    const ids = modes.map((m) => m.id).sort();
    expect(ids).toEqual(["global", "steward"]);
    expect(modes.find((m) => m.id === "global")!.staleRefs).toBeUndefined();
  });

  it("POST 创建 + 互斥双填 400；PATCH builtin 409；DELETE builtin 409", async () => {
    const ok = await call("/api/modes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "编码", tools: { disabled: ["bash_run"] } }),
    });
    expect(ok.status).toBe(201);

    const dup = await call("/api/modes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "x", tools: { enabled: ["a"], disabled: ["b"] } }),
    });
    expect(dup.status).toBe(400);

    const patchBuiltin = await call("/api/modes/global", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "改名" }),
    });
    expect(patchBuiltin.status).toBe(409);

    const delBuiltin = await call("/api/modes/steward", { method: "DELETE" });
    expect(delBuiltin.status).toBe(409);
  });

  it("DELETE 被会话引用的模式 → 409 带引用数；解绑后可删", async () => {
    const created = await call("/api/modes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "调研" }),
    });
    const mode = (await created.json()) as { id: string };

    const wsId = await ensureWorkspace();
    const sessRes = await call("/api/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: wsId, title: "t", modeId: mode.id }),
    });
    expect(sessRes.status).toBe(201);
    const sess = (await sessRes.json()) as { id: string; modeId?: string };
    expect(sess.modeId).toBe(mode.id);

    const refused = await call(`/api/modes/${mode.id}`, { method: "DELETE" });
    expect(refused.status).toBe(409);

    // 解绑（显式 null）→ 可删
    const unbind = await call(`/api/sessions/${sess.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ modeId: null }),
    });
    expect(unbind.status).toBe(200);
    expect(((await unbind.json()) as { modeId?: string }).modeId).toBeUndefined();
    expect((await call(`/api/modes/${mode.id}`, { method: "DELETE" })).status).toBe(200);
  });
});

describe("sessions × modeId 校验", () => {
  it("steward 拒选（400）；未知模式拒选（400）", async () => {
    const wsId = await ensureWorkspace();
    const steward = await call("/api/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: wsId, modeId: "steward" }),
    });
    expect(steward.status).toBe(400);
    const unknown = await call("/api/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: wsId, modeId: "nope" }),
    });
    expect(unknown.status).toBe(400);
  });

  it("PATCH 切到不可选模式 → 400；切到合法模式 → 200", async () => {
    const wsId = await ensureWorkspace();
    const sess = (await (
      await call("/api/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId: wsId }),
      })
    ).json()) as { id: string };

    const toSteward = await call(`/api/sessions/${sess.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ modeId: "steward" }),
    });
    expect(toSteward.status).toBe(400);

    const created = (await (
      await call("/api/modes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "M2", permission: "readonly" }),
      })
    ).json()) as { id: string };
    const ok = await call(`/api/sessions/${sess.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ modeId: created.id }),
    });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { modeId?: string }).modeId).toBe(created.id);
  });
});

describe("resolveModeRefs + filterByRefSet（P0-c 技能/MCP 过滤矩阵）", () => {
  const skills = [{ name: "a" }, { name: "b" }, { name: "gone" }];

  it("resolveModeRefs：无模式 → 空；有模式透传引用面", () => {
    expect(resolveModeRefs(null)).toEqual({});
    expect(resolveModeRefs({ id: "m", name: "m" } as never)).toEqual({});
    expect(resolveModeRefs({ id: "m", name: "m", skills: { disabled: ["x"] } } as never)).toEqual({
      skills: { disabled: ["x"] },
    });
  });

  it("白名单：保留集合内；已删除的引用名天然 no-op", () => {
    const out = filterByRefSet(skills, { enabled: ["a", "phantom"] });
    expect(out.map((x) => x.name)).toEqual(["a"]);
  });

  it("黑名单：剔除集合内", () => {
    const out = filterByRefSet(skills, { disabled: ["a", "phantom"] });
    expect(out.map((x) => x.name)).toEqual(["b", "gone"]);
  });

  it("enabled 空数组 = 白名单为空 → 全禁（steward 技能面语义）", () => {
    const out = filterByRefSet(skills, { enabled: [] });
    expect(out).toEqual([]);
  });

  it("未设置引用面 → 全量透传（浅拷贝）", () => {
    const out = filterByRefSet(skills, undefined);
    expect(out).toEqual(skills);
    expect(out).not.toBe(skills);
  });
});

describe("resolveModeOverlay（解析链纯函数判定矩阵）", () => {
  const registered = new Set(["fs_read", "fs_write", "bash_run", "web_fetch", "skill_use"]);

  it("无模式 → 空叠加（逐字节一致验收门的根基）", () => {
    expect(resolveModeOverlay(null, registered)).toEqual({ disabledTools: [] });
  });

  it("disabled 黑名单 → 精确禁用；引用已失效的工具名无害透传", () => {
    const overlay = resolveModeOverlay(
      { id: "m", name: "m", tools: { disabled: ["bash_run", "gone_tool"] } } as never,
      registered
    );
    expect(overlay.disabledTools.sort()).toEqual(["bash_run", "gone_tool"]);
  });

  it("enabled 白名单 → 注册集取补集（失效引用天然不生效）", () => {
    const overlay = resolveModeOverlay(
      { id: "m", name: "m", tools: { enabled: ["fs_read", "gone_tool"] } } as never,
      registered
    );
    expect(overlay.disabledTools.sort()).toEqual(["bash_run", "fs_write", "skill_use", "web_fetch"]);
  });

  it("finish_task 受保护：白名单补集与显式黑名单都禁不掉它", () => {
    const wl = resolveModeOverlay(
      { id: "m", name: "m", tools: { enabled: ["fs_read"] } } as never,
      new Set(["fs_read", "finish_task", "bash_run"])
    );
    expect(wl.disabledTools).not.toContain("finish_task");
    const bl = resolveModeOverlay(
      { id: "m", name: "m", tools: { disabled: ["finish_task"] } } as never,
      new Set(["fs_read", "finish_task"])
    );
    expect(bl.disabledTools).not.toContain("finish_task");
  });

  it("stewardToolset → 白名单语义：注册集 − 管家工具集全禁（P1 白名单语义）", () => {
    const reg = new Set(["fs_read", "fs_write", "bash_run", "session_list", "session_send", "finish_task"]);
    const overlay = resolveModeOverlay(
      { id: "steward", name: "管家", tools: { stewardToolset: true } } as never,
      reg
    );
    // 管家工具集可用
    expect(overlay.disabledTools).not.toContain("session_list");
    expect(overlay.disabledTools).not.toContain("session_send");
    // 其余全禁（含 bash/fs 禁手）
    expect(overlay.disabledTools).toContain("fs_read");
    expect(overlay.disabledTools).toContain("fs_write");
    expect(overlay.disabledTools).toContain("bash_run");
    // 保护名单：finish_task 永不禁
    expect(overlay.disabledTools).not.toContain("finish_task");
  });

  it("permission/modelProfileId/systemContext 缺省透传；空串指令剔除", () => {
    const overlay = resolveModeOverlay(
      {
        id: "m",
        name: "m",
        permission: "readonly",
        modelProfileId: "prof-1",
        systemContext: "  你是管家  ",
      } as never,
      registered
    );
    expect(overlay.permission).toBe("readonly");
    expect(overlay.modelProfileId).toBe("prof-1");
    expect(overlay.systemContextAppend).toBe("你是管家");
    const empty = resolveModeOverlay(
      { id: "m", name: "m", systemContext: "   " } as never,
      registered
    );
    expect(empty.systemContextAppend).toBeUndefined();
  });
});


describe("管家工具仅管家模式可见（不泄漏到 global/自定义模式）", () => {
  const registered = new Set(["fs_read", "bash_run", "workspace_list", "session_send", "finish_task"]);

  it("无模式（global/未绑定）→ 管家工具整组禁用", () => {
    const overlay = resolveModeOverlay(null, registered);
    expect(overlay.disabledTools.sort()).toEqual(["session_send", "workspace_list"]);
  });

  it("自定义模式即使白名单里写了管家工具，也不放行", () => {
    const overlay = resolveModeOverlay(
      { id: "m", name: "m", tools: { enabled: ["fs_read", "workspace_list", "session_send"] } } as never,
      registered
    );
    expect(overlay.disabledTools.sort()).toEqual(["bash_run", "session_send", "workspace_list"]);
  });

  it("自定义模式工具面不限制（无 tools 面）→ 管家工具仍全禁", () => {
    const overlay = resolveModeOverlay({ id: "m", name: "m" } as never, registered);
    expect(overlay.disabledTools.sort()).toEqual(["session_send", "workspace_list"]);
  });

  it("管家模式（stewardToolset）→ 管家工具可见，其余禁用", () => {
    const overlay = resolveModeOverlay(
      { id: "steward", name: "管家", tools: { stewardToolset: true } } as never,
      registered
    );
    expect(overlay.disabledTools.sort()).toEqual(["bash_run", "fs_read"]);
  });
});

describe("模式 MCP 面 = MCP 工具级门控（mcp__ 前缀与工具面分治）", () => {
  const registered = new Set([
    "fs_read",
    "bash_run",
    "mcp__github__get_issue",
    "mcp__github__list_issues",
    "mcp__docs__search",
  ]);

  it("新模式（mcpToolRefs 标记）工具面白名单只裁剪非 MCP 工具；MCP 面缺省 = 不限制", () => {
    const overlay = resolveModeOverlay(
      { id: "m", name: "m", mcpToolRefs: true, tools: { enabled: ["fs_read"] } } as never,
      registered
    );
    expect(overlay.disabledTools.sort()).toEqual(["bash_run"]);
  });

  it("存量模式（无标记）工具面白名单未含 MCP → MCP 工具沿用旧口径被禁用（不被静默放宽）", () => {
    const overlay = resolveModeOverlay(
      { id: "m", name: "m", tools: { enabled: ["fs_read"] } } as never,
      registered
    );
    expect(overlay.disabledTools.sort()).toEqual([
      "bash_run",
      "mcp__docs__search",
      "mcp__github__get_issue",
      "mcp__github__list_issues",
    ]);
  });

  it("存量模式双引用：tools 含 mcp__ 条目 + mcp 为 server 名 → 以工具面为准（不放大到整台 server）", () => {
    const overlay = resolveModeOverlay(
      {
        id: "m",
        name: "m",
        tools: { enabled: ["fs_read", "mcp__github__get_issue"] },
        mcp: { enabled: ["github"] },
      } as never,
      registered
    );
    expect(overlay.disabledTools.sort()).toEqual([
      "bash_run",
      "mcp__docs__search",
      "mcp__github__list_issues",
    ]);
  });

  it("MCP 面白名单按工具名：未选中的 MCP 工具禁用，非 MCP 工具不受影响", () => {
    const overlay = resolveModeOverlay(
      { id: "m", name: "m", mcp: { enabled: ["mcp__github__get_issue"] } } as never,
      registered
    );
    expect(overlay.disabledTools.sort()).toEqual([
      "mcp__docs__search",
      "mcp__github__list_issues",
    ]);
  });

  it("MCP 面黑名单按工具名：只禁命中的 MCP 工具", () => {
    const overlay = resolveModeOverlay(
      { id: "m", name: "m", mcp: { disabled: ["mcp__github__get_issue"] } } as never,
      registered
    );
    expect(overlay.disabledTools).toEqual(["mcp__github__get_issue"]);
  });

  it("新模式 MCP 面兼容旧 server 名：github 命中该 server 全部工具", () => {
    const overlay = resolveModeOverlay(
      { id: "m", name: "m", mcpToolRefs: true, mcp: { enabled: ["github"] } } as never,
      registered
    );
    expect(overlay.disabledTools).toEqual(["mcp__docs__search"]);
  });

  it("新模式 MCP 面 enabled 空数组 = 白名单为空 → 全部 MCP 工具禁用", () => {
    const overlay = resolveModeOverlay(
      { id: "m", name: "m", mcpToolRefs: true, mcp: { enabled: [] } } as never,
      registered
    );
    expect(overlay.disabledTools.sort()).toEqual([
      "mcp__docs__search",
      "mcp__github__get_issue",
      "mcp__github__list_issues",
    ]);
  });

  it("旧数据兼容：无 mcp 面、tools 里显式含 mcp__ → 沿用工具面门控 MCP 工具", () => {
    const overlay = resolveModeOverlay(
      {
        id: "m",
        name: "m",
        tools: { enabled: ["fs_read", "mcp__github__get_issue"] },
      } as never,
      registered
    );
    expect(overlay.disabledTools.sort()).toEqual([
      "bash_run",
      "mcp__docs__search",
      "mcp__github__list_issues",
    ]);
  });

  it("stewardToolset 仍一票禁用 MCP 工具", () => {
    const reg = new Set(["session_list", "fs_read", "mcp__github__get_issue"]);
    const overlay = resolveModeOverlay(
      { id: "m", name: "m", tools: { stewardToolset: true } } as never,
      reg
    );
    expect(overlay.disabledTools.sort()).toEqual(["fs_read", "mcp__github__get_issue"]);
  });

  it("filterMcpBriefsByRef：工具白名单裁剪 server 的 brief 工具清单", () => {
    const briefs = [
      {
        name: "github",
        tools: [
          { name: "mcp__github__get_issue", description: "" },
          { name: "mcp__github__list_issues", description: "" },
        ],
      },
      { name: "docs", tools: [{ name: "mcp__docs__search", description: "" }] },
    ];
    const out = filterMcpBriefsByRef(briefs, { enabled: ["mcp__github__get_issue"] });
    expect(out).toHaveLength(1);
    expect(out[0]!.name).toBe("github");
    expect(out[0]!.tools.map((t) => t.name)).toEqual(["mcp__github__get_issue"]);
  });

  it("filterMcpBriefsByRef：旧 server 名白名单保留整台 server", () => {
    const briefs = [
      { name: "github", tools: [{ name: "mcp__github__get_issue", description: "" }] },
      { name: "docs", tools: [{ name: "mcp__docs__search", description: "" }] },
    ];
    const out = filterMcpBriefsByRef(briefs, { enabled: ["github"] });
    expect(out.map((b) => b.name)).toEqual(["github"]);
  });

  it("filterMcpBriefsByRef：enabled 空数组 = 白名单为空 → 全部 brief 不注入", () => {
    const briefs = [
      { name: "github", tools: [{ name: "mcp__github__get_issue", description: "" }] },
      { name: "docs", tools: [{ name: "mcp__docs__search", description: "" }] },
    ];
    expect(filterMcpBriefsByRef(briefs, { enabled: [] })).toEqual([]);
  });

  it("filterMcpBriefsByRef：黑名单剔除 server 或被禁工具", () => {
    const briefs = [
      {
        name: "github",
        tools: [
          { name: "mcp__github__get_issue", description: "" },
          { name: "mcp__github__list_issues", description: "" },
        ],
      },
      { name: "docs", tools: [{ name: "mcp__docs__search", description: "" }] },
    ];
    const out = filterMcpBriefsByRef(briefs, {
      disabled: ["mcp__docs__search", "mcp__github__get_issue"],
    });
    expect(out.map((b) => b.name)).toEqual(["github"]);
    expect(out[0]!.tools.map((t) => t.name)).toEqual(["mcp__github__list_issues"]);
  });
});
