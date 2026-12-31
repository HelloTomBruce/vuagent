<script setup lang="ts">
/**
 * Agent Harness 控制台（编排层）
 * 视图层已组件化至 ./console/components/，数据层在 ./console/composables/：
 *   ConsoleSidebar / VaComposer(座位区 slot) / ConsoleChatView(插槽: ConsoleUserBubble/ConsoleThoughtChrome/ConsoleCardSlot/ConsoleTurnFoot)
 *   DockedPlanBar / settings/SettingsModal(+ModelProfilesPanel/InteractionPanel)；
 *   消息区顶部「对话/轨迹」tab（轨迹宽幅视图）；右侧栏仅保留审批收件箱；
 *   样式集中于 console/styles/console.css
 * 本文件只保留：组合式装配、欢迎页 hero 文案与用户动作编排。
 */
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from "vue";
import { useConsoleCopy, wbConsoleCopy } from "./console/locale";
import { ArrowRight, ChevronDown, History, Layers, PanelRight, Route } from "@lucide/vue";
import { formatTokens, VaCommandMenu, VaComposer, VaConfirmHost, VaContextWindow, VaEmptyHero, VaMemoryPanel, VaPopover, VaQueueDock, VaSegmentedControl, VaSkeleton, VaSkillsPanel, VaToaster, VaTooltip, VaTrajectory, vaConfirm, vaToaster } from "@vuagent/ui";
import { askText } from "./console/composables/useTextPrompt";
import { useConsoleNotifications } from "./console/composables/useConsoleNotifications";
import type { CommandItem } from "@vuagent/ui";
import type { ContextPart } from "@vuagent/ui";
import ConsoleSidebar from "./console/components/ConsoleSidebar.vue";
import ComposerMenu from "./console/components/ComposerMenu.vue";
import ConsoleRightSidebar from "./console/components/ConsoleRightSidebar.vue";
import { DockedPlanBar } from "@vuagent/workbench-ui";
import TextPromptHost from "./console/components/TextPromptHost.vue";
import SettingsModal from "./console/components/settings/SettingsModal.vue";
import ModelProfilesPanel from "./console/components/settings/ModelProfilesPanel.vue";
import AppearancePanel from "./console/components/settings/AppearancePanel.vue";
import InteractionPanel from "./console/components/settings/InteractionPanel.vue";
import ToolsPanel from "./console/components/settings/ToolsPanel.vue";
import McpPanel from "./console/components/settings/McpPanel.vue";
import ConfigPanel from "./console/components/settings/ConfigPanel.vue";
import ChannelPanel from "./console/components/settings/ChannelPanel.vue";
import ModesPanel from "./console/components/settings/ModesPanel.vue";
import type { SettingsTab } from "./console/components/settings/types";
import ConsoleChatView from "./console/components/ConsoleChatView.vue";
import ConsoleContextTab from "./console/components/ConsoleContextTab.vue";
import ConsoleEnvoysTab from "./console/components/ConsoleEnvoysTab.vue";
import ReasoningEffortMenu from "./console/components/ReasoningEffortMenu.vue";
import {
  compactSession,
  listModes,
  patchSession,
  fetchWorkspaceFiles,
  listEnvoyMissions,
  type ModeItem,
} from "./console/api/client";
import {
  buildAttachmentPrefix,
  collectTurnAttachments,
  collectTurnImages,
  disposeAttachments,
  snapshotAttachments,
} from "./console/composables/attachments";
import { useApprovals } from "./console/composables/useApprovals";
import { useMessageQueue } from "./console/composables/composer/useMessageQueue";
import { useMentions } from "./console/composables/composer/useMentions";
import { useSlashSkills } from "./console/composables/composer/useSlashSkills";
import { useAttachments } from "./console/composables/composer/useAttachments";
import { useConsoleToolsConfig } from "./console/composables/useConsoleToolsConfig";
import { useConsoleSkills } from "./console/composables/useConsoleSkills";
import { useConsoleMemory } from "./console/composables/useConsoleMemory";
import { useConsoleMcp } from "./console/composables/useConsoleMcp";
import { useChatStream } from "./console/composables/useChatStream";
import { useModelProfiles } from "./console/composables/useModelProfiles";
import { useSessions } from "./console/composables/useSessions";
import type { SessionsApi } from "./console/composables/useSessions";
import { useWorkspaces } from "./console/composables/useWorkspaces";
import { useTheme, type ThemePreference } from "./console/composables/useTheme";
import { useUsage } from "./console/composables/useUsage";
import { useInteractionSettings } from "./console/composables/useInteractionSettings";
import { sessionTitleOf } from "./console/utils/session-title";
import { localizedPermissionModes } from "./console/types";
import type { SessionItem } from "./console/types";

/* ==========================================================================
   纯视图状态
   ========================================================================== */
const { t } = useConsoleCopy();
const wbT = wbConsoleCopy();
const isNewChat = ref<boolean>(true);
/** 主区视图 tab：对话 / 轨迹 / 上下文（三者宽幅并列，对话为默认视图） */
const mainViewTab = ref<"chat" | "traj" | "ctx" | "envoy">("chat");
// 右侧栏默认收起（用户反馈：切换会话不默认打开）；待审批数在折叠按钮上以徽标提示
const isRightSidebarCollapsed = ref<boolean>(true);
const composerText = ref<string>("");
/**
 * 新建会话的缺省权限模式（TASK-026）：初值与「新对话」重置取自配置中心
 * security.defaultPermissionMode（服务端默认 review）；拉取失败回落 review。
 */
const defaultPermission = ref<string>("review");
const activePermission = ref<string>(defaultPermission.value);
const permissionModes = computed(() => localizedPermissionModes(t));

// 工具清单与配置中心数据域（TASK-043 收敛：security.defaultPermissionMode 同步进权限档）
const {
  tools,
  toolsLoading,
  toolsError,
  fetchTools,
  onToggleTool,
  configLoading,
  configError,
  configNs,
  fetchConfig,
  onConfigPatch,
  onConfigReset,
} = useConsoleToolsConfig({ defaultPermission, activePermission, isNewChat });

// 技能目录与启停数据域（TASK-097 技能设置页）
const { skills, skillsLoading, skillsError, fetchSkills, onToggleSkill } = useConsoleSkills();
// 工作区记忆（TASK-180）：清单/编辑/暂停/遗忘/恢复经 /api/memory；注入开关映射 config memory.use
const {
  memories,
  memoriesLoading,
  memoriesError,
  fetchMemories,
  onEditMemory,
  onPauseMemory,
  onForgetMemory,
  onRestoreMemory,
} = useConsoleMemory(() => activeWorkspaceId.value || undefined);

// MCP Server 动态管理数据域（变更后联动刷新工具清单）
const {
  mcpSupported,
  mcpConfigPath,
  mcpServers,
  mcpLoading,
  mcpSaving,
  mcpError,
  mcpBusyMap,
  fetchMcpServers,
  addMcpServer,
  editMcpServer,
  importMcpServers,
  toggleMcpServer,
  reconnectMcp,
  removeMcpServer,
} = useConsoleMcp({
  onToolsChanged: () => fetchTools(),
});

/** 当前工作区名（技能面板的目录作用域提示；空 = 仅全局层） */
const activeWorkspaceName = computed(() => ws.currentWorkspace.value?.name || "");


const composerRef = useTemplateRef<{ focus: () => void }>("composerRef");
/**
 * 消息流滚动所有权（B2 迁移）：滚动容器移交 VaMessageStream（内部 useStickToBottom 同源），
 * Console 经 expose 委托钉底/回底；VaTurnRail 的定位容器经 chatStreamEl 传入。
 */
const chatViewComp = useTemplateRef<{
  scrollToBottom: (options?: { force?: boolean }) => void;
}>("chatViewComp");
/** useChatStream / useSessions 的滚动回调契约（plain / {force} 两形态）原样兼容——
 * 实现委托给 ConsoleChatView 的 expose（滚动所有权在其内部） */
