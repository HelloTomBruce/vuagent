/**
 * 记忆设置面板数据域（TASK-180，镜像 useConsoleSkills 的取数/乐观更新/toast 范式）：
 * - memories：GET /api/memory 拉取（workspaceId 作用域，服务端按 workspace.rootPath 过滤）
 * - 编辑/暂停/遗忘/恢复 → 对应端点确认后按服务端结果回写本地（服务端为真值来源）
 * - 遗忘为软删：清单移除；恢复（撤销托盘）按 id 逐条调 restore 后重新拉平
 * - 注入开关（enabled）不在此域——它映射 config memory.use，由宿主经 onConfigPatch 接线
 */
import { ref } from "vue";
import { useConsoleCopy } from "../locale";
import { listMemories, editMemory, memoryAction, type MemoryItemApi } from "../api/client";
import { vaToaster } from "@vuagent/ui";

/** VaMemoryPanel.memories 的条目形状（packages/ui components/memory-panel/types.ts MemoryItem） */
export interface MemorySettingsItem {
  id: string;
  text: string;
  category: string;
  paused: boolean;
}

export function useConsoleMemory(getWorkspaceId: () => string | undefined) {
  const { t } = useConsoleCopy();
  const memories = ref<MemorySettingsItem[]>([]);
  const memoriesLoading = ref(false);
  const memoriesError = ref("");

  function toPanelItem(m: MemoryItemApi): MemorySettingsItem {
    return { id: m.id, text: m.title, category: m.category, paused: m.status === "paused" };
  }

  async function fetchMemories() {
    const workspaceId = getWorkspaceId();
    if (!workspaceId) return;
    memoriesLoading.value = true;
    memoriesError.value = "";
    try {
      const res = await listMemories(workspaceId);
      if (res === null) {
        memoriesError.value = t("console.memory.loadFailed");
        return;
      }
      memories.value = res.memories.map(toPanelItem);
    } catch (e) {
      console.error("拉取记忆清单失败:", e);
      memoriesError.value = t("console.memory.loadFailed");
    } finally {
      memoriesLoading.value = false;
    }
  }

  /** 行内编辑（标题即事实正文）：以服务端确认结果回写，失败 toast 不回滚文案（面板受控值由服务端定） */
  async function onEditMemory(id: string, text: string) {
    try {
      const confirmed = await editMemory(id, { title: text });
      if (!confirmed) {
        vaToaster.add({ title: t("console.memory.saveFailedTitle"), kind: "danger" });
        return;
      }
      const item = memories.value.find((m) => m.id === id);
      if (item) item.text = confirmed.memory.title;
      vaToaster.add({ title: t("console.memory.editSavedTitle"), kind: "success" });
    } catch (e) {
      console.error("记忆编辑提交失败:", e);
      vaToaster.add({
        title: t("console.memory.saveFailedTitle"),
        description: e instanceof Error ? e.message : String(e),
        kind: "danger",
      });
    }
  }

  /** 暂停/恢复：服务端确认后回写 paused；archived 条目不在清单中，不会走到 pause 409 */
  async function onPauseMemory(id: string, paused: boolean) {
    try {
      const confirmed = await memoryAction(id, paused ? "pause" : "resume");
      if (!confirmed) {
        vaToaster.add({ title: t("console.memory.actionFailedTitle"), kind: "danger" });
        return;
      }
      const item = memories.value.find((m) => m.id === id);
      if (item) item.paused = confirmed.memory.status === "paused";
      vaToaster.add({
        title: paused ? t("console.memory.pausedTitle") : t("console.memory.resumedTitle"),
        kind: "success",
      });
    } catch (e) {
      console.error("记忆暂停/恢复失败:", e);
      vaToaster.add({
        title: t("console.memory.actionFailedTitle"),
        description: e instanceof Error ? e.message : String(e),
        kind: "danger",
      });
    }
  }

  /** 遗忘（软删）：本地清单移除；撤销托盘恢复由 onRestoreMemory 承接 */
  async function onForgetMemory(id: string) {
    try {
      const confirmed = await memoryAction(id, "forget");
      if (!confirmed) {
        vaToaster.add({ title: t("console.memory.actionFailedTitle"), kind: "danger" });
        return;
      }
      memories.value = memories.value.filter((m) => m.id !== id);
      vaToaster.add({ title: t("console.memory.forgottenTitle"), kind: "success" });
    } catch (e) {
      console.error("记忆遗忘失败:", e);
      vaToaster.add({
        title: t("console.memory.actionFailedTitle"),
        description: e instanceof Error ? e.message : String(e),
        kind: "danger",
      });
    }
  }

  /**
   * 撤销托盘恢复：逐条 restore 后整体重拉（保持最近使用优先的排序真值）。
   * 入参兼容 VaMemoryPanel 的 MemoryItem（paused 为可选字段），恢复只消费 id。
   */
  async function onRestoreMemory(
    items: Array<{ id: string; text?: string; category?: string; paused?: boolean }>
  ) {
    if (items.length === 0) return;
    let restored = 0;
    for (const item of items) {
      try {
        const confirmed = await memoryAction(item.id, "restore");
        if (confirmed) restored++;
      } catch (e) {
        console.error("记忆恢复失败:", e);
      }
    }
    if (restored > 0) {
      vaToaster.add({
        title: t("console.memory.restoredTitle", { count: restored }),
        kind: "success",
      });
      await fetchMemories();
    }
  }

  return {
    memories,
    memoriesLoading,
    memoriesError,
    fetchMemories,
    onEditMemory,
    onPauseMemory,
    onForgetMemory,
    onRestoreMemory,
  };
}
