import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

/**
 * 声明式知识源（TASK-096，对齐 OpenCode references）：
 * 宿主声明「命名目录 + 使用引导（description）」，description 进系统提示词引导
 * 模型「何时该检索这个源」；检索本身复用已有 glob/grep/fs_read 工具——
 * 零新工具、零向量基础设施。
 *
 * 边界声明（设计文档 §2.6）：path 指向工作区外时不额外授权——声明只负责
 * 「让模型知道这个源存在」，能否读到由现有工具的权限闸门决定（工作区内工具
 * 直接可达；工作区外可经 bash_run 绝对路径读取，仍受 bash 沙箱与环境策略约束）。
 *
 * 容错口径（对齐 config-resolver 读路径）：声明 JSON 损坏、条目非法、目录不存在
 * 一律降级跳过，绝不阻断主链路。
 */

/** 声明条目上限（防配置误填撑爆提示词） */
export const MAX_REFERENCES = 32;

/** 提示词注入的单条 description 截断上限 */
export const REFERENCE_DESCRIPTION_MAX = 300;

/** alias 规则（对齐 OpenCode）：禁空格 / 斜杠 / 反引号 / 逗号；字母数字开头 */
const ALIAS_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface ReferenceDeclaration {
  alias: string;
  /** 本地目录：相对工作区根 / 绝对路径 / ~ 展开 */
  path?: string;
  /** 远程 Git 仓库（P0 仅预留字段，不做拉取） */
  repository?: string;
  /** 何时使用该知识源——进系统提示词引导 */
  description?: string;
  /** 交互选择器隐藏（P0 无选择器，仅透传保留语义） */
  hidden?: boolean;
}

export interface ResolvedReference {
  alias: string;
  /** 解析后的绝对路径（存在性已验证） */
  path: string;
  description?: string;
}

/**
 * 解析声明 JSON（text 字段存储形态）。
 * 损坏 JSON / 非数组 / 非法条目全部容错跳过，永不抛异常。
 */
export function parseReferenceDeclarations(raw: string): ReferenceDeclaration[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: ReferenceDeclaration[] = [];
  for (const item of parsed.slice(0, MAX_REFERENCES)) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    const alias = typeof rec.alias === "string" ? rec.alias.trim() : "";
    if (!alias || !ALIAS_PATTERN.test(alias)) continue;
    const decl: ReferenceDeclaration = { alias };
    if (typeof rec.path === "string" && rec.path.trim()) decl.path = rec.path.trim();
    if (typeof rec.repository === "string" && rec.repository.trim()) {
      decl.repository = rec.repository.trim();
    }
    if (typeof rec.description === "string" && rec.description.trim()) {
      const d = rec.description.trim();
      decl.description = d.length > REFERENCE_DESCRIPTION_MAX ? d.slice(0, REFERENCE_DESCRIPTION_MAX) : d;
    }
    if (typeof rec.hidden === "boolean") decl.hidden = rec.hidden;
    // P0 要求 path 或 repository 至少有一个可检索入口；都缺的条目无意义，跳过
    if (!decl.path && !decl.repository) continue;
    out.push(decl);
  }
  return out;
}

/** ~ 与 ~user 形态展开到 home 目录 */
function expandTilde(p: string): string {
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return p;
}

/**
 * 解析声明 → 已验证存在的本地知识源列表。
 * - 相对路径按 workspaceRoot 解析；~ 展开；绝对路径原样；
 * - 目录不存在/不可达 → 降级跳过（不阻断、不抛异常）；
 * - 同名 alias 先到先得（P0 无冲突仲裁，声明顺序即优先级）；
 * - repository-only 条目 P0 不解析（远程拉取属后续任务），跳过。
 */
export async function resolveReferences(
  decls: ReferenceDeclaration[],
  workspaceRoot: string
): Promise<ResolvedReference[]> {
  const byAlias = new Map<string, ResolvedReference>();
  for (const decl of decls) {
    if (byAlias.has(decl.alias)) continue;
    if (!decl.path) continue; // repository-only：P0 不解析
    const expanded = expandTilde(decl.path);
    const abs = path.isAbsolute(expanded) ? expanded : path.join(workspaceRoot, expanded);
    try {
      const stat = await fs.stat(abs);
      if (!stat.isDirectory()) continue; // 只接受目录（文件知识源直接 fs_read）
    } catch {
      continue; // 缺失/不可达：降级跳过
    }
    byAlias.set(decl.alias, {
      alias: decl.alias,
      path: abs,
      description: decl.description,
    });
  }
  return Array.from(byAlias.values());
}

/** 目录非递归清单（一层直接子项；对齐 OpenCode「挂载时只给根目录非递归列表」） */
export async function listRootEntries(
  dir: string
): Promise<Array<{ name: string; type: "file" | "dir" }>> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.map((e) => ({
    name: e.name,
    type: e.isDirectory() ? ("dir" as const) : ("file" as const),
  }));
}
