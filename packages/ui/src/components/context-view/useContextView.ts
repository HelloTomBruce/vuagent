import { computed, ref, watch } from "vue";
import type { ContextGroup, ContextItem, ContextViewProps } from "./types";

/**
 * VaContextView 的状态逻辑：水位口径、分组折叠、键盘漫游（roving tabindex）。
 *
 * 不发起任何请求——选中项正文由父层按需拉取后经 `selection.detail` 回填，
 * 组件保持纯展示（SSR 安全，也能被非 console 宿主复用）。
 */

/** 首屏行预算：超过就把分组折叠成「目录」，保证四个分组的占比一屏可见 */
const FIRST_SCREEN_ROW_BUDGET = 12;

function initialCollapsed(groups: ContextGroup[], keepId?: string | null): Set<string> {
  const total = groups.reduce((acc, g) => acc + g.items.length, 0);
  const out = new Set<string>();
  // 行数少 → 全展开（新会话/短会话一进来就有内容）；行数多 → 全折叠（先看结构再看细节）
  if (total <= FIRST_SCREEN_ROW_BUDGET) return out;
  for (const g of groups) out.add(g.id);
  // 选中项所在分组必须保持展开：否则刷新后「详情还在、行却不见」
  if (keepId) {
    const owner = groups.find((g) => g.items.some((i) => i.id === keepId));
    if (owner) out.delete(owner.id);
  }
  return out;
}

/** 树内可聚焦行（分组头与条目行共用一次键盘漫游） */
export type ContextRow =
  | { kind: "group"; id: string; group: ContextGroup; collapsed: boolean }
  | { kind: "item"; id: string; groupId: ContextGroup["id"]; item: ContextItem };

export function useContextView(props: ContextViewProps) {
  const groups = computed(() => props.inventory.groups);
  const selectedId = computed(() => props.selection?.selectedId ?? null);

  const collapsed = ref<Set<string>>(initialCollapsed(groups.value, selectedId.value));
  /** 用户一旦手动展开/折叠，就不再让首屏策略改写他的选择 */
  let userTouched = false;

  // 快照是异步到达的：首帧 groups 为空，策略要在数据落地后重新判定一次
  watch(
    () => [props.inventory.groups, selectedId.value] as const,
    ([next, keep]) => {
      if (userTouched) return;
      collapsed.value = initialCollapsed(next, keep);
    }
  );

  /** 占用口径：显式 prop 优先，否则 Σ parts（与 usage.parts 同源） */
  const usedTokens = computed(() =>
    typeof props.meter.used === "number"
      ? props.meter.used
      : props.meter.parts.reduce((acc, p) => acc + p.tokens, 0)
  );
  const percent = computed(() => {
    if (props.meter.capacity <= 0) return 0;
    return Math.min(100, (usedTokens.value / props.meter.capacity) * 100);
  });
  const remainingTokens = computed(() =>
    typeof props.meter.remaining === "number"
      ? props.meter.remaining
      : typeof props.meter.budget === "number"
        ? Math.max(0, props.meter.budget - usedTokens.value)
        : undefined
  );
  /** 预算占比（如 85%）：无预算时不显示，不猜 */
  const budgetPercent = computed(() =>
    typeof props.meter.budget === "number" && props.meter.capacity > 0
      ? Math.round((props.meter.budget / props.meter.capacity) * 100)
      : undefined
  );

  /** 空态：加载中、出错、有数据都不算空（出错优先于空态渲染） */
  const isEmpty = computed(
    () => !props.loading && !props.error && props.inventory.groups.length === 0
  );

  /** 展平为可漫游行序列：折叠组只留组头 */
  const rows = computed<ContextRow[]>(() => {
    const out: ContextRow[] = [];
    for (const group of props.inventory.groups) {
      const isCollapsed = collapsed.value.has(group.id);
      out.push({ kind: "group", id: `group:${group.id}`, group, collapsed: isCollapsed });
      if (isCollapsed) continue;
      for (const item of group.items) {
        out.push({ kind: "item", id: item.id, groupId: group.id, item });
      }
    }
    return out;
  });

  const toggleGroup = (groupId: string) => {
    userTouched = true;
    const next = new Set(collapsed.value);
    if (next.has(groupId)) next.delete(groupId);
    else next.add(groupId);
    collapsed.value = next;
  };

  /** 全部展开 / 全部折叠（长会话的常用动作） */
  const allCollapsed = computed(
    () =>
      props.inventory.groups.length > 0 &&
      props.inventory.groups.every((g) => collapsed.value.has(g.id))
  );
  function toggleAll() {
    userTouched = true;
    collapsed.value = allCollapsed.value
      ? new Set<string>()
      : new Set(props.inventory.groups.map((g) => g.id));
  }
  const totalRows = computed(() =>
    props.inventory.groups.reduce((acc, g) => acc + g.items.length, 0)
  );

  /**
   * 最占空间的前几项（只算 counted 行）：右侧空态直接回答「谁在吃我的窗口」，
   * 不必让用户先滚完清单才找到答案。
   */
  const topItems = computed<ContextItem[]>(() =>
    props.inventory.groups
      .flatMap((g) => g.items)
      .filter((item) => item.counted !== false && item.tokens > 0)
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, 5)
  );

  /** 选中的条目行（分组头不可选中） */
  const selectedItem = computed<ContextItem | null>(() => {
    if (!selectedId.value) return null;
    for (const group of props.inventory.groups) {
      const hit = group.items.find((i) => i.id === selectedId.value);
      if (hit) return hit;
    }
    return null;
  });

  return {
    collapsed,
    usedTokens,
    percent,
    remainingTokens,
    budgetPercent,
    isEmpty,
    rows,
    toggleGroup,
    toggleAll,
    allCollapsed,
    totalRows,
    topItems,
    selectedItem,
  };
}
