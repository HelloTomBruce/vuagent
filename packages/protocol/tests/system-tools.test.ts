import { describe, it, expect } from "vitest";
import { Value } from "@sinclair/typebox/value";
import {
  VuagentSystemToolSchemas,
  VuagentToolSchemas,
  AllToolSchemas,
  type VuagentAllToolName,
} from "../src/index.js";

describe("系统工具入参 Schema（TASK-055 契约收口）", () => {
  it("注册表覆盖 16 个系统工具（含 finish_task、skill、tool_search、context.* 三件套与 memory.* 三件套）", () => {
    expect(Object.keys(VuagentSystemToolSchemas).sort()).toEqual(
      [
        "bash_run",
        "finish_task",
        "fs_edit",
        "fs_read",
        "fs_write",
        "glob",
        "grep",
        "skill",
        "tool_search",
        "web_fetch",
        "context_status",
        "context_archive",
        "context_recall",
        "memory_save",
        "memory_recall",
        "memory_forget",
      ].sort()
    );
  });

  it("AllToolSchemas = ui 全集 ∪ 系统全集", () => {
    // 结构性断言而非硬编码个数：ui 工具随组件库演进会增减，
    // 卡死数量会让每次新增工具都误报（曾在 6→10 时碎过一次）
    expect(Object.keys(AllToolSchemas).sort()).toEqual(
      [...Object.keys(VuagentToolSchemas), ...Object.keys(VuagentSystemToolSchemas)].sort()
    );
    expect(new Set(Object.keys(AllToolSchemas)).size).toBe(
      Object.keys(VuagentToolSchemas).length + Object.keys(VuagentSystemToolSchemas).length
    );
  });

  it.each([
    ["fs_read", { filePath: "a.ts" }],
    ["fs_read", { filePath: "a.ts", offset: 2, limit: 10 }],
    ["fs_write", { filePath: "a.ts", content: "x" }],
    ["fs_edit", { filePath: "a.ts", oldString: "a", newString: "b" }],
    ["bash_run", { command: "ls" }],
    ["bash_run", { command: "ls", timeoutMs: 5000 }],
    ["glob", { pattern: "src/**/*.ts" }],
    ["grep", { pattern: "\\w+" }],
    ["grep", { pattern: "x", flags: "i", include: "*.ts" }],
    ["web_fetch", { url: "https://example.com" }],
    ["finish_task", { summary: "完成了代码重构" }],
    ["finish_task", { summary: "完成", deliverables: [{ kind: "diff", ref: "card-1" }] }],
    ["context_status", {}], // 观察工具无入参
    ["context_archive", { startBlock: 0, endBlock: 2, summary: "折叠要点", tags: ["setup"] }],
    ["context_recall", { tag: "setup" }],
    ["context_recall", { keyword: "登录", full: true, offset: 0, limit: 20 }],
    ["tool_search", { query: "deploy" }],
    ["tool_search", { names: ["ui_deploy_status"], limit: 5 }],
  ] as const)("合法入参: %s %o 通过", (name, args) => {
    expect(Value.Check(VuagentSystemToolSchemas[name], args)).toBe(true);
  });

  it.each([
    ["fs_read", {}], // filePath 缺失
    ["fs_read", { filePath: "a.ts", offset: "2" }], // offset 类型错
    ["fs_write", { filePath: "a.ts" }], // content 缺失
    ["fs_edit", { filePath: "a.ts", oldString: "a" }], // newString 缺失
    ["bash_run", {}], // command 缺失
    ["bash_run", { command: "ls", timeoutMs: "5s" }], // timeoutMs 类型错
    ["glob", {}], // pattern 缺失
    ["grep", { pattern: 42 }], // pattern 类型错
    ["web_fetch", {}], // url 缺失
    ["finish_task", {}], // summary 缺失
    ["finish_task", { summary: "x", deliverables: "not-array" }], // deliverables 类型错
    ["context_status", "not-an-object"], // 非对象入参
    ["context_archive", { startBlock: 0, endBlock: 2 }], // summary/tags 缺失
    ["context_archive", { startBlock: 0, endBlock: 2, summary: "", tags: [] }], // 空摘要 + 空 tags
    ["context_archive", { startBlock: 0, endBlock: 2, summary: "s", tags: ["Bad_Tag!"] }], // 标签非法字符
    ["context_recall", { tag: 42 }], // tag 类型错
    ["tool_search", { limit: 0 }], // limit 低于下限 1
    ["tool_search", { names: "not-array" }], // names 非数组
  ] as const)("非法入参: %s %o 被拒绝", (name, args) => {
    expect(Value.Check(VuagentSystemToolSchemas[name], args)).toBe(false);
  });

  it("VuagentAllToolName 联合类型同时容纳 ui 与系统工具名（编译期）", () => {
    const names: VuagentAllToolName[] = ["ui_code_diff", "fs_read", "bash_run"];
    expect(names.length).toBe(3);
  });
});
