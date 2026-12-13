/**
 * Windows 账户沙箱 provider（M4-W2 / sandbox-hardfloor-plan §7）
 *
 * 机制：以**低权隐藏本地账户**执行 bash 命令——文件墙 = 账户身份而非进程内
 * 过滤。通道与 fail-closed 三道闸的完整说明、实现要点修订与残余风险披露
 * 见渲染层文件头与本文件 provider 注释。
 *
 * 提权面隔离（评审 C1）：runner/out/err/acl 落服务账户专属域（dataDir/sandbox，
 * 沙箱账户零权限）；墙内可写区只有无提权内容的批处理/断言脚本。
 *
 * 渲染层（纯函数）在 ./windows-profile.js——本文件只保留 provider 闸序与缓存。
 */

import { exec as execCb } from "node:child_process";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { readdirSync, statSync, unlinkSync, existsSync } from "node:fs";
import os from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { promisify } from "node:util";
import { hashPolicy } from "./profile-seatbelt.js";
import {
  renderAclSyncScript,
  renderChildWrapperCmd,
  renderProvisioningScript,
  renderRunnerScript,
  psQuote,
  renderWallCheckScriptPs1,
  WIN_ACL_EXIT,
  WIN_SANDBOX_ACCOUNT,
  WIN_SANDBOX_DIRNAME,
  evaluateWindowsWallCheck,
  withUtf8Bom,
} from "./windows-profile.js";
import {
  SandboxRefusedError,
  type SandboxPolicy,
  type SandboxProbeResult,
  type SandboxProvider,
  type WrappedCommand,
} from "./types.js";

export * from "./windows-profile.js";

const execAsyncDefault = promisify(execCb);

/* --------------------------------------------------------------------------
 * provider 实现（闸序与诊断风格对齐 seatbelt-provider）
 * ------------------------------------------------------------------------ */

type ExecAsync = (
  cmd: string,
  opts: { timeout?: number; env?: NodeJS.ProcessEnv }
) => Promise<{ stdout: string; stderr: string }>;

export interface WindowsAccountProviderOptions {
  /** vuagent 数据目录（凭据 blob 与 provisioning 脚本落 <dataDir>/sandbox） */
  dataDir: string;
  /** 凭据目录探测清单（默认 ~/.ssh 与 ~/.vuagent） */
  credentialDirs?: string[];
  /** 平台注入（测试模拟非 win32 分支；缺省 process.platform） */
  platform?: NodeJS.Platform;
  /** exec 注入（测试 mock；缺省 child_process.exec promisify） */
  execAsync?: ExecAsync;
}

export class WindowsAccountSandboxProvider implements SandboxProvider {
  readonly name = "windows-account" as const;
  private probeCache?: SandboxProbeResult;
  /** 墙体验证结果按 policy 哈希缓存（对齐 seatbelt §5.2） */
  private wallCache = new Map<
    string,
    { ok: true } | { ok: false; diagnosis: string; retryable?: boolean }
  >();
  private invocationCounter = 0;

  private readonly dataDir: string;
  private readonly credentialDirs: string[];
  private readonly platform: NodeJS.Platform;
  private readonly execAsync: ExecAsync;

  constructor(options: WindowsAccountProviderOptions) {
    this.dataDir = options.dataDir;
    this.credentialDirs = options.credentialDirs ?? [
      join(os.homedir(), ".ssh"),
      join(os.homedir(), ".vuagent"),
    ];
    this.platform = options.platform ?? process.platform;
    this.execAsync = options.execAsync ?? (execAsyncDefault as ExecAsync);
  }

  /** 凭据 blob 路径（provisioning 与 runner 共用口径） */
  get credFile(): string {
    return join(this.dataDir, WIN_SANDBOX_DIRNAME, `${WIN_SANDBOX_ACCOUNT}.cred`);
  }

  /** provisioning 脚本渲染 + 建议落盘路径（probe 失败诊断引用） */
  provisioningScript(): { path: string; content: string } {
    return {
      path: join(this.dataDir, WIN_SANDBOX_DIRNAME, `provision-${WIN_SANDBOX_ACCOUNT}.ps1`),
      content: renderProvisioningScript({ credFile: this.credFile }),
    };
  }

