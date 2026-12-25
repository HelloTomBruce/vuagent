import { describe, expect, it } from "vitest";
import { buildRunMissionOptions } from "../src/commands/envoy.js";
import { resolveDataPaths } from "@vuagent/server";

/**
 * CLI → runMission 选项装配回归（2026-12-25 用户实测缺陷钉子）：
 * 裁决回写通道 = 子进程 StdioChannel 挂 process.stdin。此前 runEnvoyCommand
 * 漏传 stdin → attach() 早退 → 派发方 answer_mission 写进管道无人读，
 * 特使无限挂起（父已放行、子进程静默等待）。
 * 本钉子保证装配入口永远携带 stdin 透传 + 路径字段逐字段落位。
 */
describe("buildRunMissionOptions 裁决回写通道接线", () => {
  it("stdin 必须透传 process.stdin（StdioChannel attach 依赖）", () => {
    const paths = resolveDataPaths({ dataDir: "/tmp/vuagent-cli-pin-test" });
    const signal = AbortSignal.timeout(1000);
    const opts = buildRunMissionOptions({ specText: "{}", paths, signal });
    expect(opts.stdin).toBe(process.stdin);
    expect(opts.specText).toBe("{}");
    expect(opts.dataDir).toBe(paths.dataDir.path);
    expect(opts.mainDbPath).toBe(paths.dbPath.path);
    expect(opts.mcpConfigPath).toBe(paths.mcpConfigPath?.path);
    expect(opts.signal).toBe(signal);
  });
});
