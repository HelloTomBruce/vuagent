/**
 * view-only 探针卡（验证纯展示组件的注册使用，local-first-interactions.md §6）：
 * 四种交互类型的 L0 + local:"view-only" 样板——交互只改本地视图态，
 * 刻意不 emit、不回传（零信封、零网络、零 token）。
 *
 * props 形态：flat args 直映（title/unitPrice/...）；同时兜底 `args` 嵌套形态
 * （registerAgentComponent 无 adapter 的渲染路径会把 args 作为 prop 透传）——
 * argsOf() 统一两种形态，注册方无论用哪种注册轨道组件都能工作。
 *
 * 服务端契约（schema）在 @vuagent/server defaultSceneComponents（发布包不引用
 * private 包的依赖红线，契约与视觉按场景卡机制分离）。
 */
import { computed, defineComponent, h, ref, type Component } from "vue";
import { VaSegmentedControl } from "@vuagent/ui";
import { useWbCopy } from "./locale";

/** props 形态归一：{ args: {...} } 嵌套优先（registerAgentComponent 无 adapter 渲染路径），flat 直映兜底（card registry passthrough 形态） */
function argsOf(props: Record<string, unknown>): Record<string, unknown> {
  const nested = (props as { args?: Record<string, unknown> }).args;
  return (nested && typeof nested === "object" ? nested : props) as Record<string, unknown>;
}

/** 探针卡公共 props 面（renderer 注入的 toolCallId 等可选透传，不消费） */
const probeProps = {
  toolCallId: { type: String, required: false, default: "" },
  componentName: { type: String, required: false, default: "" },
  status: { type: String, required: false, default: "done" },
  args: { type: Object, required: false, default: undefined },
  // flat args（registerCardComponent passthrough / propAdapter 直映形态）
  title: { type: String, required: false, default: "" },
};

/** 共同外框样式 */
const FRAME = "display:grid;gap:8px;padding:4px 0;font-size:12.5px;";

// ==========================================
// 探针① 滑块：本地即时估算费用
// ==========================================
export const PreviewSliderCard = defineComponent({
  name: "PreviewSliderCard",
  props: { ...probeProps, unitPrice: { type: Number, default: 0 }, maxReplicas: { type: Number, default: 12 }, defaultReplicas: { type: Number, default: 2 }, currency: { type: String, default: "¥" } },
  setup(props) {
    const { t } = useWbCopy();
    const a = computed(() => argsOf(props as unknown as Record<string, unknown>));
    // lazy 初值：渐进流式期间 args 未到齐时不锁死缺省值，首次交互或 args 到齐后再落定
    const replicas = ref<number | null>(null);
    const effectiveReplicas = computed(() => replicas.value ?? Math.max(1, Number(a.value.defaultReplicas ?? props.defaultReplicas ?? 2)));
    const unitPrice = computed(() => Number(a.value.unitPrice ?? props.unitPrice ?? 0));
    const maxReplicas = computed(() => Number(a.value.maxReplicas ?? props.maxReplicas ?? 12));
    const currency = computed(() => String(a.value.currency ?? props.currency ?? "¥"));
    const cost = computed(() => effectiveReplicas.value * unitPrice.value);
    return () =>
      h("div", { style: FRAME }, [
        h("strong", String(a.value.title || "容量费用预估")),
        h("input", {
          type: "range",
          min: 1,
          max: maxReplicas.value,
          step: 1,
          value: effectiveReplicas.value,
          onInput: (e: Event) => {
            replicas.value = Number((e.target as HTMLInputElement).value);
            // view-only：本地即时估算，零出口
          },
          style: "width:260px;accent-color:#2563eb;",
        }),
        h(
          "div",
          t("wb.previewProbe.sliderCost", {
            replicas: effectiveReplicas.value,
            currency: currency.value,
            unitPrice: unitPrice.value,
            cost: cost.value.toLocaleString(),
          })
        ),
      ]);
  },
});

// ==========================================
// 探针② 分段切换：本地切换数据视图
// ==========================================
export const PreviewSegmentCard = defineComponent({
  name: "PreviewSegmentCard",
  // variants 必须声明为 prop：console 的 flat 直映形态下未声明键会落入 attrs
  // （props 对象读不到）——所有探针 arg 键一律显式声明
  props: { ...probeProps, variants: { type: Array, default: undefined } },
  setup(props) {
    const { t } = useWbCopy();
    const a = computed(() => argsOf(props as unknown as Record<string, unknown>));
    const variants = computed(() => (a.value.variants ?? []) as Array<{ label: string; detail: string }>);
    const active = ref(0);
    return () =>
      h("div", { style: FRAME }, [
        h("strong", String(a.value.title || "指标视图切换")),
        h(VaSegmentedControl, {
          size: "sm",
          options: variants.value.map((v, i) => ({ value: String(i), label: v.label })),
          modelValue: String(active.value),
          "onUpdate:modelValue": (v: string | number) => {
            active.value = Number(v);
            // view-only：本地切换，零出口
          },
        }),
        h(
          "div",
          variants.value[active.value]
            ? t("wb.previewProbe.segmentCurrent", {
                label: variants.value[active.value].label,
                detail: variants.value[active.value].detail,
              })
            : t("wb.previewProbe.segmentEmpty")
        ),
      ]);
  },
});

