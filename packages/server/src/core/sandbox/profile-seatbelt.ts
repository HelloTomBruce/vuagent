/**
 * Seatbelt profile 渲染（M2 / sandbox-hardfloor-plan §5.1）
 *
 * 纯函数：SandboxPolicy → SBPL 模板字符串。不做 IO、不做 realpath——
 * 路径真实性（符号链接 /var/folders → /private/var/folders）由 provider
 * 在调用前归一，渲染层只做转义与拼装。
 *
 * 设计要点（规划文档 §5.1）：
 * - `(deny default)` 起步，逐项放行——墙内是空的哲学：没写 allow 的都拒绝；
 * - 子进程自动继承 profile（内核强制），session 内所有 bash 命令同墙；
 * - profile 进程启动即固定 → 中途加目录 = 重启沙箱（按 policy 哈希缓存，
 *   policy 变化自动生成新 profile 文件，等价于"新墙"）；
 * - 网络：allowlist=物理断网（M3 起仅放行本地代理端口）；open=全通、文件墙仍在。
 *
 * 首次调通纪律（§5.1）：node/dyld/git 链跑不起来时按"墙内探测报错驱动"
 * 逐项补只读白名单——本表是初版基线（系统目录 + Homebrew 双架构），
 * 真机验证（sandbox-hardfloor M2-9）如遇 dyld/解释器拒绝，在 SYSTEM_READ_ROOTS
 * 补路径并跑 full 渲染快照回归。
 */

import { createHash } from "node:crypto";

/* 系统只读根：解释器、dyld 缓存、Git、Homebrew（AS/Intel）依赖面 */
const SYSTEM_READ_ROOTS = [
  "/usr",
  "/bin",
  "/sbin",
  "/System",
  "/Library",
  "/opt/homebrew",
  "/usr/local",
  "/private/var/db/dyld",
  "/dev",
] as const;

/** 临时目录的墙内可写口径（macOS /var/folders 符号链接的物理侧） */
const TMP_PHYSICAL_ROOTS = ["/private/tmp", "/private/var/folders", "/tmp"] as const;

/** SBPL 字符串路径转义：反斜杠与双引号（Windows 盘符路径 / 含引号路径防注入） */
export function escapeSbplPath(path: string): string {
  return path.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export interface SeatbeltProfileInput {
  writableRoots: string[];
  extraReadPaths: string[];
  networkProfile: "allowlist" | "open";
  proxyPort: number;
  /** 出口代理启用（M3）：false 时不生成端口放行子句（未接代理 = 物理断网） */
  proxyEnabled: boolean;
  /** 墙内私有 tmp（调用方归一后的真实路径，如 /var/folders/…/T） */
  tmpDir: string;
}

/** 渲染 SBPL profile（换行结尾；表驱动段落顺序即诊断阅读顺序，勿重排） */
export function renderSeatbeltProfile(input: SeatbeltProfileInput): string {
  const lines: string[] = [
    "(version 1)",
    "(deny default)",
    "",
    "; --- 系统只读（解释器 / dyld / git / Homebrew 依赖面） ---",
    `(allow file-read*`,
    ...SYSTEM_READ_ROOTS.map((p) => `  (subpath "${escapeSbplPath(p)}")`),
    `)`,
    `(allow file-read-metadata)`,
    `(allow sysctl-read)`,
    "",
    "; --- 进程 ---",
    `(allow process-exec)`,
    `(allow process-fork)`,
    `(allow signal (target same-sandbox))`,
    "",
    "; --- 会话可写 + 私有 tmp（工作区为唯一持久可写根） ---",
  ];
  const writable = [...input.writableRoots, input.tmpDir, ...TMP_PHYSICAL_ROOTS].map(escapeSbplPath);
  lines.push(`(allow file-write*`, ...writable.map((p) => `  (subpath "${p}")`), `)`);
  lines.push(`(allow file-read*`, ...writable.map((p) => `  (subpath "${p}")`), `)`);

  if (input.extraReadPaths.length > 0) {
    lines.push("", "; --- 额外只读：用户逐项开启的工具链 ---");
    lines.push(
      `(allow file-read*`,
      ...input.extraReadPaths.map((p) => `  (subpath "${escapeSbplPath(p)}")`),
      `)`
    );
    lines.push(`(allow file-read-metadata)`);
  }

  lines.push("", "; --- 网络 ---");
  if (input.networkProfile === "open") {
    lines.push(`(allow network*)`);
  } else {
    lines.push(`(deny network*)`);
    // M3 出口代理接线点：仅代理已启用且端口就绪时放行本地端口（未接代理 = 物理断网）
    if (input.proxyEnabled && input.proxyPort > 0) {
      lines.push(
        `(allow network-outbound`,
        `  (to ip "127.0.0.1:${input.proxyPort}")`,
        `  (to ip "localhost:${input.proxyPort}")`,
        `)`
      );
    }
  }

  return lines.join("\n") + "\n";
}

/** policy 稳定哈希（profile 文件名与 wall-check 缓存键；policy 变化 = 新墙） */
export function hashPolicy(policy: {
  writableRoots: string[];
  extraReadPaths: string[];
  networkProfile: string;
  proxyPort: number;
  proxyEnabled: boolean;
  tmpDir: string;
}): string {
  const normalized = JSON.stringify({
    w: [...policy.writableRoots].sort(),
    e: [...policy.extraReadPaths].sort(),
    n: policy.networkProfile,
    p: policy.proxyEnabled ? policy.proxyPort : 0,
    pe: policy.proxyEnabled,
    t: policy.tmpDir,
  });
  return createHash("sha256").update(normalized).digest("hex").slice(0, 16);
}
