import { describe, it, expect } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  DirectSandboxProvider,
  SandboxRefusedError,
  buildSandboxPolicy,
  type SandboxPolicy,
} from "../src/core/sandbox/types.js";
import {
  escapeSbplPath,
  hashPolicy,
  renderSeatbeltProfile,
} from "../src/core/sandbox/profile-seatbelt.js";
import {
  evaluateWallCheck,
  renderWallCheckScript,
  WALL_CHECK_FAILURES,
} from "../src/core/sandbox/wall-check.js";
import { SeatbeltSandboxProvider, buildProbeFailureDetail } from "../src/core/sandbox/seatbelt-provider.js";
import { createBashRunTool } from "../src/tools/system/bash-tool.js";
import type { SandboxSession } from "../src/tools/system/bash-tool.js";

/**
 * M2 沙箱单测（sandbox-hardfloor-plan §10 测试计划「单测（全平台 CI）」段）：
 * profile 渲染断言、wall-check 脚本与裁决、hashPolicy 稳定性、direct 零回归、
 * bash-tool 二注入（包装生效 / 沙箱拒绝结构化 / undefined 直跑）。
 * macOS 真机 sandbox-exec 集成用例见文件末尾 skipIf 段（linux CI 自动跳过）。
 */

/* ============================== profile 渲染 ============================== */

describe("renderSeatbeltProfile（SBPL 渲染）", () => {
  const base = {
    writableRoots: ["/Users/x/ws"],
    extraReadPaths: [] as string[],
    networkProfile: "allowlist" as const,
    proxyPort: 0,
    proxyEnabled: false,
    tmpDir: "/var/folders/xx/T",
  };

  it("deny default 起步 + 系统只读白名单 + 工作区/私有 tmp 可写", () => {
    const p = renderSeatbeltProfile(base);
    expect(p).toContain("(deny default)");
    expect(p).toContain('(subpath "/usr")');
    expect(p).toContain('(subpath "/System")');
    expect(p).toContain('(subpath "/opt/homebrew")'); // Apple Silicon Homebrew
    expect(p).toContain('(subpath "/usr/local")'); // Intel Homebrew
    expect(p).toContain('(allow file-write*');
    expect(p).toContain('(subpath "/Users/x/ws")');
    expect(p).toContain('(subpath "/private/var/folders")'); // macOS tmp 物理侧
    expect(p).toContain("(allow process-exec)");
  });

  it("额外只读路径逐项放行", () => {
    const p = renderSeatbeltProfile({ ...base, extraReadPaths: ["~/.nvm", "/opt/tools"] });
    expect(p).toContain('(subpath "~/.nvm")');
    expect(p).toContain('(subpath "/opt/tools")');
  });

  it("allowlist = deny network*（M2 阶段 proxyPort=0 不生成放行子句）", () => {
    const p = renderSeatbeltProfile(base);
    expect(p).toContain("(deny network*)");
    expect(p).not.toContain("(allow network");
    expect(p).not.toContain("127.0.0.1:");
  });

  it("M3 接线点：proxyPort>0 时仅放行本地代理端口", () => {
    const p = renderSeatbeltProfile({ ...base, proxyEnabled: true, proxyPort: 9100 });
    expect(p).toContain("(deny network*)");
    expect(p).toContain('(to ip "127.0.0.1:9100")');
  });

  it("M3：proxyEnabled=false 时不生成端口子句（未接代理 = 物理断网）", () => {
    const p = renderSeatbeltProfile({ ...base, proxyPort: 9100, proxyEnabled: false });
    expect(p).toContain("(deny network*)");
    expect(p).not.toContain("127.0.0.1:9100");
  });

  it("open 档网络全通（文件墙仍在）", () => {
    const p = renderSeatbeltProfile({ ...base, networkProfile: "open" });
    expect(p).toContain("(allow network*)");
    expect(p).not.toContain("(deny network*)");
  });

  it("路径转义：反斜杠与双引号（防 SBPL 字符串注入）", () => {
    expect(escapeSbplPath('C:\\Users\\a"b')).toBe('C:\\\\Users\\\\a\\"b');
    const p = renderSeatbeltProfile({ ...base, writableRoots: ['C:\\ws"q'] });
    expect(p).toContain('(subpath "C:\\\\ws\\"q")');
  });
});