// ==========================================
// 探针③ 开关：本地启用/关闭效果预览
// ==========================================
export const PreviewToggleCard = defineComponent({
  name: "PreviewToggleCard",
  props: { ...probeProps, feature: { type: String, default: "" }, defaultOn: { type: Boolean, default: true } },
  setup(props) {
    const { t } = useWbCopy();
    const a = computed(() => argsOf(props as unknown as Record<string, unknown>));
    // lazy 初值：同滑块（渐进流式下不锁死缺省值）
    const on = ref<boolean | null>(null);
    const effectiveOn = computed(() => on.value ?? Boolean(a.value.defaultOn ?? props.defaultOn ?? true));
    const feature = computed(() => String(a.value.feature ?? t("wb.previewProbe.toggleFeatureDefault")));
    return () =>
      h("div", { style: FRAME }, [
        h("strong", String(a.value.title || "效果预览开关")),
        h(
          "button",
          {
            role: "switch",
            "aria-checked": effectiveOn.value,
            onClick: () => {
              on.value = !effectiveOn.value;
              // view-only：本地翻转，零出口
            },
            style:
              "width:64px;height:26px;border-radius:13px;border:1px solid #94a3b8;cursor:pointer;font-size:11px;" +
              (effectiveOn.value ? "background:#dcfce7;color:#166534;" : "background:#f1f5f9;color:#64748b;"),
          },
          effectiveOn.value ? "ON" : "OFF"
        ),
        h("div", effectiveOn.value ? t("wb.previewProbe.toggleOn", { feature: feature.value }) : t("wb.previewProbe.toggleOff", { feature: feature.value })),
      ]);
  },
});

// ==========================================
// 探针④ 本地排序：↑↓ 重排列表（与计划卡同形态，但零回传对照）
// ==========================================
export const PreviewSortCard = defineComponent({
  name: "PreviewSortCard",
  props: { ...probeProps, items: { type: Array, default: undefined } },
  setup(props) {
    const { t } = useWbCopy();
    const a = computed(() => argsOf(props as unknown as Record<string, unknown>));
    // 流式渐进期间 args 逐步到齐：一次性捕获会锁死空数组——原始 items 走
    // computed 响应式跟随，用户重排只记本地 id 顺序覆盖层（顺序覆盖层模式）
    const items = computed(() => (a.value.items ?? []) as Array<{ id: string; label: string }>);
    const order = ref<string[]>([]);
    const ordered = computed(() => {
      if (!order.value.length) return items.value;
      const byId = new Map(items.value.map((it) => [it.id, it]));
      const ranked = order.value.map((id) => byId.get(id)).filter(Boolean) as Array<{ id: string; label: string }>;
      const rest = items.value.filter((it) => !order.value.includes(it.id));
      return [...ranked, ...rest];
    });
    const move = (i: number, delta: number) => {
      const list = ordered.value;
      const j = i + delta;
      if (j < 0 || j >= list.length) return;
      const ids = list.map((it) => it.id);
      [ids[i], ids[j]] = [ids[j], ids[i]];
      order.value = ids;
      // view-only：本地重排，零出口
    };
    return () =>
      h("div", { style: "display:grid;gap:6px;padding:4px 0;font-size:12.5px;" }, [
        h("strong", String(a.value.title || "本地排序预览")),
        ...ordered.value.map((item, i) =>
          h(
            "div",
            { key: item.id, style: "display:flex;align-items:center;gap:8px;" },
            [
              h("span", { style: "color:#64748b;min-width:18px;" }, `${i + 1}.`),
              h("span", { style: "flex:1;" }, item.label),
              h("button", { onClick: () => move(i, -1), disabled: i === 0, style: "cursor:pointer;" }, "↑"),
              h("button", { onClick: () => move(i, 1), disabled: i === ordered.value.length - 1, style: "cursor:pointer;" }, "↓"),
            ]
          )
        ),
        h("div", { style: "color:#64748b;" }, t("wb.previewProbe.sortLocalNote")),
      ]);
  },
});

/** 探针注册清单：name → 组件（注册轨道由使用方决定——playground 用
 * registerAgentComponent（含 identity propAdapter），console 用 registerCardComponent） */
export const previewProbeCards: Record<string, Component> = {
  ui_preview_slider: PreviewSliderCard,
  ui_preview_segment: PreviewSegmentCard,
  ui_preview_toggle: PreviewToggleCard,
  ui_preview_sort: PreviewSortCard,
};
