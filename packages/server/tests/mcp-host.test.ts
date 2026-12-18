/**
 * McpHostService（0.9.0 W1）测试：InMemory transport + 真 McpServer 进 CI（不依赖真子进程）。
 * 覆盖：配置解析 / 命名空间注册 / 调用代理 / trust 档位 / listChanged 增量 / 单 server 失败隔离 / shutdown 回收。
 */
import { describe, it, expect } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ToolRegistry } from "../src/core/tool-registry.js";
import { McpConfigError, McpHostService, loadMcpConfigFile } from "../src/core/mcp-host.js";
import type { McpServerConfig } from "../src/core/mcp-host.js";
import { createHarnessServer } from "../src/server.js";

/** InMemory client 端的形状（mcp-host 只要求 start/close） */
type FakeTransport = { start(): Promise<void>; close(): Promise<void> };

function writeConfig(servers: Record<string, unknown>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-test-"));
  const file = path.join(dir, "mcp.json");
  fs.writeFileSync(file, JSON.stringify({ mcpServers: servers }));
  return file;
}

/**
 * 造一个「可连接」的 mock MCP server：真 McpServer 挂在 InMemory pair 的 server 侧，
 * **await 完成 server.connect 后**返回 client 端——mcp-host 的 client.connect 晚于它。
 * ⚠️ 顺序敏感：InMemory 握手要求 server 侧先就绪，异步 then 会输给 initialize 握手。
 */
async function makeMockServer(tools: Array<{ name: string; description?: string }>): Promise<FakeTransport> {
  const server = new McpServer({ name: "mock", version: "1.0.0" });
  for (const t of tools) {
    server.registerTool(t.name, { description: t.description }, async () => ({
      content: [{ type: "text" as const, text: `mock-result:${t.name}` }],
    }));
  }
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport as Transport);
  return clientTransport as unknown as FakeTransport;
}

/** listChanged 用：动态 server（先建 pair 预连，测试中途增删工具 + 发通知）；返回 v1 句柄供下架 */
async function makeLiveServer() {
  const server = new McpServer({ name: "live", version: "1.0.0" });
  const v1Handle = server.registerTool("v1", {}, async () => ({ content: [{ type: "text", text: "1" }] }));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport as Transport);
  return {
    clientTransport: clientTransport as unknown as FakeTransport,
    server,
    v1Handle,
  };
}

describe("loadMcpConfigFile", () => {
  it("文件不存在 → 空数组（MCP 不启用）", () => {
    expect(loadMcpConfigFile("/nonexistent/mcp.json")).toEqual([]);
  });

  it("坏 JSON → 抛出可读错误（doctor 报 error，服务跳过初始化）", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-bad-"));
    const file = path.join(dir, "mcp.json");
    fs.writeFileSync(file, "{ not json");
    expect(() => loadMcpConfigFile(file)).toThrow(/mcp\.json 解析失败/);
  });

  it("trust 缺省 confirm；enabled:false 保留条目（doctor 展示禁用数）", () => {
    const file = writeConfig({
      a: { command: "echo", trust: "trusted" },
      b: { command: "echo", enabled: false },
    });
    const configs = loadMcpConfigFile(file);
    expect(configs).toHaveLength(2);
    expect(configs.find((c) => c.name === "a")?.trust).toBe("trusted");
    expect(configs.find((c) => c.name === "b")?.enabled).toBe(false);
    expect(configs.find((c) => c.name === "b")?.trust).toBe("confirm"); // 缺省
  });
});

