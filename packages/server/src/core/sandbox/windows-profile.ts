/**
 * Windows 账户沙箱渲染层（M4-W2 / sandbox-hardfloor-plan §7）
 *
 * 纯函数：输入接口 → cmd/PowerShell 脚本字符串。不做 IO、不做 realpath——
 * 路径真实性由 provider 归一，渲染层只做转义与拼装（与 profile-seatbelt.ts
 * 的「渲染层 + provider」布局对齐；评审 Optional：渲染层独立文件）。
 *
 * 全部渲染产物经 withUtf8Bom 落盘（见函数注释）；注入面纪律见各函数注释。
 */

import { createHash, randomBytes } from "node:crypto";
import { ENV_SECRET_SCAN_RE } from "./wall-check.js";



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

/** cmd 批处理 set "K=V" 值转义：% → %%（批文件上下文），剥双引号（cmd 无合法内嵌转义）。含引号的值会静默变形（数据丢失非注入）——baseEnv 是 safe 白名单口径，可接受 */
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
    `# ADSI 无 net.exe 的 LM 兼容性确认限制 → 密码可更强。长度取 28（24 随机`,
    `# 字母数字 + 固定多类后缀）：2026-12-28 CI 实证 windows-latest 镜像池策略`,
    `# 不一致——同代码先后两跑一过一挂（SetPassword 报 password policy），`,
    `# 16+4=20 位对更严长度下限的镜像不稳，28 位对各类策略都留足余量。`,
    `$bytes = New-Object byte[] 32`,
    `[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)`,
    `$pw = ([Convert]::ToBase64String($bytes) -replace '[^A-Za-z0-9]', '').Substring(0, 24) + 'aZ9!'`,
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
    `# 评审 O1：注入面之外的密钥形状变量（系统级 HKLM env 会随 CreateProcessWithLogonW`,
    `# 带进任何新账户，如 CI 镜像的 PGPASSWORD）——不归墙管、不拒执行，但如实可见`,
    `#（WARN 行随 WALL_OK 输出，evaluateWindowsWallCheck 提取为 warnings 供上层路由）`,
    `$systemSecrets = Get-ChildItem env: | Where-Object { $_.Name -ne 'PWD' -and $injected -notcontains $_.Name -and $_.Name -match '${ENV_SECRET_SCAN_RE.source}' }`,
    `if ($systemSecrets) { Write-Output ("WARN: system secret env (not injected by server): " + (($systemSecrets | ForEach-Object { $_.Name }) -join ',')) }`,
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
): { ok: true; warnings?: string } | { ok: false; diagnosis: string } {
  if (stdout.includes("WALL_OK") && exitCode === 0) {
    // 评审 O1：注入面外密钥的 WARN 行（见 renderWallCheckScriptPs1 断言 4 注释）
    // ——随通过结果带出，供上层路由到运维日志（provider 当前无 eventSink，暂存）
    const warnings = stdout
      .split("\n")
      .filter((l) => l.startsWith("WARN: "))
      .join("\n");
    return warnings ? { ok: true, warnings } : { ok: true };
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
    `# out/err 只读一次（评审 Nit：转发与诊断共用同一变量，避免重复读盘`,
    `# 与「转发版读到、诊断版读空」的分叉）；空文件时 Get-Content -Raw 返回`,
    `# $null——[string] 强转防止后续 .Trim() 崩`,
    `$outTxt = ''; $errTxt = ''`,
    `try { if (Test-Path -LiteralPath ${psQuote(input.outFile)}) { $outTxt = [string](Get-Content -LiteralPath ${psQuote(input.outFile)} -Raw) } } catch { }`,
    `try { if (Test-Path -LiteralPath ${psQuote(input.errFile)}) { $errTxt = [string](Get-Content -LiteralPath ${psQuote(input.errFile)} -Raw) } } catch { }`,
    `[Console]::Out.Write($outTxt)`,
    `[Console]::Error.Write($errTxt)`,
    `# 诊断转储（CI 实证轮：exit 0 + 输出全空的场景必须有证据）——必须在清理前：`,
    `# 退出码非 0、或无输出时，把进程态与 out/err 原文打到 stderr。`,
    `if ($code -ne 0 -or $outTxt.Trim() -eq '') {`,
    `  [Console]::Error.Write("vuagent sandbox runner diag: HasExited=$($p.HasExited) ExitCode=$($p.ExitCode) outLen=$($outTxt.Length) errLen=$($errTxt.Length)\n[out]\n$outTxt\n[err]\n$errTxt")`,
    `}`,
    `foreach ($f in @(${psQuote(input.outFile)},${psQuote(input.errFile)},${psQuote(input.childFile)},${psQuote(input.selfFile)})) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }`,
    `exit $code`,
    ``,
  ].join("\n");
}
