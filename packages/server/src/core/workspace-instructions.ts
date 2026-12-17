import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveDataPaths } from "../storage/paths.js";

/**
 * 工作区指令文件自动发现与分层加载（TASK-141，对齐 DSH dsh-agent-instructions）：
 * - 全局：数据目录（~/.vuagent）下的 AGENTS.md；
 * - 项目：从 workspaceRoot 向上按 .git 定位项目根（找不到则以 workspaceRoot 为界，
 *   避免把用户家目录或 /tmp 下的无关 AGENTS.md 带进非 git 工作区），自根向工作区逐层收集；
 * - 同目录候选：AGENTS.md 优先于 CLAUDE.md（仓库 CLAUDE.md 常为 AGENTS.md 指针，防重复注入）；
 *   同族 .local.md（AGENTS.local.md / CLAUDE.local.md）作为本目录覆盖层追加在基础文件之后；
 * - 总字节预算截断：超出 maxBytes 时截断当前文件并标注，后续文件记为省略；任何 IO/编码异常
 *   静默降级跳过，绝不阻断对话主链路。
 */

export const DEFAULT_INSTRUCTION_MAX_BYTES = 32_768;
export const MAX_SINGLE_INSTRUCTION_BYTES = 1_048_576;

export interface WorkspaceInstructionFile {
  /** 展示路径（全局文件或相对工作区根的路径，如 ~/.vuagent/AGENTS.md、AGENTS.md、packages/server/AGENTS.md） */
  displayPath: string;
  absPath: string;
  content: string;
}

export interface ResolvedWorkspaceInstructions {
  files: WorkspaceInstructionFile[];
  /** 因总字节预算被截断或整体省略的文件展示路径 */
  truncatedPaths: string[];
  totalBytes: number;
}

export interface LoadWorkspaceInstructionsOptions {
  workspaceRoot: string;
  /** 全局指令目录（缺省 resolveDataPaths().dataDir.path；传 null 显式跳过全局） */
  globalDir?: string | null;
  /** 总字节预算（<=0 表示关闭加载；缺省 DEFAULT_INSTRUCTION_MAX_BYTES） */
  maxBytes?: number;
  /** 项目根标记（缺省 [".git"]） */
  rootMarkers?: readonly string[];
}

const EMPTY_RESULT: ResolvedWorkspaceInstructions = { files: [], truncatedPaths: [], totalBytes: 0 };

/** 从 startDir 向上查找包含任一 rootMarker 的最近目录；未命中回落 startDir */
export async function findInstructionProjectRoot(
  startDir: string,
  rootMarkers: readonly string[] = [".git"]
): Promise<string> {
  let current = path.resolve(startDir);
  for (;;) {
    for (const marker of rootMarkers) {
      try {
        await fs.stat(path.join(current, marker));
        return current;
      } catch {
        // 继续向上
      }
    }
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(startDir);
    current = parent;
  }
}

/** 收集单目录下的候选文件：基础文件（AGENTS.md > CLAUDE.md）+ 本地覆盖（.local.md） */
function directoryCandidates(dir: string): string[] {
  const out: string[] = [];
  if (dir === "") return out;
  return [
    path.join(dir, "AGENTS.md"),
    path.join(dir, "CLAUDE.md"),
    path.join(dir, "AGENTS.local.md"),
    path.join(dir, "CLAUDE.local.md"),
  ];
}

async function pickExisting(candidates: readonly string[]): Promise<string[]> {
  const picked: string[] = [];
  const base = candidates[0] ? await firstReadable(candidates.slice(0, 2)) : undefined;
  if (base) picked.push(base);
  const local = await firstReadable(candidates.slice(2, 4));
  if (local) picked.push(local);
  return picked;
}

async function firstReadable(candidates: readonly string[]): Promise<string | undefined> {
  for (const file of candidates) {
    try {
      const st = await fs.stat(file);
      if (st.isFile() && st.size > 0) return file;
    } catch {
      // 下一个候选
    }
  }
  return undefined;
}

/** 按 UTF-8 字节上限截断文本（不切断多字节字符），返回截断后文本与原始是否被截 */
function truncateUtf8(text: string, maxBytes: number): { text: string; truncated: boolean } {
  const buf = Buffer.from(text, "utf-8");
  if (buf.byteLength <= maxBytes) return { text, truncated: false };
  const sliced = buf.subarray(0, Math.max(0, maxBytes));
  return { text: sliced.toString("utf-8").replace(/\uFFFD+$/g, "").trimEnd(), truncated: true };
}