  async probe(): Promise<SandboxProbeResult> {
    // 仅缓存成功（评审 R2）：失败不缓存——账户未建置/凭据缺失时用户照诊断
    // 跑完 provisioning 后必须能自愈，永久负缓存会让指引变成死路。成功缓存
    // 命中则跳过真查（一次 net user + 一次 PS 启动）。
    if (this.probeCache) return this.probeCache;
    const result = await this.probeUncached();
    if (result.ok) this.probeCache = result;
    return result;
  }

  private async probeUncached(): Promise<SandboxProbeResult> {
    if (this.platform !== "win32") {
      return { ok: false, reason: `Windows 账户沙箱仅支持 Windows（当前平台：${this.platform}）` };
    }
    // 账户存在性
    try {
      await this.execAsync(`net user ${WIN_SANDBOX_ACCOUNT}`, { timeout: 10_000 });
    } catch {
      const script = this.provisioningScript();
      return {
        ok: false,
        reason: [
          `沙箱账户 ${WIN_SANDBOX_ACCOUNT} 尚未建置。`,
          `以「运行本服务的同一账户」提升（管理员）执行 provisioning 脚本：`,
          `  ${script.path}`,
          `（可由 vuagent sandbox provision 或 doctor 引导生成）`,
        ].join("\n"),
      };
    }
    // 凭据 blob 可解密（DPAPI 绑定当前用户，解密失败 = provisioning 账户不匹配）
    try {
      const { stdout } = await this.execAsync(
        `powershell -NoProfile -Command "try { Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String((Get-Content -LiteralPath ${psQuote(this.credFile)} -Raw).Trim()); $null=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); Write-Output 'CRED_OK' } catch { exit 1 }"`,
        { timeout: 15_000 }
      );
      if (!stdout.includes("CRED_OK")) throw new Error("unexpected output");
    } catch {
      return {
        ok: false,
        reason: [
          `沙箱凭据 blob 缺失或无法解密（DPAPI 绑定本机 + 当前用户）。`,
          `若以其他账户执行过 provisioning，请以运行本服务的账户重跑。`,
        ].join("\n"),
      };
    }
    return { ok: true };
  }