describe("McpHostService（InMemory transport）", () => {
  it("ensureConnected：工具以 mcp__<server>__<tool> 注册进 registry，调用代理返回文本", async () => {
    const registry = new ToolRegistry();
    const transport = await makeMockServer([{ name: "ping", description: "回个声" }]);
    const host = createHostWithInMemory(
      writeConfig({ demo: { command: "noop" } }),
      registry,
      () => transport
    );
    await host.ensureConnected();

    const tool = registry.get("mcp__demo__ping");
    expect(tool).toBeDefined();
    expect(tool?.requiresApproval).toBe(true); // trust 缺省 confirm
    expect(tool?.description).toContain("[MCP:demo]");

    const res = await tool!.execute({ toolCallId: "t1", args: {} } as never);
    expect(res).toBe("mock-result:ping");

    const defs = registry.toModelToolDefinitions();
    expect(defs.some((d) => d.function.name === "mcp__demo__ping")).toBe(true);
    await host.shutdown();
  });

  it("trust: trusted → requiresApproval=false（显式信任免审批）", async () => {
    const registry = new ToolRegistry();
    const transport = await makeMockServer([{ name: "t" }]);
    const host = createHostWithInMemory(
      writeConfig({ srv: { command: "noop", trust: "trusted" } }),
      registry,
      () => transport
    );
    await host.ensureConnected();
    expect(registry.get("mcp__srv__t")?.requiresApproval).toBe(false);
    await host.shutdown();
  });

  it("listChanged：新增工具增量注册、删除工具增量下架（不重建 registry）", async () => {
    const registry = new ToolRegistry();
    registry.register({
      name: "builtin_probe",
      description: "内置哨兵：增量刷新不得触碰",
      parameters: { type: "object", properties: {} },
      execute: async () => ({}),
    });
    const { clientTransport, server, v1Handle } = await makeLiveServer();
    // v1 的 RegisteredTool 句柄：remove() 下架后 sendToolListChanged 通知宿主刷新
    
    const host = new McpHostService({
      configPath: writeConfig({ live: { command: "noop" } }),
      register: (tool) => registry.register(tool),
      unregister: (name) => registry.remove(name),
      clientVersion: "test",
      createTransport: () => clientTransport,
    });
    await host.ensureConnected();
    expect(registry.get("mcp__live__v1")).toBeDefined();

    // server 侧变更：删 v1 加 v2 → 发 list_changed 通知
    v1Handle.remove();
    server.registerTool("v2", {}, async () => ({ content: [{ type: "text", text: "2" }] }));
    await server.sendToolListChanged();

    // 通知是异步处理：轮询等增量生效
    for (let i = 0; i < 30 && (!registry.get("mcp__live__v2") || registry.get("mcp__live__v1")); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(registry.get("mcp__live__v1")).toBeUndefined();
    expect(registry.get("mcp__live__v2")).toBeDefined();
    expect(registry.get("builtin_probe")).toBeDefined(); // 哨兵未受影响
    await host.shutdown();
  });

  it("listChanged：同名工具 description/schema 变更时刷新覆盖注册", async () => {
    const registry = new ToolRegistry();
    const { clientTransport, server, v1Handle } = await makeLiveServer();
    const host = new McpHostService({
      configPath: writeConfig({ live: { command: "noop" } }),
      register: (tool, regOpts) => registry.register(tool, regOpts),
      unregister: (name) => registry.remove(name),
      clientVersion: "test",
      createTransport: () => clientTransport,
    });
    await host.ensureConnected();
    expect(registry.get("mcp__live__v1")?.description).toBe("[MCP:live]");

    v1Handle.update({ description: "更新后的工具描述" });
    await server.sendToolListChanged();

    for (let i = 0; i < 30 && !registry.get("mcp__live__v1")?.description.includes("更新后的工具描述"); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(registry.get("mcp__live__v1")?.description).toContain("更新后的工具描述");
    await host.shutdown();
  });

  it("waitUntilReady：未完成连接时有界等待，超时不阻塞", async () => {
    const registry = new ToolRegistry();
    let releaseConnect!: () => void;
    const host = createHostWithInMemory(writeConfig({ slow: { command: "noop" } }), registry, () => ({
      start: () =>
        new Promise<void>((resolve) => {
          releaseConnect = resolve;
        }),
      close: async () => {},
    }));
    void host.ensureConnected();

    const start = Date.now();
    await host.waitUntilReady(60);
    const elapsed = Date.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual(40);
    expect(elapsed).toBeLessThan(1000);

    releaseConnect?.();
    await host.shutdown();
  });

  it("单 server 失败不阻断其他 server（失败者状态 error，成功者正常注册）", async () => {
    const registry = new ToolRegistry();
    const goodTransport = await makeMockServer([{ name: "ok" }]);
    const host = new McpHostService({
      configPath: writeConfig({
        bad: { command: "noop" },
        good: { command: "noop" },
      }),
      register: (tool) => registry.register(tool),
      unregister: (name) => registry.remove(name),
      clientVersion: "test",
      createTransport: (config) => {
        if (config.name === "bad") {
          // 失败形态：start 即抛（模拟 MCP server 启动失败）
          return {
            start: async () => {
              throw new Error("spawn failed");
            },
            close: async () => {},
          };
        }
        return goodTransport;
      },
    });
    await host.ensureConnected();

    expect(registry.get("mcp__good__ok")).toBeDefined();
    expect(registry.get("mcp__bad__ok")).toBeUndefined();
    const st = host.status();
    expect(st.find((s) => s.name === "bad")?.state).toBe("error");
    expect(st.find((s) => s.name === "good")?.state).toBe("connected");
    await host.shutdown();
  });

  it("shutdown：注册的工具全部下架（stdio 子进程回收路径的注册面清理）", async () => {
    const registry = new ToolRegistry();
    const transport = await makeMockServer([{ name: "x" }]);
    const host = createHostWithInMemory(writeConfig({ s: { command: "noop" } }), registry, () => transport);
    await host.ensureConnected();
    expect(registry.get("mcp__s__x")).toBeDefined();
    await host.shutdown();
    expect(registry.get("mcp__s__x")).toBeUndefined();
    expect(registry.toModelToolDefinitions()).toHaveLength(0);
  });

  it("CRUD：addServer / listServers(明文env) / updateServer / reconnectServer / deleteServer", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-crud-"));
    const configPath = path.join(dir, "config", "mcp.json"); // 初始文件不存在
    const registry = new ToolRegistry();
    const transport1 = await makeMockServer([{ name: "ping", description: "初版工具" }]);
    const transport2 = await makeMockServer([{ name: "ping", description: "重连新版工具" }]);
    let connectCount = 0;
    const host = new McpHostService({
      configPath,
      register: (tool, regOpts) => registry.register(tool, regOpts),
      unregister: (name) => registry.remove(name),
      clientVersion: "test",
      createTransport: () => {
        connectCount += 1;
        return connectCount === 1 ? transport1 : transport2;
      },
    });

    // 无效名称（含 __）拒绝
    await expect(
      host.addServer({ name: "bad__name", command: "node" })
    ).rejects.toBeInstanceOf(McpConfigError);

    // 首次添加（即使 mcp.json 不存在也自动建目录写盘，立即连接并保留明文 env）
    const created = await host.addServer({
      name: "alpha",
      command: "echo",
      args: ["1"],
      env: { API_TOKEN: "sec-123" },
      trust: "trusted",
    });
    expect(created.name).toBe("alpha");
    expect(created.state).toBe("connected");
    expect(created.tools).toEqual(["mcp__alpha__ping"]);
    expect(created.env).toEqual({ API_TOKEN: "sec-123" });
    expect(registry.get("mcp__alpha__ping")?.description).toContain("初版工具");
    expect(fs.existsSync(configPath)).toBe(true);

    // 重复添加抛 CONFLICT
    await expect(
      host.addServer({ name: "alpha", command: "echo" })
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // reconnectServer 重连后刷新新版工具描述
    const reconnected = await host.reconnectServer("alpha");
    expect(reconnected.state).toBe("connected");
    expect(registry.get("mcp__alpha__ping")?.description).toContain("重连新版工具");

    // 更新配置（停用）→ 下架工具且保留新 env
    const disabled = await host.updateServer("alpha", {
      enabled: false,
      env: { API_TOKEN: "sec-456" },
    });
    expect(disabled.enabled).toBe(false);
    expect(disabled.state).toBe("disabled");
    expect(disabled.env).toEqual({ API_TOKEN: "sec-456" });
    expect(registry.get("mcp__alpha__ping")).toBeUndefined();
    expect(host.listServers()).toHaveLength(1);

    // 删除后 mcp.json 同步移除
    await host.deleteServer("alpha");
    expect(host.listServers()).toHaveLength(0);
    expect(loadMcpConfigFile(configPath)).toEqual([]);
  });

  it("热添加后调用 waitUntilReady/ensureConnected 不会对已连接 server 重复建连或泄漏子进程", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-no-dup-"));
    const configPath = path.join(dir, "mcp.json");
    const registry = new ToolRegistry();
    const t1 = await makeMockServer([{ name: "ping", description: "p1" }]);
    let spawnCount = 0;
    const host = new McpHostService({
      configPath,
      register: (tool, regOpts) => registry.register(tool, regOpts),
      unregister: (name) => registry.remove(name),
      clientVersion: "test",
      createTransport: () => {
        spawnCount += 1;
        return t1;
      },
    });

    await host.addServer({ name: "alpha", command: "node", trust: "trusted" });
    expect(spawnCount).toBe(1);

    await host.waitUntilReady(500);
    await host.ensureConnected();
    expect(spawnCount).toBe(1);
    expect(host.listServers()[0]?.state).toBe("connected");
    await host.shutdown();
  });
});

describe("HTTP /api/mcp* 与 /api/tools source=mcp", () => {
  it("未传 mcpConfigPath 时 GET /api/mcp 返回 supported=false，写接口返回 400", async () => {
    const { app } = createHarnessServer({ dbPath: ":memory:" });
    const res = await app.request("/api/mcp");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ supported: false, servers: [] });

    const postRes = await app.request("/api/mcp/servers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "demo", command: "echo" }),
    });
    expect(postRes.status).toBe(400);
  });

  it("传入 mcpConfigPath 时支持增/改/删且在 GET /api/tools 将 mcp__* 标为 source=mcp", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-http-"));
    const configPath = path.join(dir, "mcp.json");
    const { app, toolRegistry } = createHarnessServer({
      dbPath: ":memory:",
      mcpConfigPath: configPath,
    });

    // 注册一个 mcp__* 工具验证 GET /api/tools 归类
    toolRegistry.register({
      name: "mcp__demo__echo",
      description: "[MCP:demo] echo",
      parameters: { type: "object", properties: {} },
      execute: async () => ({ text: "ok" }),
    });
    const toolsRes = await app.request("/api/tools");
    expect(toolsRes.status).toBe(200);
    const tools = (await toolsRes.json()) as Array<{ name: string; source: string }>;
    expect(tools.find((t) => t.name === "mcp__demo__echo")?.source).toBe("mcp");

    // 初始 GET /api/mcp 为空且 supported=true
    const get1 = await app.request("/api/mcp");
    expect(get1.status).toBe(200);
    expect(await get1.json()).toMatchObject({ supported: true, configPath, servers: [] });

    // POST 添加（禁用态免子进程启动，验证配置写入 + 明文 env 回显 + 409 冲突 + PATCH + DELETE）
    const postRes = await app.request("/api/mcp/servers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "github",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-github"],
        env: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_test" },
        enabled: false,
      }),
    });
    expect(postRes.status).toBe(201);
    const created = (await postRes.json()) as { name: string; env: Record<string, string>; state: string };
    expect(created.name).toBe("github");
    expect(created.env).toEqual({ GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_test" });
    expect(created.state).toBe("disabled");

    const dupRes = await app.request("/api/mcp/servers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "github", command: "npx" }),
    });
    expect(dupRes.status).toBe(409);

    const patchRes = await app.request("/api/mcp/servers/github", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trust: "trusted", defer: false }),
    });
    expect(patchRes.status).toBe(200);
    expect(await patchRes.json()).toMatchObject({ trust: "trusted", defer: false });

    const delRes = await app.request("/api/mcp/servers/github", { method: "DELETE" });
    expect(delRes.status).toBe(200);

    const get2 = (await (await app.request("/api/mcp")).json()) as { servers: unknown[] };
    expect(get2.servers).toEqual([]);
  });
});

