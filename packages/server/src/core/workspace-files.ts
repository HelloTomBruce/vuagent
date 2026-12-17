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
