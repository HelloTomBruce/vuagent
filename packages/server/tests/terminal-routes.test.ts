/**
 * 终端 HTTP 路由测试（注入内存假 hub，不依赖真实 pty）：
 * - POST /api/workspaces/:id/terminal：上限错误 → 409（类型化 TerminalLimitError，非字符串匹配）；
 * - POST /api/terminals/:id/input：非法 body → 400，正常 → 200；
 * - DELETE /api/terminals/:id：不存在 → 404。
 */
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHarnessServer } from "../src/server.js";
import {
  TerminalLimitError,
  type TerminalHubLike,
  type TerminalSnapshot,
  type TerminalSubscription,
} from "../src/core/terminal-hub.js";

const tmpDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tmpDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

/** 内存假 hub：可配置 create 行为（正常 / 抛上限），其余方法按存在性回应 */
function makeFakeHub(opts: { createThrows?: "limit" } = {}): TerminalHubLike & { created: string[][] } {
  const created: string[][] = [];
  return {
    created,
    create(workspaceId: string, rootPath: string): string {
      if (opts.createThrows === "limit") throw new TerminalLimitError();
      created.push([workspaceId, rootPath]);
      return "term-fake-1";
    },
    subscribe(id: string): TerminalSubscription | null {
      if (id !== "term-fake-1") return null;
      return { replay: "", exited: false, unsubscribe: () => {} };
    },
    write: (id: string) => id === "term-fake-1",
    resize: (id: string) => id === "term-fake-1",
    snapshot(id: string): TerminalSnapshot | null {
      return id === "term-fake-1" ? { id, workspaceId: "ws", exited: false } : null;
    },
    dispose: (id: string) => id === "term-fake-1",
    killAll: () => {},
  };
}

async function makeWorkspace(hub: TerminalHubLike) {
  const root = await fs.mkdtemp(path.join("/tmp", "vuagent-term-route-"));
  tmpDirs.push(root);
  const { app } = createHarnessServer({ dbPath: ":memory:", terminalHub: hub });
  const created = await app.request("/api/workspaces", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "t", rootPath: root, permission: "read-write" }),
  });
  const ws = await created.json();
  return { app, ws };
}

describe("终端路由（假 hub 注入）", () => {
  it("创建成功 → 201 返回终端 id", async () => {
    const { app, ws } = await makeWorkspace(makeFakeHub());
    const res = await app.request(`/api/workspaces/${ws.id}/terminal`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cols: 100, rows: 30 }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.id).toBe("term-fake-1");
  });

  it("hub 抛 TerminalLimitError → 409 + code=TERMINAL_LIMIT（非字符串匹配）", async () => {
    const { app, ws } = await makeWorkspace(makeFakeHub({ createThrows: "limit" }));
    const res = await app.request(`/api/workspaces/${ws.id}/terminal`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("TERMINAL_LIMIT");
  });

  it("input：非法 body → 400；合法 → 200；不存在终端 → 404", async () => {
    const { app, ws } = await makeWorkspace(makeFakeHub());
    void ws;
    const bad = await app.request("/api/terminals/term-fake-1/input", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: 123 }),
    });
    expect(bad.status).toBe(400);

    const ok = await app.request("/api/terminals/term-fake-1/input", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: "ls\n" }),
    });
    expect(ok.status).toBe(200);

    const missing = await app.request("/api/terminals/nope/input", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: "x" }),
    });
    expect(missing.status).toBe(404);
  });

  it("DELETE：不存在 → 404；存在 → 200", async () => {
    const { app } = await makeWorkspace(makeFakeHub());
    const missing = await app.request("/api/terminals/nope", { method: "DELETE" });
    expect(missing.status).toBe(404);
    const ok = await app.request("/api/terminals/term-fake-1", { method: "DELETE" });
    expect(ok.status).toBe(200);
  });
});
