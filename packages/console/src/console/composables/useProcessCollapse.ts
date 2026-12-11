/**
 * 统一过程折叠策略（自 AssistantTurn 平移，B2 迁移）：
 * turn 结束后把「思考过程 + 工具调用卡片」收进「已完成 · 耗时 Ns」摘要条
 * （TASK-016 + 统一摘要条修订），点击摘要条随时展开回过程区。
 *
 * 按 turn.id 记忆化共享：VaMessageStream 的 #thought / #component 是两个独立插槽，
 * 各自的插槽内容组件都调用本 composable——同一轮共享同一份折叠状态
 * （摘要条展开/收起同时驱动思考框形态与卡片显隐，与旧 AssistantTurn 单实例行为一致）。
 * 历史恢复：turn 挂载时已是完成态，直接落摘要条（真实耗时未知，不展示该段）。
 */
import { computed, onMounted, ref, watch, type ComputedRef, type Ref } from "vue";
import { defaultConsoleCopy, type VaCopyFn } from "../locale";
import {
  shouldCollapseProcessOnFinish,
  shouldCollapseThoughtOnFinish,
} from "../utils/auto-collapse";
import { useInteractionSettings } from "./useInteractionSettings";
import type { MessageTurn } from "../types";

interface ProcessCollapseState {
  processCollapsed: Ref<boolean>;
  finishDurationSec: Ref<number | null>;
  hasHideableProcess: ComputedRef<boolean>;
  processToolCount: ComputedRef<number>;
}

const stateByTurnId = new Map<string, ProcessCollapseState>();

export function useProcessCollapse(turn: MessageTurn): ProcessCollapseState {
  const memoized = stateByTurnId.get(turn.id);
  if (memoized) return memoized;

  const { settings } = useInteractionSettings();

  const processCollapsed = ref(false);
  /** 完成时刻的总耗时（秒）：完成后一次性计算；历史恢复的 turn 无从得知真实耗时，不展示该段 */
  const finishDurationSec = ref<number | null>(null);

  /** 是否存在可收起的「过程」内容：思考文本或工具调用卡（纯文本回答没有过程，不出摘要条） */
  const hasHideableProcess = computed(
    () => Boolean(turn.thought) || (turn.cards || []).some((c) => c.type === "toolcall")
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

/** 中止成因的可读标签（TASK-054，自 AssistantTurn 平移）；t 由调用方注入（跟随宿主语言），缺省 defaultConsoleCopy（zh-CN 默认目录） */
export function abortReasonLabelOf(reason: string | undefined | null, t: VaCopyFn = defaultConsoleCopy): string {
  switch (reason) {
    case "user":
      return t("console.turnFoot.abortReasonUser");
    case "timeout":
      return t("console.turnFoot.abortReasonTimeout");
    case "preempt":
      return t("console.turnFoot.abortReasonPreempt");
    case "process_restart":
      return t("console.turnFoot.abortReasonRestart");
    case "token_budget":
      return t("console.turnFoot.abortReasonTokenBudget");
    default:
      return "";
  }
}