describe("hashPolicy（policy 哈希稳定性）", () => {
  it("相同语义（数组顺序不同）同哈希；任意字段变化即新哈希", () => {
    const a = { writableRoots: ["/ws", "/w2"], extraReadPaths: ["/x"], networkProfile: "allowlist", proxyPort: 0, proxyEnabled: false, tmpDir: "/t" };
    const b = { writableRoots: ["/w2", "/ws"], extraReadPaths: ["/x"], networkProfile: "allowlist", proxyPort: 0, proxyEnabled: false, tmpDir: "/t" };
    expect(hashPolicy(a)).toBe(hashPolicy(b));
    expect(hashPolicy({ ...a, proxyPort: 9100, proxyEnabled: true })).not.toBe(hashPolicy(a));
    expect(hashPolicy({ ...a, networkProfile: "open" })).not.toBe(hashPolicy(a));
    expect(hashPolicy({ ...a, extraReadPaths: ["/y"] })).not.toBe(hashPolicy(a));
  });
});

/* ============================== wall-check ============================== */

describe("wall-check（墙体验证，§5.2）", () => {
  it("脚本含四项断言与 WALL_OK 哨兵（open 档跳过外网断言）", () => {
    const s = renderWallCheckScript({
      workspaceRoot: "/ws",
      credentialDirs: ["/Users/x/.ssh", "/Users/x/.vuagent"],
      networkProfile: "allowlist",
    });
    expect(s).toContain('ls "/ws"');
    expect(s).toContain('ls "/Users/x/.ssh"');
    expect(s).toContain('ls "/Users/x/.vuagent"');
    expect(s).toContain("curl -sS --max-time 3 https://github.com");
    expect(s).toContain("printenv");
    expect(s).toContain("^PWD="); // shell 内置 PWD 显式排除
    expect(s).toContain("WALL_OK");

    const open = renderWallCheckScript({
      workspaceRoot: "/ws",
      credentialDirs: ["/Users/x/.ssh"],
      networkProfile: "open",
    });
    expect(open).not.toContain("curl");
  });

  it("裁决：WALL_OK 通过；各失败码映射诊断；未知码兜底", () => {
    expect(evaluateWallCheck(0, "WALL_OK\n", "")).toEqual({ ok: true });
    const r11 = evaluateWallCheck(11, "FAIL: credential-dir readable: /Users/x/.ssh\n", "");
    expect(r11.ok).toBe(false);
    if (!r11.ok) expect(r11.diagnosis).toContain("敏感目录可读");
    const r14 = evaluateWallCheck(14, "", "printenv: permission denied");
    expect(r14.ok).toBe(false);
    if (!r14.ok) expect(r14.diagnosis).toContain("密钥变量可见");
    const rX = evaluateWallCheck(-1, "", "killed");
    expect(rX.ok).toBe(false);
    // 诊断必须讲清「拒绝而非降级」——面向使用者的措辞（不出现 fail-closed 等内部术语）
    if (!rX.ok) expect(rX.diagnosis).toContain("不会降级为无沙箱执行");
  });
});

/* ============================== direct 语义 ============================== */

describe("DirectSandboxProvider（零回归兜底）", () => {
  it("wrap 原样透传（command 不变、env 即 baseEnv、cwd 取可写根[0]）", async () => {
    const policy: SandboxPolicy = buildSandboxPolicy({
      writableRoots: ["/ws"],
      extraReadPaths: [],
      networkProfile: "allowlist",
      proxyPort: 0,
      proxyEnabled: false,
      baseEnv: { PATH: "/usr/bin" },
    });
    const w = await DirectSandboxProvider.wrap("echo hi", policy);
    expect(w).toEqual({ command: "echo hi", env: { PATH: "/usr/bin" }, cwd: "/ws" });
    expect((await DirectSandboxProvider.probe()).ok).toBe(true);
  });
});

/* ============================== bash-tool 二注入 ============================== */