function scrollToBottom(options?: { force?: boolean }) {
  chatViewComp.value?.scrollToBottom(options);
}

/* ==========================================================================
   组合式装配（数据层）
   ========================================================================== */
const ws = useWorkspaces({
  refreshSessions: () => sessionsApi.fetchSessions(),
  onWorkspaceActivated: () => startNewChat(),
  // 交互注入补齐（评审发现漏接）：toaster/confirm/inputText 此前为 undefined——
  // useWorkspaces 内全部 options.toaster?.add / options.confirm 调用静默 no-op
  // （重复目录选中提示、选择框忙提示、创建失败提示、删除工作区二次确认全部失效）
  toaster: { add: (n) => vaToaster.add(n) },
  confirm: (o) => vaConfirm(o),
  inputText: (o) => askText(o),
});

// 先声明后使用：useModelProfiles 的档位 watch（immediate）构造期即调
// getSessionId，声明必须在其前（赋值仍在下方 useSessions 之后）
let sessionsApi!: SessionsApi;
const models = useModelProfiles({
  // TASK-052：推理档位按会话隔离；未赋值阶段（构造期）回落空串
  getSessionId: () => sessionsApi?.activeSessionId?.value ?? "",
});

const chat = useChatStream({
  getActiveSessionId: () => sessionsApi.activeSessionId.value,
  refreshSessions: () => sessionsApi.fetchSessions({ silent: true }),
  scrollToBottom,
});

sessionsApi = useSessions({
  chat,
  isNewChat,
  activeWorkspaceId: ws.activeWorkspaceId,
  activePermission,
  getWorkspaceRootPath: () => ws.currentWorkspace.value?.rootPath || "",
  scrollToBottom,
  onActiveDeleted: () => startNewChat(),
});

const { submitApproval } = useApprovals({
  chatTurns: chat.chatTurns,
  sessionTurnsCache: chat.sessionTurnsCache,
});

const {
  workspaces,
  activeWorkspaceId,
  activateWorkspace,
  fetchWorkspaces,
  pickAndCreateWorkspace,
  askDeleteWorkspace,
  ensureActiveWorkspace,
} = ws;

const {
  availableModels,
  activeModel,
  isModelSettingsOpen,
  providers,
  selectedProviderId,
  isCreatingProvider,
  currentProvider,
  currentProviderModels,
  providerForm,
  modelDraft,
  isCreatingModel,
  showApiKey,
  isTestingConnection,
  isDiscovering,
  isVerifyingCapabilities,
  capabilityVerdicts,
  verifyCapabilities,
  testStatus,
  discoveredModels,
  discoveredItems,
  activeModelObj,
  supportsImageInput,
  reasoningEffort,
  setReasoningEffort,
  migrateSessionEffort,
  reasoningEffortOptions,
  fetchModelProfiles,
  resetModelToDefault,
  openModelSettings,
  closeModelSettings,
  selectProvider,
  startCreateProvider,
  onProviderKindChange,
  saveProvider,
  deleteProvider,
  startCreateModel,
  editModel,
  cancelModelEdit,
  saveModel,
  deleteModel,
  discoverModels,
  selectDiscoveredModel,
  testModelConnection,
  testProfileConnection,
  testingProfileId,
  probeResults,
  toggleModality,
  toggleReasoning,
  toggleToolUse,
} = models;

/** 统一设置弹窗当前 tab（TASK-017）：默认打开「模型与 API」，保持原模型配置入口行为 */
const settingsTab = ref<SettingsTab>("models");

/** 打开设置弹窗：可指定落点 tab（缺省「模型与 API」），open/close 状态仍由 useModelProfiles 持有 */
function openSettings(tab: SettingsTab = "models") {
  settingsTab.value = tab;
  // 技能 tab：目录跟随工作区，打开时重拉（工作区可能在弹窗外切换过）
  if (tab === "skills") void fetchSkills(activeWorkspaceId.value || undefined);
  // 记忆 tab：清单跟随工作区，打开时重拉（TASK-180）
  if (tab === "memory") void fetchMemories();
  if (tab === "mcp") void fetchMcpServers();
  openModelSettings();
}

watch(settingsTab, (tab) => {
  if (!isModelSettingsOpen.value) return;
  if (tab === "skills") void fetchSkills(activeWorkspaceId.value || undefined);
  if (tab === "memory") void fetchMemories();
  if (tab === "mcp") void fetchMcpServers();
});

const {
  sessions,
  sessionsLoading,
  activeSessionId,
  fetchSessions,
  createSessionForPrompt,
  selectSession,
  renameSession,
  toggleArchiveSession,
  togglePinSession,
  askDeleteSession,
} = sessionsApi;

// 通知与审批收件箱装配收口 useConsoleNotifications（应用内栈 + 桌面镜像 + 跨会话轮询）；
// 行为细节见 composables/useConsoleNotifications.ts（自本文件平移，逻辑零变化）
const {
  notifications,
  notifOpen,
  onNotificationOpen,
  onNotifRead,
  onNotifAllRead,
  pendingDecisions,
  onDecide,
  onTurnApprove,
  onTurnDeny,
  startApprovalPolling,
  stopApprovalPolling,
} = useConsoleNotifications({
  sessions,
  workspaces,
  sessionRunningMap: chat.sessionRunningMap,
  getActiveSessionId: () => activeSessionId.value,
  submitApproval,
  onActivate: (item) => {
    if (item.id.startsWith("approval-")) {
      isRightSidebarCollapsed.value = false;
    } else if (item.id.startsWith("done-")) {
      const sess = sessions.value.find((x) => x.id === item.id.slice(5));
      if (sess) selectSession(sess);
    }
  },
});

// 成本用量数据域（TASK-075）：左栏 footer 用量弹层与消息区迷你占比条共享单实例
// TASK-056：会话级成本展示；sessionsApi 已声明（见上），惰性求值
const usage = useUsage({ getSessionId: () => sessionsApi?.activeSessionId?.value ?? "" });

/** 交互设置（命令菜单按其过滤用量入口；与左右侧栏读取同一 localStorage 偏好） */
const { settings: interactionSettings } = useInteractionSettings();
// Envoy 特使页签（envoy-orchestration-p1-design.md §4）：会话派发过特使才出现的
// 第四页签；角标 = 运行中数（询问中琥珀 ⚠）。轻量轮询只拉列表，5s 一拍。
const sessionEnvoyMeta = ref<{ hasAny: boolean; running: number; pendingAnswer: number }>({
  hasAny: false,
  running: 0,
  pendingAnswer: 0,
});
let envoyPollTimer: ReturnType<typeof setInterval> | undefined;
async function refreshEnvoyMeta(): Promise<void> {
  const sid = activeSessionId.value;
  if (!sid || !interactionSettings.value.showEnvoys) {
    sessionEnvoyMeta.value = { hasAny: false, running: 0, pendingAnswer: 0 };
    return;
  }
  const res = await listEnvoyMissions(sid);
  sessionEnvoyMeta.value = res
    ? {
        hasAny: res.missions.length > 0,
        running: res.counts.running,
        pendingAnswer: res.counts.pendingAnswer,
      }
    : { hasAny: false, running: 0, pendingAnswer: 0 };
}
watch(
  () => [activeSessionId.value, interactionSettings.value.showEnvoys] as const,
  ([sid, enabled]) => {
    if (envoyPollTimer) {
      clearInterval(envoyPollTimer);
      envoyPollTimer = undefined;
    }
    if (sid && enabled) {
      void refreshEnvoyMeta();
      envoyPollTimer = setInterval(() => void refreshEnvoyMeta(), 5_000);
    } else {
      sessionEnvoyMeta.value = { hasAny: false, running: 0, pendingAnswer: 0 };
    }
    // 会话切换后特使没了 → 从 envoy 页签回落对话
    if (mainViewTab.value === "envoy" && !sessionEnvoyMeta.value.hasAny) {
      mainViewTab.value = "chat";
    }
  },
  { immediate: true }
);
onUnmounted(() => {
  if (envoyPollTimer) clearInterval(envoyPollTimer);
});
/** 主区页签选项：特使位条件追加 + 角标后缀（询问 ⚠ 优先于运行计数） */
const mainTabOptions = computed(() => {
  const opts: Array<{ value: "chat" | "traj" | "ctx" | "envoy"; label: string }> = [
    { value: "chat", label: t("console.root.tabChat") },
    { value: "traj", label: t("console.root.tabTraj") },
    { value: "ctx", label: t("console.root.tabCtx") },
  ];
  if (interactionSettings.value.showEnvoys && sessionEnvoyMeta.value.hasAny) {
    const suffix = sessionEnvoyMeta.value.pendingAnswer
      ? ` ⚠${sessionEnvoyMeta.value.pendingAnswer}`
      : sessionEnvoyMeta.value.running > 0
        ? ` ·${sessionEnvoyMeta.value.running}`
        : "";
    opts.push({ value: "envoy", label: `${t("console.root.tabEnvoys")}${suffix}` });
  }
  return opts;
});