  async wrap(cmd: string, policy: SandboxPolicy): Promise<WrappedCommand> {
    // 闸 1：probe（账户与凭据可用）
    const probe = await this.probe();
    if (!probe.ok) {
      throw new SandboxRefusedError(
        [`[Vuagent Sandbox] 拒绝执行：沙箱前置检查未通过，命令未运行。`, `  原因：${probe.reason ?? "unknown"}`].join(
          "\n"
        )
      );
    }

    // 软网络墙的 fail-closed 闸：Windows 无 OS 网络墙，allowlist 档代理未就绪
    // = 无任何网络约束——拒绝执行（macOS 此时仍有 SBPL 物理断网，语义差异见 §7）
    if (policy.networkProfile === "allowlist" && !policy.proxyEnabled) {
      throw new SandboxRefusedError(
        [
          `[Vuagent Sandbox] 拒绝执行：「受限」网络档要求出口代理运行中。`,
          `  Windows 无系统网络墙，代理未就绪时沙箱内网络等同全通——fail-closed 不执行。`,
          `  修复：启动出口代理（默认随沙箱自动管理），或改用「放开」网络档（文件墙仍生效）。`,
        ].join("\n")
      );
    }

    // 路径元字符入口校验（评审 O2）：workspaceRoot/extraReadPaths 会被插进 cmd
    // 批处理的双引号字符串——`"` 断引号、`%` 触发批变量展开、换行破行。fail-closed
    // 纪律下不做转义兜底，直接结构化拒绝（合法 Windows 路径可以不含这三者）。
    const policyPaths = [...policy.writableRoots, ...policy.extraReadPaths];
    const badPath = policyPaths.find((p) => /["%\r\n]/.test(p));
    if (badPath) {
      throw new SandboxRefusedError(
        [
          `[Vuagent Sandbox] 拒绝执行：沙箱策略路径含批处理元字符（" % 换行）。`,
          `  路径：${badPath}`,
          `  fail-closed：不做转义兜底，请调整工作区/只读路径配置后重试。`,
        ].join("\n")
      );
    }

    // O3 防御：dataDir（含凭据 blob 与 runner 提权面）落在工作区内时，自动并入
    // 凭据目录清单获得显式 Deny——否则 icacls 授工作区 M 时会连带把提权面变成
    // 沙箱账户可写（恢复 C1 已关闭的逃逸向量）
    const workspaceRoot = policy.writableRoots[0] ?? process.cwd();
    const hash = hashPolicy({
      writableRoots: [workspaceRoot],
      extraReadPaths: policy.extraReadPaths,
      networkProfile: policy.networkProfile,
      proxyPort: policy.proxyEnabled ? policy.proxyPort : 0,
      proxyEnabled: policy.proxyEnabled,
      tmpDir: os.tmpdir(),
    });
    // 文件分域（评审 C1，安全边界）：
    // - svcDir（<dataDir>/sandbox）：**服务账户专属域**——runner.ps1（含 DPAPI
    //   解密逻辑，由服务账户 powershell 执行）与 out/err 中转、acl.cmd 落这里。
    //   沙箱账户对此目录零权限（dataDir 是用户私有目录）——墙内身份改写 runner
    //   的逃逸向量（孤儿进程窗口）被物理关闭；
    // - wsDir（<workspace>/.vuagent-sbx）：**沙箱账户可读域**——只有「无提权
    //   内容」的文件落这里：childFile/wallChild（沙箱账户 cmd 要读的批处理，
    //   被改写最多以沙箱身份执行任意命令=沙箱本有权限）与 wall.ps1（断言脚本，
    //   同理）。每次调用文件名带 pid-seq 唯一，改写旧文件无效果（runner 自清理）。
    const svcDir = join(this.dataDir, WIN_SANDBOX_DIRNAME);
    const wsDir = join(workspaceRoot, ".vuagent-sbx");
    await mkdir(svcDir, { recursive: true });
    await mkdir(wsDir, { recursive: true });
    this.sweepStaleArtifacts(svcDir);
    this.sweepStaleArtifacts(wsDir);
    // 序号先行分配：并发首个 wrap 的墙体验证与正式执行文件各自唯一（seatbelt R2 同款竞态防线）
    const seq = ++this.invocationCounter;

    // 闸 2：墙体验证（按 policy 哈希 + 凭据目录存在位图缓存；含 ACL 同步——授权
    // 本身免管理员）。存在位图进键的原因（评审实证发现）：凭据目录在墙体验证**之后**
    // 被创建时，若缓存键只看 policy 哈希，sync 不再重跑、显式 Deny 不会补种——目录若
    // 位于 Users 组可读的位置（如 ProgramData 派生），墙就漏了。位图变化 → 重新
    // sync（补种 Deny）→ 重新验证。
    const credSig = this.effectiveCredentialDirs(workspaceRoot).map((d) => (existsSync(d) ? "1" : "0")).join("");
    const wallKey = `${hash}:${credSig}`;
    let wall = this.wallCache.get(wallKey);
    if (!wall) {
      // 上限纪律（评审 O4）：键 ≈ 活跃 (workspace, policy, credSig) 组合，长跑服务
      // 理论缓涨——超限整体清空（重新验证成本低，正确性无损）
      if (this.wallCache.size >= 50) this.wallCache.clear();
      wall = await this.syncAclAndVerify(svcDir, wsDir, workspaceRoot, policy, seq);
      // retryable 的基础设施异常不缓存——下次 wrap 真实重试；成功与确定性失败都缓存
      if (wall.ok || !wall.retryable) {
        this.wallCache.set(wallKey, wall);
      }
    }
    if (!wall.ok) {
      throw new SandboxRefusedError(wall.diagnosis);
    }

    // 闸 3：以沙箱账户执行（runner 通道；越界由 NTFS 拒绝）。
    // runner/out/err 在 svcDir（沙箱不可写，见上方文件分域注释）；childFile 在
    // wsDir（沙箱 cmd 要读）
    const base = `run-${process.pid}-${seq}`;
    const childFile = join(wsDir, `${base}.cmd`);
    const outFile = join(svcDir, `${base}.out`);
    const errFile = join(svcDir, `${base}.err`);
    const runnerFile = join(svcDir, `${base}.ps1`);
    await writeFile(
      childFile,
      renderChildWrapperCmd({
        env: policy.baseEnv,
        cwd: workspaceRoot,
        command: cmd,
        proxyPort: policy.proxyPort,
        proxyEnabled: policy.proxyEnabled,
      }),
      "utf8"
    );
    await writeFile(
      runnerFile,
      withUtf8Bom(renderRunnerScript({
        credFile: this.credFile,
        childFile,
        outFile,
        errFile,
        selfFile: runnerFile,
      })),
      "utf8"
    );
    return {
      command: `powershell -NoProfile -ExecutionPolicy Bypass -File "${runnerFile}"`,
      // 外层进程（服务账户的 powershell）无需代理变量——代理注入发生在子批处理内
      env: policy.baseEnv,
      cwd: workspaceRoot,
    };
  }

  /**
   * 生效的凭据目录清单（评审 O3）：dataDir（凭据 blob + runner 提权面）落在
   * 工作区内时，icacls 授工作区 M 会连带把提权面变沙箱可写（恢复 C1 已关闭的
   * 逃逸向量）——自动把 sandbox 目录前插进 Deny 清单兜住。
   */
  private effectiveCredentialDirs(workspaceRoot: string): string[] {
    const svcDir = join(this.dataDir, WIN_SANDBOX_DIRNAME);
    const rel = relative(workspaceRoot, svcDir);
    if (rel && !rel.startsWith("..") && !isAbsolute(rel)) {
      return [svcDir, ...this.credentialDirs];
    }
    return this.credentialDirs;
  }

  /**
   * 陈旧产物清扫（评审 Required：wrap 内 writeFile 与 exec 之间 bash-tool 超时
   * 强杀/runner 崩溃时，成功路径的自清理不会发生——按 mtime 阈值扫掉 60 分钟前
   * 的运行产物（命名前缀 run-/wc-，provision 脚本与凭据 blob 不动）。幂等廉价，
   * 每次 wrap 顺手做。
   */
  private sweepStaleArtifacts(dir: string): void {
    const STALE_MS = 60 * 60 * 1000;
    try {
      const now = Date.now();
      for (const name of readdirSync(dir)) {
        if (!/^((run|wc)-\d+-\d+\.(cmd|ps1|out|err))$/.test(name)) continue;
        const full = join(dir, name);
        try {
          if (now - statSync(full).mtimeMs > STALE_MS) unlinkSync(full);
        } catch {
          /* 单个文件失败不影响其余 */
        }
      }
    } catch {
      /* 目录尚不存在等：非致命 */
    }
  }

  /** ACL 同步（属主权限）→ 以沙箱账户跑墙体验证；任一步失败转结构化拒绝 */
  private async syncAclAndVerify(
    svcDir: string,
    wsDir: string,
    workspaceRoot: string,
    policy: SandboxPolicy,
    seq: number
  ): Promise<{ ok: true } | { ok: false; diagnosis: string; retryable?: boolean }> {
    const base = `wc-${process.pid}-${seq}`;
    // 分域（见 wrap 内注释）：acl/runner/out/err = 服务账户域；wall 断言脚本与
    // 沙箱 cmd = 沙箱可读域
    const aclFile = join(svcDir, `${base}-acl.cmd`);
    const runnerFile = join(svcDir, `${base}-runner.ps1`);
    const outFile = join(svcDir, `${base}.out`);
    const errFile = join(svcDir, `${base}.err`);
    const wallPs1 = join(wsDir, `${base}-wall.ps1`);
    const wallChild = join(wsDir, `${base}-wall.cmd`);

    // ACL 同步（服务账户 = 工作区属主，WriteDAC 免管理员）
    await writeFile(
      aclFile,
      renderAclSyncScript({
        workspaceRoot,
        extraReadPaths: policy.extraReadPaths,
        credentialDirs: this.effectiveCredentialDirs(workspaceRoot),
      }),
      "utf8"
    );
    try {
      await this.execAsync(`cmd /d /c "${aclFile}"`, { timeout: 60_000 });
    } catch (err: unknown) {
      const e = err as { code?: number };
      await unlink(aclFile).catch(() => {});
      const step =
        e.code === WIN_ACL_EXIT.WORKSPACE_GRANT_FAIL
          ? "工作区授权"
          : e.code === WIN_ACL_EXIT.EXTRA_READ_GRANT_FAIL
            ? "额外只读路径授权"
            : e.code === WIN_ACL_EXIT.CREDENTIAL_DENY_FAIL
              ? "凭据目录拒绝"
              : `exit ${e.code ?? "unknown"}`;
      return {
        ok: false,
        // retryable（评审 R3）：icacls 失败可能是瞬时占用/杀软扫描/网络盘抖动，
        // 一律确定性缓存会让该 policy 组合「秒拒」到重启——与其他闸的缓存纪律对齐
        retryable: true,
        diagnosis: [
          `[Vuagent Sandbox] 拒绝执行：ACL 同步失败（${step}），墙无法验证。`,
          `  服务账户需对工作区有属主权限；修复后重试，或关闭沙箱。`,
        ].join("\n"),
      };
    }
    await unlink(aclFile).catch(() => {});

    // 墙体验证（沙箱账户视角）：子批处理 = set 净化环境 + powershell 跑断言
    await writeFile(
      wallPs1,
      withUtf8Bom(renderWallCheckScriptPs1({
        workspaceRoot,
        credentialDirs: this.effectiveCredentialDirs(workspaceRoot),
        proxyExpected: policy.networkProfile === "allowlist",
        injectedKeys: Object.keys(policy.baseEnv),
      })),
      "utf8"
    );
    await writeFile(
      wallChild,
      renderChildWrapperCmd({
        env: policy.baseEnv,
        // CWD 落 SystemRoot：PS 5.1 启动时把 FileSystem provider 当前位置设到 CWD，
        // 账户令牌对 CWD 的 provider 初始化被拒会毒化所有 cmdlet（CI 实证：连
        // Write-Output 都报 CWD Access denied，而 NTFS DACL 里 vua_sbx:(M) 明确在）。
        // 墙体验证全部用绝对路径，不依赖 CWD。用户命令场景仍以工作区为 CWD。
        cwd: process.env.SystemRoot || "C:\\Windows",
        command: `powershell -NoProfile -ExecutionPolicy Bypass -File "${wallPs1}"`,
        proxyPort: policy.proxyPort,
        proxyEnabled: policy.proxyEnabled,
      }),
      "utf8"
    );
    await writeFile(
      runnerFile,
      withUtf8Bom(renderRunnerScript({
        credFile: this.credFile,
        childFile: wallChild,
        outFile,
        errFile,
        selfFile: runnerFile,
      })),
      "utf8"
    );
    try {
      const { stdout } = await this.execAsync(
        `powershell -NoProfile -ExecutionPolicy Bypass -File "${runnerFile}"`,
        // 120s：新账户首次登录建 user profile 在慢盘上可超 60s（CI 实证；
        // provisioning 已含预热，此为兜底）
        { timeout: 120_000, env: policy.baseEnv }
      );
      return evaluateWindowsWallCheck(0, stdout, "");
    } catch (err: unknown) {
      const e = err as { code?: number; stdout?: string; stderr?: string };
      const code = typeof e.code === "number" ? e.code : -1;
      const verdict = evaluateWindowsWallCheck(code, e.stdout ?? "", e.stderr ?? "");
      if (verdict.ok) return verdict;
      // 缓存纪律：确定性失败（10/11/13/14 断言码）才可缓存（wrap 侧据 retryable
      // 决定）——基础设施异常（超时 -1 / 凭据异常 70/71）标 retryable，下次 wrap
      // 真实重试（CI 实证：首次超时的失败被缓存后，后续 wrap 全部「秒拒」，掩盖可恢复性）
      const retryable = code !== 10 && code !== 11 && code !== 13 && code !== 14;
      let diagnosis = verdict.diagnosis;
      if (code === 10) {
        // 「工作区不可读」必须能看见授权是否真落了盘（CI 实证轮的取证需求）
        const aclDump = await this.execAsync(`cmd /d /c "icacls "${workspaceRoot}""`, { timeout: 15_000 }).then(
          (r) => r.stdout,
          () => "(icacls 转储失败)"
        );
        diagnosis += `\n  [诊断] 工作区 ACL 实况：\n    ${aclDump.trim().split("\n").join("\n    ")}`;
      }
      return { ok: false, diagnosis, retryable };
    } finally {
      // runner 成功时自清理；失败路径兜底清扫（wallPs1 不在 runner 清理清单）
      for (const f of [wallPs1, wallChild, runnerFile, outFile, errFile]) {
        await unlink(f).catch(() => {});
      }
    }
  }
}