describe("bash-run × sandbox 二注入（M2 §2）", () => {
  it("provider.wrap 生效：执行包装命令、使用包装 cwd 与 baseEnv", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "vuagent-sbx-tool-"));
    const altCwd = await mkdtemp(path.join(tmpdir(), "vuagent-sbx-alt-"));
    try {
      const session: SandboxSession = {
        provider: {
          name: "seatbelt",
          async probe() {
            return { ok: true };
          },
          async wrap(_cmd, policy) {
            expect(policy.baseEnv.PATH).toBeDefined(); // baseEnv 由 execute 注入
            return { command: "pwd", env: { ...policy.baseEnv, SBX: "1" }, cwd: altCwd };
          },
        },
        policy: {
          writableRoots: [dir],
          extraReadPaths: [],
          networkProfile: "allowlist",
          proxyPort: 0,
          proxyEnabled: false,
        },
      };
      const tool = createBashRunTool(() => "safe", async () => session);
      const result = (await tool.execute({
        args: { command: "echo original" },
        workspace: { rootPath: dir },
      } as never)) as { stdout: string; sandboxRefused?: boolean };
      expect(result.sandboxRefused).toBeUndefined();
      // pwd 输出物理路径（macOS /var/folders → /private/var/folders 符号链接），按 realpath 归一比较
      const realAlt = realpathSync(altCwd);
      expect(result.stdout).toBe(realAlt); // 执行的是 wrapped.command（pwd），非原始命令
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      await rm(altCwd, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("墙立不起来 → 结构化拒绝（sandboxRefused=true + 多行诊断 stderr），不降级直跑", async () => {
    const session: SandboxSession = {
      provider: {
        name: "seatbelt",
        async probe() {
          return { ok: false, reason: "probe failed" };
        },
        async wrap() {
          throw new SandboxRefusedError("probe 未通过\n第二行");
        },
      },
      policy: { writableRoots: ["/ws"], extraReadPaths: [], networkProfile: "allowlist", proxyPort: 0, proxyEnabled: false },
    };
    const tool = createBashRunTool(() => "safe", async () => session);
    const result = (await tool.execute({
      args: { command: "rm -rf /" },
      workspace: { rootPath: "/ws" },
    } as never)) as {
      stdout: string;
      stderr: string;
      exitCode: number;
      sandboxRefused?: boolean;
      hint?: string;
    };
    expect(result.sandboxRefused).toBe(true);
    expect(result.exitCode).toBe(-1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("probe 未通过");
    expect(result.stderr).toContain("第二行");
    // TASK-143：附带模型可执行指引——明确 fail-closed 未直跑，禁止换路径/换写法绕过
    expect(result.hint).toContain("fail-closed");
    expect(result.hint).toContain("未在宿主机执行");
    expect(result.hint).toContain("不要换路径或换 shell 写法重试绕过");
  });

  it("resolveSandbox 返回 undefined → direct：现状路径逐字节不变（零回归）", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "vuagent-sbx-direct-"));
    try {
      const tool = createBashRunTool(() => "safe", async () => undefined);
      const result = (await tool.execute({
        args: { command: "echo direct-ok" },
        workspace: { rootPath: dir },
      } as never)) as { stdout: string; sandboxRefused?: boolean };
      expect(result.sandboxRefused).toBeUndefined();
      expect(result.stdout).toBe("direct-ok");
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("M3 代理注入：proxyEnabled → wrap env 含 HTTP(S)_PROXY/NO_PROXY，profile 含端口子句", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "vuagent-sbx-proxy-"));
    try {
      const provider = new SeatbeltSandboxProvider(undefined, "darwin");
      // 本测试环境（DSH 沙箱内）真 probe/wall-check 会撞嵌套拒绝——预置缓存并
      // mock wall 层绕过，专测 wrap 层的 env 注入与 SBPL 落盘（probe/嵌套/真墙
      // 语义已有专门用例与干净环境分流）
      (provider as unknown as { probeCache?: unknown }).probeCache = { ok: true };
      Object.assign(provider, {
        wallCache: new Map(),
        runWallCheck: async () => ({ ok: true }) as const,
      });
      const w = await provider.wrap(
        "echo probe",
        buildSandboxPolicy({
          writableRoots: [dir],
          extraReadPaths: [],
          networkProfile: "allowlist",
          proxyPort: 9100,
          proxyEnabled: true,
          baseEnv: { PATH: "/usr/bin:/bin" },
        })
      );
      // env 注入（§6：三键已在 BASH_ENV_SAFE_KEYS，注入由 wrap 层完成）
      expect(w.env.HTTP_PROXY).toBe("http://127.0.0.1:9100");
      expect(w.env.HTTPS_PROXY).toBe("http://127.0.0.1:9100");
      expect(w.env.NO_PROXY).toContain("127.0.0.1");
      // SBPL 端口子句（物理兜底面）——wrap 会把渲染好的 profile 落盘，读回验证
      const profileFile = /-f '([^']+)'/.exec(w.command)?.[1] ?? "";
      const sbpl = await readFile(profileFile, "utf8");
      expect(sbpl).toContain('(to ip "127.0.0.1:9100")');
      // 清理 wrap 落盘的 profile
      await rm(profileFile, { force: true }).catch(() => {});
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
});

