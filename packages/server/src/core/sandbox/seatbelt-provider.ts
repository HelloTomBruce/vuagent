/**
 * macOS Seatbelt 沙箱 provider（M2 / sandbox-hardfloor-plan §5）
 *
 * 机制：`sandbox-exec -f <profile>` 包装 bash 命令（macOS 自带、零安装、
 * Claude Code / Codex 同款路径）；profile 由 `renderSeatbeltProfile` 渲染，
 * 按 policy 哈希落临时文件——policy 变化即新墙。
 *
 * fail-closed 三道闸（任一不过 = 结构化拒绝，绝不降级 direct 直跑）：
 * 1. probe()：seatbelt 可用性 + 嵌套检测（macOS 沙箱不可嵌套——本服务已在
 *    另一沙箱内时拒绝，结果实例级缓存）；
 * 2. wall-check：会话首个 bash 调用前在真墙内跑四项断言（工作区可读 /
 *    凭据目录不可读 / 直连外网失败 / env 无密钥），按 policy 哈希缓存；
 * 3. wrap 产出的命令由内核强制执行 profile——命令本身的越界由 OS 拦。
 */

import { exec as execCb } from "node:child_process";
import { promisify } from "node:util";
import { realpath } from "node:fs/promises";
import { readFile, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import {
  SandboxRefusedError,
  type SandboxPolicy,
  type SandboxProbeResult,
  type SandboxProvider,
  type SeatbeltWallStyle,
  type WrappedCommand,
} from "./types.js";
import { hashPolicy, renderSeatbeltProfile } from "./profile-seatbelt.js";
import { evaluateWallCheck, renderWallCheckScript } from "./wall-check.js";

const execAsync = promisify(execCb);

/** probe 用最小 profile：只够跑 /bin/echo（deny default + 只读 + 进程 + tmp 写）——经典形态（旧 macOS） */
const SEATBELT_PROBE_PROFILE = [
  "(version 1)",
  "(deny default)",
  '(allow file-read* (subpath "/usr") (subpath "/bin") (subpath "/sbin") (subpath "/System") (subpath "/opt/homebrew") (subpath "/usr/local") (subpath "/dev"))',
  "(allow file-read-metadata)",
  "(allow sysctl-read)",
  "(allow process-exec)",
  "(allow process-fork)",
  '(allow file-write* (subpath "/private/tmp") (subpath "/tmp") (subpath "/private/var/folders"))',
].join("\n");

/**
 * probe 用最小 profile：allow-deny 反转形态（macOS 27+ 自适应第二跳；形态与
 * DSH 生产实现同构）。deny-default 形态在 macOS 27.2 会被内核启动链路 SIGABRT
 * （stderr 全空）——probe 先试经典形态，失败即试本形态，谁通过用谁。
 */
const SEATBELT_PROBE_PROFILE_ALLOW_DENY = [
  "(version 1)",
  "(allow default)",
  "(deny file-write*)",
  '(allow file-write* (literal "/dev/null"))',
].join("\n");

/** POSIX 单引号转义（包装外层 shell 时保证 cmd 原样到达内层 /bin/sh -c） */
function shQuote(s: string): string {
  return `'${s.replace(/'/g, "'\\''")}'`;
}

/* ==========================================================================
   probe 失败归因（纯函数，可单测）
   旧实现 `e.stderr ?? e.message ?? ...` 在 stderr 为【空字符串】时 ?? 短路返回 ""，
   真实原因被吞掉，用户只能看到「不可用或嵌套」的泛化文案无法定位。
   修复：非空才取的降级链；超时被杀（killed/signal）与退出码一并进诊断——
   嵌套冲突/安全软件拦截常表现为 SIGKILL/SIGTERM 静默退出，没有这一行无从归因。
   ========================================================================== */

/** child_process.exec reject 出来的错误形态（字段全可选） */
export interface ProbeExecError {
  code?: string | number | null;
  stderr?: string;
  stdout?: string;
  killed?: boolean;
  signal?: string;
  message?: string;
}

export function buildProbeFailureDetail(e: ProbeExecError): string {
  const parts: string[] = [];
  const body = ((e.stderr ?? "").trim() || (e.message ?? "").trim()).slice(0, 300);
  if (body) parts.push(body);
  if (e.signal) {
    // 被信号终止（含非超时形态）：SIGABRT = libsandbox 崩溃（新 macOS 版本 profile 兼容性），
    // SIGKILL = 安全软件/MDM 击杀——node 只在超时击杀时置 killed:true，外部信号 killed=false
    parts.push(
      `探测进程被信号终止（signal=${e.signal}${e.killed ? "，疑似探测超时" : "，非超时"}；` +
        `SIGABRT 多为 sandbox-exec/libsandbox 崩溃或 profile 与当前 macOS 版本不兼容，SIGKILL 多为安全软件拦截）`
    );
  } else if (e.killed) {
    parts.push(`探测进程被杀死（疑似 10s 探测超时，或被安全软件/外层沙箱拦截）`);
  } else if (typeof e.code === "number") {
    parts.push(`退出码 ${e.code}`);
  } else if (e.code !== undefined && e.code !== null) {
    parts.push(`错误码 ${e.code}`);
  }
  return parts.length > 0 ? parts.join("；") : "无 stderr 输出（进程静默退出，无任何内核回显）";
}

/** realpath 归一（不存在/不可达路径保留原值——探测阶段由断言裁决） */
async function realpathSafe(p: string): Promise<string> {
  try {
    return await realpath(p);
  } catch {
    return p;
  }
}

export class SeatbeltSandboxProvider implements SandboxProvider {
  readonly name = "seatbelt" as const;
  /** probe 结果实例级缓存（文档 §5.2：probe fail-closed 且缓存） */
  private probeCache?: SandboxProbeResult;
  /** wall-check 结果按 policy 哈希缓存（文档 §5.2） */
  private wallCache = new Map<string, { ok: true } | { ok: false; diagnosis: string }>();

  /** 凭据目录探测清单（§5.2 断言 2；用户可经构造参数扩展） */
  private readonly credentialDirs: string[];
  /** 平台注入点（测试模拟非 darwin 分支；缺省 process.platform） */
  private readonly platform: NodeJS.Platform;

  constructor(
    credentialDirs: string[] = [join(os.homedir(), ".ssh"), join(os.homedir(), ".vuagent")],
    platform: NodeJS.Platform = process.platform
  ) {
    this.credentialDirs = credentialDirs;
    this.platform = platform;
  }

  async probe(): Promise<SandboxProbeResult> {
    if (this.probeCache) return this.probeCache;
    this.probeCache = await this.probeUncached();
    return this.probeCache;
  }

  private async probeUncached(): Promise<SandboxProbeResult> {
    if (this.platform !== "darwin") {
      return { ok: false, reason: `系统沙箱目前仅支持 macOS（当前平台：${this.platform}）` };
    }
    // macOS 27+ 自适应双形态（实证：27.2 内核启动链路会让 deny-default 形态
    // SIGABRT）——先试经典形态，失败即试 allow-deny 反转形态，谁通过用谁；
    // 两者都挂才 fail-closed（合并双份诊断）
    const legacy = await this.runProbeProfile(SEATBELT_PROBE_PROFILE);
    if (legacy.ok) return { ok: true, style: "deny-default" };
    const inverted = await this.runProbeProfile(SEATBELT_PROBE_PROFILE_ALLOW_DENY);
    if (inverted.ok) return { ok: true, style: "allow-deny" };
    return {
      ok: false,
      reason: [
        "系统沙箱自检失败：两种墙形态（经典 deny-default / macOS 27+ 写隔离反转形态）均不可用。",
        "沙箱开启期间命令会被拒绝，不会降级直跑；关闭沙箱（设置 → 安全 → Bash 沙箱）可恢复。",
        `  经典形态：${legacy.detail}`,
        `  反转形态：${inverted.detail}`,
      ].join("\n"),
    };
  }

  /**
   * 用给定 profile 跑一次功能性 probe（sandbox-exec + /bin/echo 标记）。
   * protected：测试注入替身用（形态选择逻辑单测）；生产路径不被替换。
   */
  protected async runProbeProfile(
    profileText: string
  ): Promise<{ ok: true } | { ok: false; detail: string }> {
    const profileFile = await this.writeTempProfile("probe", profileText);
    try {
      const cmd = `sandbox-exec -f ${shQuote(profileFile)} /bin/sh -c ${shQuote("echo vuagent-seatbelt-probe-ok")}`;
      const { stdout } = await execAsync(cmd, { timeout: 10_000, env: { PATH: process.env.PATH ?? "/usr/bin:/bin" } });
      if (stdout.includes("vuagent-seatbelt-probe-ok")) {
        return { ok: true };
      }
      return {
        ok: false,
        detail: `sandbox-exec 探测输出异常：${stdout.trim().slice(0, 200)}`,
      };
    } catch (err: unknown) {
      const e = err as ProbeExecError;
      const detail = buildProbeFailureDetail(e);
      return {
        ok: false,
        detail: [
          "探测未通过（可能原因：已在另一个沙箱内——macOS 沙箱不可嵌套；或系统对经典 profile 的兼容性限制）。",
          `  内核输出：${detail}`,
        ].join("\n"),
      };
    } finally {
      await unlink(profileFile).catch(() => {});
    }
  }

  async wrap(cmd: string, policy: SandboxPolicy): Promise<WrappedCommand> {
    // 闸 1：probe（墙能不能立起来；macOS 27+ 自适应选定墙形态）
    const probe = await this.probe();
    if (!probe.ok) {
      throw new SandboxRefusedError(
        [
          `[Vuagent Sandbox] 拒绝执行：系统沙箱自检未通过，命令未运行。`,
          `  原因：${probe.reason ?? "unknown"}`,
        ].join("\n")
      );
    }
    const style: SeatbeltWallStyle = probe.style ?? "deny-default";

    // 路径归一（符号链接 /tmp → /private/tmp、/var/folders → /private/var/folders）
    const workspaceRoot = await realpathSafe(policy.writableRoots[0] ?? process.cwd());
    const tmpDir = await realpathSafe(os.tmpdir());
    const extraReadPaths = await Promise.all(policy.extraReadPaths.map(realpathSafe));

    const policyForHash = {
      writableRoots: [workspaceRoot],
      extraReadPaths,
      networkProfile: policy.networkProfile,
      proxyPort: policy.proxyEnabled ? policy.proxyPort : 0,
      proxyEnabled: policy.proxyEnabled,
      tmpDir,
      style, // 形态进哈希：两种形态的 profile 文件与墙体验证缓存互不串用
    };
    const hash = hashPolicy(policyForHash);

    // 闸 2：墙体验证（首个调用前，真墙内断言集按形态分流；按 policy 哈希缓存）
    // 评审 R2：自检用**独立** profile 文件名（-wc 后缀）——与执行 profile 共用同一
    // hash 路径时，并发首个 bash 会互相 unlink 掉对方正在使用的文件（ENOENT 偶发）
    let wall = this.wallCache.get(hash);
    if (!wall) {
      const wallProfile = await this.writePolicyProfile(
        hash,
        {
          writableRoots: [workspaceRoot],
          extraReadPaths,
          networkProfile: policy.networkProfile,
          proxyPort: policy.proxyPort,
          proxyEnabled: policy.proxyEnabled,
          tmpDir,
          style,
        },
        "-wc"
      );
      try {
        // 评审 R1：自检必须跑在**真实命令将看到的环境**里（policy.baseEnv，密钥已剥离）——
        // 用服务端 process.env 时，env 里有 API key 的部署会让断言 4 恒失败（沙箱全拒），
        // 而 env 干净时又验证了个假环境
        wall = await this.runWallCheck(
          wallProfile,
          workspaceRoot,
          policy.networkProfile,
          policy.baseEnv,
          style
        );
      } finally {
        await unlink(wallProfile).catch(() => {});
      }
      this.wallCache.set(hash, wall);
    }
    if (!wall.ok) {
      throw new SandboxRefusedError(wall.diagnosis);
    }

    // 闸 3：内核强制——正式命令经同 policy 渲染的 profile 执行
    const profileFile = await this.writePolicyProfile(hash, {
      writableRoots: [workspaceRoot],
      extraReadPaths,
      networkProfile: policy.networkProfile,
      proxyPort: policy.proxyPort,
      proxyEnabled: policy.proxyEnabled,
      tmpDir,
      style, // 闸 3：正式 profile 按选定形态渲染（allow-deny = macOS 27+ 写隔离墙）
    });
    // M3 出口代理（§6）：allowlist 档注入代理变量——curl/git/npm 等代理感知程序
    // 的出口经本地 allowlist 代理（不走代理变量的程序由 SBPL 端口子句物理兜底）
    const env = { ...policy.baseEnv };
    if (policy.proxyEnabled && policy.proxyPort > 0) {
      const proxyUrl = `http://127.0.0.1:${policy.proxyPort}`;
      env.HTTP_PROXY = proxyUrl;
      env.HTTPS_PROXY = proxyUrl;
      env.NO_PROXY = "localhost,127.0.0.1";
    }
    return {
      command: `sandbox-exec -f ${shQuote(profileFile)} /bin/sh -c ${shQuote(cmd)}`,
      env,
      cwd: workspaceRoot,
    };
  }

  /** 临时 profile（probe / wall-check 一次性；正式 profile 按 hash 落盘复用） */
  private async writeTempProfile(tag: string, content: string): Promise<string> {
    const file = join(os.tmpdir(), `vuagent-sbx-${tag}-${process.pid}.sb`);
    await writeFile(file, content, { encoding: "utf8", mode: 0o600 });
    return file;
  }

  private async writePolicyProfile(
    hash: string,
    input: Parameters<typeof renderSeatbeltProfile>[0],
    suffix = ""
  ): Promise<string> {
    const file = join(os.tmpdir(), `vuagent-sbx-${hash}${suffix}.sb`);
    const existing = await readFile(file, "utf8").catch(() => undefined);
    const rendered = renderSeatbeltProfile(input);
    if (existing !== rendered) {
      await writeFile(file, rendered, { encoding: "utf8", mode: 0o600 });
    }
    return file;
  }

  private async runWallCheck(
    profileFile: string,
    workspaceRoot: string,
    networkProfile: "allowlist" | "open",
    env: Record<string, string>,
    style: SeatbeltWallStyle
  ): Promise<{ ok: true } | { ok: false; diagnosis: string }> {
    const script = renderWallCheckScript({
      workspaceRoot,
      credentialDirs: this.credentialDirs,
      networkProfile,
      style,
    });
    try {
      const cmd = `sandbox-exec -f ${shQuote(profileFile)} /bin/sh -c ${shQuote(script)}`;
      // 与正式命令同环境（评审 R1）：断言 4「printenv 无密钥」才有意义
      const { stdout } = await execAsync(cmd, { timeout: 20_000, env });
      return evaluateWallCheck(0, stdout, "");
    } catch (err: unknown) {
      const e = err as { code?: number; stdout?: string; stderr?: string };
      return evaluateWallCheck(typeof e.code === "number" ? e.code : -1, e.stdout ?? "", e.stderr ?? "");
    }
  }
}
