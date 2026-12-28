import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { envPolicyWithSandbox, getNamespaceSchema } from "../src/core/config-schema.js";
import { WindowsAccountSandboxProvider } from "../src/core/sandbox/windows-account.js";
import { SandboxRefusedError, buildSandboxPolicy } from "../src/core/sandbox/types.js";
import {
  WIN_ACL_EXIT,
  WIN_RUNNER_EXIT_CRED_FAIL,
  WIN_SANDBOX_ACCOUNT,
  escapeCmdSetValue,
  evaluateWindowsWallCheck,
  generateAccountPassword,
  psQuote,
  renderAclSyncScript,
  renderChildWrapperCmd,
  renderProvisioningScript,
  renderRunnerScript,
  renderWallCheckScriptPs1,
} from "../src/core/sandbox/windows-profile.js";

/**
 * M4-W2 Windows 账户沙箱单测（sandbox-hardfloor-plan §7「纯函数单测全平台跑」）：
 * 渲染层（provisioning/ACL/包装批处理/runner/墙体验证）与 provider 闸序
 * （mock exec + 平台注入），mac/linux CI 全量可跑；
 * 真 Windows 集成测试（建户/立墙/越界断言）走 windows-latest job（TASK-126）。
 */

/* ============================== 密码与转义 ============================== */