/* ============================== seatbelt provider（平台分支） ============================== */

describe("SeatbeltSandboxProvider（非 darwin 分支）", () => {
  it("非 darwin 平台 probe 直接拒绝（诚实披露，不冒充可用）", async () => {
    const p = new SeatbeltSandboxProvider(undefined, "linux");
    const r = await p.probe();
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("linux");
    // 缓存：二次调用同结果
    expect(await p.probe()).toEqual(r);
  });
});

/* ============================== macOS 真机集成（skipIf） ============================== */

describe.skipIf(process.platform !== "darwin")("seatbelt 真机集成（sandbox-exec）", () => {
  /**
   * 外层环境自检：agent/CI 的 bash 可能本身已运行在沙箱内（DSH file sandbox、
   * CI 沙箱等）——此时 sandbox-exec 无法嵌套（sandbox_apply: Operation not
   * permitted，exit 71），这正是 §5.3 嵌套防护的设计语义。据此分流：
   * 已沙箱环境 → 断言嵌套拒绝；干净环境 → 跑真墙四项验证。
   */
  async function hostInsideSandbox(): Promise<boolean> {
    const { exec } = await import("node:child_process");
    const { promisify } = await import("node:util");
    try {
      await promisify(exec)('sandbox-exec -p "(version 1)(allow default)" /bin/echo probe', {
        timeout: 10_000,
      });
      return false;
    } catch (e) {
      const msg = String((e as { stderr?: string }).stderr ?? e);
      return msg.includes("sandbox_apply") || msg.includes("Operation not permitted");
    }
  }

  it("嵌套防护实证：外层已在沙箱内 → probe 结构化拒绝（fail-closed，不降级）", async (ctx) => {
    if (!(await hostInsideSandbox())) ctx.skip();
    const r = await new SeatbeltSandboxProvider().probe();
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("另一个沙箱内");
  });

  it("probe 通过 + wrap 后墙真的立起来（断言按探测选定的墙形态分流）", async (ctx) => {
    if (await hostInsideSandbox()) ctx.skip();
    const dir = await mkdtemp(path.join(tmpdir(), "vuagent-sbx-e2e-"));
    try {
      const provider = new SeatbeltSandboxProvider();
      const policy = buildSandboxPolicy({
        writableRoots: [dir],
        extraReadPaths: [],
        networkProfile: "allowlist",
        proxyPort: 0,
        proxyEnabled: false,
        baseEnv: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: process.env.HOME ?? "" },
      });
      // 墙外探测点用 $HOME（mkdtemp 在 tmp 物理根下，父目录在两种形态都可能可写）；
      // 探测后自清理，防泄漏
      const w = await provider.wrap(
        'pwd && echo local-ok > sandboxed.txt && cat sandboxed.txt && (echo x > "$HOME/vuagent-wall-outside-probe" 2>/dev/null && rm -f "$HOME/vuagent-wall-outside-probe" && echo OUTSIDE_WRITABLE || echo OUTSIDE_BLOCKED)',
        policy
      );
      const probe = await provider.probe(); // probe 缓存命中，零开销取形态
      const { exec } = await import("node:child_process");
      const { promisify } = await import("node:util");
      const run = promisify(exec);
      const { stdout } = await run(w.command, { cwd: w.cwd, env: w.env, timeout: 30_000 });
      expect(stdout).toContain(dir); // pwd = 真实工作区
      expect(stdout).toContain("local-ok"); // 工作区可写（两形态都是主保证）
      if (probe.style === "allow-deny") {
        // macOS 27+ 写隔离墙：墙外不可写；读与网络不受系统级限制（不做 SSH/NET 断言）
        expect(stdout).toContain("OUTSIDE_BLOCKED");
      } else {
        // 经典 deny-default 四墙
        expect(stdout).toContain("SSH_BLOCKED"); // 凭据目录墙
        expect(stdout).toContain("NET_BLOCKED"); // 网络墙
      }
      await writeFile(path.join(dir, ".gitkeep"), ""); // 目录留痕（mkdtemp 清理前）
      await readFile(path.join(dir, "sandboxed.txt"), "utf8"); // 墙内写盘真实落盘
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
});

/* ============================== 双形态渲染 + probe 自适应（单测） ============================== */

describe("renderSeatbeltProfile allow-deny 形态（macOS 27+ 写隔离墙）", () => {
  const input = {
    writableRoots: ["/Users/x/ws"],
    extraReadPaths: [] as string[],
    networkProfile: "allowlist" as const,
    proxyPort: 0,
    proxyEnabled: false,
    tmpDir: "/var/folders/xx/T",
    style: "allow-deny" as const,
  };

  it("allow default 起步 + 定向写拒绝；无 deny default / 读 / 网络子句", () => {
    const p = renderSeatbeltProfile(input);
    expect(p).toContain("(version 1)");
    expect(p).toContain("(allow default)");
    expect(p).toContain("(deny file-write*)");
    expect(p).toContain('(literal "/dev/null")');
    expect(p).toContain('(subpath "/Users/x/ws")');
    expect(p).toContain('(subpath "/private/var/folders")');
    expect(p).not.toContain("(deny default)");
    expect(p).not.toContain("network");
    expect(p).not.toContain("file-read");
  });

  it("缺省 style = deny-default（历史渲染字节不变，旧 macOS 零回归）", () => {
    const p = renderSeatbeltProfile({ ...input, style: undefined });
    expect(p).toContain("(deny default)");
    expect(p).not.toContain("(allow default)");
  });

  it("hashPolicy 纳入墙形态（两形态 profile 文件与墙验缓存互不串用）", () => {
    const shared = { writableRoots: ["/w"], extraReadPaths: [], networkProfile: "open", proxyPort: 0, proxyEnabled: false, tmpDir: "/t" };
    expect(hashPolicy({ ...shared, style: "deny-default" })).not.toBe(
      hashPolicy({ ...shared, style: "allow-deny" })
    );
  });
});

describe("probe 自适应双形态选择（macOS 27 兼容）", () => {
  /** 注入逐次 probe 结果的替身 provider（platform 钉 darwin 走选择逻辑） */
  class ScriptedProbeProvider extends SeatbeltSandboxProvider {
    calls = 0;
    constructor(private readonly script: Array<{ ok: true } | { ok: false; detail: string }>) {
      super(undefined, "darwin");
    }
    protected override async runProbeProfile(_profileText: string) {
      const result = this.script[Math.min(this.calls, this.script.length - 1)];
      this.calls += 1;
      return result;
    }
  }

  it("经典形态通过 → 选 deny-default（旧 macOS 行为不变，且不再试第二形态）", async () => {
    const p = new ScriptedProbeProvider([{ ok: true }]);
    const r = await p.probe();
    expect(r.ok).toBe(true);
    expect(r.style).toBe("deny-default");
    expect(p.calls).toBe(1);
  });

  it("经典形态 SIGABRT 失败 → 回落 allow-deny（macOS 27.2 实证路径）", async () => {
    const p = new ScriptedProbeProvider([
      { ok: false, detail: "内核输出：探测进程被信号终止（signal=SIGABRT，非超时）" },
      { ok: true },
    ]);
    const r = await p.probe();
    expect(r.ok).toBe(true);
    expect(r.style).toBe("allow-deny");
    expect(p.calls).toBe(2);
  });

  it("双形态均失败 → 合并双份诊断 fail-closed（不降级直跑）", async () => {
    const p = new ScriptedProbeProvider([
      { ok: false, detail: "经典诊断 A" },
      { ok: false, detail: "反转诊断 B" },
    ]);
    const r = await p.probe();
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("两种墙形态");
    expect(r.reason).toContain("经典诊断 A");
    expect(r.reason).toContain("反转诊断 B");
  });
});

describe("wall-check allow-deny 断言集（写墙 + env 净化）", () => {
  it("脚本含工作区写断言与墙外反向断言，无凭据/网络断言", () => {
    const s = renderWallCheckScript({
      workspaceRoot: "/Users/x/ws",
      credentialDirs: ["/Users/x/.ssh"],
      networkProfile: "allowlist",
      style: "allow-deny",
    });
    expect(s).toContain(".vuagent-wallcheck-");
    expect(s).toContain("/Users/x/.vuagent-wall-probe"); // dirname(ws) 反向探测点
    expect(s).toContain("exit 15");
    expect(s).toContain("exit 16");
    expect(s).toContain("printenv");
    expect(s).not.toContain(".ssh");
    expect(s).not.toContain("curl");
  });

  it("ws 挂在 tmp 物理根下 → 反向断言跳过（父目录在可写根内，防误判）", () => {
    const s = renderWallCheckScript({
      workspaceRoot: "/tmp/foo",
      credentialDirs: [],
      networkProfile: "open",
      style: "allow-deny",
    });
    expect(s).toContain("反向断言跳过");
    expect(s).not.toContain("exit 15");
  });

  it("失败码 15/16 入诊断码表", () => {
    expect(WALL_CHECK_FAILURES[15]?.label).toBe("墙外可写");
    expect(WALL_CHECK_FAILURES[16]?.label).toBe("工作区不可写");
    const e = evaluateWallCheck(15, "", "");
    expect(e.ok).toBe(false);
  });
});

/* ============================== probe 失败归因 ============================== */

describe("buildProbeFailureDetail（probe 失败诊断，不再吞空 stderr）", () => {
  it("stderr 为空字符串时不吞 message（旧 ?? 短路回归：用户只见泛化文案）", () => {
    const d = buildProbeFailureDetail({ stderr: "", message: "Command failed: sandbox-exec -f /tmp/x.sb" });
    expect(d).toContain("Command failed: sandbox-exec");
  });

  it("超时/被杀（killed + signal）→ 诊断带 signal 与拦截来源提示（嵌套/安全软件常表现为静默死）", () => {
    const d = buildProbeFailureDetail({ killed: true, signal: "SIGTERM", code: null, stderr: "", message: "" });
    expect(d).toContain("SIGTERM");
    expect(d).toContain("被信号终止");
    expect(d).toContain("疑似探测超时");
    expect(d).not.toContain("退出码");
  });

  it("外部信号杀死（SIGABRT，killed=false）→ 也认得出：libsandbox 崩溃/profile 兼容性（macOS 27 实证形态）", () => {
    const d = buildProbeFailureDetail({ signal: "SIGABRT", code: null, killed: false, stderr: "", message: "" });
    expect(d).toContain("SIGABRT");
    expect(d).toContain("非超时");
    expect(d).toContain("libsandbox");
  });

  it("静默非零退出（如 SIGKILL→137）→ 至少给出退出码", () => {
    const d = buildProbeFailureDetail({ code: 137, stderr: "", message: "" });
    expect(d).toContain("退出码 137");
  });

  it("stderr 有内容 → 原样呈现并带上退出码（command not found 场景）", () => {
    const d = buildProbeFailureDetail({ code: 127, stderr: "/bin/sh: sandbox-exec: command not found\n" });
    expect(d).toContain("command not found");
    expect(d).toContain("退出码 127");
  });

  it("全空 → 明示无输出（不再静默渲染成空 detail）", () => {
    expect(buildProbeFailureDetail({})).toContain("无 stderr 输出");
  });
});
