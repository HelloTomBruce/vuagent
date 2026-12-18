/**
 * 工作区 git 状态（只读）：`git status --porcelain=v1 -b` 解析。
 *
 * 安全：固定 argv（不接受客户端传参），rootPath 仅经 cwd 选项传入 shell 之外；
 * 有界：5s 超时 + 1MB 输出上限 + 条目上限；git 缺失 / 非仓库 / 超时优雅降级
 * 为 supported:false（前端展示引导文案而非报错）。
 * 状态映射对齐 @vuagent/ui VaFileTree 的 FileStatus 联合（M/A/D/??，其余
 * T/R/C 近似归为 modified——文件树徽标只关心「变了」这一粒度）。
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";

const execFileAsync = promisify(execFile);

/** 与 @vuagent/ui VaFileTree 的 FileStatus 同构（server 不反向依赖 ui 包） */
export type GitFileStatus = "modified" | "added" | "deleted" | "untracked";

export interface GitStatusEntry {
  /** 相对仓库根的路径（rename 取新路径） */
  path: string;
  status: GitFileStatus;
}

export interface GitStatusResult {
  supported: boolean;
  /** 不支持时的用户可读原因（git 未安装 / 非仓库 / 超时） */
  reason?: string;
  branch?: string;
  ahead?: number;
  behind?: number;
  entries?: GitStatusEntry[];
  /** 条目超上限被截断 */
  truncated?: boolean;
}

const TIMEOUT_MS = 5000;
const MAX_OUTPUT_BYTES = 1_000_000;
const MAX_ENTRIES = 500;

/** porcelain 两字符状态码 → FileStatus；null = 未变更（不进列表） */
function mapCode(code: string): GitFileStatus | null {
  if (code === "??") return "untracked";
  const c = code.replace(/\?/g, "");
  if (c.includes("A")) return "added";
  if (c.includes("D")) return "deleted";
  if (/[MTRC]/.test(c)) return "modified";
  return null;
}

export interface ParsedGitStatus {
  branch: string;
  ahead: number;
  behind: number;
  entries: GitStatusEntry[];
  truncated: boolean;
}

/**
 * 解析 porcelain=v1 输出。首行 `## <branch>[...upstream] [[ahead N, behind M]]`；
 * 其余 `XY <path>`（rename 为 `XY old -> new`，取新路径）。
 */
export function parseGitStatusPorcelain(stdout: string): ParsedGitStatus {
  let branch = "";
  let ahead = 0;
  let behind = 0;
  const entries: GitStatusEntry[] = [];
  let truncated = false;

  for (const line of stdout.split("\n")) {
    if (!line) continue;

    if (line.startsWith("## ")) {
      const body = line.slice(3);
      // 「No commits yet on main」→ main；「main...origin/main [ahead 1]」→ main
      branch = body
        .replace(/^No commits yet on /, "")
        .split("...")[0]
        .split(" [")[0]
        .trim();
      const ab = /\[ahead (\d+)(?:,\s*behind (\d+))?\]|\[behind (\d+)\]/.exec(body);
      if (ab) {
        ahead = Number(ab[1] ?? 0);
        behind = Number(ab[2] ?? ab[3] ?? 0);
      }
      continue;
    }

    // 条目行：`XY ` 前两字符为状态，空格后为路径
    if (line.length < 4) continue;
    const code = line.slice(0, 2);
    let filePath = line.slice(3);
    const arrow = filePath.indexOf(" -> ");
    if (arrow >= 0) filePath = filePath.slice(arrow + 4); // rename 取新路径
    const status = mapCode(code);
    if (!status) continue;
    if (entries.length >= MAX_ENTRIES) {
      truncated = true;
      break;
    }
    entries.push({ path: filePath, status });
  }

  return { branch, ahead, behind, entries, truncated };
}

/** 只读拉取工作区 git 状态；任何失败都降级为 supported:false，不抛出 */
export async function readGitStatus(rootPath: string): Promise<GitStatusResult> {
  try {
    // rootPath 可能是仓库子目录：git status 输出仓库根相对路径，
    // 先取前缀再剥离——只展示工作区内的变更，路径保持工作区相对
    const prefix = await repoPrefix(rootPath);
    const { stdout } = await execFileAsync(
      "git",
      // core.quotepath=false：非 ASCII 路径按原样 UTF-8 输出（默认会转义成带引号的八进制，难解析）
      ["-c", "core.quotepath=false", "status", "--porcelain=v1", "-b", "--untracked-files=all"],
      { cwd: rootPath, timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true },
    );
    const parsed = parseGitStatusPorcelain(stdout);
    if (prefix) {
      parsed.entries = parsed.entries
        .filter((e) => e.path.startsWith(prefix))
        .map((e) => ({ ...e, path: e.path.slice(prefix.length) }));
    }
    return { supported: true, ...parsed };
  } catch (e) {
    // execFile 的错误形态：ENOENT（string）/ 退出码（number）/ killed（超时）——用 unknown 收窄
    const err = e as { code?: unknown; killed?: boolean };
    const code = err.code;
    const reason =
      code === "ENOENT"
        ? "git 未安装或不在 PATH 中"
        : err.killed
          ? "git status 超时（仓库过大？）"
          : code === 128
            ? "当前目录不是 git 仓库"
            : "git status 执行失败";
    return { supported: false, reason };
  }
}