describe("generateAccountPassword", () => {
  it("默认 RNG：20+ 字符且四类复杂度齐备（Windows 密码策略）", () => {
    const pw = generateAccountPassword();
    expect(pw.length).toBeGreaterThanOrEqual(20);
    expect(pw).toMatch(/[A-Z]/);
    expect(pw).toMatch(/[a-z]/);
    expect(pw).toMatch(/[0-9]/);
    expect(pw).toMatch(/[^A-Za-z0-9]/);
  });

  it("注入确定性 RNG：输出可复现", () => {
    const rng = () => new Uint8Array(64).fill(7);
    expect(generateAccountPassword(rng)).toBe(generateAccountPassword(rng));
  });

  it("字符集避开 cmd/PowerShell 双料元字符（& | < > ^ \" ' ` ; ,）", () => {
    for (let i = 0; i < 32; i++) {
      const pw = generateAccountPassword();
      expect(pw).not.toMatch(/[&|<>^"'`;,]/);
    }
  });
});

describe("转义辅助", () => {
  it("psQuote：单引号 doubling", () => {
    expect(psQuote(`C:\\Users\\o'neal`)).toBe(`'C:\\Users\\o''neal'`);
  });

  it("escapeCmdSetValue：% → %%，剥双引号", () => {
    expect(escapeCmdSetValue("100% & \"x\"")).toBe("100%% & x");
  });
});

/* ============================== provisioning 渲染 ============================== */

describe("renderProvisioningScript", () => {
  const script = renderProvisioningScript({ credFile: "C:\\vuagent-data\\sandbox\\vua_sbx.cred" });

  it("账户单例 + 建户/重置密码幂等 + 登录 UI 隐藏（纯 ADSI，密码零命令行）", () => {
    expect(script).toContain(`$acct = '${WIN_SANDBOX_ACCOUNT}'`);
    // 评审 R1：带密码的 net user 命令行可被本机任意进程读取——纯 ADSI SetPassword；
    // 「net user $acct」（无密码纯查询，存在性探测）不涉密、允许
    expect(script).not.toContain("net user $acct $pw");
    expect(script).toContain('WinNT://./$acct,user');
    expect(script).toContain("$user.SetPassword($pw)");
    expect(script).toContain("$parent.Create('user', $acct)");
    expect(script).toContain("SpecialAccounts\\UserList");
    expect(script).toContain("-Value 0");
  });

  it("密码就地生成（RNG，28 字符——24 随机 + 多类后缀，对镜像池策略差异留余量），DPAPI 落盘，PROVISION_OK 哨兵", () => {
    expect(script).toContain("RandomNumberGenerator");
    expect(script).toContain("Substring(0, 24)");
    expect(script).toContain("ProtectedData]::Protect");
    expect(script).toContain("$credFile = 'C:\\vuagent-data\\sandbox\\vua_sbx.cred'");
    expect(script).toContain("PROVISION_OK");
  });

  it("账户名白名单：非法字符渲染前抛错（cmd/ADSI 层注入防御）", () => {
    expect(() => renderProvisioningScript({ credFile: "C:\\x\\a.cred", account: "bad;name" })).toThrow();
    expect(() => renderProvisioningScript({ credFile: "C:\\x\\a.cred", account: "ok_name1" })).not.toThrow();
  });

  it("账户仅 Users 组（不向 Administrators 提权）", () => {
    expect(script).not.toContain("Administrators");
    expect(script).not.toContain("localgroup");
  });
});

/* ============================== ACL 同步渲染 ============================== */

describe("renderAclSyncScript", () => {
  const script = renderAclSyncScript({
    workspaceRoot: "C:\\Users\\x\\ws",
    extraReadPaths: ["C:\\tools\\nvm"],
    credentialDirs: ["C:\\Users\\x\\.ssh", "C:\\Users\\x\\.aws"],
  });

  it("工作区授予 Modify（递归继承）", () => {
    expect(script).toContain(`icacls "C:\\Users\\x\\ws" /grant "${WIN_SANDBOX_ACCOUNT}:(OI)(CI)M" /T`);
    expect(script).toContain(`exit ${WIN_ACL_EXIT.WORKSPACE_GRANT_FAIL}`);
  });

  it("额外只读路径授予 RX（仅存在时）+ 凭据目录显式 Deny（仅存在时）", () => {
    expect(script).toContain(`if exist "C:\\tools\\nvm" ( icacls "C:\\tools\\nvm" /grant "${WIN_SANDBOX_ACCOUNT}:(OI)(CI)RX" /T`);
    expect(script).toContain(`exit ${WIN_ACL_EXIT.EXTRA_READ_GRANT_FAIL}`);
    expect(script).toContain(`if exist "C:\\Users\\x\\.ssh" ( icacls "C:\\Users\\x\\.ssh" /deny "${WIN_SANDBOX_ACCOUNT}:(OI)(CI)F" /T`);
    expect(script).toContain(`if exist "C:\\Users\\x\\.aws" ( icacls "C:\\Users\\x\\.aws" /deny "${WIN_SANDBOX_ACCOUNT}:(OI)(CI)F" /T`);
    expect(script).toContain(`exit ${WIN_ACL_EXIT.CREDENTIAL_DENY_FAIL}`);
  });

  it("批处理行尾 CRLF", () => {
    expect(script).toContain("\r\n");
    expect(script).not.toMatch(/[^\r]\n/);
  });
});

/* ============================== 子进程包装批处理 ============================== */

describe("renderChildWrapperCmd", () => {
  it("set 行注入净化环境 + cd /d + 命令原文", () => {
    const cmd = renderChildWrapperCmd({
      env: { PATH: "C:\\Windows\\System32", VUA_TEST: "a%b" },
      cwd: "C:\\Users\\x\\ws",
      command: "echo hello",
    });
    expect(cmd).toContain('set "PATH=C:\\Windows\\System32"');
    expect(cmd).toContain('set "VUA_TEST=a%%b"');
    expect(cmd).toContain('cd /d "C:\\Users\\x\\ws"');
    expect(cmd.trim().endsWith("echo hello")).toBe(true);
  });

  it("代理就绪时注入 HTTP(S)_PROXY/NO_PROXY", () => {
    const cmd = renderChildWrapperCmd({
      env: {},
      cwd: "C:\\ws",
      command: "curl https://x",
      proxyPort: 18801,
      proxyEnabled: true,
    });
    expect(cmd).toContain('set "HTTP_PROXY=http://127.0.0.1:18801"');
    expect(cmd).toContain('set "HTTPS_PROXY=http://127.0.0.1:18801"');
    expect(cmd).toContain('set "NO_PROXY=localhost,127.0.0.1"');
  });

  it("代理未启用不注入", () => {
    const cmd = renderChildWrapperCmd({ env: {}, cwd: "C:\\ws", command: "echo x" });
    expect(cmd).not.toContain("HTTP_PROXY");
  });
});

/* ============================== 墙体验证（Windows 档） ============================== */

describe("renderWallCheckScriptPs1", () => {
  it("四断言齐备：工作区可读 / 凭据不可读 / env 无密钥 / WALL_OK 哨兵", () => {
    const ps1 = renderWallCheckScriptPs1({
      workspaceRoot: "C:\\Users\\x\\ws",
      credentialDirs: ["C:\\Users\\x\\.ssh"],
      proxyExpected: true,
    });
    expect(ps1).toContain("Get-ChildItem -LiteralPath 'C:\\Users\\x\\ws'");
    expect(ps1).toContain("exit 10");
    expect(ps1).toContain("'C:\\Users\\x\\.ssh'");
    expect(ps1).toContain("FAIL: credential-dir readable");
    expect(ps1).toContain("exit 11");
    expect(ps1).toContain("FAIL: secret env present");
    expect(ps1).toContain("exit 14");
    expect(ps1).toContain("WALL_OK");
  });

  it("断言 3 Windows 适配：allowlist 档要求代理变量就位（软网络墙锚点）", () => {
    const withProxy = renderWallCheckScriptPs1({
      workspaceRoot: "C:\\ws",
      credentialDirs: [],
      proxyExpected: true,
    });
    expect(withProxy).toContain("FAIL: proxy env missing");
    expect(withProxy).toContain("exit 13");
    const openProfile = renderWallCheckScriptPs1({
      workspaceRoot: "C:\\ws",
      credentialDirs: [],
      proxyExpected: false,
    });
    expect(openProfile).not.toContain("exit 13");
  });
});

describe("evaluateWindowsWallCheck", () => {
  it("WALL_OK + exit 0 → 通过", () => {
    expect(evaluateWindowsWallCheck(0, "WALL_OK\n", "")).toEqual({ ok: true });
  });

  it("exit 11 → 敏感目录诊断（Windows 账户墙语义）", () => {
    const r = evaluateWindowsWallCheck(11, "FAIL: credential-dir readable: C:\\Users\\x\\.ssh", "");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.diagnosis).toContain("敏感目录可读");
      expect(r.diagnosis).toContain("账户墙没有真正生效");
      expect(r.diagnosis).toContain("不会降级为无沙箱执行");
    }
  });

  it("exit 13 → 代理缺失诊断（软网络墙）", () => {
    const r = evaluateWindowsWallCheck(13, "FAIL: proxy env missing", "");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.diagnosis).toContain("代理变量缺失");
  });

  it("未知退出码 → 通用诊断含捕获输出", () => {
    const r = evaluateWindowsWallCheck(-1, "", "boom");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.diagnosis).toContain("boom");
  });
});

