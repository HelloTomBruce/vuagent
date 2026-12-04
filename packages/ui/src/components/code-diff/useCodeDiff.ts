import { computed, ref, watch } from "vue";
import { expandKey, groupHunks, lineDiff, pairInline } from "../../utils/lineDiff";
import type { RenderRow } from "../../utils/lineDiff";
import type { CodeDiffProps, CodeDiffStats } from "./types";

/** VaCodeDiff 的渲染管线：LCS 行 diff → 行内词级配对 → hunk 折叠 */
export function useCodeDiff(props: CodeDiffProps) {
  /** 头部"全部展开"开关：true 时整体 context 视为 ∞（展开全部上下文） */
  const expandAll = ref(props.defaultExpandAll ?? false);

  // 依赖 expandAll ref（而非仅 defaultExpandAll prop）：头部按钮切换的是运行时状态，
  // 折叠态 ↔ ∞ 必须随开关实时生效（修复：此前 context 只读 prop，按钮点了没反应）
  const context = computed(() =>
    props.defaultExpandAll || expandAll.value ? Number.POSITIVE_INFINITY : (props.context ?? 3),
  );

  const rows = computed(() => lineDiff(props.oldText, props.newText));

  /* ---------- 渲染行预算（大 diff 预览）----------
   * fs_edit 等场景单卡可达数千行（del+add 双份 + 词级 segment），全量挂载
   * 数万 DOM 节点会让长会话消息流卡顿。超出预算时只取前 N 行工作集、
   * 词级配对整段跳过（pairInline 的 O(配对行) 开销随之免除），
   * 底部「展开全部」按需挂载剩余行。源文本变化时复位（与 expanded 同口径）。 */
  const showAllRows = ref(false);
  const maxRows = computed(() => {
    const n = props.maxRenderRows;
    return typeof n === "number" && n > 0 ? n : n === 0 ? Number.POSITIVE_INFINITY : 400;
  });
  const capped = computed(() => rows.value.length > maxRows.value && !showAllRows.value);
  const workRows = computed(() => (capped.value ? rows.value.slice(0, maxRows.value) : rows.value));
  /** 被预算折叠的行数（footer 文案）；0 = 未折叠 */
  const cappedHiddenCount = computed(() =>
    capped.value ? rows.value.length - workRows.value.length : 0,
  );

  const inline = computed(() =>
    pairInline(workRows.value, !capped.value && props.wordLevel !== false),
  );

  const stats = computed<CodeDiffStats>(() => {
    let additions = 0;
    let deletions = 0;
    for (const r of rows.value) {
      if (r.type === "add") additions++;
      else if (r.type === "del") deletions++;
    }
    return { additions, deletions };
  });

  /** 已展开的折叠段 key；源文本变化时重置 */
  const expanded = ref<Set<string>>(new Set());
  watch([() => props.oldText, () => props.newText], () => {
    expanded.value = new Set();
    showAllRows.value = false; // 行预算同口径复位：新一轮大 diff 回到预览态
  });

  const render = computed<RenderRow[]>(() =>
    groupHunks(workRows.value, context.value, inline.value, expanded.value),
  );

  /**
   * 头部开关是否相关：当前有折叠段，或处于全展开态（需要能折回来）。
   * 只判 hasCollapsed 会让「全部展开」后按钮自己消失——折叠上下文无从点击。
   */
  const hasCollapsed = computed(
    () => expandAll.value || render.value.some((r) => r.kind === "expand"),
  );
  watch(expandAll, (v) => {
    if (!v) expanded.value = new Set();
  });

  function toggleExpand(e: { from: number; to: number }) {
    const next = new Set(expanded.value);
    next.add(expandKey(e));
    expanded.value = next;
  }

  const empty = computed(
    () => rows.value.length === 0 || stats.value.additions + stats.value.deletions === 0,
  );

  return {
    render,
    stats,
    hasCollapsed,
    expandAll,
    toggleExpand,
    empty,
    rows,
    workRows,
    inline,
    capped,
    cappedHiddenCount,
    showAllRows,
  };
}
