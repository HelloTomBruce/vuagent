/**
 * 工作区文件树读取（只读、有界）：
 * - 供 GET /api/workspaces/:id/files 使用，为控制台右栏 VaFileTree 提供数据；
 * - 安全：仅读工作区 rootPath 之内的内容，输出相对路径，不做任何写操作；
 * - 有界：深度与节点总数双重上限，忽略依赖/构建产物目录，防止大仓库拖垮响应。
 */
import fs from "node:fs/promises";
import type { Dirent } from "node:fs";
import path from "node:path";
import { parseGitignore, isGitignored, type GitignoreRule } from "./gitignore.js";
import {
  sanitizeRelPath,
  resolveSafeRealPath,
  looksBinary,
} from "./git-status.js";
import { CREDENTIAL_DIR_SEGMENTS } from "./dangerous-commands.js";

/** 目录名忽略清单（依赖/构建产物/系统文件） */
const IGNORED_DIRS = new Set([
  "node_modules",
  ".pnpm-store",
  ".git",
  ".svn",
  ".hg",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  "coverage",
  ".venv",
  "venv",
  "__pycache__",
  ".cache",
  ".turbo",
  ".idea",
  ".vscode",
]);

/** 默认最大遍历深度（rootPath 本身为深度 0） */
export const DEFAULT_MAX_DEPTH = 4;
/** 默认节点总数上限（目录 + 文件合计），超过即截断并在结果中标记 */
export const DEFAULT_MAX_NODES = 2000;

export interface WorkspaceFileNode {
  /** 相对 rootPath 的路径（POSIX 分隔符），作为 VaFileTree 的 path/id */
  path: string;
  type: "file" | "dir";
  children?: WorkspaceFileNode[];
}

export interface BuildFileTreeOptions {
  maxDepth?: number;
  maxNodes?: number;
  /** 是否加载并应用各层 .gitignore（默认 true） */
  respectGitignore?: boolean;
}

export interface BuildFileTreeResult {
  tree: WorkspaceFileNode[];
  /** 是否因节点上限截断（true 时宿主可提示「目录过大，仅展示部分」） */
  truncated: boolean;
}

function compareEntries(a: { name: string; isDir: boolean }, b: { name: string; isDir: boolean }): number {
  if (a.isDir !== b.isDir) return a.isDir ? -1 : 1; // 目录在前
  return a.name.localeCompare(b.name);
}

/** 进入可见目录时读取该层 .gitignore（不存在/不可读静默跳过），追加到作用域规则链 */
async function loadGitignoreRules(
  dir: string,
  parent: readonly GitignoreRule[],
  enabled: boolean
): Promise<GitignoreRule[]> {
  if (!enabled) return [...parent];
  try {
    const content = await fs.readFile(path.join(dir, ".gitignore"), "utf-8");
    const parsed = parseGitignore(content, dir);
    return parsed.length > 0 ? [...parent, ...parsed] : [...parent];
  } catch {
    return [...parent];
  }
}

export async function buildFileTree(
  rootPath: string,
  options: BuildFileTreeOptions = {},
): Promise<BuildFileTreeResult> {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES;
  const respectGitignore = options.respectGitignore ?? true;
  let nodeCount = 0;
  let truncated = false;

  async function walk(
    dir: string,
    depth: number,
    inheritedRules: readonly GitignoreRule[]
  ): Promise<WorkspaceFileNode[]> {
    if (depth > maxDepth || nodeCount >= maxNodes) {
      if (nodeCount >= maxNodes) truncated = true;
      return [];
    }
    const rules = await loadGitignoreRules(dir, inheritedRules, respectGitignore);
    // 不能用 Awaited<ReturnType<typeof fs.readdir>> 标注：readdir 重载族里
    // ReturnType 只解析到无 options 的重载，Dirent 泛型落到 NonSharedBuffer
    // （Buffer 版），与下方 withFileTypes:true 实际返回的 Dirent<string>[] 冲突。
    // 显式声明为 withFileTypes 形态，类型随 @types/node 演进保持正确。
    let entries: Array<Dirent<string>>;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return []; // 目录不可读（权限等）：按空目录处理，不中断整棵树
    }
    const items = entries
      .map((e) => ({ name: e.name, isDir: e.isDirectory() }))
      .filter((e) => {
        // 依赖/构建产物目录 + 所有 . 开头目录一律隐藏；文件与目录统一应用 .gitignore
        if (e.isDir && (IGNORED_DIRS.has(e.name) || e.name.startsWith("."))) return false;
        const abs = path.join(dir, e.name);
        return !isGitignored(abs, e.isDir, rules);
      })
      .sort(compareEntries);

    const nodes: WorkspaceFileNode[] = [];
    for (const item of items) {
      if (nodeCount >= maxNodes) {
        truncated = true;
        break;
      }
      const abs = path.join(dir, item.name);
      const rel = path.relative(rootPath, abs).split(path.sep).join("/");
      nodeCount += 1;
      if (item.isDir) {
        const children = await walk(abs, depth + 1, rules);
        nodes.push({ path: rel, type: "dir", children });
      } else {
        nodes.push({ path: rel, type: "file" });
      }
    }
    return nodes;
  }

  const tree = await walk(rootPath, 0, []);
  return { tree, truncated };
}

