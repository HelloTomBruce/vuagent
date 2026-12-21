// @vitest-environment happy-dom
// P2 随迁测试：useProcessCollapse 过程折叠策略（自 console 平移，settings 注入化）
import { describe, it, expect, vi } from "vitest";
import { defineComponent, h, reactive, ref, nextTick } from "vue";
import { mount } from "@vue/test-utils";
import {
  useProcessCollapse,
  abortReasonLabelOf,
  DEFAULT_WB_INTERACTION_SETTINGS,
} from "../src/useProcessCollapse";
import type { InteractionSettings, TurnView } from "@vuagent/stream-domain";

function makeTurn(over: Partial<TurnView> = {}): TurnView {
  return {
    id: `turn-${Math.random().toString(36).slice(2)}`,
    role: "assistant",
    content: "",
    timestamp: Date.now(),
    ...over,
  };
}

/** 探针组件：composable 的 watch/onMounted 需在组件 setup 上下文内生效 */
function mountProbe(turn: TurnView, settings?: InteractionSettings) {
  const settingsRef = ref<InteractionSettings>(settings ?? DEFAULT_WB_INTERACTION_SETTINGS);
  let state: ReturnType<typeof useProcessCollapse> | null = null;
  const Probe = defineComponent({
    setup() {
      state = useProcessCollapse(turn, { settings: settingsRef });
      return () => h("div");
    },
  });
  const wrapper = mount(Probe);
  return { wrapper, state: state!, settingsRef };
}

describe("useProcessCollapse（P2 workbench-ui 随迁）", () => {
  it("流式完成（isStreaming true→false）后自动落摘要条，并计算完成耗时", async () => {
    const turn = reactive(makeTurn({ thought: "思考内容", isStreaming: true }));
    const { state, wrapper } = mountProbe(turn);
    expect(state.processCollapsed.value).toBe(false);

    turn.isStreaming = false;
    await nextTick();
    await nextTick();

    expect(state.processCollapsed.value).toBe(true);
    expect(state.finishDurationSec.value).not.toBeNull();
    expect(state.hasHideableProcess.value).toBe(true);
    wrapper.unmount();
  });

  it("settings 注入关闭折叠开关时，完成后不收起（宿主偏好跟随）", async () => {
    const turn = reactive(makeTurn({ thought: "思考内容", isStreaming: true }));
    const { state, wrapper } = mountProbe(turn, {
      ...DEFAULT_WB_INTERACTION_SETTINGS,
      autoCollapseThought: false,
      autoCollapseToolCards: false,
    });
    turn.isStreaming = false;
    await nextTick();
    await nextTick();

    expect(state.processCollapsed.value).toBe(false);
    wrapper.unmount();
  });

  it("纯文本回答（无思考、无工具卡）不产摘要条状态", async () => {
    const turn = reactive(makeTurn({ content: "直接回答", isStreaming: true }));
    const { state, wrapper } = mountProbe(turn);
    expect(state.hasHideableProcess.value).toBe(false);

    turn.isStreaming = false;
    await nextTick();
    await nextTick();
    expect(state.processCollapsed.value).toBe(false);
    wrapper.unmount();
  });

  it("按 turn.id 记忆化共享：两个调用方拿到同一份折叠状态", () => {
    const turn = reactive(makeTurn());
    const a = useProcessCollapse(turn);
    const b = useProcessCollapse(turn);
    expect(a).toBe(b);
  });

  it("历史恢复：挂载时已是完成态且有过程内容，直接落摘要条", async () => {
    const turn = reactive(makeTurn({ isStreaming: false, cards: [{ id: "tc-1", type: "toolcall", data: {} }] }));
    const { state, wrapper } = mountProbe(turn);
    await nextTick();
    expect(state.processCollapsed.value).toBe(true);
    // 历史恢复真实耗时未知：不展示耗时段
    expect(state.finishDurationSec.value).toBeNull();
    wrapper.unmount();
  });

  // ---- 渲染边界补测（验证期）----

  it("边界：isStreaming 抖动（true→false→true→false）不双叠——每次完成都触发，耗时刷新", async () => {
    const turn = reactive(makeTurn({ thought: "思考", isStreaming: true }));
    const { state, wrapper } = mountProbe(turn);

    turn.isStreaming = false; // 第一轮完成
    await nextTick();
    await nextTick();
    const firstDuration = state.finishDurationSec.value;
    expect(state.processCollapsed.value).toBe(true);

    turn.isStreaming = true; // 续跑（用户追问）
    await nextTick();
    turn.isStreaming = false; // 第二轮完成
    await nextTick();
    await nextTick();

    // watch 触发即收敛：状态仍为折叠（布尔不叠加），耗时刷新为第二轮值（可能相等——同 ms 内）
    expect(state.processCollapsed.value).toBe(true);
    expect(state.finishDurationSec.value).not.toBeNull();
    expect(typeof firstDuration).toBe("number");
    wrapper.unmount();
  });

  it("边界：分段思考块（cards 含 thought 块、无 toolcall）也计入可收起过程", async () => {
    const turn = reactive(
      makeTurn({
        isStreaming: true,
        blocks: [{ id: "b1", kind: "thought" } as never],
      } as Partial<TurnView>)
    );
    const { state, wrapper } = mountProbe(turn);
    expect(state.hasHideableProcess.value).toBe(true); // 评审 Optional 回归口径：分段思考计入
    turn.isStreaming = false;
    await nextTick();
    await nextTick();
    expect(state.processCollapsed.value).toBe(true);
    wrapper.unmount();
  });

  it("边界：settings 响应式中途翻转——流式期间关掉过程折叠，完成后过程不折、思考照折", async () => {
    const turn = reactive(makeTurn({ thought: "思考", isStreaming: true }));
    const { state, settingsRef, wrapper } = mountProbe(turn, {
      ...DEFAULT_WB_INTERACTION_SETTINGS,
    });
    // 流式进行中宿主翻转设置（用户改偏好）
    settingsRef.value = { ...settingsRef.value, autoCollapseToolCards: false };
    turn.isStreaming = false;
    await nextTick();
    await nextTick();

    // 过程折叠跟随新设置（不折），思考折叠开关独立生效
    expect(state.processCollapsed.value).toBe(false);
    expect(turn.thoughtExpanded).toBe(false);
    wrapper.unmount();
  });
});

describe("abortReasonLabelOf（P2 随迁）", () => {
  it("缺省 wb 内置 zh 目录：各成因映射中文标签，未知成因返回空串", () => {
    expect(abortReasonLabelOf("user")).toBe("手动停止");
    expect(abortReasonLabelOf("timeout")).toBe("看门狗超时");
    expect(abortReasonLabelOf("preempt")).toBe("被新请求顶替");
    expect(abortReasonLabelOf("process_restart")).toBe("服务重启中断");
    expect(abortReasonLabelOf("token_budget")).toBe("token 预算熔断");
    expect(abortReasonLabelOf(undefined)).toBe("");
    expect(abortReasonLabelOf(null)).toBe("");
  });

  it("t 注入：跟随宿主目录取词", () => {
    const t = vi.fn((key: string) => `EN:${key}`);
    expect(abortReasonLabelOf("user", t)).toBe("EN:wb.turnFoot.abortReasonUser");
    expect(t).toHaveBeenCalledWith("wb.turnFoot.abortReasonUser");
  });
});