/* ---------------- 单文件 diff（Git tab 点击变更文件弹窗） ---------------- */

const MAX_DIFF_FILE_BYTES = 512 * 1024; // 单侧内容上限，超出按二进制处理（前端提示不渲染）
export const BINARY_SNIFF_BYTES = 8 * 1024;
const GIT_SHOW_TIMEOUT_MS = 5000;

export interface GitFileDiffResult {
  supported: boolean;
  reason?: string;
  /** HEAD 版本内容；untracked（不在 HEAD 中）为空串 */
  oldText: string;
  /** 工作区版本内容；已删除为空串 */
  newText: string;
  /** 任一侧为二进制或超限时 true（前端提示「二进制/过大文件不支持 diff 展示」） */
  binary?: boolean;
}

/** 相对路径安全校验：拒绝绝对路径、`..` 上跳、NUL；返回空串表示非法 */
export function sanitizeRelPath(relPath: string): string {
  if (!relPath || relPath.includes("\0") || relPath.includes("\\")) return "";
  const normalized = path.posix.normalize(relPath);
  if (path.posix.isAbsolute(normalized) || normalized === ".." || normalized.startsWith("../")) return "";
  return normalized;
}

/** 嗅探二进制：前 8KB 出现 NUL 即视为二进制 */
export function looksBinary(buf: Buffer): boolean {
  const head = buf.subarray(0, BINARY_SNIFF_BYTES);
  return head.includes(0);
}

/**
 * 工作区在仓库中的前缀（rootPath 可能是仓库子目录）：
 * git status 输出的是仓库根相对路径，UI 需要工作区相对路径。
 * 返回带尾斜杠的前缀（如 "packages/server/"），仓库根时为 ""。
 */
async function repoPrefix(rootPath: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["rev-parse", "--show-prefix"],
      { cwd: rootPath, timeout: GIT_SHOW_TIMEOUT_MS, windowsHide: true },
    );
    return stdout.trim();
  } catch {
    return ""; // 非仓库 / 失败：按根处理（git status 自身也会失败降级）
  }
}

/** 符号链接越界防护：realpath 后必须仍落在 rootPath 内（new 侧读工作区文件前校验） */
export async function resolveSafeRealPath(rootPath: string, relPath: string): Promise<string | null> {
  try {
    const realRoot = await fs.realpath(rootPath);
    const realTarget = await fs.realpath(path.join(rootPath, relPath));
    const rel = path.relative(realRoot, realTarget);
    if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
    return realTarget;
  } catch {
    return null; // 文件不存在（deleted）/ 不可读：按空处理
  }
}

/**
 * 读取单文件的新旧两版文本（HEAD vs 工作区）：
 * - old：`git show HEAD:<repoRelPath>`（untracked / 不在 HEAD → 空串）；
 * - new：直接读工作区文件（已删除 → 空串），realpath 越界（符号链接逃逸）→ supported:false；
 * - 任一侧超限或含 NUL → binary:true（内容置空，前端提示）；
 * - 路径非法 → supported:false。不抛出。
 */
export async function readGitFileDiff(rootPath: string, relPath: string): Promise<GitFileDiffResult> {
  const safe = sanitizeRelPath(relPath);
  if (!safe) return { supported: false, reason: "非法文件路径", oldText: "", newText: "" };

  const empty = { supported: true, oldText: "", newText: "" };

  // old：HEAD 版本（仓库根相对路径 = 前缀 + 工作区相对路径）。任何 git 侧失败按「旧版不存在」处理
  const prefix = await repoPrefix(rootPath);
  const repoRel = prefix ? `${prefix}${safe}` : safe;
  let oldText = "";
  try {
    const { stdout } = await execFileAsync("git", ["show", `HEAD:${repoRel}`], {
      cwd: rootPath,
      timeout: GIT_SHOW_TIMEOUT_MS,
      maxBuffer: MAX_DIFF_FILE_BYTES * 2,
      windowsHide: true,
    });
    oldText = stdout;
  } catch {
    oldText = "";
  }

  // new：工作区文件。realpath 越界拒绝；缺失（删除）/ 不可读 → 空串
  const realTarget = await resolveSafeRealPath(rootPath, safe);
  if (realTarget === null) {
    // 区分「文件不存在」（deleted → new=""）与「符号链接逃逸」（→ supported:false）
    try {
      await fs.lstat(path.join(rootPath, safe));
      return { supported: false, reason: "路径经符号链接指向工作区外", oldText: "", newText: "" };
    } catch {
      /* 文件确实不存在：new 保持空串 */
    }
  }
  let newText = "";
  if (realTarget !== null) {
    try {
      newText = await fs.readFile(realTarget, "utf8");
    } catch {
      newText = "";
    }
  }

  // 二进制 / 超限嗅探（读原文失败时不做二进制判定——内容已是空串）
  const oldBuf = oldText ? Buffer.from(oldText, "utf8") : null;
  const newBuf = newText ? Buffer.from(newText, "utf8") : null;
  const binary =
    (oldBuf !== null && (oldBuf.byteLength > MAX_DIFF_FILE_BYTES || looksBinary(oldBuf))) ||
    (newBuf !== null && (newBuf.byteLength > MAX_DIFF_FILE_BYTES || looksBinary(newBuf)));

  if (binary) return { ...empty, binary: true };
  return { supported: true, oldText, newText };
}