// ==========================================
// 文件内容查看（只读预览 + 下载，配合右栏文件树）
// ==========================================

/** 文本预览截断上限：超过按 truncated 返回前 N 字节 */
export const FILE_CONTENT_MAX_BYTES = 512 * 1024;
/** 图片预览上限：超过不返回内容（提示用下载） */
export const FILE_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
/** 下载封顶：超过拒绝（避免大文件拖垮服务进程内存） */
export const FILE_DOWNLOAD_MAX_BYTES = 20 * 1024 * 1024;

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg"]);
const MARKDOWN_EXTS = new Set(["md", "markdown"]);

export type WorkspaceFileKind = "text" | "markdown" | "image" | "binary";

export interface WorkspaceFileContent {
  supported: boolean;
  /** 不支持/失败的原因（supported=false 时有值）。注意：本端点对 unsupported
   *  返回 200 + supported:false（对齐 git-file-diff 同族模式）——客户端 httpGet
   *  会把非 2xx 折叠为 null，400 会让前端丢失 reason 无法展示。 */
  reason?: string;
  path: string;
  kind: WorkspaceFileKind;
  /** image 时的精确 MIME（svg → image/svg+xml；前端 data URL 直接使用） */
  mime?: string;
  /** 文件全量字节数 */
  size: number;
  /** 文本预览是否被截断（size > 预览上限） */
  truncated: boolean;
  /** text/markdown 为 UTF-8 内容；image 为 base64；binary 为空 */
  content?: string;
  /** image 时 content 的编码标记 */
  encoding?: "base64";
}

/**
 * 段级安全检查（文件内容查看与 git-file-diff 共用）：dot 段拒绝（与树过滤口径
 * 闭环，防 URL 直连读 .env 等）+ 敏感目录段拒绝（复用硬底线常量）。
 * 大小写不敏感（Windows 文件系统 .ENV 与 .env 同文件，防大写变体绕过）。
 * 返回 null = 通过；字符串 = 拒绝原因。
 */
export function checkHiddenOrCredentialPath(safe: string): string | null {
  const segs = safe.split("/").map((s) => s.toLowerCase());
  if (segs.some((s) => s.startsWith("."))) return "隐藏文件与隐藏目录不支持访问";
  for (const seg of segs) {
    if ((CREDENTIAL_DIR_SEGMENTS as readonly string[]).includes(seg)) {
      return "敏感目录不支持访问";
    }
  }
  return null;
}

/**
 * 安全校验段（预览与下载共用）：越界/NUL 拒绝 → 段级检查 → realpath 软链逃逸
 * 拒绝 → stat（存在且为文件）。返回 { real, size } 或 { error }。
 */
async function resolveWorkspaceFileSafe(
  rootPath: string,
  relPath: string
): Promise<{ real: string; size: number } | { error: string }> {
  const safe = sanitizeRelPath(relPath);
  if (!safe) return { error: "非法文件路径" };

  const segmentError = checkHiddenOrCredentialPath(safe);
  if (segmentError) return { error: segmentError };

  const real = await resolveSafeRealPath(rootPath, safe);
  if (real === null) return { error: "文件不存在或路径经符号链接指向工作区外" };

  const st = await fs.stat(real).catch(() => null);
  if (!st) return { error: "文件不存在" };
  if (st.isDirectory()) return { error: "目录不支持预览，请展开文件树浏览" };
  return { real, size: st.size };
}