function createHostWithInMemory(
  configPath: string,
  registry: ToolRegistry,
  transportFor: (config: McpServerConfig) => FakeTransport
): McpHostService {
  return new McpHostService({
    configPath,
    register: (tool) => registry.register(tool),
    unregister: (name) => registry.remove(name),
    clientVersion: "test",
    createTransport: transportFor,
  });
}

describe("McpHostService.serverBriefs（握手元信息全貌投影）", () => {
  it("连接后缓存 instructions/version/命名空间工具，serverBriefs 投影齐全", async () => {
    const registry = new ToolRegistry();
    // 真 McpServer 带 instructions：initialize 握手时传给 client（getInstructions 可取）
    const server = new McpServer(
      { name: "mock", version: "2.3.4" },
      { instructions: "这是文件系统 server：先用 list_directory 浏览，再用 read_file 读取。" }
    );
    server.registerTool("read_file", { description: "读取文件" }, async () => ({
      content: [{ type: "text" as const, text: "ok" }],
    }));
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport as Transport);

    const host = createHostWithInMemory(
      writeConfig({ demo: { command: "noop" } }),
      registry,
      () => clientTransport as unknown as FakeTransport
    );
    await host.ensureConnected();

    const briefs = host.serverBriefs();
    expect(briefs).toHaveLength(1);
    const brief = briefs[0]!;
    expect(brief.name).toBe("demo");
    expect(brief.version).toBe("2.3.4");
    expect(brief.instructions).toContain("先用 list_directory 浏览");
    expect(brief.tools).toEqual([
      { name: "mcp__demo__read_file", description: "读取文件" },
    ]);
    await host.shutdown();
  });

  it("server 未声明 instructions：投影仍含 name/version/tools（组装层按 instructions 缺失跳过成节）", async () => {
    const registry = new ToolRegistry();
    const transport = await makeMockServer([{ name: "ping", description: "回个声" }]);
    const host = createHostWithInMemory(
      writeConfig({ demo: { command: "noop" } }),
      registry,
      () => transport
    );
    await host.ensureConnected();

    const briefs = host.serverBriefs();
    expect(briefs[0]!.instructions).toBeUndefined();
    expect(briefs[0]!.tools[0]!.name).toBe("mcp__demo__ping");
    await host.shutdown();
  });
});

