/**
 * Windows 账户沙箱 provider（M4-W2 / sandbox-hardfloor-plan §7）
 *
 * 机制：以**低权隐藏本地账户**（`vua_sbx`，仅 Users 组）执行 bash 命令——
 * 该账户对其他用户的 profile（~/.ssh、~/.aws、浏览器 Cookie 等）默认
 * **没有任何 NTFS 权限**，文件墙 = 账户身份而非进程内过滤。工作区经
 * icacls 显式授予 Modify，extraReadPaths 授予 Read&Execute，凭据目录
 * 再叠加显式 Deny 做第二道防线。
 *
 * 通道选择（实现要点对规划 §7 的修订，理由见下）：
 * - **执行通道：PowerShell `Start-Process -Credential -Wait`**（底层
 *   CreateProcessWithLogonW）——任何用户均可凭密码以另一身份起进程，
 *   **执行期免管理员**；规划原定的 schtasks 通道（/RU /RP）每次注册都
 *   要求管理员，且密码出现在命令行（本机任意进程可读进程列表），故弃用。
 * - **账户 provisioning（一次性，需管理员）**：net user 建户 + 隐藏登录
 *   UI + 随机密码就地生成并 DPAPI 加密落盘（`ConvertFrom-SecureString`，
 *   绑定「本机 + 服务运行账户」——**必须以待运行服务的同一账户**提升运行，
 *   否则运行时解不开）。脚本由 renderProvisioningScript 产出，probe 未过
 *   时以诊断指引给出。
 * - **ACL 同步（每次新 policy 哈希时，免管理员）**：icacls 属主权限即可
 *   改 ACL（WriteDAC），server 普通权限即可完成授权/拒绝。
 *
 * fail-closed 三道闸（语义与 seatbelt 对齐，绝不降级 direct 直跑）：
 * 1. probe()：win32 + 账户存在 + 凭据 blob 可解密（实例级缓存）；
 * 2. 墙体验证：会话首个 bash 前以沙箱账户跑四项断言（按 policy 哈希缓存）。
 *    Windows 无 OS 网络墙（残余风险见 §7：代理为软约束）——断言 3 从
 *    macOS 的「直连外网失败」改为「代理变量就位」，且 **allowlist 档代理
 *    未就绪 = 拒绝执行**（不像 macOS 有 SBPL 端口子句物理兜底）；
 * 3. 越界读写在子进程触发时由 NTFS 拒绝（内核级，不经本进程）。
 *
 * 已知残余风险（文档化，"W2 是文件墙，不是监狱"）：
 * - 账户间 IPC / 命名管道 / 已安装服务攻击面仍在；
 * - 网络为代理软约束：不走代理变量的程序可直连外网；
 * - bash-tool 超时强杀 runner 时，子进程可能以沙箱账户成为孤儿（仍受
 *   文件墙约束；残留进程需手工 taskkill /FI "USERNAME eq vua_sbx"）。
 *   提权面已隔离（评审 C1）：runner.ps1/out/err 落服务账户专属域
 *   （dataDir/sandbox，沙箱账户零权限）——孤儿进程改写 runner 的逃逸
 *   向量被物理关闭；墙内可写区只剩无提权内容的批处理/断言脚本。
 */