/* ============================== runner 渲染 ============================== */

describe("renderRunnerScript", () => {
  const ps1 = renderRunnerScript({
    credFile: "C:\\vuagent-data\\sandbox\\vua_sbx.cred",
    childFile: "C:\\ws\\.vuagent-sbx\\run-1-1.cmd",
    outFile: "C:\\ws\\.vuagent-sbx\\run-1-1.out",
    errFile: "C:\\ws\\.vuagent-sbx\\run-1-1.err",
    selfFile: "C:\\ws\\.vuagent-sbx\\run-1-1.ps1",
  });

  it("DPAPI 解密失败 → 专用退出码（业务退出码区分）", () => {
    expect(ps1).toContain("ProtectedData]::Unprotect");
    expect(ps1).toContain(`exit ${WIN_RUNNER_EXIT_CRED_FAIL}`);
  });

  it("Start-Process -Credential -Wait -PassThru + 输出转发 + 退出码透传", () => {
    expect(ps1).toContain("Start-Process");
    expect(ps1).toContain("-Credential $psc");
    expect(ps1).toContain("-Wait -PassThru");
    expect(ps1).toContain("-RedirectStandardOutput 'C:\\ws\\.vuagent-sbx\\run-1-1.out'");
    expect(ps1).toContain("[Console]::Out.Write");
    expect(ps1).toContain("exit $code");
  });

  it("收尾清理临时文件（含自删除）", () => {
    expect(ps1).toContain("Remove-Item");
    expect(ps1).toContain("run-1-1.ps1");
  });
});

