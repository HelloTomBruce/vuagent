import { TOOL_SEARCH_TOOL_NAME, ToolSearchParamsSchema } from "@vuagent/protocol";
import type { HarnessTool } from "../../core/types.js";
import { defaultServerCopy } from "../../locale/index.js";

export { TOOL_SEARCH_TOOL_NAME };

/**
 * tool_search 工具（延迟加载按需激活通道）：
 * 当启用 tools.deferredLoadingMode（auto / always）时，低频或大量延迟工具（如重型 UI 卡片、MCP 工具）
 * 不在每步直接占用 payload.tools 的 JSON Schema 预算，而是以极简目录出现在系统提示词中；
 * 模型按需调用本工具检索或点名激活后，对应工具的完整 Schema 从下一步起追加注入到模型上下文。
 */
export function createToolSearchTool(): HarnessTool {
  return {
    name: TOOL_SEARCH_TOOL_NAME,
    description: [
      "按名称或关键词搜索并激活「可按需加载工具」目录中的延迟工具（使其完整参数 Schema 在下一步对你可用）。",
      "执行契约：",
      "- 可传 names（精确工具名数组）或 query（关键词模糊匹配名称与描述），或同时传入；",
      "- 激活后在下一步即可直接调用目标工具，无需重复激活；",
      "- 只激活当前任务实际需要的工具，避免无关工具占用上下文窗口。",
    ].join("\n"),
    parameters: ToolSearchParamsSchema,
    riskLevel: "low",
    requiresApproval: false,
    writesWorkspace: false,
    category: "control",
    deferrable: false,
    execute: async (ctx) => {
      const handle = ctx.toolActivationHandle;
      if (!handle) {
        throw new Error(
          `工具激活句柄不可用：${TOOL_SEARCH_TOOL_NAME} 仅在启用延迟加载的 agent 轮次执行期间可用`
        );
      }
      const rawArgs = (ctx.args ?? {}) as {
        query?: unknown;
        names?: unknown;
        limit?: unknown;
      };
      const query = typeof rawArgs.query === "string" ? rawArgs.query.trim() : undefined;
      const names = Array.isArray(rawArgs.names)
        ? rawArgs.names.map((n) => String(n).trim()).filter(Boolean)
        : undefined;
      const limitNum = Number(rawArgs.limit);
      const limit =
        Number.isFinite(limitNum) && limitNum > 0
          ? Math.min(20, Math.max(1, Math.floor(limitNum)))
          : 10;

      if (!query && (!names || names.length === 0)) {
        const available = handle.listDeferred().slice(0, limit);
        return {
          activated: [],
          alreadyActive: [],
          notFound: [],
          available: available.map((t) => ({ name: t.name, description: t.description })),
          hint: (ctx.t ?? defaultServerCopy)("s.toolSearch.activationHint"),
        };
      }

      const result = handle.activate({ query, names, limit });
      return {
        ...result,
        hint:
          result.activated.length > 0
            ? (ctx.t ?? defaultServerCopy)("s.toolSearch.activatedHint")
            : (ctx.t ?? defaultServerCopy)("s.toolSearch.noActivationHint"),
      };
    },
  };
}