/* ==========================================================================
   全局命令面板与通知堆叠（TASK-076 F3）
   ========================================================================== */
const theme = useTheme();
const cmdOpen = ref(false);

function onGlobalKeydown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) {
    e.preventDefault();
    cmdOpen.value = !cmdOpen.value;
  }
}

const commands = computed<CommandItem[]>(() => {
  const list: CommandItem[] = [];
  list.push({ id: "new-chat", label: t("console.root.cmdNewChat"), group: t("console.root.groupSessions") });
  for (const sess of sessions.value.filter((x) => !x.archived && x.status !== "archived").slice(0, 8)) {
    list.push({ id: `session:${sess.id}`, label: t("console.root.cmdOpenSession", { title: sess.title }), group: t("console.root.groupSessions"), keywords: sess.title });
  }
  for (const w of workspaces.value) {
    list.push({ id: `ws:${w.id}`, label: t("console.root.cmdSwitchWorkspace", { name: w.name }), group: t("console.root.groupWorkspaces"), keywords: w.name });
  }
  for (const p of permissionModes.value) {
    list.push({ id: `perm:${p.id}`, label: t("console.root.cmdPermission", { label: p.label }), group: t("console.root.groupPermissions"), keywords: p.id });
  }
  const themes: Array<[ThemePreference, string]> = [["light", t("console.root.themeLight")], ["dark", t("console.root.themeDark")], ["system", t("console.root.themeSystem")]];
  for (const [v, label] of themes) {
    list.push({ id: `theme:${v}`, label: t("console.root.cmdTheme", { label }), group: t("console.root.groupAppearance") });
  }
  list.push({ id: "open-settings", label: t("console.root.cmdOpenSettings"), group: t("console.root.groupActions") });
  if (interactionSettings.value.showUsage) list.push({ id: "usage-panel", label: t("console.root.cmdOpenUsage"), group: t("console.root.groupActions") });
  list.push({ id: "compact", label: t("console.root.cmdCompact"), group: t("console.root.groupActions"), disabled: isNewChat.value || isRunning.value });
  list.push({ id: "stop", label: t("console.root.cmdStop"), group: t("console.root.groupActions"), danger: true, disabled: !isRunning.value });
  return list;
});

function onCommandSelect(item: CommandItem) {
  const id = item.id;
  if (id === "new-chat") {
    startNewChat();
  } else if (id.startsWith("session:")) {
    const sess = sessions.value.find((x) => x.id === id.slice(8));
    if (sess) selectSession(sess);
  } else if (id.startsWith("ws:")) {
    startNewChat(id.slice(3));
  } else if (id.startsWith("perm:")) {
    void onSelectPermission(id.slice(5));
  } else if (id.startsWith("theme:")) {
    theme.setPreference(id.slice(6) as ThemePreference);
  } else if (id === "open-settings") {
    isModelSettingsOpen.value = true;
  } else if (id === "usage-panel") {
    usageOpen.value = true;
  } else if (id === "compact") {
    void onCompactSession();
  } else if (id === "stop") {
    stopExecution();
  }
  cmdOpen.value = false;
}

/** 通知堆叠：需关注事件（审批到达 / 后台任务结束）为主，toast 留给即时反馈 */
/** 左栏 footer 用量弹层开关（全局窗口口径，自右栏 tab 迁入） */
const usageOpen = ref(false);
// 打开弹层即刷新：长时间 idle 后点开看到的是最新窗口汇总，而非上次挂载时的旧数
watch(usageOpen, (open) => {
  if (open) void usage.refresh();
});

const {
  chatTurns,
  planSteps,
  isPlanVisible,
  isPlanExpanded,
  completedStepsCount,
  currentRunningStep,
  isRunning,
  sessionRunningMap,
  contextUsed,
  contextLimit,
  sessionTokensUsed,
  ctxParts: streamCtxParts,
  resetTurns,
  sendPrompt,
  stopExecution,
} = chat;

/** 座位区数据：模型 / 权限（VaComposer seats） */
const composerModels = computed(() =>
  availableModels.value.map((m) => ({
    id: m.id,
    label: m.label,
    meta: m.meta,
    provider: m.provider,
    model: m.model,
  }))
);
const composerPermissions = computed(() =>
  permissionModes.value.map((p) => ({ id: p.id, label: p.label, desc: p.desc }))
);

/** 模式（mode-profile-design.md P0-b）：新会话起始页选择；"" = 全局（走全局配置兜底）。
 *  初值取面板设置的「新建默认」（localStorage），列表打开设置页时也会共享同一份数据源 */
const selectableModes = ref<ModeItem[]>([]);
const welcomeModeId = ref(localStorage.getItem("va.defaultModeId") || "global");
const welcomeModeLabel = computed(() => {
  if (!welcomeModeId.value) return t("console.root.modeSeatNone");
  return selectableModes.value.find((m) => m.id === welcomeModeId.value)?.name ?? t("console.root.modeSeatNone");
});
watch(
  isNewChat,
  (isNew) => {
    if (!isNew) return;
    void listModes().then((list) => {
      selectableModes.value = (list ?? []).filter((m) => m.selectable !== false);
      // 本地默认已被删除 → 回落全局
      if (welcomeModeId.value && !selectableModes.value.some((m) => m.id === welcomeModeId.value)) {
        welcomeModeId.value = "global";
      }
    });
  },
  { immediate: true }
);

/** 上下文窗口仪表分段：优先消费 usage 事件的协议级分段(system/tools/history)；
 *  无分段（旧服务端/沙箱演示流/新会话未运行）时降级为单段「对话历史」 */
const ctxParts = computed<ContextPart[]>(() =>
  streamCtxParts.value.length > 0
    ? streamCtxParts.value
    : [{ id: "history", label: t("console.root.ctxHistoryLabel"), tokens: contextUsed.value, kind: "history" }]
);

/** 压缩中：历史格子微光收缩（VaContextWindow 内置动画），按钮进入禁用态 */
const isCompacting = ref(false);

/** 成本迷你占比段已移除（原 TASK-075 消息流顶部占比条）：语义错位且观测不到，
 *  按模型分解统一由 UsagePanel 呈现（与 usage.byModelTokens 同一数据域） */

/** 流式间隙指示已移除（原 TASK-075 的 VaThinkingLoader）：与 AssistantTurn 轮内的
 *  思考折叠框占位 + 「正在分析中」光标重复——三重指示并存且观感差，轮内指示位置更准确 */