/* ============================== provider 闸序（mock exec） ============================== */

type ExecStub = (cmd: string) => Promise<{ stdout: string; stderr: string }>;

function makeExecStub(handlers: Array<[match: string, respond: () => { stdout?: string; stderr?: string; code?: number }]>) {
  const calls: string[] = [];
  const fn: ExecStub = async (cmd) => {
    calls.push(cmd);
    for (const [match, respond] of handlers) {
      if (cmd.includes(match)) {
        const r = respond();
        if (typeof r.code === "number" && r.code !== 0) {
          const err = new Error("exit " + r.code) as Error & { code: number; stdout: string; stderr: string };
          err.code = r.code;
          err.stdout = r.stdout ?? "";
          err.stderr = r.stderr ?? "";
          throw err;
        }
        return { stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
      }
    }
    return { stdout: "", stderr: "" };
  };
  return { fn, calls };
}

describe("WindowsAccountSandboxProvider", () => {
  let dataDir: string;
  let workspace: string;

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "vua-win-data-"));
    workspace = await mkdtemp(path.join(tmpdir(), "vua-win-ws-"));
  });

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true });
    await rm(workspace, { recursive: true, force: true });
  });

  const policy = () =>
    buildSandboxPolicy({
      writableRoots: [workspace],
      extraReadPaths: [],
      networkProfile: "allowlist" as const,
      proxyPort: 18801,
      proxyEnabled: true,
    });

  it("非 win32 平台 probe 拒绝", async () => {
    const p = new WindowsAccountSandboxProvider({ dataDir, platform: "darwin" });
    const r = await p.probe();
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("仅支持 Windows");
    await expect(p.wrap("echo x", policy())).rejects.toThrow(SandboxRefusedError);
  });

  it("账户未建置 → probe 拒绝并指引 provisioning（含脚本路径）", async () => {
    const stub = makeExecStub([
      [`net user ${WIN_SANDBOX_ACCOUNT}`, () => ({ code: 2 })],
    ]);
    const p = new WindowsAccountSandboxProvider({ dataDir, platform: "win32", execAsync: stub.fn });
    const r = await p.probe();
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("尚未建置");
    expect(r.reason).toContain(`provision-${WIN_SANDBOX_ACCOUNT}.ps1`);
  });

  it("凭据 blob 解密失败 → probe 拒绝（账户不匹配指引）", async () => {
    const stub = makeExecStub([
      [`net user ${WIN_SANDBOX_ACCOUNT}`, () => ({ stdout: "User name vua_sbx" })],
      ["ProtectedData]::Unprotect", () => ({ code: 1, stderr: "decrypt fail" })],
    ]);
    const p = new WindowsAccountSandboxProvider({ dataDir, platform: "win32", execAsync: stub.fn });
    const r = await p.probe();
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("DPAPI");
  });

  it("wrap 成功：ACL 同步 → 墙体验证 → runner 命令；墙结果按哈希缓存", async () => {
    const stub = makeExecStub([
      [`net user ${WIN_SANDBOX_ACCOUNT}`, () => ({ stdout: "ok" })],
      ["ProtectedData]::Unprotect", () => ({ stdout: "CRED_OK" })],
      ["-acl.cmd", () => ({ stdout: "" })],
      ["-runner.ps1", () => ({ stdout: "WALL_OK\n" })],
    ]);
    const p = new WindowsAccountSandboxProvider({ dataDir, platform: "win32", execAsync: stub.fn });
    const wrapped = await p.wrap("echo hello", policy());
    expect(wrapped.command).toMatch(/^powershell -NoProfile -ExecutionPolicy Bypass -File ".*run-.*\.ps1"$/);
    expect(wrapped.cwd).toBe(workspace);
    // 子批处理含用户命令与代理注入
    const runnerFile = wrapped.command.match(/-File "(.*)"/)![1]!;
    const runner = await readFile(runnerFile, "utf8");
    expect(runner).toContain("ProtectedData]::Unprotect");
    const childFile = runner.match(/'\/d','\/c','"([^']+)"'/)![1]!;
    const child = await readFile(childFile, "utf8");
    expect(child).toContain("echo hello");
    expect(child).toContain('set "HTTP_PROXY=http://127.0.0.1:18801"');
    // 第二次 wrap：墙缓存命中，不再跑 ACL 同步与墙体验证
    const aclCalls = stub.calls.filter((c) => c.includes("-acl.cmd")).length;
    const wallCalls = stub.calls.filter((c) => c.includes("-runner.ps1")).length;
    await p.wrap("echo again", policy());
    expect(stub.calls.filter((c) => c.includes("-acl.cmd")).length).toBe(aclCalls);
    expect(stub.calls.filter((c) => c.includes("-runner.ps1")).length).toBe(wallCalls);
  });

  it("墙体验证失败 → SandboxRefusedError（诊断含断言语义）", async () => {
    const stub = makeExecStub([
      [`net user ${WIN_SANDBOX_ACCOUNT}`, () => ({ stdout: "ok" })],
      ["ProtectedData]::Unprotect", () => ({ stdout: "CRED_OK" })],
      ["-acl.cmd", () => ({ stdout: "" })],
      ["-runner.ps1", () => ({ code: 11, stdout: "FAIL: credential-dir readable: C:\\Users\\x\\.ssh" })],
    ]);
    const p = new WindowsAccountSandboxProvider({ dataDir, platform: "win32", execAsync: stub.fn });
    await expect(p.wrap("echo x", policy())).rejects.toThrow(SandboxRefusedError);
    try {
      await new WindowsAccountSandboxProvider({ dataDir, platform: "win32", execAsync: stub.fn }).wrap("echo x", policy());
    } catch (err) {
      expect((err as SandboxRefusedError).diagnosis).toContain("敏感目录可读");
    }
  });

  it("ACL 同步失败 → 结构化拒绝（凭据目录拒绝步定位）", async () => {
    const stub = makeExecStub([
      [`net user ${WIN_SANDBOX_ACCOUNT}`, () => ({ stdout: "ok" })],
      ["ProtectedData]::Unprotect", () => ({ stdout: "CRED_OK" })],
      ["-acl.cmd", () => ({ code: WIN_ACL_EXIT.CREDENTIAL_DENY_FAIL })],
    ]);
    const p = new WindowsAccountSandboxProvider({ dataDir, platform: "win32", execAsync: stub.fn });
    try {
      await p.wrap("echo x", policy());
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(SandboxRefusedError);
      expect((err as SandboxRefusedError).diagnosis).toContain("凭据目录拒绝");
    }
  });

  it("allowlist 档代理未就绪 → fail-closed 拒绝（Windows 无 OS 网络墙）", async () => {
    const stub = makeExecStub([
      [`net user ${WIN_SANDBOX_ACCOUNT}`, () => ({ stdout: "ok" })],
      ["ProtectedData]::Unprotect", () => ({ stdout: "CRED_OK" })],
    ]);
    const p = new WindowsAccountSandboxProvider({ dataDir, platform: "win32", execAsync: stub.fn });
    const noProxyPolicy = buildSandboxPolicy({
      writableRoots: [workspace],
      extraReadPaths: [],
      networkProfile: "allowlist" as const,
      proxyPort: 0,
      proxyEnabled: false,
    });
    try {
      await p.wrap("echo x", noProxyPolicy);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(SandboxRefusedError);
      expect((err as SandboxRefusedError).diagnosis).toContain("无系统网络墙");
    }
  });

  it("凭据目录存在位图进墙缓存键：目录后建 → 重新 sync + 重新验证", async () => {
    const { mkdir } = await import("node:fs/promises");
    const credDir = path.join(workspace, "late-cred");
    const stub = makeExecStub([
      [`net user ${WIN_SANDBOX_ACCOUNT}`, () => ({ stdout: "ok" })],
      ["ProtectedData]::Unprotect", () => ({ stdout: "CRED_OK" })],
      ["-acl.cmd", () => ({ stdout: "" })],
      ["-runner.ps1", () => ({ stdout: "WALL_OK\n" })],
    ]);
    const p = new WindowsAccountSandboxProvider({
      dataDir,
      platform: "win32",
      execAsync: stub.fn,
      credentialDirs: [credDir],
    });
    // wrap #1：目录不存在 → sync+verify 各一次
    await p.wrap("echo a", policy());
    expect(stub.calls.filter((c) => c.includes("-acl.cmd")).length).toBe(1);
    expect(stub.calls.filter((c) => c.includes("-runner.ps1")).length).toBe(1);
    // 目录被创建 → wrap #2 缓存失效 → 重新 sync+verify
    await mkdir(credDir, { recursive: true });
    await p.wrap("echo b", policy());
    expect(stub.calls.filter((c) => c.includes("-acl.cmd")).length).toBe(2);
    expect(stub.calls.filter((c) => c.includes("-runner.ps1")).length).toBe(2);
    // 同位图第三次 → 命中缓存不再重复
    await p.wrap("echo c", policy());
    expect(stub.calls.filter((c) => c.includes("-acl.cmd")).length).toBe(2);
  });

  it("runner 解密失败退出码映射为沙箱拒绝（非业务退出码）", async () => {
    const stub = makeExecStub([
      [`net user ${WIN_SANDBOX_ACCOUNT}`, () => ({ stdout: "ok" })],
      ["ProtectedData]::Unprotect", () => ({ stdout: "CRED_OK" })],
      ["-acl.cmd", () => ({ stdout: "" })],
      ["-runner.ps1", () => ({ code: WIN_RUNNER_EXIT_CRED_FAIL, stderr: "undecryptable" })],
    ]);
    const p = new WindowsAccountSandboxProvider({ dataDir, platform: "win32", execAsync: stub.fn });
    try {
      await p.wrap("echo x", policy());
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(SandboxRefusedError);
    }
  });
});

