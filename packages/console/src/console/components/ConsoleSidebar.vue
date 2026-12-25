<script setup lang="ts">
/**
 * 左侧边栏（TASK-045 dogfooding）：工作区分组/会话列表/归档分区/重命名/删除
 * 全部交给库组件 VaSessionTree；console 只保留 footer（通知/用量/设置）入口与
 * 删除的 vaConfirm 路由（confirm-mode="none"：树直接发 remove/removeWorkspace，
 * 宿主走 TASK-038 的模态确认）。
 */
import { computed } from "vue";
import { useConsoleCopy, wbConsoleCopy } from "../locale";
import { useLocaleStore } from "../composables/useLocale";
import { Bell, Gauge, Settings } from "@lucide/vue";
import { VaNotificationStack, VaPopover, VaSessionTree, VaSkeleton } from "@vuagent/ui";
import type { NotificationItem } from "@vuagent/ui";
import { UsagePanel } from "@vuagent/workbench-ui";
import type { UsageState } from "../composables/useUsage";
import { useInteractionSettings } from "../composables/useInteractionSettings";
import type { SessionItem, WorkspaceItem } from "../types";

const props = defineProps<{
  workspaces: WorkspaceItem[];
  /** 全量会话（组件按 archived/status 分区为活跃列表与归档区） */
  sessions: SessionItem[];
  /** 会话列表首拉加载态（TASK-075：骨架占位，语义性加载而非装饰） */
  loading?: boolean;
  activeWorkspaceId: string;
  activeSessionId: string;
  isNewChat: boolean;
  sessionRunningMap: Map<string, boolean>;
  /** 通知铃铛（footer，设置按钮左侧）：数据与面板开关仍由 Console 持有 */
  notifications?: NotificationItem[];
  notifOpen?: boolean;
  /** 成本用量（footer，铃铛与设置之间）：全局窗口口径，数据与面板开关由 Console 持有 */
  usage?: UsageState;
  usageOpen?: boolean;
}>();

const emit = defineEmits<{
  (e: "start-new-chat", wsId?: string): void;
  (e: "select-session", session: SessionItem): void;
  (e: "pick-workspace"): void;
  (e: "delete-workspace", id: string): void;
  (e: "rename-session", id: string, title: string): void;
  (e: "toggle-archive", id: string, archived: boolean): void;
  (e: "toggle-pin", id: string): void;
  (e: "delete-session", id: string): void;
  (e: "open-settings"): void;
  (e: "update:notifOpen", open: boolean): void;
  (e: "update:usageOpen", open: boolean): void;
  (e: "open-notification", item: NotificationItem): void;
  (e: "read-notification", id: string): void;
  (e: "all-read"): void;
}>();

/** 未读数（徽标；>9 折叠为 9+） */
const unreadCount = computed(() => (props.notifications ?? []).filter((n) => n.unread).length);

/** 用量入口是否显示（交互设置；与右栏 tab 时代同一偏好键，迁移后语义不变） */
const { settings } = useInteractionSettings();
const showUsage = computed(() => settings.value.showUsage && !!props.usage);

const activeSessions = computed(() => {
  const list = props.sessions.filter((s) => !s.archived && s.status !== "archived");
  // 置顶会话浮到最前；稳定排序保证未置顶会话保持原有相对顺序（组件内分组不重排）
  return [...list].sort((a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false));
});
const archivedSessions = computed(() =>
  props.sessions.filter((s) => s.archived || s.status === "archived"),
);

/** SessionItem → TreeSession 映射（归组/时间戳/运行中脉冲点/特使存活徽标） */
const treeSessions = computed(() =>
  activeSessions.value.map((s) => ({
    id: s.id,
    title: s.title,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    archived: false,
    workspaceId: s.workspaceId,
    // 断裂4（TASK-167）：running 只反映主轮次真值（server 已不再合并特使存活），
    // envoyAlive 独立透传 → 侧栏「特使运行中」徽标分维度呈现
    running: props.sessionRunningMap.get(s.id) || s.isRunning,
    envoyAlive: s.envoyAlive ?? false,
    pinned: s.pinned,
  })),
);
const treeArchived = computed(() =>
  archivedSessions.value.map((s) => ({
    id: s.id,
    title: s.title,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    archived: true,
    workspaceId: s.workspaceId,
    pinned: s.pinned,
  })),
);
/** rootPath 作为分组描述（树的 title 悬停可见） */
const treeWorkspaces = computed(() =>
  props.workspaces.map((w) => ({ id: w.id, name: w.name, description: w.rootPath })),
);