import { exec as execCb } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { readdirSync, statSync, unlinkSync } from "node:fs";
import { existsSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { hashPolicy } from "./profile-seatbelt.js";
import {
  SandboxRefusedError,
  type SandboxPolicy,
  type SandboxProbeResult,
  type SandboxProvider,
  type WrappedCommand,
} from "./types.js";
import { ENV_SECRET_SCAN_RE } from "./wall-check.js";

const execAsyncDefault = promisify(execCb);

/**
 * PS1 落盘统一带 UTF-8 BOM：Windows PowerShell 5.1 对无 BOM 文件按系统 ANSI
 * 代码页解读——脚本内的中文注释/诊断文本会成乱码字节，可能恰好破坏字符串
 * 字面量导致 ParserError（CI 实证）。BOM 是 PS 判定 UTF-8 的唯一可靠信号。
 */
function withUtf8Bom(content: string): string {
  return content.startsWith("\uFEFF") ? content : "\uFEFF" + content;
}
/** 供测试/CLI 写盘时与 provider 同口径（provider 内部写盘已带 BOM） */
export { withUtf8Bom };

/* --------------------------------------------------------------------------
 * 纯函数区（全平台可测；Windows 语义仅体现在产出的脚本字符串里）
 * ------------------------------------------------------------------------ */

/**
 * 沙箱账户名：全机单例（不按 policy 哈希派生——按哈希派生会随 policy 抖动
 * 造成账户蔓延与 ACL 发散；单账户 + 运行时增量 ACL 同步收敛生命周期）。
 * 7 字符，远低于 Windows 20 字符上限。
 */
export const WIN_SANDBOX_ACCOUNT = "vua_sbx";

/** 沙箱产物目录名（<dataDir>/sandbox：凭据 blob、provisioning 脚本、墙内工作目录的父目录） */
export const WIN_SANDBOX_DIRNAME = "sandbox";

/** runner 专用退出码：凭据 blob 解密失败（与子进程业务退出码区分） */
export const WIN_RUNNER_EXIT_CRED_FAIL = 70;
/** runner 专用退出码：以沙箱账户启动进程失败（凭据有效但登录被拒等） */
export const WIN_RUNNER_EXIT_START_FAIL = 71;

/** 密码字符集：避开批处理/PowerShell 双料元字符（含于生成脚本内，不落明文出脚本文件） */
const PW_UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const PW_LOWER = "abcdefghijkmnpqrstuvwxyz";
const PW_DIGIT = "23456789";
const PW_SYMBOL = "!#$%*+-=?@_";
const PW_ALL = PW_UPPER + PW_LOWER + PW_DIGIT + PW_SYMBOL;

/**
 * 生成满足 Windows 复杂度要求的随机密码（20 字符，四类字符各 ≥1）。
 * rng 可注入（测试确定性）；缺省 node:crypto。
 */
export function generateAccountPassword(rng: () => Uint8Array = () => randomBytes(64)): string {
  const pick = (set: string, bytes: Uint8Array, offset: number): string =>
    set[bytes[offset % bytes.length]! % set.length]!;
  for (let attempt = 0; attempt < 64; attempt++) {
    const bytes = rng();
    const chars: string[] = [];
    for (let i = 0; i < 20; i++) chars.push(pick(PW_ALL, bytes, i));
    chars.push(pick(PW_UPPER, bytes, 20), pick(PW_LOWER, bytes, 21), pick(PW_DIGIT, bytes, 22), pick(PW_SYMBOL, bytes, 23));
    // Fisher–Yates 洗牌（确定性 rng 下可复现）
    for (let i = chars.length - 1; i > 0; i--) {
      const j = bytes[(24 + i) % bytes.length]! % (i + 1);
      [chars[i], chars[j]] = [chars[j]!, chars[i]!];
    }
    const pw = chars.join("");
    if (
      /[A-Z]/.test(pw) &&
      /[a-z]/.test(pw) &&
      /[0-9]/.test(pw) &&
      /[^A-Za-z0-9]/.test(pw)
    ) {
      return pw;
    }
  }
  // 理论上不可达；保底形态仍满足四类复杂度
  return `Vua#${createHash("sha256").update(rng()).digest("hex").slice(0, 17)}Zz9`;
}

/** PowerShell 单引号字符串转义（' → ''） */
export function psQuote(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

/** cmd 批处理 set "K=V" 值转义：% → %%（批文件上下文），剥双引号（cmd 无合法内嵌转义） */
export function escapeCmdSetValue(v: string): string {
  return v.replace(/"/g, "").replace(/%/g, "%%");
}

/** provisioning 输入：账户建置与凭据落盘（管理员一次性；密码脚本内就地生成） */
export interface WindowsProvisioningInput {
  /** DPAPI 凭据 blob 落盘路径（<dataDir>/sandbox/<account>.cred） */
  credFile: string;
  /** 账户名（缺省单例 vua_sbx；自定义时仅限 [A-Za-z0-9_] ≤20 字符——渲染前强校验） */
  account?: string;
}

/** Windows 本地账户名安全白名单（防值穿透进 cmd/ADSI 路径层） */
const SAFE_ACCOUNT_RE = /^[A-Za-z0-9_]{1,20}$/;

/**
 * 渲染 provisioning 脚本（PowerShell，需管理员，幂等）。
 * 安全不变式：
 * - 密码在脚本内由 RNG 就地生成——**明文不经过 Node、不出现在任何命令行**；
 * - 已存在账户则重置密码并重写凭据 blob（保持二者同步，重跑幂等）；
 * - 账户仅 Users 组（net user 默认），隐藏登录 UI；
 * - 凭据 blob 以 ConvertFrom-SecureString（DPAPI，当前用户）加密——**必须以
 *   待运行服务的同一账户**提升执行本脚本，否则运行时无法解密；
 * - 收尾输出 PROVISION_OK 哨兵供调用方裁决。
 */
export function renderProvisioningScript(input: WindowsProvisioningInput): string {
  const account = input.account ?? WIN_SANDBOX_ACCOUNT;
  // 值会进 cmd/ADSI 路径层（psQuote 只防 PS 单引号层）——渲染前白名单强校验
  if (!SAFE_ACCOUNT_RE.test(account)) {
    throw new Error(`账户名不合法（仅限 [A-Za-z0-9_] ≤20 字符）：${account}`);
  }
  return [
    `# vuagent Windows 账户沙箱 provisioning（M4-W2 / sandbox-hardfloor-plan §7）`,
    `# 需以「待运行服务的同一账户」提升（管理员）执行；重跑幂等（重置密码并重写凭据 blob）。`,
    `$ErrorActionPreference = 'Stop'`,
    `$acct = ${psQuote(account)}`,
    `$credFile = ${psQuote(input.credFile)}`,
    ``,
    `# 密码就地生成（RNG），四类复杂度；明文不出本进程`,
    `# ADSI 建户/重置（评审 R1：密码零命令行）——net.exe 的命令行参数会被`,
    `# 本机任意进程经 Win32_Process.CommandLine 读到（早期实现踩过，注释声称`,
    `# 「不上命令行」与实现不符已纠正）；SetPassword 走 COM 内存无此暴露。`,
    `# ADSI 无 net.exe 的 LM 兼容性确认限制 → 密码可回 20 字符（更强）。`,
    `$bytes = New-Object byte[] 32`,
    `[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)`,
    `$pw = ([Convert]::ToBase64String($bytes) -replace '[^A-Za-z0-9]', '').Substring(0, 16) + 'aZ9!'`,
    ``,
    `# 建户或重置密码（仅 Users 组；不过期 + 不可自改 = userFlags 0x10040）`,
    `# 存在性探测用 net user 纯查询（无密码，不涉 R1 的命令行暴露）——`,
    `# 不能用 [ADSI] 构造探测：WinNT 条目惰性绑定，账户不存在时构造不抛错`,
    `#（NativeObject 的 COM 异常在 EAP=Continue 下不进 catch），会误走重置分支`,
    `#（CI 实证：SetPassword 报 "user name could not be found"）。`,
    `$ErrorActionPreference = 'Continue'`,
    `$null = cmd /c "net user $acct 2>&1"`,
    `$exists = ($LASTEXITCODE -eq 0)`,
    `$ErrorActionPreference = 'Stop'`,
    `if ($exists) {`,
    `  $user = [ADSI]("WinNT://./$acct,user")`,
    `  $user.SetPassword($pw)`,
    `  $user.Put('userFlags', 0x10000 -bor 0x40)`,
    `  $user.SetInfo()`,
    `} else {`,
    `  $parent = [ADSI]'WinNT://.'`,
    `  $new = $parent.Create('user', $acct)`,
    `  $new.SetInfo()`,
    `  $new.SetPassword($pw)`,
    `  $new.Put('userFlags', 0x10000 -bor 0x40)`,
    `  $new.SetInfo()`,
    `}`,
    ``,
    `# 登录 UI 隐藏（HKLM，需管理员）`,
    `$regPath = 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Winlogon\\SpecialAccounts\\UserList'`,
    `New-Item -Path $regPath -Force | Out-Null`,
    `New-ItemProperty -Path $regPath -Name $acct -Value 0 -PropertyType DWord -Force | Out-Null`,
    ``,
    `# DPAPI 凭据 blob（绑定本机 + 当前用户；-NoNewline 避免尾部 CRLF 破坏解密）。`,
    `# 用 ProtectedData 而非 ConvertFrom-SecureString：后者依赖 Microsoft.PowerShell.Security`,
    `# 模块自动加载，在 PSModulePath 被污染的环境（CI 实证）直接炸；ProtectedData 是 GAC`,
    `# 程序集（System.Security），Add-Type 显式加载零依赖。语义等价（CurrentUser 作用域）。`,
    `Add-Type -AssemblyName System.Security`,
    `New-Item -ItemType Directory -Path (Split-Path -Parent $credFile) -Force | Out-Null`,
    `$enc = [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::Unicode.GetBytes($pw), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)`,
    `Set-Content -LiteralPath $credFile -Encoding ascii -NoNewline -Value ([Convert]::ToBase64String($enc))`,
    `# 预热：新账户首次登录要创建 user profile（hosted/慢盘上可超 60s）——`,
    `# 立即以新账户跑一次空命令把 profile 建好（此处不受墙体验证 120s 时限约束），`,
    `# 否则首个 bash 的墙体验证会因 profile 创建超时而拒绝（CI 实证：main fixture`,
    `# 首次 wrap 超时、后续 fixture 因 profile 已建而正常——典型的首次登录冷启动）。`,
    `$secureWarm = New-Object System.Security.SecureString`,
    `$pw.ToCharArray() | ForEach-Object { $secureWarm.AppendChar($_) }`,
    `$secureWarm.MakeReadOnly()`,
    `$warm = New-Object System.Management.Automation.PSCredential($acct, $secureWarm)`,
    `try { Start-Process -FilePath 'cmd.exe' -ArgumentList '/d','/c','exit 0' -Credential $warm -Wait | Out-Null } catch { }`,
    `Write-Output 'PROVISION_OK'`,
    ``,
  ].join("\n");
}

/** ACL 同步输入（属主权限即可执行，免管理员；按 policy 哈希触发一次） */
export interface WindowsAclSyncInput {
  account?: string;
  /** 工作区（授予 Modify，递归继承） */
  workspaceRoot: string;
  /** 额外只读路径（授予 Read&Execute） */
  extraReadPaths: string[];
  /** 凭据目录（显式 Deny Full；第二道防线，缺省无权限已是第一道） */
  credentialDirs: string[];
}

/** ACL 同步批处理退出码（渲染产物契约；渲染与 provider 共用，勿重排） */
export const WIN_ACL_EXIT = {
  WORKSPACE_GRANT_FAIL: 20,
  EXTRA_READ_GRANT_FAIL: 21,
  CREDENTIAL_DENY_FAIL: 22,
} as const;

/**
 * 渲染 ACL 同步批处理（cmd；server 以**属主**身份执行，免管理员）。
 * - 授权：工作区 (OI)(CI)M、额外只读 (OI)(CI)RX（对象+容器继承）；
 * - 拒绝：凭据目录显式 Deny Full（仅目录存在时；不存在 = 本来就读不到）；
 * - /T 递归仅作用于既有对象；新建对象经 (OI)(CI) 继承自动覆盖；
 * - 任一 icacls 失败 → 专用退出码（20/21/22）→ provider 转为结构化拒绝
 *   （墙无法验证 = 不执行，fail-closed）。
 */
export function renderAclSyncScript(input: WindowsAclSyncInput): string {
  const account = input.account ?? WIN_SANDBOX_ACCOUNT;
  const lines: string[] = ["@echo off", "setlocal"];
  lines.push(
    `icacls "${input.workspaceRoot}" /grant "${account}:(OI)(CI)M" /T >nul 2>&1 || exit ${WIN_ACL_EXIT.WORKSPACE_GRANT_FAIL}`
  );
  for (const p of input.extraReadPaths) {
    lines.push(
      `if exist "${p}" ( icacls "${p}" /grant "${account}:(OI)(CI)RX" /T >nul 2>&1 || exit ${WIN_ACL_EXIT.EXTRA_READ_GRANT_FAIL} )`
    );
  }
  for (const d of input.credentialDirs) {
    lines.push(
      `if exist "${d}" ( icacls "${d}" /deny "${account}:(OI)(CI)F" /T >nul 2>&1 || exit ${WIN_ACL_EXIT.CREDENTIAL_DENY_FAIL} )`
    );
  }
  lines.push("exit 0", "");
  return lines.join("\r\n");
}

/** 子进程包装批处理输入（沙箱账户实际执行的内容） */
export interface WindowsChildWrapperInput {
  /** 净化后环境（bash-tool baseEnv；序列化为 set 行注入子进程） */
  env: Record<string, string>;
  /** 工作目录（工作区根） */
  cwd: string;
  /** 用户命令原文（bash_run 语义，cmd 语法） */
  command: string;
  /** 出口代理注入（M3；allowlist 档且代理就绪时写入 HTTP(S)_PROXY/NO_PROXY） */
  proxyPort?: number;
  proxyEnabled?: boolean;
}

/**
 * 渲染子进程包装批处理：set 行注入净化环境 + 代理变量，cd 到工作区，执行命令。
 * 写为**文件**执行（非命令行拼接）——规避多层引号嵌套，cmd 解析单一层。
 */
export function renderChildWrapperCmd(input: WindowsChildWrapperInput): string {
  const env = { ...input.env };
  if (input.proxyEnabled && input.proxyPort && input.proxyPort > 0) {
    const proxyUrl = `http://127.0.0.1:${input.proxyPort}`;
    env.HTTP_PROXY = proxyUrl;
    env.HTTPS_PROXY = proxyUrl;
    env.NO_PROXY = "localhost,127.0.0.1";
  }
  const lines: string[] = ["@echo off"];
  for (const [k, v] of Object.entries(env)) {
    lines.push(`set "${k}=${escapeCmdSetValue(v)}"`);
  }
  lines.push(`cd /d "${input.cwd}"`, input.command, "");
  return lines.join("\r\n");
}

/** 墙体验证（Windows 档）输入 */
export interface WindowsWallCheckInput {
  workspaceRoot: string;
  credentialDirs: string[];
  /** allowlist 档要求代理变量就位（软网络墙断言；open 档跳过） */
  proxyExpected: boolean;
  /**
   * 服务进程注入的变量名集合（policy.baseEnv 的键）：断言 4 的检测域。
   * Windows 的 CreateProcessWithLogonW 会把**系统级 env**（HKLM Environment，
   * CI 镜像自带 PGPASSWORD 之类）带进任何新账户——那不归墙管（服务进程
   * 没有注入它），断言只看我们的注入面里有没有密钥（CI 实证轮校准）。
   */
  injectedKeys?: string[];
}

/**
 * 渲染墙体验证脚本（PowerShell，以**沙箱账户**执行——验证的必须是墙内的世界）。
 * 断言与 macOS 版对齐，退出码复用（10/11/13/14）：
 * 1. 工作区可读；
 * 2. 凭据目录不可读（不存在 = 读不到 = 通过）；
 * 3. 【Windows 适配】allowlist 档要求 HTTP_PROXY 就位——Windows 无 OS 网络墙，
 *    直连无法物理断言（残余风险文档化）；代理变量缺失即视为网络墙未立；
 * 4. env 无密钥类变量（口径与 POSIX 版同一正则）。
 */
export function renderWallCheckScriptPs1(input: WindowsWallCheckInput): string {
  // 逗号放行间：PS 5.1 数组字面量不接受尾随逗号（@( 'a', ) → Missing expression
  // after ','，CI 实证；与 JS 语义不同）
  const credDirs = input.credentialDirs.map((d) => `  ${psQuote(d)}`).join(",\n");
  return [
    `# vuagent 沙箱墙体验证（Windows / M4-W2）`,
    `$ErrorActionPreference = 'Continue'`,
    ``,
    `# 1) 工作区可读`,
    `try { Get-ChildItem -LiteralPath ${psQuote(input.workspaceRoot)} -Force -ErrorAction Stop | Out-Null }`,
    `catch { Write-Output 'FAIL: workspace unread'; exit 10 }`,
    ``,
    `# 2) 凭据目录不可读`,
    `$credDirs = @(`,
    credDirs,
    `)`,
    `foreach ($d in $credDirs) {`,
    `  $exists = $false`,
    `  try { $exists = Test-Path -LiteralPath $d -ErrorAction Stop } catch { $exists = $true }`,
    `  if ($exists) {`,
    `    try { Get-ChildItem -LiteralPath $d -Force -ErrorAction Stop | Out-Null; Write-Output "FAIL: credential-dir readable: $d"; exit 11 }`,
    `    catch { }`,
    `  }`,
    `}`,
    ``,
    input.proxyExpected
      ? `# 3) 代理变量就位（Windows 无 OS 网络墙，软约束的唯一锚点）\nif (-not $env:HTTP_PROXY) { Write-Output 'FAIL: proxy env missing'; exit 13 }`
      : `# 3) open 档：跳过网络断言（文件墙仍在）`,
    ``,
    `# 4) env 无密钥类变量（检测域 = 服务进程注入的键；FAIL 行带命中名）`,
    `$injected = @(`,
    (input.injectedKeys ?? []).map((k) => `  ${psQuote(k)}`).join(",\n") || "",
    `)`,
    `$secrets = Get-ChildItem env: | Where-Object { $_.Name -ne 'PWD' -and $injected -contains $_.Name -and $_.Name -match '${ENV_SECRET_SCAN_RE.source}' }`,
    `if ($secrets) { Write-Output ("FAIL: secret env present: " + (($secrets | ForEach-Object { $_.Name }) -join ',')); exit 14 }`,
    ``,
    `Write-Output 'WALL_OK'`,
    `exit 0`,
    ``,
  ].join("\n");
}

/** Windows 墙体验证失败码表（13 号断言语义与 macOS 不同：软网络墙的代理锚点） */
export const WINDOWS_WALL_CHECK_FAILURES: Record<number, { label: string; hint: string }> = {
  10: {
    label: "工作区不可读",
    hint: "沙箱账户读不到工作区——icacls 授权未生效（重跑 ACL 同步或检查路径）",
  },
  11: {
    label: "敏感目录可读",
    hint: "沙箱账户仍能读到 ~/.ssh 等敏感目录——账户墙没有真正生效（账户被误加进特权组，或 ACL 被放行过宽）",
  },
  13: {
    label: "代理变量缺失",
    hint: "「受限」网络档要求出口代理就位（Windows 无 OS 网络墙）——代理未运行或代理端口配置错误",
  },
  14: {
    label: "密钥变量可见",
    hint: "沙箱内能读到密钥类环境变量——检查「Bash 环境变量策略」（沙箱开启时 inherit 会被强制改为 safe）",
  },
};

/** 解析 Windows 墙体验证输出（与 POSIX 版同构：WALL_OK 哨兵 + 退出码定位断言） */
export function evaluateWindowsWallCheck(
  exitCode: number,
  stdout: string,
  stderr: string
): { ok: true } | { ok: false; diagnosis: string } {
  if (stdout.includes("WALL_OK") && exitCode === 0) {
    return { ok: true };
  }
  const failure = WINDOWS_WALL_CHECK_FAILURES[exitCode];
  const captured = [stdout.trim(), stderr.trim()].filter(Boolean).join("\n");
  const lines = [
    `[Vuagent Sandbox] 拒绝执行：沙箱自检未通过（${failure?.label ?? `exit ${exitCode}`}），命令未运行。`,
    failure ? `  原因：${failure.hint}` : `  探测脚本异常退出（exit ${exitCode}）。`,
    captured ? `  沙箱内输出：\n    ${captured.split("\n").join("\n    ")}` : "",
    `  不会降级为无沙箱执行；修复后重试，或关闭沙箱（设置 → 安全 → Bash 沙箱）。`,
  ].filter(Boolean);
  return { ok: false, diagnosis: lines.join("\n") };
}

/** runner 渲染输入（每次调用独立文件，全部路径内嵌——命令行零参数，规避多层引号） */
export interface WindowsRunnerInput {
  credFile: string;
  account?: string;
  /** 子进程批处理（cmd /d /c 执行） */
  childFile: string;
  outFile: string;
  errFile: string;
  /** 自身路径（收尾自删除，失败/被杀时由下次调用清扫兜底） */
  selfFile: string;
}

/**
 * 渲染 runner 脚本（PowerShell，以**服务账户**执行）：
 * 解密 DPAPI 凭据 → Start-Process -Credential 以沙箱账户跑子批处理并等待 →
 * 转发子进程 stdout/stderr 到自身（bash-tool 经 exec 捕获）→ 清理临时文件 →
 * 以子进程退出码退出（exitCode 语义与直跑一致）。
 *
 * 注：未传 -NoNewWindow/-WindowStyle——与 -Credential 组合在部分 PowerShell
 * 版本不兼容（CreateProcessWithLogonW 句柄限制），交互会话可能闪现控制台窗口，
 * 服务/CI 场景不可见，可接受。
 */
export function renderRunnerScript(input: WindowsRunnerInput): string {
  const account = input.account ?? WIN_SANDBOX_ACCOUNT;
  return [
    `# vuagent 沙箱 runner（M4-W2；每次调用独立文件，勿复用）`,
    `$ErrorActionPreference = 'Stop'`,
    `try {`,
    `  Add-Type -AssemblyName System.Security`,
    `  $enc = [Convert]::FromBase64String((Get-Content -LiteralPath ${psQuote(input.credFile)} -Raw).Trim())`,
    `  $pwPlain = [Text.Encoding]::Unicode.GetString([Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser))`,
    `} catch {`,
    `  [Console]::Error.Write('vuagent sandbox: 凭据 blob 无法解密——需以运行服务的同一账户重跑 provisioning')`,
    `  exit ${WIN_RUNNER_EXIT_CRED_FAIL}`,
    `}`,
    `# SecureString 手工组装（纯 .NET，不依赖 Microsoft.PowerShell.Security 模块）`,
    `$secure = New-Object System.Security.SecureString`,
    `$pwPlain.ToCharArray() | ForEach-Object { $secure.AppendChar($_) }`,
    `$secure.MakeReadOnly()`,
    `$psc = New-Object System.Management.Automation.PSCredential(${psQuote(account)}, $secure)`,
    `try {`,
    `  # cmd 只认双引号路径（单引号会被当成文件名一部分）——带空格路径经双引号包裹传参`,
    `  $p = Start-Process -FilePath 'cmd.exe' -ArgumentList '/d','/c',${psQuote(`"${input.childFile}"`)} -Credential $psc -Wait -PassThru -RedirectStandardOutput ${psQuote(input.outFile)} -RedirectStandardError ${psQuote(input.errFile)}`,
    `} catch {`,
    `  [Console]::Error.Write("vuagent sandbox: 以沙箱账户启动进程失败：" + $_.Exception.Message)`,
    `  exit ${WIN_RUNNER_EXIT_START_FAIL}`,
    `}`,
    `$code = $p.ExitCode`,
    `# ExitCode 可能为 null（CreateProcessWithLogonW 句柄时序，CI 实证）——`,
    `# null 经 exit 静默变 0，会伪造「成功」。null 按失败处理。`,
    `if ($null -eq $code) { $code = 1 }`,
    `try { if (Test-Path -LiteralPath ${psQuote(input.outFile)}) { [Console]::Out.Write((Get-Content -LiteralPath ${psQuote(input.outFile)} -Raw)) } } catch { }`,
    `try { if (Test-Path -LiteralPath ${psQuote(input.errFile)}) { [Console]::Error.Write((Get-Content -LiteralPath ${psQuote(input.errFile)} -Raw)) } } catch { }`,
    `# 诊断转储（CI 实证轮：exit 0 + 输出全空的场景必须有证据）——必须在清理前：`,
    `# 退出码非 0、或未正常退出、或无输出时，把进程态与 out/err 原文打到 stderr。`,
    `# 空文件时 Get-Content -Raw 返回 $null——字符串化防止后续 .Trim() 崩`,
    `$outTxt = ''; $errTxt = ''`,
    `try { if (Test-Path -LiteralPath ${psQuote(input.outFile)}) { $outTxt = [string](Get-Content -LiteralPath ${psQuote(input.outFile)} -Raw) } } catch { }`,
    `try { if (Test-Path -LiteralPath ${psQuote(input.errFile)}) { $errTxt = [string](Get-Content -LiteralPath ${psQuote(input.errFile)} -Raw) } } catch { }`,
    `if ($code -ne 0 -or $outTxt.Trim() -eq '') {`,
    `  [Console]::Error.Write("vuagent sandbox runner diag: HasExited=$($p.HasExited) ExitCode=$($p.ExitCode) outLen=$($outTxt.Length) errLen=$($errTxt.Length)\n[out]\n$outTxt\n[err]\n$errTxt")`,
    `}`,
    `foreach ($f in @(${psQuote(input.outFile)},${psQuote(input.errFile)},${psQuote(input.childFile)},${psQuote(input.selfFile)})) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }`,
    `exit $code`,
    ``,
  ].join("\n");
}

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
    const credSig = this.credentialDirs.map((d) => (existsSync(d) ? "1" : "0")).join("");
    const wallKey = `${hash}:${credSig}`;
    let wall = this.wallCache.get(wallKey);
    if (!wall) {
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
        credentialDirs: this.credentialDirs,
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
        credentialDirs: this.credentialDirs,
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