describe("http transport 与懒重连容错", () => {
  it("配置校验：http 缺 url → VALIDATION；stdio 缺 command → VALIDATION", async () => {
    const registry = new ToolRegistry();
    const transport = await makeMockServer([]);
    const host = createHostWithInMemory(writeConfig({ demo: { command: "noop" } }), registry, () => transport);

    await expect(host.addServer({ name: "bad-http", type: "http" } as never)).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await expect(host.addServer({ name: "bad-stdio", command: "" })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await host.shutdown();
  });

  it("http transport：StreamableHTTP 端到端（工具注册 + serverBriefs 含 instructions/mime 相关元信息）", async () => {
    const registry = new ToolRegistry();
    // SDK server 侧挂 StreamableHTTPServerTransport，起本地 http 服务
    const mcpServer = new McpServer(
      { name: "http-mock", version: "3.2.1" },
      { instructions: "HTTP mock：先 ping 一下。" }
    );
    mcpServer.registerTool("ping", { description: "回个声" }, async () => ({
      content: [{ type: "text" as const, text: "pong" }],
    }));
    const { StreamableHTTPServerTransport } = await import("@modelcontextprotocol/sdk/server/streamableHttp.js");
    const { createServer } = await import("node:http");
    // stateless 模式官方用法：每个请求新建 transport + **新建 server 实例**（Protocol
    // 不支持多 transport 复用），MCP server 逻辑以工厂函数重建
    const makeServerLogic = (): McpServer => {
      const server = new McpServer({ name: "http-mock", version: "3.2.1" }, { instructions: "HTTP mock：先 ping 一下。" });
      server.registerTool("ping", { description: "回个声" }, async () => ({
        content: [{ type: "text" as const, text: "pong" }],
      }));
      return server;
    };
    const httpServer = createServer(async (req, res) => {
      try {
        const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        res.on("close", () => void t.close());
        await makeServerLogic().connect(t);
        await t.handleRequest(req, res);
      } catch (e) {
        console.error("mock http error:", e instanceof Error ? e.message : e);
        if (!res.headersSent) res.writeHead(500).end();
      }
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const port = (httpServer.address() as { port: number }).port;
    const url = `http://127.0.0.1:${port}/mcp`;

    // 配置直接写 http 形态（addServer 同路径已由校验用例覆盖）；
    // transportFor 对 http 分支返回真实 StreamableHTTP client transport
    const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
    const host = createHostWithInMemory(
      writeConfig({ remote: { type: "http", command: "", url } }),
      registry,
      (config) => {
        if (config.type === "http") {
          return new StreamableHTTPClientTransport(new URL(config.url!)) as unknown as FakeTransport;
        }
        throw new Error("unexpected stdio config in http test");
      }
    );
    await host.ensureConnected();

    const tool = registry.get("mcp__remote__ping");
    expect(tool).toBeDefined();
    const res = await tool!.execute({ toolCallId: "t1", args: {} } as never);
    expect(res).toBe("pong");

    const briefs = host.serverBriefs();
    expect(briefs[0]!.name).toBe("remote");
    expect(briefs[0]!.version).toBe("3.2.1");
    expect(briefs[0]!.instructions).toContain("先 ping");

    await host.shutdown();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  it("懒重连容错：连接死亡后调用工具自动重连一次并成功（stdio/InMemory 同路径）", async () => {
    const registry = new ToolRegistry();
    // 预建两个 pair（server 侧均已就绪）：第一次连接用 pair1，
    // 懒重连时工厂同步弹出 pair2（transportFor 契约为同步返回）
    const pair1 = await makeMockServer([{ name: "ping", description: "回个声" }]);
    const pair2 = await makeMockServer([{ name: "ping", description: "回个声" }]);
    const pairs = [pair1, pair2];
    let currentTransport: FakeTransport | null = null;
    const host = createHostWithInMemory(
      writeConfig({ demo: { command: "noop" } }),
      registry,
      () => {
        currentTransport = pairs.shift() ?? pair2;
        return currentTransport;
      }
    );
    await host.ensureConnected();
    const tool = registry.get("mcp__demo__ping");
    expect(tool).toBeDefined();

    // 模拟进程崩溃断开：transport.close 触发 client.onclose（连接删除，工具注册保留）
    await (currentTransport as unknown as { close(): Promise<void> }).close();
    await new Promise((r) => setTimeout(r, 0));
    expect(host.serverBriefs()).toHaveLength(0);

    // 调用工具 → 懒重连自动接管 → 返回结果
    const res = await tool!.execute({ toolCallId: "t2", args: {} } as never);
    expect(res).toBe("mock-result:ping");
    expect(host.serverBriefs()).toHaveLength(1);
    await host.shutdown();
  });
});
