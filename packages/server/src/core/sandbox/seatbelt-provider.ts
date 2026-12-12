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
  type WrappedCommand,
} from "./types.js";
import { hashPolicy, renderSeatbeltProfile } from "./profile-seatbelt.js";
import { evaluateWallCheck, renderWallCheckScript } from "./wall-check.js";

const execAsync = promisify(execCb);

/** probe 用最小 profile：只够跑 /bin/echo（deny default + 只读 + 进程 + tmp 写） */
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

/** POSIX 单引号转义（包装外层 shell 时保证 cmd 原样到达内层 /bin/sh -c） */
function shQuote(s: string): string {
  return `'${s.replace(/'/g, "'\\''")}'`;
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
    const profileFile = await this.writeTempProfile("probe", SEATBELT_PROBE_PROFILE);
    try {
      const cmd = `sandbox-exec -f ${shQuote(profileFile)} /bin/sh -c ${shQuote("echo vuagent-seatbelt-probe-ok")}`;
      const { stdout } = await execAsync(cmd, { timeout: 10_000, env: { PATH: process.env.PATH ?? "/usr/bin:/bin" } });
      if (stdout.includes("vuagent-seatbelt-probe-ok")) {
        return { ok: true };
      }
      return {
        ok: false,
        reason: `sandbox-exec 探测输出异常：${stdout.trim().slice(0, 200)}`,
      };
    } catch (err: unknown) {
      const e = err as { code?: string | number; stderr?: string; message?: string };
      const detail = (e.stderr ?? e.message ?? String(e.code ?? "")).trim().slice(0, 300);
      return {
        ok: false,
        reason: [
          "系统沙箱自检失败：不可用，或当前进程已在另一个沙箱内（macOS 沙箱不可嵌套）。",
          "沙箱开启期间命令会被拒绝，不会降级直跑；关闭沙箱（设置 → 安全 → Bash 沙箱）可恢复。",
          detail ? `  内核输出：${detail}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } finally {
      await unlink(profileFile).catch(() => {});
    }
  }

  async wrap(cmd: string, policy: SandboxPolicy): Promise<WrappedCommand> {
    // 闸 1：probe（墙能不能立起来）
    const probe = await this.probe();
    if (!probe.ok) {
      throw new SandboxRefusedError(
        [
          `[Vuagent Sandbox] 拒绝执行：系统沙箱自检未通过，命令未运行。`,
          `  原因：${probe.reason ?? "unknown"}`,
        ].join("\n")
      );
    }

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
    };
    const hash = hashPolicy(policyForHash);

    // 闸 2：墙体验证（首个调用前，真墙内四项断言；按 policy 哈希缓存）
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
          policy.baseEnv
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
    env: Record<string, string>
  ): Promise<{ ok: true } | { ok: false; diagnosis: string }> {
    const script = renderWallCheckScript({
      workspaceRoot,
      credentialDirs: this.credentialDirs,
      networkProfile,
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
