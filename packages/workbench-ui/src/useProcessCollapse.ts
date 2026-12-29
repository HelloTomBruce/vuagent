/**
 * 统一过程折叠策略（自 console 平移，P2 workbench-ui）：
 * turn 结束后把「思考过程 + 工具调用卡片」收进「已完成 · 耗时 Ns」摘要条
 * （TASK-016 + 统一摘要条修订），点击摘要条随时展开回过程区。
 *
 * 按 turn.id 记忆化共享：VaMessageStream 的 #thought / #component 是两个独立插槽，
 * 各自的插槽内容组件都调用本 composable——同一轮共享同一份折叠状态
 * （摘要条展开/收起同时驱动思考框形态与卡片显隐）。
 * 历史恢复：turn 挂载时已是完成态，直接落摘要条（真实耗时未知，不展示该段）。
 *
 * P2 注入化改造：useInteractionSettings（console 产品态）不再直接依赖——
 * 折叠开关经 options.settings 注入（console 装配传其设置 store 的 settings ref）；
 * 缺省安全默认（两开关均 true，与 console 默认值一致）。
 */
import { computed, onMounted, ref, watch, type ComputedRef, type Ref } from "vue";
import { wbDefaultCopy } from "./locale";
import type { VaCopyFn } from "@vuagent/ui";
import {
  shouldCollapseProcessOnFinish,
  shouldCollapseThoughtOnFinish,
} from "@vuagent/stream-domain";
import type { InteractionSettings, TurnView } from "@vuagent/stream-domain";

/** 折叠判定消费的设置（缺省与 console defaultInteractionSettings 一致） */
export const DEFAULT_WB_INTERACTION_SETTINGS: InteractionSettings = {
  autoCollapseThought: true,
  autoCollapseToolCards: true,
  showApprovals: true,
  showEnvoys: true,
  showFileTree: true,
  showUsage: true,
  showGit: true,
  showTerminal: true,
  desktopNotifications: false,
};

interface ProcessCollapseState {
  processCollapsed: Ref<boolean>;
  finishDurationSec: Ref<number | null>;
  hasHideableProcess: ComputedRef<boolean>;
  processToolCount: ComputedRef<number>;
}

export interface ProcessCollapseOptions {
  /** 交互偏好设置（响应式）：console 装配传 useInteractionSettings().settings；缺省安全默认 */
  settings?: Ref<InteractionSettings>;
}

const stateByTurnId = new Map<string, ProcessCollapseState>();

/**
 * 只读访问某轮的过程折叠态（供轮外组件查询，如 console 消息视图把
 * 折叠口径传给 VaMessageStream 的 hideInlineThoughtBlocks——内联思考段
 * 须与工具卡同一折叠语义）。未创建过状态的轮返回 false（未折叠）。
 * 【前置条件】仅在「该轮的 #thought/#component 插槽组件已挂载」之后调用才具备
 * 响应性（状态由 useProcessCollapse 首次调用创建；console 渲染顺序保证插槽先于
 * 消息流内联分支）。轮外独立使用请先确保 useProcessCollapse 已被调用过。
 */
export function isProcessCollapsed(turn: TurnView): boolean {
  return stateByTurnId.get(turn.id)?.processCollapsed.value ?? false;
}

export function useProcessCollapse(
  turn: TurnView,
  options: ProcessCollapseOptions = {}
): ProcessCollapseState {
  const memoized = stateByTurnId.get(turn.id);
  if (memoized) return memoized;

  const settings = computed(
    () => options.settings?.value ?? DEFAULT_WB_INTERACTION_SETTINGS
  );

  const processCollapsed = ref(false);
  /** 完成时刻的总耗时（秒）：完成后一次性计算；历史恢复的 turn 无从得知真实耗时，不展示该段 */
  const finishDurationSec = ref<number | null>(null);

  /** 是否存在可收起的「过程」内容：思考文本（顶部或分段内联）、工具调用卡
   *  （纯文本回答没有过程，不出摘要条）。分段思考（thought 块）也计入，
   *  否则「工具卡+分段思考」的轮次永远不落摘要条（评审 Optional 回归）。 */
  const hasHideableProcess = computed(
    () =>
      Boolean(turn.thought) ||
      (turn.blocks ?? []).some((b) => b.kind === "thought") ||
      (turn.cards || []).some((c) => c.type === "toolcall")
  );

  /** 摘要条上的工具调用次数 */
  const processToolCount = computed(
    () => (turn.cards || []).filter((c) => c.type === "toolcall").length
  );

  /**
   * 完成后自动折叠：仅在 isStreaming 由 true→false 的跳变时刻触发。
   * 流式进行中不触发（用户手动展开/收起不被覆盖）。
   */
  watch(
    () => turn.isStreaming,
    (streaming, prev) => {
      if (prev !== true || streaming !== false) return;
      if (shouldCollapseThoughtOnFinish(settings.value)) {
        turn.thoughtExpanded = false;
      }
      if (shouldCollapseProcessOnFinish(settings.value) && hasHideableProcess.value) {
        finishDurationSec.value = Math.round((Date.now() - turn.timestamp) / 100) / 10;
        processCollapsed.value = true;
      }
    }
  );

  // 历史会话恢复：turn 挂载时已是完成态，直接落摘要条
  onMounted(() => {
    if (!turn.isStreaming && hasHideableProcess.value && shouldCollapseProcessOnFinish(settings.value)) {
      processCollapsed.value = true;
    }
  });

  const state: ProcessCollapseState = {
    processCollapsed,
    finishDurationSec,
    hasHideableProcess,
    processToolCount,
  };
  stateByTurnId.set(turn.id, state);
  return state;
}

/** 中止成因的可读标签（TASK-054）；t 由调用方注入（跟随宿主语言），缺省 wb 内置 zh 目录 */
export function abortReasonLabelOf(reason: string | undefined | null, t: VaCopyFn = wbDefaultCopy): string {
  switch (reason) {
    case "user":
      return t("wb.turnFoot.abortReasonUser");
    case "timeout":
      return t("wb.turnFoot.abortReasonTimeout");
    case "preempt":
      return t("wb.turnFoot.abortReasonPreempt");
    case "process_restart":
      return t("wb.turnFoot.abortReasonRestart");
    case "token_budget":
      return t("wb.turnFoot.abortReasonTokenBudget");
    default:
      return "";
  }
}