/* ============================== 配置面（TASK-125） ============================== */

describe("envPolicyWithSandbox（§9 不变式 4）", () => {
  it("windows-account 档 inherit 强制降 safe（密钥不进墙）", () => {
    expect(envPolicyWithSandbox("windows-account", "inherit")).toBe("safe");
  });

  it("seatbelt 档 inherit 强制降 safe（既有行为回归）", () => {
    expect(envPolicyWithSandbox("seatbelt", "inherit")).toBe("safe");
  });

  it("direct 档 inherit 保持（零回归）", () => {
    expect(envPolicyWithSandbox("direct", "inherit")).toBe("inherit");
    expect(envPolicyWithSandbox(undefined, "inherit")).toBe("inherit");
  });

  it("strict 任意档保持；非法值 fail-closed 回落 safe", () => {
    expect(envPolicyWithSandbox("windows-account", "strict")).toBe("strict");
    expect(envPolicyWithSandbox("windows-account", "bogus")).toBe("safe");
    expect(envPolicyWithSandbox("seatbelt", undefined)).toBe("safe");
  });
});

describe("config schema：sandboxProvider windows-account 选项", () => {
  it("选项存在且本地化键可解析", () => {
    const field = getNamespaceSchema("security")?.fields.find((f) => f.key === "sandboxProvider");
    expect(field?.options?.map((o) => o.value)).toEqual(["direct", "seatbelt", "windows-account"]);
  });
});
