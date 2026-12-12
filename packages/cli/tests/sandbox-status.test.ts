/**
 * vuagent sandbox status 单测（TASK-125 / M4-W2 配置面）：
 * - windows-account 档识别（env 来源）+ 平台支持判定（win32 专属）；
 * - 非 win32 平台选择 windows-account → probe fail-closed（退出码 1 + 平台警示）；
 * - direct 档跳过自检（零回归）；
 * - JSON 形态字段契约。
 * 平台注入不可行（process.platform 只读），darwin CI 上 win32 档 probe 走
 * 「仅支持 Windows」分支——正好是结构化拒绝的断言对象。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { runSandboxStatus } from "../src/commands/sandbox-status.js";
import { resolveCliCopy } from "../src/locale/index.js";

const t = resolveCliCopy("zh-CN");

/** 捕获 console.log 输出 */
function captureLogs() {
  const lines: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  });
  return { lines, restore: () => spy.mockRestore() };
}

describe("runSandboxStatus（windows-account 档）", () => {
  let saved: string | undefined;
  let cap: ReturnType<typeof captureLogs>;

  beforeEach(() => {
    saved = process.env.VUAGENT_SANDBOX_PROVIDER;
    cap = captureLogs();
  });

  afterEach(() => {
    cap.restore();
    if (saved === undefined) delete process.env.VUAGENT_SANDBOX_PROVIDER;
    else process.env.VUAGENT_SANDBOX_PROVIDER = saved;
  });

  it("windows-account 档被识别：实现行 + probe fail-closed（非 win32 平台），退出码 1", async () => {
    process.env.VUAGENT_SANDBOX_PROVIDER = "windows-account";
    const code = await runSandboxStatus({ json: false }, t);
    expect(code).toBe(1);
    const out = cap.lines.join("\n");
    expect(out).toContain("已开启");
    expect(out).toContain("Windows 账户沙箱");
    if (process.platform !== "win32") {
      expect(out).toContain("不支持");
      expect(out).toContain("仅支持 Windows");
    }
  });

  it("JSON 形态：provider/label/source/platform 字段契约", async () => {
    process.env.VUAGENT_SANDBOX_PROVIDER = "windows-account";
    const code = await runSandboxStatus({ json: true }, t);
    expect(code).toBe(1);
    const report = JSON.parse(cap.lines.join("\n")) as Record<string, unknown>;
    expect(report.provider).toBe("windows-account");
    expect(report.label).toBe("on");
    expect(report.source).toBe("env");
    expect(report.platformSupported).toBe(process.platform === "win32");
    // probe fail-closed 双路径殊途同归（本测试不跑 provisioning）：darwin=平台门拒、
    // windows job=沙箱账户未建置拒——两种平台的合法结果都是 false
    expect((report.probe as { ok: boolean }).ok).toBe(false);
  });

  it("direct 档跳过自检：退出码 0 + 未开启提示（零回归）", async () => {
    process.env.VUAGENT_SANDBOX_PROVIDER = "direct";
    const code = await runSandboxStatus({ json: false }, t);
    expect(code).toBe(0);
    const out = cap.lines.join("\n");
    expect(out).toContain("未开启");
    expect(out).not.toContain("自检");
  });

  it("非法档位 fail-closed 归一为 direct（不误导为已开启）", async () => {
    process.env.VUAGENT_SANDBOX_PROVIDER = "bogus";
    const code = await runSandboxStatus({ json: true }, t);
    expect(code).toBe(0);
    const report = JSON.parse(cap.lines.join("\n")) as Record<string, unknown>;
    expect(report.provider).toBe("direct");
    expect(report.label).toBe("off");
  });
});