function extOf(p: string): string {
  const base = p.slice(p.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? "" : base.slice(dot + 1).toLowerCase();
}

/**
 * 读工作区文件内容（只读预览）：
 * 按「NUL 嗅探 → 扩展名」分类为 image / markdown / text / binary：
 * - image：base64 返回（前端 <img> data URL 渲染；SVG 走 img 天然隔离脚本）；
 * - markdown：UTF-8 文本（前端复用 VaMarkdown 渲染）；
 * - text：UTF-8 文本（超 FILE_CONTENT_MAX_BYTES 截断并标记 truncated）；
 * - binary：不返回内容（前端提示 + 下载兜底）。
 * 安全链见 resolveWorkspaceFileSafe。不抛出。
 */
export async function readWorkspaceFile(
  rootPath: string,
  relPath: string
): Promise<WorkspaceFileContent> {
  const failed = (reason: string): WorkspaceFileContent => ({
    supported: false,
    reason,
    path: relPath,
    kind: "binary",
    size: 0,
    truncated: false,
  });

  const safe = sanitizeRelPath(relPath);
  const checked = await resolveWorkspaceFileSafe(rootPath, relPath);
  if ("error" in checked) return failed(checked.error);

  const ext = extOf(safe);
  const size = checked.size;
  /** image 的精确 MIME：svg 必须是 image/svg+xml（Chromium 不对 SVG 做嗅探）；
   *  由服务端统一判定，前端 data URL 直接使用（不再重复 ext→MIME 映射） */
  const imageMime = ext === "svg" ? "image/svg+xml" : `image/${ext}`;

  if (IMAGE_EXTS.has(ext)) {
    if (size > FILE_IMAGE_MAX_BYTES) {
      return {
        supported: false,
        reason: "图片超过预览上限（2MB），请下载后查看",
        path: safe,
        kind: "image",
        mime: imageMime,
        size,
        truncated: false,
      };
    }
    const buf = await fs.readFile(checked.real).catch(() => null);
    if (!buf) return failed("文件读取失败");
    return {
      supported: true,
      path: safe,
      kind: "image",
      mime: imageMime,
      size,
      truncated: false,
      content: buf.toString("base64"),
      encoding: "base64",
    };
  }

  // 非图片：读取至预览上限 +1（用于判断截断）
  const handle = await fs.open(checked.real, "r").catch(() => null);
  if (!handle) return failed("文件读取失败");
  try {
    // 注意 read 返回的 r.buffer 是全量分配 buffer（未读部分零填充）——
    // 必须按 bytesRead 截取，否则零填充尾部会被 NUL 嗅探误判为二进制
    const { buffer, bytesRead } = await handle.read(
      Buffer.alloc(FILE_CONTENT_MAX_BYTES + 1),
      0,
      FILE_CONTENT_MAX_BYTES + 1,
      0
    );
    const buf = buffer.subarray(0, bytesRead);
    if (looksBinary(buf)) {
      return {
        supported: false,
        reason: "二进制文件不支持预览，请下载后查看",
        path: safe,
        kind: "binary",
        size,
        truncated: false,
      };
    }
    const truncated = size > FILE_CONTENT_MAX_BYTES;
    const content = (truncated ? buf.subarray(0, FILE_CONTENT_MAX_BYTES) : buf).toString("utf8");
    return {
      supported: true,
      path: safe,
      kind: MARKDOWN_EXTS.has(ext) ? "markdown" : "text",
      size,
      truncated,
      content,
    };
  } finally {
    await handle.close();
  }
}

/**
 * 下载校验（attachment 流式的前置安全段）：同预览安全链 + 下载封顶。
 * 返回 { real, size } 或 { error }。
 */
export async function resolveWorkspaceFileDownload(
  rootPath: string,
  relPath: string
): Promise<{ real: string; size: number } | { error: string }> {
  const checked = await resolveWorkspaceFileSafe(rootPath, relPath);
  if ("error" in checked) return checked;
  if (checked.size > FILE_DOWNLOAD_MAX_BYTES) {
    return { error: "文件超过下载上限（20MB）" };
  }
  return checked;
}
