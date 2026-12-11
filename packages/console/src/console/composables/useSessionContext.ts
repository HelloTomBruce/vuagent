/**
 * 上下文审视数据域（Console「上下文」tab）：快照 / 选中项正文 / 复制 / 导出。
 *
 * 口径约定（设计见 docs/design/console-context-inspector.md）：
 * - **水位**优先取实时 SSE（useChatStream 的 usage 事件），本域只负责「清单」；
 *   执行中快照天然滞后于 in-flight，滞后由 samplingStep 如实标注，不做假实时；
 * - 一切请求都带会话 id 比对（`seq` / `detailSeq`）：快速切会话时旧回包直接丢弃，
 *   不覆盖新会话的状态（历史踩坑：慢接口回包串会话）。
 */
import { computed, ref } from "vue";
import { useConsoleCopy } from "../locale";

import type { ContextDetail, ContextItem } from "@vuagent/ui";
import {
  getSessionContext,
  getSessionContextItem,
  getSessionSystemPrompt,
  type SessionContextSnapshot,
} from "../api/client";

export function useSessionContext(getSessionId: () => string) {
  const { t } = useConsoleCopy();
  const snapshot = ref<SessionContextSnapshot | null>(null);
  const loading = ref(false);
  /** 请求错误（区分「服务端不可用」与「会话无历史」：后者由 snapshot.reason 表达） */
  const error = ref("");
  const selectedId = ref<string | null>(null);
  const detail = ref<ContextDetail | null>(null);
  const detailLoading = ref(false);

  let seq = 0;
  let detailSeq = 0;

  /** 快照里能找到的项（选中项在新快照里消失时用于清理幽灵详情） */
  function findItem(snap: SessionContextSnapshot | null, id: string): ContextItem | null {
    if (!snap) return null;
    for (const group of snap.groups) {
      const hit = group.items.find((item) => item.id === id);
      if (hit) return hit;
    }
    return null;
  }

  /** 拉取快照（切 tab / 切会话 / 压缩后 / 轮次结束调用） */
  async function refresh(): Promise<void> {
    const sid = getSessionId();
    if (!sid) {
      snapshot.value = null;
      selectedId.value = null;
      detail.value = null;
      error.value = "";
      return;
    }
    const my = ++seq;
    loading.value = true;
    error.value = "";
    try {
      const next = await getSessionContext(sid);
      if (my !== seq) return; // 已切到别的会话/又发起了新请求
      snapshot.value = next;
      if (!next) {
        error.value = t("console.sessionContext.snapshotLoadFailed");
        return;
      }
      // 选中项若在新快照里不存在（压缩/归档后块会被折叠），清空详情而不是留着旧行
      if (selectedId.value && !findItem(next, selectedId.value)) {
        selectedId.value = null;
        detail.value = null;
      } else if (selectedId.value) {
        void selectItem(selectedId.value);
      }
    } finally {
      if (my === seq) loading.value = false;
    }
  }

  /** 选中并拉取正文（同 id 再点一次由视图层决定是否取消选中） */
  async function selectItem(id: string): Promise<void> {
    selectedId.value = id;
    const sid = getSessionId();
    if (!sid) return;
    const my = ++detailSeq;
    detailLoading.value = true;
    try {
      const next = await getSessionContextItem(sid, id);
      // 回包时用户可能已换了选中项或换了会话
      if (my !== detailSeq || selectedId.value !== id) return;
      detail.value = next;
      if (!next) error.value = t("console.sessionContext.detailLoadFailed");
    } finally {
      if (my === detailSeq) detailLoading.value = false;
    }
  }

  function clearSelection(): void {
    selectedId.value = null;
    detail.value = null;
    detailLoading.value = false;
    detailSeq += 1; // 停掉在途详情请求的落地
  }

  /** 完整系统提示正文（复制用；不缓存——配置随时可能变） */
  async function fetchSystemPrompt(): Promise<string | null> {
    const sid = getSessionId();
    if (!sid) return null;
    const res = await getSessionSystemPrompt(sid);
    return res?.text ?? null;
  }

  /** 快照 JSON（导出用；带上导出时刻，便于事后对账） */
  function exportJson(): string | null {
    if (!snapshot.value) return null;
    return JSON.stringify(
      { exportedAt: new Date().toISOString(), ...snapshot.value },
      null,
      2
    );
  }

  /** 空态成因：未选会话 / 有会话但无可重建历史 */
  const emptyReason = computed<"no_session" | "no_history">(() =>
    getSessionId() ? "no_history" : "no_session"
  );

  return {
    snapshot,
    loading,
    error,
    selectedId,
    detail,
    detailLoading,
    emptyReason,
    refresh,
    selectItem,
    clearSelection,
    fetchSystemPrompt,
    exportJson,
  };
}

export type SessionContextState = ReturnType<typeof useSessionContext>;