/* ---------- Composer 四段交互状态机（B2 迁移 TASK-117 P2：自内联段抽离至 composables/composer/，
 *  导出名与原局部名一致——模板与 handleSend 消费面零改动；交互逻辑首次可单测） ---------- */
const {
  attachments,
  composerAttachmentSource,
  snapshotForQueue,
  takeQueuedAttachments,
  clearAttachments,
  onRemoveAttachment,
  onFilesSelected,
} = useAttachments({ supportsImageInput });

const {
  messageQueue,
  enqueueMessage,
  onQueueRemove,
  onQueueSendNow,
  onQueueSendImmediately,
  onQueueEdit,
} = useMessageQueue({
  isRunning,
  isNewChat,
  onSend: (text: string, queueItemId?: string) => handleSend(text, queueItemId),
  onStop: stopExecution,
  takeQueuedAttachments,
  disposeAttachments,
});

const {
  skillOpen,
  skillOptions,
  skillActiveIdx,
  skillActiveSafe,
  skillAnchor,
  onSkillPick,
  onSkillKeydown,
} = useSlashSkills({
  composerText,
  composerRef,
  skills,
  fetchSkills,
  activeWorkspaceId,
});

const {
  mentionOpen,
  mentionFiles,
  mentionFilesLoading,
  mentionActiveIdx,
  mentionOptions,
  mentionActiveSafe,
  mentionAnchor,
  referencedFiles,
  onMentionPick,
  openMentionPanel,
  onMentionKeydown,
} = useMentions({
  composerText,
  composerRef,
  activeWorkspaceId,
  fetchWorkspaceFiles,
});

/** TASK-008 手动压缩：调服务端压缩接口 → 消费返回的新占用(totalTokens/parts)刷新仪表 → toast 释放量 */
async function onCompactSession() {
  if (isCompacting.value) return;
  const sid = activeSessionId.value;
  if (!sid || isNewChat.value) {
    vaToaster.add({ title: t("console.root.compactEmptySession"), kind: "info" });
    return;
  }
  if (isRunning.value) {
    vaToaster.add({ title: t("console.root.compactRunning"), kind: "warning" });
    return;
  }
  isCompacting.value = true;
  try {
    const result = await compactSession(sid, t);
    if (!result.compacted) {
      vaToaster.add({
        title: t("console.root.compactNotNeeded"),
        description: t("console.root.compactUsage", { tokens: formatTokens(result.totalTokens) }),
        kind: "info",
      });
      return;
    }
    // 压缩完成：直接消费服务端返回的新占用，仪表断崖回落（格子宽度过渡动画自动生效）
    contextUsed.value = result.totalTokens;
    streamCtxParts.value = result.parts?.length
      ? result.parts
      : [{ id: "history", label: t("console.root.ctxHistoryLabel"), tokens: result.totalTokens, kind: "history" }];
    vaToaster.add({
      title: t("console.root.compacted", { tokens: formatTokens(result.freed) }),
      description: t("console.root.compactedDesc", { count: result.compactedTurnCount }),
      kind: "success",
    });
  } catch (e) {
    vaToaster.add({
      title: t("console.root.compactFailed"),
      description: e instanceof Error ? e.message : String(e),
      kind: "danger",
    });
  } finally {
    isCompacting.value = false;
  }
}

/** 胶囊入口：切到「上下文」tab（子组件在 active 变真时自行拉快照） */
function openContextView() {
  mainViewTab.value = "ctx";
}

/** 审视面「在轨迹中定位」：轨迹台账按轮分组但没有程序化滚动锚点，先切视图并提示轮次 */
function onLocateContextTurn(turnIndex: number) {
  mainViewTab.value = "traj";
  vaToaster.add({
    title: t("console.root.switchedToTraj"),
    description: t("console.root.trajLocateDesc", { round: turnIndex + 1 }),
    kind: "info",
  });
}

/** 空态引导的工作区卡片（VaEmptyHero） */
const heroWorkspaces = computed(() =>
  workspaces.value.map((w) => ({ id: w.id, name: w.name, path: w.rootPath }))
);

/** 点击工作区卡 → 激活该工作区并进入新会话（内部触发 startNewChat） */
function onHeroCreateSession(wsId: string) {
  activateWorkspace(wsId);
}

// 会话级聚合轨迹（跨 turn；服务端事件自带轮次编号，台账按「第 N 轮」分组）
const sessionTrajEvents = computed(() => chatTurns.value.flatMap((t) => t.trajEvents || []));


// Context 仪表上限跟随当前选中模型档声明的窗口大小
// （与服务端 usage 事件携带的 contextWindow 同源；usage 事件到达时同样会覆盖）
watch(
  () => activeModelObj.value?.contextWindow,
  (w) => {
    if (w) chat.contextLimit.value = w;
  },
  { immediate: true }
);

/* ==========================================================================
   生命周期
   ========================================================================== */
onMounted(async () => {
  // 清理全局 toaster 遗留通知，确保控制台无静态/演示消息污染，仅承载真实运行时反馈
  vaToaster.state.toasts = [];

  // ⌘K / Ctrl+K 全局命令面板（TASK-076）
  window.addEventListener("keydown", onGlobalKeydown);
  window.addEventListener("keydown", onMentionKeydown, true);
  window.addEventListener("keydown", onSkillKeydown, true);
  startApprovalPolling();

  // 配置中心（TASK-028 面板数据；TASK-026 新建会话缺省权限模式，失败保持 review 兜底）
  await fetchConfig();

  await fetchWorkspaces();
  await fetchSessions();
  await fetchModelProfiles();
  void fetchTools();
  void fetchMcpServers();
  // 技能目录（TASK-097）：跟随当前工作区拉取（project 层随工作区不同）
  void fetchSkills(activeWorkspaceId.value || undefined);

  // 成本用量（TASK-075）：首拉窗口汇总与配额生效值；后续随窗口切换在面板内刷新
  void usage.refresh();
  void usage.refreshLimits();

  // 页面刷新后自动检测是否有正在执行中的会话，若有直接进入并重新连入输出流
  const runningSession = sessions.value.find((s) => s.isRunning);
  if (runningSession) {
    await onSelectSession(runningSession);
  }
});

/** 主区 tab 行的当前会话标题：活跃会话取其标题；新会话回落「新建会话」，空标题回落「未命名会话」 */
const activeSessionTitle = computed(() => sessionTitleOf(sessions.value, activeSessionId.value, t));

onUnmounted(() => {
  window.removeEventListener("keydown", onGlobalKeydown);
  window.removeEventListener("keydown", onMentionKeydown, true);
  window.removeEventListener("keydown", onSkillKeydown, true);
  stopApprovalPolling();
});

/* ==========================================================================
   消息操作（TASK-004）
   ========================================================================== */
function onFeedback(kind: "up" | "down" | null, reason?: string) {
  if (kind === null) return;
  vaToaster.add({
    title: kind === "up" ? t("console.root.feedbackUp") : t("console.root.feedbackDown"),
    description: reason,
    kind: "success",
  });
}

/** 重发：取该助手回复之前最近一条用户输入，原参数重新发起 */
function regenerateTurn(turnId: string) {
  if (isRunning.value) return;
  const idx = chatTurns.value.findIndex((t) => t.id === turnId);
  if (idx < 0) return;
  let prompt = "";
  for (let i = idx - 1; i >= 0; i--) {
    if (chatTurns.value[i].role === "user") {
      prompt = chatTurns.value[i].content;
      break;
    }
  }
  if (!prompt || !activeSessionId.value) return;
  void sendPrompt(prompt, {
    sessionId: activeSessionId.value,
    workspaceId: activeWorkspaceId.value,
    modelProfileId: activeModel.value,
    permission: activePermission.value,
    reasoningEffort: reasoningEffort.value || undefined,
  });
}

/* ==========================================================================
   用户动作编排
   ========================================================================== */
