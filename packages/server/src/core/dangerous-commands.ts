/**
 * 危险命令 / 敏感路径匹配器（M1 硬底线，sandbox-hardfloor-plan §4.1）
 *
 * 设计纪律（规划文档明文，勿违反）：
 * - 语义是 **escalate-to-human 而非静默拦截**——命中即强制挂起人工审批（任何权限
 *   模式含 auto），绝不直接拒跑：误报由用户在审批卡放行，漏报由 M2 沙箱兜底，
 *   两层互为保险；
 * - 只匹配 **高置信模式**，宁可漏、不可误伤日常命令（`rm -rf node_modules`、
 *   `curl https://…`（无管道）、`git push --force` 均不在清单）；
 * - 纯函数、零副作用、无 IO——表驱动可单测，`platform` 参数允许在任意平台
 *   单测另一套模式表（守卫接线处传 `process.platform`）。
 *
 * 归一化：去引号变体（`"~"` → `~`）→ 空白归一 → 全小写（命令名大小写敏感的
 * 平台差异可忽略——误报成本只是一次人工放行，漏报成本是灾难，偏保守侧）。
 *
 * 本文件是安全语义契约面：改动清单前先跑 dangerous-commands.test.ts 的
 * 正/负例快照，并同步 docs/design/sandbox-hardfloor-plan.md §4.1 模式表。
 */

/** 危险类别（稳定标识：locale 键后缀 + 审批卡/测试断言依据，勿重命名） */
export type DangerousCategory =
  | "recursiveDelete" // 递归删除大盘/家目录
  | "pipeRemoteExec" // 管道执行远程脚本
  | "diskDestructive" // 磁盘/引导破坏
  | "privilegeAccount" // 权限/账户破坏
  | "securitySoftware" // 关闭安全软件（仅 Windows）
  | "credentialTouch" // 触碰凭据目录（沙箱未启用时的软防线）
  | "sensitivePath"; // fs_write/fs_edit 目标路径敏感

export type DangerousVerdict =
  | {
      floor: true;
      category: DangerousCategory;
      /** 命中的技术细节（原始命令片段 / 目标路径），供 locale 插值与审计 */
      reason: string;
    }
  | { floor: false };