function sessionById(id: string) {
  return props.sessions.find((s) => s.id === id);
}

const { t } = useConsoleCopy();
const wbT = wbConsoleCopy();
/** 数字格式化语言跟随界面语言（走查修复：Intl compact 缺省取系统语言会串「万」） */
const uiLocale = computed(() => useLocaleStore().preference.value);
</script>

<template>
  <aside class="va-console__sidebar">
    <div v-if="loading" class="va-console__stree-skeleton" :aria-label="t('console.sidebar.loadingAria')">
      <VaSkeleton v-for="i in 6" :key="i" :height="26" radius="6px" :width="i % 2 ? '92%' : '78%'" />
    </div>
    <VaSessionTree
      v-else
      class="va-console__stree"
      :workspaces="treeWorkspaces"
      :sessions="treeSessions"
      :archived="treeArchived"
      :current-workspace-id="activeWorkspaceId"
      :current-session-id="isNewChat ? '' : activeSessionId"
      new-session
      searchable
      collapsible
      hover-ops
      workspace-create-mode="picker"
      confirm-mode="none"
      @create-workspace-pick="emit('pick-workspace')"
      @create-session="(wsId: string) => emit('start-new-chat', wsId)"
      @select-session="(id: string) => { const s = sessionById(id); if (s) emit('select-session', s); }"
      @remove-workspace="(id: string) => emit('delete-workspace', id)"
      @rename="(id: string, title: string) => emit('rename-session', id, title)"
      @archive="(id: string, archived: boolean) => emit('toggle-archive', id, archived)"
      @toggle-pin="(id: string) => emit('toggle-pin', id)"
      @remove="(id: string) => emit('delete-session', id)"
    >
      <template #footer>
        <div class="va-sidebar__foot">
          <!-- 通知铃铛（TASK-076 F3 迁移：右上角 → footer 设置左侧）；面板向上弹 -->
          <VaPopover
            :open="props.notifOpen ?? false"
            placement="top-start"
            :offset="8"
            @update:open="(open: boolean) => emit('update:notifOpen', open)"
          >
            <template #trigger>
              <button class="va-console__icon-btn" type="button" :aria-label="t('console.sidebar.notifAria')">
                <Bell :size="15" />
                <span v-if="unreadCount > 0" class="va-console__icon-badge">{{ unreadCount > 9 ? "9+" : unreadCount }}</span>
              </button>
            </template>
            <div class="va-console__notif-panel">
              <VaNotificationStack
                :notifications="props.notifications ?? []"
                :title="t('console.sidebar.notifTitle')"
                relative-time
                :empty-label="t('console.sidebar.notifEmpty')"
                @open="(item: NotificationItem) => emit('open-notification', item)"
                @read="(id: string) => emit('read-notification', id)"
                @all-read="emit('all-read')"
              />
            </div>
          </VaPopover>
          <!-- 用量（TASK-075；自右栏 tab 迁入 footer）：全局窗口口径，面板向上弹 -->
          <VaPopover
            v-if="showUsage"
            :open="props.usageOpen ?? false"
            placement="top-start"
            :offset="8"
            @update:open="(open: boolean) => emit('update:usageOpen', open)"
          >
            <template #trigger>
              <button class="va-console__icon-btn" type="button" :aria-label="t('console.sidebar.usageAria')" :title="t('console.sidebar.usageAria')">
                <Gauge :size="15" />
              </button>
            </template>
            <div class="va-console__usage-panel">
              <UsagePanel :usage="props.usage!" :copy="wbT" :locale="uiLocale" />
            </div>
          </VaPopover>
          <!-- 设置（纯图标，与铃铛/用量同规格 va-console__icon-btn；文字移除，语义走 aria-label/title） -->
          <button
            class="va-console__icon-btn"
            type="button"
            :aria-label="t('console.sidebar.settings')"
            :title="t('console.sidebar.settings')"
            @click="emit('open-settings')"
          >
            <Settings :size="15" />
          </button>
        </div>
      </template>
    </VaSessionTree>
  </aside>
</template>