function startNewChat(targetWorkspaceId?: string) {
  if (targetWorkspaceId) {
    activeWorkspaceId.value = targetWorkspaceId;
  }
  activeSessionId.value = "";
  isNewChat.value = true;
  mainViewTab.value = "chat";
  // 新会话回到默认权限模式（配置中心 security.defaultPermissionMode）与默认模型档
  //（各会话的绑定由 session 字段恢复）
  activePermission.value = defaultPermission.value;
  resetModelToDefault();
  resetTurns();
  composerText.value = "";
  nextTick(() => composerRef.value?.focus());
}

/** 选择会话：加载历史后一并恢复会话绑定的权限模式与模型档 */
async function onSelectSession(s: SessionItem) {
  mainViewTab.value = "chat";
  await selectSession(s);
  // 恢复会话绑定的模型档（档位已被删除则保持当前选择）
  const mid = s.activeModelProfileId;
  if (mid && availableModels.value.some((m) => m.id === mid)) {
    activeModel.value = mid;
  }
}

/** 权限模式随会话绑定：更新本地值；会话中则持久化到服务端 */
async function onSelectPermission(id: string) {
  activePermission.value = id;
  const sid = activeSessionId.value;
  if (!sid || isNewChat.value) return;
  try {
    const updated = await patchSession(sid, { permission: id });
    if (updated) {
      const idx = sessions.value.findIndex((s) => s.id === sid);
      if (idx >= 0) sessions.value[idx] = updated;
    }
  } catch (e) {
    console.error("持久化权限模式失败:", e);
  }
}

/** 模型档随会话绑定：更新本地值；会话中则持久化到服务端 */
async function onSelectModel(id: string) {
  activeModel.value = id;
  const sid = activeSessionId.value;
  if (!sid || isNewChat.value) return;
  try {
    const updated = await patchSession(sid, { activeModelProfileId: id });
    if (updated) {
      const idx = sessions.value.findIndex((s) => s.id === sid);
      if (idx >= 0) sessions.value[idx] = updated;
    }
  } catch (e) {
    console.error("持久化模型档失败:", e);
  }
}

async function handleSend(promptOverride?: string, queueItemId?: string) {
  // 运行中入队（TASK-076 F2）：composer busy 不拦截 send，宿主排队、结束后自动下发
  if (isRunning.value) {
    const queued = (promptOverride ?? composerText.value).trim();
    if (!queued) return;
    // TASK-082：附件随队列项快照（含未读完图片的 File 引用，flush 时补读），
    // 快照后清空 composer chip——否则附件既丢在队列外、又错挂到下一条手动发送
    const snap = queueItemId
      ? takeQueuedAttachments(queueItemId) // flush 途中被重新入队：快照随迁不丢
      : promptOverride
        ? undefined
        : snapshotAttachments(composerAttachmentSource());
    const item = enqueueMessage(queued);
    if (snap) {
      snapshotForQueue(item.id, snap);
      if (!queueItemId && !promptOverride) attachments.value = []; // 所有权已转移给队列项
    }
    return;
  }

  // 附件内联（仅直接发送路径；队列 flush 走入队快照）
  let prompt = (promptOverride ?? composerText.value).trim();
  // @提及令牌展开：文本中仍存在的已插入引用 → 追加显式块（内联 @path 一并保留可读）
  const mentionBlocks = [...referencedFiles].filter((fp) => prompt.includes(`@${fp}`));
  if (mentionBlocks.length > 0) {
    prompt += mentionBlocks.map((fp) => `\n\n[@引用文件] ${fp}`).join(""); // va-i18n-allow: @提及令牌进 prompt 协议文本（发往模型），非 UI 渲染文案
    for (const fp of mentionBlocks) referencedFiles.delete(fp);
  }
  // 附件来源（TASK-082）：直发读 composer 实时态；队列 flush 读入队快照。
  // 图片先收集再清（视觉通道 P2：随请求 images 字段发送；含未读完的补读）
  const queuedSnap = queueItemId ? takeQueuedAttachments(queueItemId) : undefined;
  const attachSrc = queuedSnap ?? composerAttachmentSource();
  const skipAttachments = !!promptOverride && !queuedSnap; // 无快照的 promptOverride 路径不带附件（如重发）
  const turnImages = skipAttachments ? undefined : await collectTurnImages(attachSrc);
  const turnAttachments = skipAttachments ? undefined : collectTurnAttachments(attachSrc);
  if (!promptOverride && attachments.value.length > 0) {
    const prefix = buildAttachmentPrefix(attachSrc, t);
    prompt = prompt ? `${prefix}${prompt}` : prefix.trim();
    clearAttachments();
  } else if (queuedSnap) {
    const prefix = buildAttachmentPrefix(queuedSnap, t);
    if (prefix) prompt = prompt ? `${prefix}${prompt}` : prefix.trim();
    disposeAttachments(queuedSnap); // 快照已消费：释放对象 URL / 缓存
  }
  if (!prompt) return;

  // 确保存在可用工作区（无则引导系统选目录/手动创建）
  if (!(await ensureActiveWorkspace())) return;

  // 新会话首条消息：先创建服务端会话记录
  let currentSessionId = activeSessionId.value;
  if (isNewChat.value || !currentSessionId) {
    const newSess = await createSessionForPrompt({
      workspaceId: activeWorkspaceId.value,
      title: prompt.slice(0, 24),
      activeModelProfileId: activeModel.value,
      permission: activePermission.value,
      // 模式（mode-profile-design.md P0-b）：新建会话默认模式（面板内设置，localStorage 本地偏好）
      modeId: welcomeModeId.value && welcomeModeId.value !== "global" ? welcomeModeId.value : undefined,
    });
    if (newSess) {
      currentSessionId = newSess.id;
      isNewChat.value = false;
      // TASK-081：草稿槽（"" 键）已选档位随会话创建迁移到新会话 id——
      // 否则 sendPrompt 读取 reasoningEffort 时按新 id 求值无槽回落默认，选择静默丢失
      migrateSessionEffort("", newSess.id);
    }
  }

  composerText.value = "";
  // 发送任务：轨迹 tab 自动切回对话跟随输出；「上下文」是观测态，故意留在原处看水位上涨
  if (mainViewTab.value !== "ctx") mainViewTab.value = "chat";
  await sendPrompt(prompt, {
    sessionId: currentSessionId,
    workspaceId: activeWorkspaceId.value,
    modelProfileId: activeModel.value,
    permission: activePermission.value,
    reasoningEffort: reasoningEffort.value || undefined,
    images: turnImages,
    attachments: turnAttachments,
  });
}

function quickFillPrompt(text: string) {
  composerText.value = text;
  handleSend();
}

</script>

