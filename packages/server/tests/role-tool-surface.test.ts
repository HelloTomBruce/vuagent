/**
 * TASK-165：createHarnessServer(role) 工具面白名单起步 —
 * envoy 角色不注册编排工具（正向不注册，而非注册后删除）、技能默认关闭；
 * parent 角色缺省全量（既有行为零回归）。
 */
import { describe, expect, it } from "vitest";
import { createHarnessServer } from "../src/server.js";
import { MISSION_TOOL_NAMES } from "../src/tools/system/mission-tools.js";

describe("createHarnessServer(role) 工具面", () => {
  it("role=envoy：registry 无编排工具（dispatch_mission 等）且无 skill 工具", () => {
    const { toolRegistry } = createHarnessServer({ dbPath: ":memory:", role: "envoy" });
    const names = new Set(toolRegistry.list().map((t) => t.name));
    for (const n of MISSION_TOOL_NAMES) expect(names.has(n)).toBe(false);
    expect(names.has("dispatch_mission")).toBe(false);
    expect(names.has("skill")).toBe(false);
    // 基础工具仍在（fs_read / bash_run / finish_task）
    expect(names.has("fs_read")).toBe(true);
    expect(names.has("bash_run")).toBe(true);
    expect(names.has("finish_task")).toBe(true);
  });

  it("role 缺省 parent：编排工具与 skill 工具均注册（既有行为零回归）", () => {
    const { toolRegistry } = createHarnessServer({ dbPath: ":memory:" });
    const names = new Set(toolRegistry.list().map((t) => t.name));
    expect(names.has("dispatch_mission")).toBe(true);
    expect(names.has("skill")).toBe(true);
  });

  it("role=envoy + skills:true：显式 opt-in 才注册 skill 工具", () => {
    const { toolRegistry } = createHarnessServer({
      dbPath: ":memory:",
      role: "envoy",
      skills: true,
    });
    const names = new Set(toolRegistry.list().map((t) => t.name));
    expect(names.has("skill")).toBe(true);
    expect(names.has("dispatch_mission")).toBe(false);
  });
});
