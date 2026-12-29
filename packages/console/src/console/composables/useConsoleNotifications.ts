/**
 * 通知与审批收件箱装配（自 Console.vue 平移，行为保持一致）：
 * - 应用内通知栈（20 条上限）+ 桌面镜像咽喉（useDesktopNotifications）；
 * - 审批收件箱数据面：跨会话轮询 /api/action/suspended（10s）+ 决策提交反馈；
 * - 事件源两个：新审批到达（自动弹面板）/ 会话运行结束（后台会话进栈，
 *   当前会话切走时绕过栈直接走桌面镜像——见 done watch 注释）。
 *
 * 宿主注入面：会话/工作区列表（来源标签与跳转）、运行态图（完成事件源）、
 * 活跃会话 getter、审批提交（useApprovals#submitApproval 直通）、通知点击
 * 跳转（应用内 open 与桌面通知 onclick 共用同一路由语义）。
 */
import { ref, watch, type Ref } from "vue";
import { vaToaster, type Decision, type NotificationItem } from "@vuagent/ui";
import { listSuspendedActions } from "../api/client";
import { createDesktopNotificationMirror } from "./useDesktopNotifications";
import { mapSuspendedToDecisions } from "./useApprovals";
import { useConsoleCopy } from "../locale";
import type { SessionItem, WorkspaceItem } from "../types";

export interface ConsoleNotificationsOptions {
  /** 会话列表：完成通知找标题 / done 跳转兜底 */
  sessions: Ref<SessionItem[]>;
  /** 工作区列表：审批来源标签组装「工作区-会话」 */
  workspaces: Ref<WorkspaceItem[]>;
  /** 跨会话运行态（useChatStream#sessionRunningMap，会话完成事件源） */
  sessionRunningMap: Map<string, boolean>;
  /** 当前活跃会话 id */
  getActiveSessionId: () => string;
  /** 审批决策提交（useApprovals#submitApproval 直通，收件箱与会话内审批卡共用） */
  submitApproval: (actionId: string, approved: boolean, note?: string) => Promise<boolean>;
  /**
   * 通知点击宿主跳转：应用内 open（标已读后）与桌面通知 onclick 走同一语义——
   * Console 侧按 id 前缀路由（approval- 开右栏 / done- 跳会话）
   */
  onActivate: (item: NotificationItem) => void;
}