<template>
  <div class="va-console">
    <!-- 左侧边栏（TASK-045 dogfooding）：VaSessionTree 承载树交互，footer 挂设置入口 -->
    <ConsoleSidebar
      :workspaces="workspaces"
      :sessions="sessions"
      :loading="sessionsLoading && sessions.length === 0"
      :active-workspace-id="activeWorkspaceId"
      :active-session-id="activeSessionId"
      :is-new-chat="isNewChat"
      :session-running-map="sessionRunningMap"
      @start-new-chat="startNewChat"
      @select-session="onSelectSession"
      @pick-workspace="pickAndCreateWorkspace"
      @delete-workspace="askDeleteWorkspace"
      @rename-session="renameSession"
      @toggle-archive="toggleArchiveSession"
      @toggle-pin="togglePinSession"
      @delete-session="askDeleteSession"
      @open-settings="openSettings"
      :notifications="notifications"
      :notif-open="notifOpen"
      @update:notif-open="notifOpen = $event"
      :usage="usage"
      :usage-open="usageOpen"
      @update:usage-open="usageOpen = $event"
      @open-notification="onNotificationOpen"
      @read-notification="onNotifRead"
      @all-read="onNotifAllRead"
    />

    <!-- 中间交互区域 -->
    <main class="va-console__main">
      <!-- @提及 文件引用浮层（TASK-076 重构）：悬浮在输入框上方，不打断输入 -->
      <VaPopover
        v-model:open="mentionOpen"
        :anchor="mentionAnchor"
        placement="top-start"
        :offset="6"
        :close-on-outside-click="true"
        :close-on-escape="false"
      >
        <div class="va-console__mention" role="listbox" :aria-label="t('console.root.mentionAria')">
          <div v-if="mentionFilesLoading" class="va-console__mention-loading">
            <VaSkeleton v-for="i in 3" :key="i" :height="22" radius="6px" :width="i === 2 ? '84%' : '100%'" />
          </div>
          <template v-else-if="mentionOptions.length > 0">
            <button
              v-for="(fp, i) in mentionOptions"
              :key="fp"
              class="va-console__mention-item"
              :class="{ 'va-console__mention-item--active': i === mentionActiveSafe }"
              type="button"
              role="option"
              :aria-selected="i === mentionActiveSafe"
              @mouseenter="mentionActiveIdx = i"
              @click="onMentionPick(fp)"
            >
              <span class="va-console__mention-path">{{ fp }}</span>
            </button>
          </template>
          <p v-else class="va-console__mention-empty">
            {{ t('console.root.mentionEmpty') }}
          </p>
        </div>
      </VaPopover>

      <!-- /技能 斜杠提及浮层（TASK-098）：镜像 @ 浮层定位，选中插入 /<name> 令牌 -->
      <VaPopover
        v-model:open="skillOpen"
        :anchor="skillAnchor"
        placement="top-start"
        :offset="6"
        :close-on-outside-click="true"
        :close-on-escape="false"
      >
        <div class="va-console__mention" role="listbox" :aria-label="t('console.root.skillsAria')">
          <template v-if="skillOptions.length > 0">
            <button
              v-for="(sk, i) in skillOptions"
              :key="sk.name"
              class="va-console__mention-item"
              :class="{ 'va-console__mention-item--active': i === skillActiveSafe }"
              type="button"
              role="option"
              :aria-selected="i === skillActiveSafe"
              @mouseenter="skillActiveIdx = i"
              @click="onSkillPick(sk.name)"
            >
              <span class="va-console__mention-path">/{{ sk.name }}</span>
              <span class="va-console__mention-desc">{{ sk.description }}</span>
            </button>
          </template>
          <p v-else class="va-console__mention-empty">
            {{ t('console.root.skillsEmpty') }}
          </p>
        </div>
      </VaPopover>

      <!-- ⌘K 命令面板（TASK-076 F3；hide-trigger 无可见入口，hotkey 全局监听）；
           通知铃铛已迁移至左侧边栏 footer（设置按钮左侧） -->
      <VaCommandMenu
        v-model:open="cmdOpen"
        :commands="commands"
        :trigger-label="t('console.root.commandTrigger')"
        hotkey="⌘K"
        hide-trigger
        @select="onCommandSelect"
      />
      <!-- 场景 A：新建会话 / 欢迎界面（VaEmptyHero 空态引导） -->
      <section v-if="isNewChat" class="va-console__welcome-view">
        <div class="va-console__welcome-hero">
          <VaEmptyHero
            :workspaces="heroWorkspaces"
            :title="t('console.root.heroTitle')"
            :description="t('console.root.heroDescription')"
            @create-session="onHeroCreateSession"
          />

          <!-- 上移至中间偏上的输入框容器 -->
          <div class="va-console__welcome-composer-box">
            <!-- 无工作区引导条（0.9 实测缺陷：此前发送静默失败，用户不知道要先有工作区）：
                 不禁用发送（「发送 → 选目录 → 自动继续」是合法流畅路径），只给预期 -->
            <div v-if="workspaces.length === 0" class="va-console__ws-guide" data-testid="ws-guide">
              <span>{{ t('console.root.wsGuide') }}</span>
              <button class="va-console__ws-guide-btn" type="button" @click="pickAndCreateWorkspace">
                {{ t('console.root.wsGuideCreate') }}
              </button>
            </div>
            <VaComposer
              ref="composerRef"
              v-model:text="composerText"
              :placeholder="t('console.root.composerPlaceholderNew')"
              :disabled="isRunning"
              :max-height="180"
              :models="composerModels"
              :model="activeModel"
              :permissions="composerPermissions"
              :permission="activePermission"
              attachable
              :attachments="attachments"
              :mention-paths="mentionFiles"
              @send="() => handleSend()"
              @update:model="onSelectModel"
              @update:permission="onSelectPermission"
              @files-selected="onFilesSelected"
              @remove-attachment="onRemoveAttachment"
            >
              <template #actions>
                <!-- 上下文窗口仪表（VaContextWindow，点击展开分段面板；VaPopover 托管定位/外部点击/Esc） -->
                <!-- 模式（mode-profile-design.md P0-b）：新会话在起始页选择，随首条消息建会话时生效 -->
                <VaPopover placement="top-start" :offset="8">
                  <template #trigger>
                    <button class="va-console__seat-btn" type="button">
                      <Layers :size="12" />
                      <span class="va-console__seat-text">{{ welcomeModeLabel }}</span>
                      <ChevronDown :size="11" />
                    </button>
                  </template>
                  <div class="va-console__mode-panel">
                    <button
                      v-for="m in selectableModes"
                      :key="m.id"
                      class="va-console__mode-item"
                      :class="{ 'va-console__mode-item--on': welcomeModeId === m.id }"
                      type="button"
                      @click="welcomeModeId = m.id"
                    >
                      {{ m.name }}
                    </button>
                  </div>
                </VaPopover>

                <VaPopover placement="top-start" :offset="8">
                  <template #trigger>
                    <button class="va-console__seat-btn" type="button">
                      <History :size="12" />
                      <span class="va-console__seat-text">Context: {{ formatTokens(contextUsed) }} / {{ formatTokens(contextLimit) }}</span>
                      <span class="va-console__seat-text" :title="t('console.root.sessionTokensTitle')">· Session: {{ formatTokens(sessionTokensUsed) }}</span>
                      <ChevronDown :size="11" />
                    </button>
                  </template>
                  <div class="va-console__ctx-panel">
                    <VaContextWindow
                      :parts="ctxParts"
                      :capacity="contextLimit"
                      :removable="false"
                      :compacting="isCompacting"
                      @compact="onCompactSession"
                    />
                    <!-- 数字 → 内容的自然出口：完整清单在主区「上下文」tab -->
                    <button class="va-console__ctx-open" type="button" @click="openContextView">
                      <span>{{ t('console.root.openFullContext') }}</span>
                      <ArrowRight :size="12" aria-hidden="true" />
                    </button>
                  </div>
                </VaPopover>

                <!-- 推理档位（能力运行时 P1）：仅当模型声明 supportedEfforts 时渲染；
                     读取侧兜底——会话未选择回落 defaultEffort，切模型后旧值非法同样回落 -->
                <ReasoningEffortMenu
                  v-if="reasoningEffortOptions.length"
                  :options="reasoningEffortOptions"
                  :model-value="reasoningEffort"
                  @select="setReasoningEffort"
                />
              </template>
              <template #trailing>
                <ComposerMenu
                  :workspace-id="activeWorkspaceId"
                  @ref-file="openMentionPanel"
                  @clear="composerText = ''"
                  @insert="(text) => (composerText += text)"
                  @open-command-menu="cmdOpen = true"
                />
              </template>
          </VaComposer>

            <!-- 快捷提示词 Chip 建议 -->
            <div class="va-console__suggestions">
              <span class="va-console__sug-label">{{ t('console.root.sugLabel') }}</span>
              <button
                class="va-console__chip"
                type="button"
                @click="quickFillPrompt(t('console.root.sugPromptAuth'))"
              >
                {{ t('console.root.sugAuth') }}
              </button>
              <button
                class="va-console__chip"
                type="button"
                @click="quickFillPrompt(t('console.root.sugPromptSecurity'))"
              >
                {{ t('console.root.sugSecurity') }}
              </button>
              <button
                class="va-console__chip"
                type="button"
                @click="quickFillPrompt(t('console.root.sugPromptE2e'))"
              >
                {{ t('console.root.sugE2e') }}
              </button>
              <button
                class="va-console__chip"
                type="button"
                @click="quickFillPrompt(t('console.root.sugPromptArch'))"
              >
                {{ t('console.root.sugArch') }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- 场景 B：聊天与执行流视图（聊天区 + 右侧栏） -->
      <div v-else class="va-console__chat-layout">
      <section class="va-console__chat-view">
        <!-- 主区 tab 行：当前会话标题居左（主标识，长标题截断、悬浮见全名）+ 视图切换靠右 -->
        <div class="va-console__main-tabbar">
          <!-- 标题元素常驻：加载期内容为空串（sessionTitleOf 加载窗口语义），tab 不位移 -->
          <h2 class="va-console__main-tabbar-title" :title="activeSessionTitle">{{ activeSessionTitle }}</h2>
          <VaSegmentedControl
            v-model="mainViewTab"
            :options="mainTabOptions"
            :aria-label="t('console.root.mainViewAria')"
          />
        </div>

        <!-- 对话视图：消息瀑布流（B2+TASK-117 P1：滚动/锚点/折叠经 ConsoleChatView 承接） -->
        <div v-show="mainViewTab === 'chat'" class="va-console__stream-wrap">
          <ConsoleChatView
            ref="chatViewComp"
            :turns="chatTurns"
            :is-running="isRunning"
            :active="true"
            @approve="onTurnApprove"
            @deny="onTurnDeny"
            @regenerate="regenerateTurn"
            @feedback="onFeedback"
          />
        </div>

        <!-- 轨迹视图：三泳道台账 + 时间线（宽幅去卡片化 + 主从详情） -->
        <div v-show="mainViewTab === 'traj'" class="va-console__traj-view">
          <VaTrajectory
            v-if="sessionTrajEvents.length > 0"
            :events="sessionTrajEvents"
            :ledger-max-height="undefined"
            :bordered="false"
            split-detail
          />
          <div v-else class="va-console__traj-empty">
            <Route :size="20" />
            <p>{{ t('console.root.trajEmpty') }}</p>
            <small>{{ t('console.root.trajEmptyHint') }}</small>
          </div>
        </div>

        <!-- 上下文视图：数据域与交互在 ConsoleContextTab，这里只传会话/实时水位/运行态 -->
        <div v-show="mainViewTab === 'ctx'" class="va-console__ctx-view">
          <ConsoleContextTab
            :session-id="activeSessionId"
            :active="mainViewTab === 'ctx'"
            :running="isRunning"
            :compacting="isCompacting"
            :live-parts="ctxParts"
            :live-used="contextUsed"
            :live-limit="contextLimit"
            @compact="onCompactSession"
            @locate-turn="onLocateContextTurn"
          />
        </div>

        <!-- 特使视图：台账 + 详情（数据域 ConsoleEnvoysTab 自含；3s 轮询） -->
        <div v-show="mainViewTab === 'envoy'" class="va-console__envoy-view">
          <ConsoleEnvoysTab
            :session-id="activeSessionId ?? ''"
            :active="mainViewTab === 'envoy'"
          />
        </div>

        <!-- 输入框上方的任务执行计划 -->
        <DockedPlanBar
          v-if="isPlanVisible"
          :copy="wbT"
          :steps="planSteps"
          :completed="completedStepsCount"
          :running="currentRunningStep"
          :expanded="isPlanExpanded"
          @toggle="isPlanExpanded = !isPlanExpanded"
        />

        <!-- 底部固定输入框 -->
        <div class="va-console__bottom-composer">
          <!-- 运行中入队可视化（TASK-076 F2：VaQueueDock） -->
          <VaQueueDock
            v-if="messageQueue.length > 0"
            class="va-console__queuedock"
            :items="messageQueue"
            @remove="onQueueRemove"
            @send-now="onQueueSendNow"
            @send-immediately="onQueueSendImmediately"
            @edit="onQueueEdit"
          />
          <VaComposer
            ref="composerRef"
            v-model:text="composerText"
            :placeholder="t('console.root.composerPlaceholder')"
            :busy="isRunning"
            :models="composerModels"
            :model="activeModel"
            :permissions="composerPermissions"
            :permission="activePermission"
            attachable
            :attachments="attachments"
            :mention-paths="mentionFiles"
            @send="() => handleSend()"
            @stop="stopExecution"
            @update:model="onSelectModel"
            @update:permission="onSelectPermission"
            @files-selected="onFilesSelected"
            @remove-attachment="onRemoveAttachment"
          >
            <template #actions>
              <!-- 上下文窗口仪表（VaContextWindow，点击展开分段面板；VaPopover 托管定位/外部点击/Esc） -->
              <VaPopover placement="top-start" :offset="8">
                <template #trigger>
                  <button class="va-console__seat-btn" type="button">
                    <History :size="12" />
                    <span class="va-console__seat-text">Context: {{ formatTokens(contextUsed) }} / {{ formatTokens(contextLimit) }}</span>
                      <span class="va-console__seat-text" :title="t('console.root.sessionTokensTitle')">· Session: {{ formatTokens(sessionTokensUsed) }}</span>
                    <ChevronDown :size="11" />
                  </button>
                </template>
                <div class="va-console__ctx-panel">
                  <VaContextWindow
                    :parts="ctxParts"
                    :capacity="contextLimit"
                    :removable="false"
                    :compacting="isCompacting"
                    @compact="onCompactSession"
                  />
                  <button class="va-console__ctx-open" type="button" @click="openContextView">
                    <span>{{ t('console.root.openFullContext') }}</span>
                    <ArrowRight :size="12" aria-hidden="true" />
                  </button>
                </div>
              </VaPopover>

              <!-- 推理档位（能力运行时 P1）：仅当模型声明 supportedEfforts 时渲染；
                   读取侧兜底——会话未选择回落 defaultEffort，切模型后旧值非法同样回落 -->
              <ReasoningEffortMenu
                v-if="reasoningEffortOptions.length"
                :options="reasoningEffortOptions"
                :model-value="reasoningEffort"
                @select="setReasoningEffort"
              />
            </template>
            <template #trailing>
              <ComposerMenu
                :workspace-id="activeWorkspaceId"
                @ref-file="openMentionPanel"
                @clear="composerText = ''"
                @insert="(text) => (composerText += text)"
                @open-command-menu="cmdOpen = true"
              />
            </template>
          </VaComposer>
        </div>
      </section>

      <!-- 右侧栏：跨会话 HITL 待审批收件箱（轨迹已迁入主区 tab） -->
      <ConsoleRightSidebar
        v-if="!isRightSidebarCollapsed"
        :decisions="pendingDecisions"
        :workspace-id="activeWorkspaceId"
        @decide="onDecide"
        @collapse="isRightSidebarCollapsed = true"
      />
      <VaTooltip v-else :content="t('console.root.expandSidebar')" placement="left">
        <button
          class="va-console__rsb-reopen"
          type="button"
          :aria-label="t('console.root.expandSidebar')"
          @click="isRightSidebarCollapsed = false"
        >
          <PanelRight :size="15" />
          <span
            v-if="pendingDecisions.length > 0"
            class="va-console__rsb-badge"
            :aria-label="t('console.root.pendingApprovalCount')"
          >{{ pendingDecisions.length }}</span>
        </button>
      </VaTooltip>
      </div>
    </main>

    <!-- 统一设置弹窗（TASK-017/039）：VaDialog 外壳 + 左导航，面板按 tab 插槽分发；open 受控 -->
    <SettingsModal
      :open="isModelSettingsOpen"
      v-model:active-tab="settingsTab"
      @close="closeModelSettings"
    >
      <template #models>
        <ModelProfilesPanel
          :providers="providers"
          :selected-provider-id="selectedProviderId"
          :is-creating-provider="isCreatingProvider"
          :current-provider="currentProvider"
          :current-provider-models="currentProviderModels"
          :provider-form="providerForm"
          :model-draft="modelDraft"
          :is-creating-model="isCreatingModel"
          :show-api-key="showApiKey"
          :is-testing-connection="isTestingConnection"
          :testing-profile-id="testingProfileId"
          :probe-results="probeResults"
          @test-model="testProfileConnection"
          :is-discovering="isDiscovering"
          :test-status="testStatus"
          :discovered-models="discoveredModels"
          :discovered-items="discoveredItems"
          :is-verifying-capabilities="isVerifyingCapabilities"
          :capability-verdicts="capabilityVerdicts"
          @close="closeModelSettings"
          @select-provider="selectProvider"
          @create-provider="startCreateProvider"
          @delete-provider="deleteProvider"
          @create-model="startCreateModel"
          @edit-model="editModel"
          @delete-model="deleteModel"
          @cancel-model-edit="cancelModelEdit"
          @save-provider="saveProvider"
          @save-model="saveModel"
          @test="testModelConnection"
          @discover="discoverModels"
          @select-model="selectDiscoveredModel"
          @provider-kind-change="onProviderKindChange"
          @update:show-api-key="showApiKey = $event"
          @toggle-modality="toggleModality"
          @toggle-reasoning="toggleReasoning"
          @toggle-tool-use="toggleToolUse"
          @verify-capabilities="verifyCapabilities"
        />
      </template>
      <template #modes>
        <ModesPanel
          :active-session-id="activeSessionId ?? undefined"
          :session-running="sessions.find((s) => s.id === activeSessionId)?.isRunning === true"
        />
      </template>
      <template #appearance>
        <AppearancePanel />
      </template>
      <template #interaction>
        <InteractionPanel />
      </template>
      <template #tools>
        <ToolsPanel
          :tools="tools"
          :loading="toolsLoading"
          :load-error="toolsError"
          :memory-generate="configNs('memory')?.values?.generate !== false"
          :memory-use="configNs('memory')?.values?.use === true"
          @toggle="onToggleTool"
          @toggle-memory="(key, value) => void onConfigPatch('memory', key, value)"
          @open-mcp="settingsTab = 'mcp'"
        />
      </template>
      <template #skills>
        <div class="va-settings__panel va-settings__panel--skills">
          <div class="va-settings__section">
            <VaSkillsPanel
              :skills="skills"
              :loading="skillsLoading"
              :load-error="skillsError"
              :workspace-name="activeWorkspaceName"
              @toggle="onToggleSkill"
            />
          </div>
        </div>
      </template>
      <template #memory>
        <div class="va-settings__panel va-settings__panel--skills">
          <div class="va-settings__section">
            <!-- 注入开关与限额（config memory 命名空间，TASK-178 起表驱动渲染） -->
            <div class="va-settings__config-block">
              <div class="va-settings__config-block-head">
                <div class="va-settings__section-title">{{ configNs('memory')?.title ?? "" }}</div>
                <p class="va-console__modal-sub" style="margin-top: 2px">
                  {{ configNs('memory')?.description ?? "" }}{{ t('console.root.configPersistHint') }}
                </p>
              </div>
              <ConfigPanel
                :namespace="configNs('memory')"
                :loading="false"
                :load-error="''"
                :embedded="true"
                @patch="(key, value) => onConfigPatch('memory', key, value)"
                @reset="onConfigReset('memory')"
              />
            </div>
            <!-- 记忆清单管理：面板开关即注入开关（memory.use），默认关闭（opt-in，拍板结论 2） -->
            <p v-if="memoriesError" class="va-settings__tools-error">{{ memoriesError }}</p>
            <p v-else-if="memoriesLoading" class="va-settings__tools-loading">{{ t('console.root.configLoading') }}</p>
            <VaMemoryPanel
              :memories="memories"
              :undo-ms="6000"
              :enabled="configNs('memory')?.values?.use === true"
              @update:enabled="(v: boolean) => void onConfigPatch('memory', 'use', v)"
              @edit="(id: string, text: string) => void onEditMemory(id, text)"
              @pause="(id: string, paused: boolean) => void onPauseMemory(id, paused)"
              @forget="(id: string) => void onForgetMemory(id)"
              @restore="(items) => void onRestoreMemory(items)"
            />
          </div>
        </div>
      </template>
      <template #mcp>
        <McpPanel
          :supported="mcpSupported"
          :config-path="mcpConfigPath"
          :servers="mcpServers"
          :tools="tools"
          :loading="mcpLoading"
          :saving="mcpSaving"
          :load-error="mcpError"
          :busy-map="mcpBusyMap"
          @refresh="fetchMcpServers"
          @add="(payload, done) => void addMcpServer(payload).then(done)"
          @edit="(name, patch, done) => void editMcpServer(name, patch).then(done)"
          @import="(items, done) => void importMcpServers(items).then(done)"
          @toggle="toggleMcpServer"
          @reconnect="reconnectMcp"
          @remove="removeMcpServer"
          @toggle-tool="onToggleTool"
        />
      </template>
      <template #execution>
        <div class="va-settings__panel va-settings__panel--config">
          <div class="va-settings__section va-settings__section--grouped">
            <p v-if="configError" class="va-settings__tools-error">{{ configError }}</p>
            <p v-else-if="configLoading" class="va-settings__tools-loading">{{ t('console.root.configLoading') }}</p>
            <template v-else>
              <div
                v-for="nsId in ['execution', 'envoy', 'tools', 'finops'] as const"
                :key="nsId"
                class="va-settings__config-block"
              >
                <div class="va-settings__config-block-head">
                  <div class="va-settings__section-title">{{ configNs(nsId)?.title ?? "" }}</div>
                  <p class="va-console__modal-sub" style="margin-top: 2px">
                    {{ configNs(nsId)?.description ?? "" }}{{ t('console.root.configPersistHint') }}
                  </p>
                </div>
                <ConfigPanel
                  :namespace="configNs(nsId)"
                  :loading="false"
                  :load-error="''"
                  :embedded="true"
                  @patch="(key, value) => onConfigPatch(nsId, key, value)"
                  @reset="onConfigReset(nsId)"
                />
              </div>
            </template>
          </div>
        </div>
      </template>
      <template #security>
        <ConfigPanel
          :namespace="configNs('security')"
          :loading="configLoading"
          :load-error="configError"
          @patch="(key, value) => onConfigPatch('security', key, value)"
          @reset="onConfigReset('security')"
        />
      </template>
      <template #prompt>
        <ConfigPanel
          :namespace="configNs('prompt')"
          :loading="configLoading"
          :load-error="configError"
          @patch="(key, value) => onConfigPatch('prompt', key, value)"
          @reset="onConfigReset('prompt')"
        />
      </template>
      <template #channel>
        <ChannelPanel />
      </template>
    </SettingsModal>

    <!-- 全局通知宿主（反馈/系统提示） -->
    <VaToaster />
    <!-- vaConfirm 渲染宿主：删除工作区/会话等危险操作的模态确认（alertdialog） -->
    <VaConfirmHost />
    <!-- askText 渲染宿主：系统选目录不可用时的手动路径输入（替代原生 prompt） -->
    <TextPromptHost />
  </div>
</template>

<style src="./console/styles/console.css"></style>
<!-- 外观设置域样式（按域拆分第一步；经入口聚合进产物，check:console-css 按聚合产物校验） -->
<style src="./console/styles/appearance.css"></style>
