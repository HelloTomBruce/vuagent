import { TOOL_SEARCH_TOOL_NAME, VuagentContextToolNames, VuagentMemoryToolNames } from "@vuagent/protocol";
import { FINISH_TASK_TOOL_NAME } from "./finish-task.js";
import { compareToolNames } from "./tool-registry.js";
import type { HarnessTool } from "./types.js";

/**
 * 工具曝光度解析（上下文审视面 TASK-116 抽出的共享事实源）。
 *
 * 背景：`agent-loop` 每步要回答「这一步到底把哪些工具的 schema 发给模型」，
 * 上下文审视面要把同一件事展示给用户。两边各写一遍必然漂移（审视面报 18 个工具，
 * 实际只发了 6 个），所以把**与请求无关**的部分收敛到本模块：
 *
 * - `computeBaseHiddenTools`：引擎条件隐藏（finish_task 关闭 / context.* 非可见模式 / 只读下写工具）；
 * - `resolveToolExposure`：延迟加载决策（tool_search 是否下发、哪些只进目录不发 schema）。
 *
 * 留在 `agent-loop` 的是**请求级**部分（`disabledTools` / `allowedTools` 的一次性收紧）——
 * 那是一次请求的参数，审视面无从知晓，故不从请求侧推导。
 */

/** 引擎条件隐藏集：与请求参数无关，只由本轮模式决定 */
export interface BaseHiddenToolsInput {
  tools: readonly HarnessTool[];
  /** 显式终态协议：off 时 finish_task 对模型不可见 */
  finishTaskMode: "off" | "enforced";
  /** 上下文自管模式：harness 下 context.* 对模型不可见 */
  contextManagementMode: "harness" | "hybrid" | "model";
  /** 本轮是否只读（请求级 read-only 或工作区 read-only）：写工具对模型隐藏 */
  isReadOnlyTurn: boolean;
}

export function computeBaseHiddenTools(input: BaseHiddenToolsInput): Set<string> {
  const hidden = new Set<string>();
  if (input.finishTaskMode === "off") hidden.add(FINISH_TASK_TOOL_NAME);
  if (input.contextManagementMode === "harness") {
    for (const name of VuagentContextToolNames) hidden.add(name);
  }
  if (input.isReadOnlyTurn) {
    for (const t of input.tools) {
      if (t.writesWorkspace === true) hidden.add(t.name);
    }
  }
  return hidden;
}

export interface ToolExposureInput {
  tools: readonly HarnessTool[];
  /** 全局禁用 ∪ 本轮请求级禁用 */
  disabledNames: ReadonlySet<string>;
  /** computeBaseHiddenTools 的结果 */
  baseHidden: ReadonlySet<string>;
  /** tool_search 是否已注册且未被禁用（决定延迟加载是否可用） */
  hasToolSearch: boolean;
  deferredLoadingMode: "off" | "auto" | "always";
  deferredToolThreshold: number;
}

export interface ToolExposure {
  /** 可见候选：含延迟工具（目录可见即计入 UI 交互级别判定） */
  visible: HarnessTool[];
  /** 延迟候选（按名称字典序，保证前缀稳定） */
  deferrable: HarnessTool[];
  /** 是否启用延迟加载（未启用时 tool_search 本身也不下发） */
  shouldDefer: boolean;
  /** 真正下发 schema 的工具（延迟且未激活的只有目录，无 schema） */
  sent: HarnessTool[];
  /** 最终隐藏集（含「未启用延迟时隐藏 tool_search」这一条） */
  baseHidden: Set<string>;
}

/** 曝光度解析：可见候选 → 延迟候选 → 实际下发 schema 的集合 */
export function resolveToolExposure(input: ToolExposureInput): ToolExposure {
  const baseHidden = new Set(input.baseHidden);
  const visible = input.tools.filter(
    (t) =>
      t.name !== TOOL_SEARCH_TOOL_NAME &&
      !input.disabledNames.has(t.name) &&
      !baseHidden.has(t.name)
  );
  const deferrable = visible
    .filter((t) => t.deferrable === true)
    .sort((a, b) => compareToolNames(a.name, b.name));
  const shouldDefer =
    input.hasToolSearch &&
    deferrable.length > 0 &&
    (input.deferredLoadingMode === "always" ||
      (input.deferredLoadingMode === "auto" && visible.length > input.deferredToolThreshold));
  // 未启用延迟加载时 tool_search 自己也不该出现在模型面前（否则是个点了会报错的空工具）
  if (!shouldDefer) baseHidden.add(TOOL_SEARCH_TOOL_NAME);
  const sent = visible.filter((t) => !(shouldDefer && t.deferrable === true));
  return { visible, deferrable, shouldDefer, sent, baseHidden };
}

/* ==========================================================================
   工作区记忆三件的启停归属（TASK-180 评审拍板：分组 + 单一真理源）
   ========================================================================== */

/**
 * memory_save / memory_recall / memory_forget 的启停唯一来源是 config memory
 * 命名空间（generate=写入对、use=检索注入，agent-loop 轮次门控）——
 * tool_configs 的 per-tool 记录对其不生效（工具页不提供这三件的独立开关）。
 * 剔除口径在 agent-loop 快照 / context-material 审视面 / tool-step-executor
 * 执行期守卫三处消费，名单来自 protocol（VuagentMemoryToolNames）勿手抄。
 */
export const MEMORY_MANAGED_TOOL_NAMES: ReadonlySet<string> = new Set(VuagentMemoryToolNames);

/** 从工具页 per-tool 禁用名单中剔除 memory 三件（防御旧残留数据静默压住工具） */
export function withoutMemoryManagedTools(names: ReadonlySet<string>): Set<string> {
  const out = new Set(names);
  for (const name of MEMORY_MANAGED_TOOL_NAMES) out.delete(name);
  return out;
}