export function useConsoleNotifications(options: ConsoleNotificationsOptions) {
  const { t } = useConsoleCopy();

  /* ---------- 应用内通知栈 ---------- */
  const notifications = ref<NotificationItem[]>([]);
  const notifOpen = ref(false);

  /** 桌面通知镜像器（点击回跳与 onNotificationOpen 同一路由语义） */
  function onNotificationOpen(item: NotificationItem) {
    item.unread = false;
    options.onActivate(item);
  }
  const desktopMirror = createDesktopNotificationMirror({ onActivate: onNotificationOpen });

  function pushNotification(item: NotificationItem) {
    notifications.value.unshift(item);
    if (notifications.value.length > 20) notifications.value.length = 20;
    // 桌面镜像（P0）：设置开启 + 权限授予 + 页面不可见时才发系统通知
    desktopMirror.mirror(item);
  }

  function onNotifRead(id: string) {
    const n = notifications.value.find((x) => x.id === id);
    if (n) n.unread = false;
  }
  function onNotifAllRead() {
    for (const n of notifications.value) n.unread = false;
  }

  /* ---------- 审批收件箱数据面（跨会话轮询） ---------- */
  const pendingDecisions = ref<Decision[]>([]);
  let pendingPollTimer: ReturnType<typeof setInterval> | undefined;

  async function refreshPendingActions() {
    try {
      // 传入旧列表：轮询重建时沿用各条目的展开态（不被 10s 刷新折回）；
      // 第四参注入解析器——收件箱跨会话，条目标明归属：工作区-会话（会话无归属工作区时退会话名，已删回退短 id）
      pendingDecisions.value = mapSuspendedToDecisions(
        await listSuspendedActions(),
        pendingDecisions.value,
        t,
        (sid) => {
          const sess = options.sessions.value.find((s) => s.id === sid);
          if (!sess) return undefined;
          const title = sess.title || sess.id.slice(0, 8);
          const wsName = options.workspaces.value.find((w) => w.id === sess.workspaceId)?.name;
          return wsName ? `${wsName}-${title}` : title;
        }
      );
    } catch (e) {
      console.error("拉取待审批列表失败:", e);
    }
  }

  /** 收件箱决策：按真实提交结果反馈（422/409/已处理等失败不得弹「已批准」误导） */
  async function onDecide(decision: Decision, answer: "primary" | "secondary") {
    const ok = await options.submitApproval(decision.id, answer === "primary");
    vaToaster.add({
      title: ok ? (answer === "primary" ? t("console.root.approvedExecution") : t("console.root.deniedAction")) : t("console.root.decisionFailed"),
      description: ok ? decision.title : t("console.root.decisionFailedDesc"),
      kind: ok && answer === "primary" ? "success" : "warning",
    });
    await refreshPendingActions();
  }

  /** 会话内审批卡决策（入口 B）：同样补一次收件箱即时刷新，消除 ≤10s 轮询窗口期的陈旧条目 */
  async function onTurnApprove(actionId: string) {
    await options.submitApproval(actionId, true);
    await refreshPendingActions();
  }
  async function onTurnDeny(actionId: string, reason?: string) {
    await options.submitApproval(actionId, false, reason);
    await refreshPendingActions();
  }

  /** onMounted 调用：首拉 + 跨会话挂起审批轮询（suspended 事件只在对应会话的流里，收件箱需主动拉取） */
  function startApprovalPolling(): void {
    void refreshPendingActions();
    pendingPollTimer = setInterval(() => void refreshPendingActions(), 10_000);
  }
  /** onUnmounted 调用 */
  function stopApprovalPolling(): void {
    if (pendingPollTimer !== undefined) clearInterval(pendingPollTimer);
  }

  /* ---------- 事件源一：新审批到达（自动弹面板） ---------- */
  const seenApprovalIds = new Set<string>();
  watch(
    pendingDecisions,
    (list) => {
      for (const d of list) {
        const aid = String(d.id);
        if (!aid || seenApprovalIds.has(aid)) continue;
        seenApprovalIds.add(aid);
        pushNotification({
          id: `approval-${aid}`,
          title: t("console.root.notifApprovalTitle"),
          body: d.detail || d.title || t("console.root.notifApprovalBody"),
          kind: "warning",
          createdAt: Date.now(),
          unread: true,
        });
        notifOpen.value = true;
      }
    },
    { deep: true }
  );

  /* ---------- 事件源二：会话运行结束。两条路分维度——
     后台会话：进应用内通知栈（铃铛可见 + 点击跳转），桌面镜像随 pushNotification 附带；
     当前会话：用户切走窗口时它完成是最典型的桌面通知场景，但进应用内栈只会在
     回来时制造未读噪音——绕过栈直接走桌面镜像（mirror 自带「页面不可见」门，
     用户其实没离开时不会发）。 */
  const prevRunningMap = new Map<string, boolean>();
  watch(
    () => [...options.sessionRunningMap.entries()],
    (entries) => {
      for (const [sid, running] of entries) {
        const prev = prevRunningMap.get(sid);
        prevRunningMap.set(sid, running);
        if (prev !== true || running !== false) continue;
        const sess = options.sessions.value.find((x) => x.id === sid);
        const item: NotificationItem = {
          id: `done-${sid}`,
          title: t("console.root.notifDoneTitle"),
          body: t("console.root.notifDoneBody", { title: sess?.title ?? sid }),
          kind: "success",
          createdAt: Date.now(),
          unread: true,
        };
        if (sid !== options.getActiveSessionId()) {
          pushNotification(item);
        } else {
          desktopMirror.mirror(item);
        }
      }
    }
  );

  return {
    notifications,
    notifOpen,
    onNotificationOpen,
    onNotifRead,
    onNotifAllRead,
    pendingDecisions,
    refreshPendingActions,
    onDecide,
    onTurnApprove,
    onTurnDeny,
    startApprovalPolling,
    stopApprovalPolling,
  };
}
