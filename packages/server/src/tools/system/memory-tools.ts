import {
  MEMORY_FORGET_TOOL_NAME,
  MEMORY_RECALL_TOOL_NAME,
  MEMORY_SAVE_TOOL_NAME,
  MemoryForgetParamsSchema,
  MemoryRecallParamsSchema,
  MemorySaveParamsSchema,
} from "@vuagent/protocol";
import type { MemoryRepository } from "../../storage/repositories/memory.repository.js";
import { scanSecretHit, redactSecrets } from "../../core/memory-secret-scan.js";
import type { HarnessTool } from "../../core/types.js";

/**
 * memory.* 工具族（工作区记忆，TASK-179）：
 * 仓库与配置经工厂闭包注入（对齐 createSkillTool 先例）；workspace 作用域与溯源
 * （sourceSessionId）从 ToolExecutionContext 逐调用取（ctx.workspace.rootPath / ctx.sessionId）。
 * 可见性由 agent-loop 轮次快照控制（memory.generate=false 隐藏 save/forget、
 * memory.use=false 隐藏 recall）——工具本身常驻注册，执行层 disabledGuard 兜底。
 */
export interface MemoryToolDeps {
  memoryRepo: MemoryRepository;
  /** 读 memory 命名空间生效配置（recallTopK 等）；缺省/异常回落 schema 默认值 */
  loadMemoryConfig?: () => Promise<Record<string, unknown> | null>;
}

/** recall 输出的 detail 单条截断（长内容应进 references/文件，不是记忆） */
const RECALL_DETAIL_CLIP = 600;

export function createMemorySaveTool(deps: MemoryToolDeps): HarnessTool {
  return {
    name: MEMORY_SAVE_TOOL_NAME,
    description: [
      "把本会话学到的、无法从代码推导的事实沉淀为工作区记忆（跨会话经验）。",
      "执行契约：",
      "- 原子化：一条记忆只说一件事；修正旧说法时提供 supersedeId 演进，不要重复保存同义内容；",
      "- 保存前自查：团队规范（每个人都该遵守）→ 建议用户写 AGENTS.md，不保存；" +
        "能从代码/构建产物直接推导的事实（依赖版本、目录结构、命令清单）→ 不保存；" +
        "密钥/凭据 → 永不保存（写入口会拒绝），名称可写、值走 secretStore；",
      "- 适合保存：环境坑、未拍板的决策过程、观察到的偏好、项目瞬态状态、溯源线索。",
    ].join("\n"),
    parameters: MemorySaveParamsSchema,
    riskLevel: "low",
    requiresApproval: false,
    writesWorkspace: false,
    category: "control",
    deferrable: false,
    execute: async (ctx) => {
      const args = ctx.args as {
        title: string;
        detail?: string;
        category: string;
        supersedeId?: string;
      };
      const hit = scanSecretHit(args.title, args.detail);
      if (hit) {
        throw new Error(
          `拒绝保存：疑似${hit.label}（${hit.maskedSample}）。记忆不存凭据——值走 secretStore，需要记的是「哪里要配凭据」这类事实本身`
        );
      }
      const saved = await deps.memoryRepo.save({
        workspaceRoot: ctx.workspace.rootPath,
        title: args.title,
        detail: args.detail,
        category: args.category,
        supersedeId: args.supersedeId,
        sourceSessionId: ctx.sessionId,
      });
      return {
        saved: true,
        id: saved.id,
        title: saved.title,
        category: saved.category,
        note: args.supersedeId
          ? `已建立演进链：被取代的记忆（${args.supersedeId}）退出后续召回`
          : "已保存；本会话的注入摘要为会话期快照，新条目自下个会话起进入注入",
      };
    },
  };
}

export function createMemoryRecallTool(deps: MemoryToolDeps): HarnessTool {
  return {
    name: MEMORY_RECALL_TOOL_NAME,
    description: [
      "按关键词检索本工作区沉淀的跨会话记忆全文（系统提示摘要块只含标题索引，细节在这里）。",
      "返回 id/分类/标题/详情；命中即刷新保鲜期。检索不到时返回空列表——说明该经验从未被沉淀过。",
    ].join("\n"),
    parameters: MemoryRecallParamsSchema,
    riskLevel: "low",
    requiresApproval: false,
    writesWorkspace: false,
    category: "control",
    deferrable: false,
    execute: async (ctx) => {
      const args = ctx.args as { query: string; category?: string };
      let topK = 5;
      try {
        const cfg = (await deps.loadMemoryConfig?.()) ?? null;
        const n = Number(cfg?.recallTopK);
        if (Number.isFinite(n) && n >= 1) topK = Math.round(n);
      } catch {
        // fail-open：配置读取失败回退默认值
      }
      const hits = await deps.memoryRepo.search(ctx.workspace.rootPath, args.query, {
        category: args.category,
        topK,
      });
      return {
        query: args.query,
        count: hits.length,
        memories: hits.map((m) => ({
          id: m.id,
          category: m.category,
          title: m.title,
          detail: m.detail ? redactSecrets(m.detail).slice(0, RECALL_DETAIL_CLIP) : "",
          savedAt: m.createdAt,
        })),
      };
    },
  };
}

export function createMemoryForgetTool(deps: MemoryToolDeps): HarnessTool {
  return {
    name: MEMORY_FORGET_TOOL_NAME,
    description: [
      "遗忘一条工作区记忆（软删：用户可在记忆面板撤销恢复）。",
      "适用：事实已过时/被证伪/被更高权威取代。过时的记忆比没有更糟——发现记忆与代码现实冲突时优先遗忘并重新沉淀正确版本。",
    ].join("\n"),
    parameters: MemoryForgetParamsSchema,
    riskLevel: "low",
    requiresApproval: false,
    writesWorkspace: false,
    category: "control",
    deferrable: false,
    execute: async (ctx) => {
      const args = ctx.args as { id: string };
      const forgotten = await deps.memoryRepo.forget(args.id);
      return {
        forgotten: true,
        id: forgotten.id,
        title: forgotten.title,
        note: "已软删（面板可恢复）；本会话注入摘要为会话期快照，移除自下个会话生效",
      };
    },
  };
}

/** 三件套一次注册（server.ts 惯例：逐个 registerBuiltIn）；宿主未接入 memoryRepo 时返回空（不注册） */
export function createMemoryTools(deps?: MemoryToolDeps): HarnessTool[] {
  if (!deps?.memoryRepo) return [];
  return [
    createMemorySaveTool(deps),
    createMemoryRecallTool(deps),
    createMemoryForgetTool(deps),
  ];
}

export { MEMORY_SAVE_TOOL_NAME, MEMORY_RECALL_TOOL_NAME, MEMORY_FORGET_TOOL_NAME };
