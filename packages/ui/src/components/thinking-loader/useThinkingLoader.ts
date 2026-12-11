import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { ThinkingLoaderProps } from "./types";
import { useVaCopy } from "../../locale";

/** VaThinkingLoader 的状态逻辑：阶段轮播 + 完成态 */
export function useThinkingLoader(props: ThinkingLoaderProps) {
  const { t } = useVaCopy();
  const DEFAULT_PHASES = computed(() => [
    t("thinkingLoader.phaseThinking"),
    t("thinkingLoader.phaseSearching"),
    t("thinkingLoader.phaseOrganizing"),
    t("thinkingLoader.phaseWriting"),
  ]);
  const doneLabel = computed(() => props.doneLabel ?? t("thinkingLoader.doneLabel"));
  const phases = computed(() => (props.phases?.length ? props.phases : DEFAULT_PHASES.value));
  const step = ref(0);
  let timer: number | undefined;

  function stop() {
    if (timer !== undefined) {
      window.clearInterval(timer);
      timer = undefined;
    }
  }
  function start() {
    stop();
    if (typeof window === "undefined") return;
    timer = window.setInterval(() => {
      const last = phases.value.length - 1;
      if (step.value >= last) {
        if (props.loop) step.value = 0;
        else stop();
      } else {
        step.value++;
      }
    }, Math.max(200, props.interval ?? 1600));
  }

  watch(
    () => [props.done, phases.value] as const,
    () => {
      stop();
      if (!props.done) {
        step.value = 0;
        start();
      }
    },
    { immediate: true },
  );
  onBeforeUnmount(stop);

  // reduced-motion / 无 JS 环境（SSR）直接停在第一阶段文案
  const current = computed(() => phases.value[Math.min(step.value, phases.value.length - 1)] ?? "");

  /**
   * 最长阶段文案字符数（含 doneLabel）：模板据此设 label min-width，
   * 文案长短不一的轮播不再引起胶囊宽度抖动（CJK 1 字 ≈ 1em）。
   */
  const maxPhaseChars = computed(() =>
    Math.max(1, ...phases.value.map((p) => p.length), doneLabel.value.length),
  );

  return { current, doneLabel, maxPhaseChars, stop };
}