export async function loadWorkspaceInstructions(
  opts: LoadWorkspaceInstructionsOptions
): Promise<ResolvedWorkspaceInstructions> {
  const maxBytes =
    opts.maxBytes === undefined
      ? DEFAULT_INSTRUCTION_MAX_BYTES
      : Number.isFinite(opts.maxBytes)
        ? Math.floor(opts.maxBytes)
        : DEFAULT_INSTRUCTION_MAX_BYTES;
  if (maxBytes <= 0) return EMPTY_RESULT;

  let root: string;
  try {
    const resolved = path.resolve(opts.workspaceRoot);
    if (!(await fs.stat(resolved)).isDirectory()) return EMPTY_RESULT;
    root = await fs.realpath(resolved);
  } catch {
    return EMPTY_RESULT;
  }

  const rootMarkers = opts.rootMarkers ?? [".git"];
  const projectRoot = await findInstructionProjectRoot(root, rootMarkers);

  // 目录链：projectRoot → … → root（无 .git 时链上仅 root 一项）
  const chain: string[] = [];
  for (let dir = root; ; dir = path.dirname(dir)) {
    chain.unshift(dir);
    if (dir === projectRoot || path.dirname(dir) === dir) break;
  }

  const realProjectRoot = await fs.realpath(projectRoot).catch(() => projectRoot);
  const orderedCandidates: Array<{ absPath: string; displayPath: string; boundaryRoot: string }> = [];
  const globalDir =
    opts.globalDir === null ? undefined : (opts.globalDir ?? resolveDataPaths().dataDir.path);
  if (globalDir) {
    const globalFile = path.join(globalDir, "AGENTS.md");
    const realGlobalDir = await fs.realpath(globalDir).catch(() => path.resolve(globalDir));
    const home = os.homedir();
    const displayPath =
      globalFile === home || globalFile.startsWith(home + path.sep)
        ? `~/${path.relative(home, globalFile).split(path.sep).join("/")}`
        : globalFile;
    orderedCandidates.push({ absPath: globalFile, displayPath, boundaryRoot: realGlobalDir });
  }
  for (const dir of chain) {
    for (const absPath of await pickExisting(directoryCandidates(dir))) {
      // 统一按（realpath 后的）工作区根计算相对展示路径；祖先目录为 ../../AGENTS.md，避免符号链接差异导致长绝对路径
      const rel = path.relative(root, absPath).split(path.sep).join("/");
      orderedCandidates.push({ absPath, displayPath: rel || path.basename(absPath), boundaryRoot: realProjectRoot });
    }
  }

  const files: WorkspaceInstructionFile[] = [];
  const truncatedPaths: string[] = [];
  const seenReal = new Set<string>();
  let usedBytes = 0;

  for (const candidate of orderedCandidates) {
    const remaining = maxBytes - usedBytes;
    if (remaining <= 0) {
      truncatedPaths.push(candidate.displayPath);
      continue;
    }
    const readLimit = Math.min(remaining, MAX_SINGLE_INSTRUCTION_BYTES);
    let content: string;
    let realPath: string;
    let overLimit = false;
    try {
      realPath = await fs.realpath(candidate.absPath);
      // 符号链接越界防护（对齐 git-status.ts resolveSafeRealPath）：realpath 必须落在
      // 所属边界（项目根 / 全局目录）内，防克隆仓库用 AGENTS.md 软链读取 ~/.npmrc 等宿主密钥
      const relToBoundary = path.relative(candidate.boundaryRoot, realPath);
      if (relToBoundary.startsWith("..") || path.isAbsolute(relToBoundary)) continue;
      if (seenReal.has(realPath)) continue;
      seenReal.add(realPath);

      // 限量读取（readLimit + 4 字节探测是否超长），避免每轮全量缓冲超大文件
      const handle = await fs.open(realPath, "r");
      try {
        const buf = Buffer.alloc(readLimit + 4);
        const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
        overLimit = bytesRead > readLimit;
        content = buf.subarray(0, bytesRead).toString("utf-8").replace(/^\uFEFF/, "").trim();
      } finally {
        await handle.close();
      }
    } catch {
      continue; // 不存在 / 无权限 / IO 异常：容错跳过
    }
    if (!content) continue;

    const { text, truncated } = truncateUtf8(content, readLimit);
    const bytes = Buffer.byteLength(text, "utf-8");
    usedBytes += bytes;
    files.push({ displayPath: candidate.displayPath, absPath: realPath, content: text });
    if (overLimit || truncated) truncatedPaths.push(candidate.displayPath);
  }

  return { files, truncatedPaths, totalBytes: usedBytes };
}

/**
 * 按 prompt 命名空间配置解析项目指令（agent-loop 与 context-material 共用，防两处兜底漂移）：
 * includeInstructionFiles=false 或读取异常时返回 undefined；预算非法/<=0 回落默认值。
 */
export async function resolveProjectInstructions(
  promptCfg: Record<string, unknown>,
  workspaceRoot: string
): Promise<ResolvedWorkspaceInstructions | undefined> {
  if (promptCfg.includeInstructionFiles === false) return undefined;
  const rawMax = Number(promptCfg.instructionFilesMaxBytes);
  const maxBytes =
    Number.isFinite(rawMax) && rawMax > 0 ? Math.round(rawMax) : DEFAULT_INSTRUCTION_MAX_BYTES;
  try {
    return await loadWorkspaceInstructions({ workspaceRoot, maxBytes });
  } catch {
    return undefined;
  }
}
