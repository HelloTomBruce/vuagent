import { describe, it, expect } from "vitest";
import { Type } from "@sinclair/typebox";
import { ToolRegistry, sanitizeSchemaForModel } from "../src/core/tool-registry.js";
import { ActionHub } from "../src/core/action-hub.js";
import type { WorkspaceEntity } from "../src/storage/interfaces.js";

describe("ToolRegistry (Tooling & Sandbox)", () => {
  const dummyWorkspace: WorkspaceEntity = {
    id: "ws-test",
    name: "Test WS",
    rootPath: "/tmp",
    permission: "read-write",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  it("should register and export model tool definitions", () => {
    const registry = new ToolRegistry();
    registry.register({
      name: "calc_add",
      description: "加法计算器",
      parameters: Type.Object({
        a: Type.Number(),
        b: Type.Number(),
      }),
      execute: async (ctx) => Number(ctx.args.a) + Number(ctx.args.b),
    });

    const definitions = registry.toModelToolDefinitions();
    expect(definitions).toHaveLength(1);
    expect(definitions[0].function.name).toBe("calc_add");
    expect(definitions[0].function.parameters).toBeDefined();
  });

  it("should execute tool and return success result", async () => {
    const registry = new ToolRegistry();
    registry.register({
      name: "calc_add",
      description: "加法",
      parameters: Type.Object({}),
      execute: async (ctx) => Number(ctx.args.a) + Number(ctx.args.b),
    });

    const res = await registry.execute("calc_add", {
      toolCallId: "call-1",
      args: { a: 10, b: 25 },
      workspace: dummyWorkspace,
      actionHub: new ActionHub(),
      abortSignal: new AbortController().signal,
    });

    expect(res.isError).toBe(false);
    expect(res.result).toBe(35);
  });

  it("should isolate and catch tool execution errors", async () => {
    const registry = new ToolRegistry();
    registry.register({
      name: "failing_tool",
      description: "总是抛错",
      parameters: Type.Object({}),
      execute: async () => {
        throw new Error("Internal disk crash");
      },
    });

    const res = await registry.execute("failing_tool", {
      toolCallId: "call-2",
      args: {},
      workspace: dummyWorkspace,
      actionHub: new ActionHub(),
      abortSignal: new AbortController().signal,
    });

    expect(res.isError).toBe(true);
    expect(res.error).toContain("Internal disk crash");
  });

  it("should timeout when tool execution hangs", async () => {
    const registry = new ToolRegistry();
    registry.register({
      name: "hanging_tool",
      description: "永久挂起",
      parameters: Type.Object({}),
      execute: async () => new Promise((resolve) => setTimeout(resolve, 5000)),
    });

    const res = await registry.execute(
      "hanging_tool",
      {
        toolCallId: "call-3",
        args: {},
        workspace: dummyWorkspace,
        actionHub: new ActionHub(),
        abortSignal: new AbortController().signal,
      },
      50 // 50ms 超时限制
    );

    expect(res.isError).toBe(true);
    expect(res.error).toContain("timed out");
  });

  it("should sanitize non-compliant $ref in tool definitions for model compatibility", () => {
    const rawSchema = {
      type: "object",
      properties: {
        tree: {
          type: "array",
          items: {
            type: "object",
            properties: {
              path: { type: "string" },
              children: {
                type: "array",
                items: { $ref: "This" },
              },
            },
          },
        },
        defsRef: {
          $ref: "#/$defs/MyDef",
        },
      },
    };

    const sanitized = sanitizeSchemaForModel(rawSchema) as any;
    expect(sanitized.properties.tree.items.properties.children.items.$ref).toBeUndefined();
    expect(sanitized.properties.tree.items.properties.children.items.type).toBe("object");
    // 保留合规的 #/$defs/ 引用
    expect(sanitized.properties.defsRef.$ref).toBe("#/$defs/MyDef");

    // 验证 registry.toModelToolDefinitions 会自动应用 sanitize
    const registry = new ToolRegistry();
    registry.register({
      name: "test_schema_tool",
      description: "测试 Schema 过滤",
      parameters: rawSchema as any,
      execute: async () => ({}),
    });

    const [def] = registry.toModelToolDefinitions();
    const params = def.function.parameters as any;
    expect(params.properties.tree.items.properties.children.items.$ref).toBeUndefined();
    expect(params.properties.tree.items.properties.children.items.properties).toEqual({});
  });

  it("should export tools in deterministic ASCII order and append activated tools at the tail", () => {
    const registry = new ToolRegistry();
    for (const name of ["z_tool", "a_tool", "m_tool", "b_tool"]) {
      registry.register({
        name,
        description: name,
        parameters: Type.Object({}),
        execute: async () => ({}),
      });
    }

    expect(registry.toModelToolDefinitions().map((d) => d.function.name)).toEqual([
      "a_tool",
      "b_tool",
      "m_tool",
      "z_tool",
    ]);

    // 动态激活的 z_tool、b_tool 按激活顺序追加在末尾，保持基础前缀顺序稳定
    expect(
      registry
        .toModelToolDefinitions({ appendOrder: ["z_tool", "b_tool"] })
        .map((d) => d.function.name)
    ).toEqual(["a_tool", "m_tool", "z_tool", "b_tool"]);
  });

  it("跨注册顺序与系统 locale 稳定：code-unit 字典序（大写在小写前，TASK-143）", () => {
    const names = ["mcp__srv__beta", "a_tool", "Z_tool", "mcp__srv__alpha"];
    const make = (order: string[]) => {
      const r = new ToolRegistry();
      for (const name of order) {
        r.register({ name, description: name, parameters: Type.Object({}), execute: async () => ({}) });
      }
      return r.toModelToolDefinitions().map((d) => d.function.name);
    };
    const forward = make(names);
    const reversed = make([...names].reverse());
    expect(forward).toEqual(["Z_tool", "a_tool", "mcp__srv__alpha", "mcp__srv__beta"]);
    expect(reversed).toEqual(forward);
  });
});
