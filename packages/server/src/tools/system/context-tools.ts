import {
  ContextArchiveParamsSchema,
  ContextRecallParamsSchema,
  ContextStatusParamsSchema,
} from "@vuagent/protocol";
import type { HarnessTool } from "../../core/types.js";
import type { ContextHandle } from "../../core/context-handle.js";

/**
 * context.* 工具族（模型自管上下文，TASK-104/105）：
 * 句柄从 ToolExecutionContext.contextHandle 逐调用穿线（agent-loop 每轮经
 * ToolStepExecutorDeps 透传）——并发轮次下天然按调用隔离，无共享单槽串扰。
 * ctx.contextHandle 缺失（轮外/宿主未注入）时 fail-closed 报错。
 */
function requireHandle(ctx: { contextHandle?: ContextHandle }, toolName: string): ContextHandle {
  const handle = ctx.contextHandle;
  if (!handle) {
    throw new Error(`上下文句柄不可用：${toolName} 仅在 agent 轮次执行期间可用`);
  }
  return handle;
}

/**
 * context_status 工具（模型自管上下文 · 观察通道，TASK-104）：
 *
 * 返回当前上下文占用读数（总量/分段/剩余预算）、轮次块列表与归档库存——它是
 * NOOA 三件套（读数 + 时机指令 + 压力警告）中的「读数」，同时也是行为校准器：
 * 论文实证去掉时机校准后模型会过早压缩（84%→29%）并在长上下文丢分。
 */
export function createContextStatusTool(): HarnessTool {
  return {
    name: "context_status",
    description: [
      "查看当前上下文占用与结构（模型自管上下文的观察入口）。",
      "返回：requestTokens（模型实际收到的请求占用）与 totalTokens（含早被自动滑窗裁掉的完整历史）、",
      "轮次块列表（每块的编号/体量/内容预览，供 context_archive 选段）与归档库存。",
      "分段（系统提示/对话历史/工具结果）、剩余预算（remainingTokens，按 requestTokens 计）、",
      "使用准则：剩余预算充裕时无需归档；占用接近预算（remainingTokens 低于约 15%）",
      "且早期历史对当前任务已无直接依赖时，再考虑用 context_archive 折叠。",
    ].join("\n"),
    parameters: ContextStatusParamsSchema,
    riskLevel: "low",
    requiresApproval: false,
    writesWorkspace: false,
    category: "control",
    deferrable: false,
    execute: async (ctx) => {
      const handle = requireHandle(ctx, "context_status");
      return {
        estimate: handle.estimate(),
        blocks: handle.listBlocks(),
        archives: handle.listArchives(),
      };
    },
  };
}

/**
 * context_archive 工具（模型自管上下文 · 折叠通道，TASK-105）：
 * 模型选轮次块区间 + 自写摘要 + 标签 → 服务端 V1–V7 硬校验 → 写库 → 原地投影为 stub。
 * 摘要由模型生成（区别于 manualCompact 的规则拼接要点行）——这是 NVIDIA NOOA 论文
 * 「让模型管理自己的上下文」的核心收益来源。
 */
export function createContextArchiveTool(): HarnessTool {
  return {
    name: "context_archive",
    description: [
      "把早期轮次折叠为你亲自撰写的摘要（模型自管上下文的折叠通道）。",
      "执行契约：",
      "- startBlock 必须是第一个可归档块（从最老未归档块开始连续扩展），endBlock 为结束块（含）；",
      "- 末尾最近几块受保护不可归档；摘要必须保留任务目标、关键决策、重要数据与未完成事项；",
      "- 归档不等于丢失：原文永久保留，随时可用 context_recall 按标签/关键词找回；",
      "- 校验失败会返回具体原因与修正指引——请按指引调整参数后重试，不要放弃归档。",
    ].join("\n"),
    parameters: ContextArchiveParamsSchema,
    riskLevel: "low",
    requiresApproval: false,
    writesWorkspace: false,
    category: "control",
    deferrable: false,
    execute: async (ctx) => {
      const handle = requireHandle(ctx, "context_archive");
      const args = ctx.args as {
        startBlock: number;
        endBlock: number;
        summary: string;
        tags: string[];
      };
      return handle.archiveRange({
        startBlock: Number(args.startBlock),
        endBlock: Number(args.endBlock),
        summary: String(args.summary ?? ""),
        tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
      });
    },
  };
}

/**
 * context_recall 工具（模型自管上下文 · 找回通道，TASK-105）：
 * 按 tag 精确 / keyword 模糊检索归档；full=true 分页取回原文。
 * 可逆性是模型敢归档的安全底线（「归档不等于丢失」）。
 */
export function createContextRecallTool(): HarnessTool {
  return {
    name: "context_recall",
    description: [
      "取回归档的历史原文（模型自管上下文的找回通道）。",
      "执行契约：",
      "- 不带参数返回全部归档元数据；tag 精确匹配 / keyword 在摘要与原文中模糊匹配；",
      "- full=true 返回匹配归档的原文消息（offset/limit 分页，单页上限 200 条）；",
      "- 归档确认无用后无需删除——归档不占当前上下文预算。",
    ].join("\n"),
    parameters: ContextRecallParamsSchema,
    riskLevel: "low",
    requiresApproval: false,
    writesWorkspace: false,
    category: "control",
    deferrable: false,
    execute: async (ctx) => {
      const handle = requireHandle(ctx, "context_recall");
      const args = (ctx.args ?? {}) as {
        tag?: string;
        keyword?: string;
        full?: boolean;
        offset?: number;
        limit?: number;
      };
      return handle.recallArchive({
        tag: args.tag ? String(args.tag) : undefined,
        keyword: args.keyword ? String(args.keyword) : undefined,
        full: args.full === true,
        offset: typeof args.offset === "number" ? args.offset : undefined,
        limit: typeof args.limit === "number" ? args.limit : undefined,
      });
    },
  };
}