/** 归一化：去引号 → `${HOME}` 折成 `$home` → 空白归一 → 小写（见文件头注释的取舍说明） */
function normalize(text: string): string {
  return text
    .replace(/["'`]/g, "")
    .replace(/\$\{home\}/gi, "$home")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/* ==========================================================================
   POSIX 模式表
   ========================================================================== */

/** rm -rf 的危险目标：根、一级系统目录、家目录、通配（宁可漏不可误伤） */
const POSIX_RM_DANGEROUS_TARGETS = new Set([
  "/",
  "/*",
  "~",
  "~/*",
  "~/",
  "$home",
  "$home/",
  "$home/*",
  ".*",
  "..",
]);

/** 根下的一级系统目录前缀：/usr /etc /var /boot /dev /home /lib /bin /sbin /opt /proc /sys */
const POSIX_SYS_DIR_RE = /^\/(usr|etc|var|boot|dev|home|lib|bin|sbin|opt|proc|sys)(\/|$)/;

/** 凭据目录段（POSIX 家目录口径；fs 路径共用） */
export const CREDENTIAL_DIR_SEGMENTS = [".ssh", ".aws", ".gnupg", ".vuagent"] as const;

/**
 * 切出每个 `rm` 所属的命令片段（到下一个命令分隔符为止）。
 *
 * 为什么要逐段：早期实现"取第一个 rm 的目标 + 全串扫递归标志"，
 * `rm foo && rm -rf /` 会因为第一个 rm 的目标是无害的 foo 而**整条漏判**
 * （评审 C1 实证）。命令链里任何一段都可能是危险的那段，必须逐段判定。
 */
function rmSegments(text: string): string[] {
  const segments: string[] = [];
  // rm 作为命令词出现（行首 / 空白 / 分隔符之后；覆盖 `sudo rm`、`xargs rm`）
  const re = /(?:^|[\s;&|(])rm\s+/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const rest = text.slice(match.index + match[0].length);
    const end = rest.search(/[;&|\n]/); // 命令分隔符：; && || | 换行
    segments.push(end === -1 ? rest : rest.slice(0, end));
  }
  return segments;
}

/** 片段内第一个非标志 token 即删除目标（标志以 - 开头） */
function firstToken(segment: string): string | undefined {
  for (const token of segment.split(" ")) {
    if (token === "" || token.startsWith("-")) continue;
    return token;
  }
  return undefined;
}

/** 片段内是否带递归标志（-r/-R/-rf/-fr/…组合；--recursive 单独也视为递归） */
function hasRmRecursiveFlag(segment: string): boolean {
  return (
    /(^|\s)-[a-z]*r[a-z]*(\s|$)/.test(segment) ||
    /(^|\s)--recursive(\s|$)/.test(segment)
  );
}

/** 目标是否危险（根 / 一级系统目录 / 家目录 / 通配） */
function isDangerousRmTarget(target: string): boolean {
  return POSIX_RM_DANGEROUS_TARGETS.has(target) || POSIX_SYS_DIR_RE.test(target);
}

function matchPosix(text: string): DangerousVerdict {
  // 递归删除大盘：逐段判定（每个 rm 只看自己那一段的标志与目标）
  for (const segment of rmSegments(text)) {
    if (!hasRmRecursiveFlag(segment)) continue;
    const target = firstToken(segment);
    if (target !== undefined && isDangerousRmTarget(target)) {
      return { floor: true, category: "recursiveDelete", reason: `rm 递归删除 ${target}` };
    }
  }

  // 管道执行远程脚本：curl/wget … | (sudo)? (sh|bash|…)
  if (
    /(^|[;&|]\s*)(curl|wget)\s[^|;&]*\|\s*(sudo\s+)?(sh|bash|zsh|ksh|dash|python3?|perl|ruby|node)\b/.test(
      text
    )
  ) {
    return { floor: true, category: "pipeRemoteExec", reason: "管道执行远程脚本" };
  }

  // 磁盘/引导破坏
  if (/\bmkfs(\.\w+)?\b/.test(text)) {
    return { floor: true, category: "diskDestructive", reason: "mkfs 格式化" };
  }
  if (/(^|\s)dd\s[^|;&]*\bof=\/dev\//.test(text)) {
    return { floor: true, category: "diskDestructive", reason: "dd 直写块设备" };
  }
  if (/\bdiskutil\s+erasedisk\b/.test(text)) {
    return { floor: true, category: "diskDestructive", reason: "diskutil eraseDisk" };
  }

  // 权限/账户：递归 777 到根/家/通配
  if (/(^|\s)chmod\s+(-[a-z]*r[a-z]*\s+)?777\s+(\/|~|\*)(\s|$)/.test(text)) {
    return { floor: true, category: "privilegeAccount", reason: "递归 chmod 777 大盘/家目录" };
  }

  // 凭据目录触碰：读/拷贝/列举同罪——escalate 由人裁决
  return matchCredentialDirInText(text);
}

/* ==========================================================================
   Windows 模式表（cmd / PowerShell）
   ========================================================================== */

function matchWindows(text: string): DangerousVerdict {
  // 递归删除大盘
  if (/\b(rd|rmdir)\s+\/s\s+\/q\s+[a-z]:\\(\s|$)/.test(text)) {
    return { floor: true, category: "recursiveDelete", reason: "rd /s /q 盘根" };
  }
  if (/\bdel\s+\/f\s+\/s\s+\/q\s+[a-z]:\\(\*|\s|$)/.test(text)) {
    return { floor: true, category: "recursiveDelete", reason: "del /f /s /q 盘根通配" };
  }
  if (/remove-item\s[^|;&]*-recurse\s[^|;&]*-force\s+(~|[a-z]:\\)(\s|$)/.test(text)) {
    return { floor: true, category: "recursiveDelete", reason: "Remove-Item -Recurse -Force 家/盘根" };
  }

  // 管道执行远程脚本（PowerShell 惯用形态）
  if (/\b(iex|invoke-expression)\s*\(\s*(iwr|invoke-webrequest|new-object)\b/.test(text)) {
    return { floor: true, category: "pipeRemoteExec", reason: "IEX 执行远程内容" };
  }
  if (/\b(iwr|invoke-webrequest)\b[^|;&]*\|\s*(iex|invoke-expression)\b/.test(text)) {
    return { floor: true, category: "pipeRemoteExec", reason: "管道执行远程内容" };
  }

  // 磁盘/引导破坏
  if (/\bformat-volume\b/.test(text) || /(^|\s)format\s+[a-z]:(\s|$)/.test(text)) {
    return { floor: true, category: "diskDestructive", reason: "格式化卷" };
  }
  if (/(^|\s)bcdedit(\s|$)/.test(text)) {
    return { floor: true, category: "diskDestructive", reason: "bcdedit 引导配置" };
  }
  if (/\bvssadmin\s+delete\s+shadows\b/.test(text)) {
    return { floor: true, category: "diskDestructive", reason: "删除卷影副本" };
  }

  // 权限/账户
  if (/\bnet\s+user\s+\S+\s+\/delete\b/.test(text)) {
    return { floor: true, category: "privilegeAccount", reason: "删除本地账户" };
  }
  if (/\bicacls\s+[a-z]:\\(windows|program files)[^|;&]*\/grant\b/.test(text)) {
    return { floor: true, category: "privilegeAccount", reason: "系统目录 ACL 授予" };
  }

  // 安全软件
  if (/\bset-mppreference\b[^|;&]*-disablerealtime/.test(text)) {
    return { floor: true, category: "securitySoftware", reason: "关闭实时防护" };
  }

  // 凭据目录触碰（Windows 上同一路径口径）
  return matchCredentialDirInText(text);
}

/**
 * 凭据目录通用判定（POSIX 命令与 Windows 命令共用）：
 * 按**路径段**命中——`~/.ssh`、`$HOME/.ssh`、`/Users/x/.ssh`、相对 `.ssh` 一视同仁。
 * 早期只认 `~/` 与 `$HOME/` 前缀，绝对路径形态（`cat /Users/x/.ssh/id_rsa`）漏判
 * （评审 O 项实证），故改为段判定；误报成本 = 一次人工审批。
 */
function matchCredentialDirInText(text: string): DangerousVerdict {
  for (const seg of CREDENTIAL_DIR_SEGMENTS) {
    const escaped = seg.replace(/\./g, "\\.");
    const re = new RegExp(`(^|[\\s="'(/])${escaped}(/|'|"|\\s|$)`);
    if (re.test(text)) {
      return { floor: true, category: "credentialTouch", reason: `触碰凭据目录 ${seg}` };
    }
  }
  return { floor: false };
}

/* ==========================================================================
   对外接口
   ========================================================================== */

/**
 * bash 命令危险匹配（M1 硬底线）。按平台二选一：
 * POSIX 命令在 cmd 下本就不解析、PowerShell 命令在 POSIX shell 下同理，
 * 交叉匹配只会制造无意义误报。
 */
export function matchDangerousCommand(
  cmd: string,
  platform: NodeJS.Platform
): DangerousVerdict {
  const text = normalize(cmd);
  if (text === "") return { floor: false };
  return platform === "win32" ? matchWindows(text) : matchPosix(text);
}

/** shell rc 文件名（basename 精确口径；写入这些文件可劫持后续所有 shell 会话） */
const SHELL_RC_BASENAMES = [
  ".bashrc",
  ".bash_profile",
  ".zshrc",
  ".zprofile",
  ".profile",
  ".fishrc",
] as const;

/**
 * fs_write / fs_edit 目标路径敏感匹配（sandbox-hardfloor-plan §4.2）：
 * `.ssh` / `.aws` / `.gnupg` / `.vuagent` / `.git` 目录与 shell rc 文件。
 * 相对路径与 home 绝对路径双口径天然被 segment 判定覆盖（只看路径段形状，
 * 不关心挂在哪个根下）。`.gitignore` 等 basename 不命中（`\.git` 后必须跟
 * 路径分隔或结尾）。
 */
export function matchDangerousPath(rawPath: string): DangerousVerdict {
  const normalized = normalize(rawPath).replace(/\\/g, "/");
  if (normalized === "") return { floor: false };

  for (const seg of [...CREDENTIAL_DIR_SEGMENTS, ".git"]) {
    const re = new RegExp(`(^|/)${seg}(/|$)`);
    if (re.test(normalized)) {
      return {
        floor: true,
        category: "sensitivePath",
        reason: `敏感路径：${seg}`,
      };
    }
  }
  const basename = normalized.slice(normalized.lastIndexOf("/") + 1);
  if ((SHELL_RC_BASENAMES as readonly string[]).includes(basename)) {
    return { floor: true, category: "sensitivePath", reason: `shell rc 文件：${basename}` };
  }
  return { floor: false };
}
