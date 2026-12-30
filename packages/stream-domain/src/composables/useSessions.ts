/**
 * 会话数据域：列表 / 历史 Turn 解包 / 断线重连选会话 / 重命名 / 归档 / 删除
 * 从原 Console.vue 会话逻辑平移；聊天流状态通过注入的 chat (ChatStreamApi) 协作
 */
import { computed, ref } from "vue";
import { identityCopy, type VaCopyFn } from "../locale.js";
import type { Ref } from "vue";
import {
  createSessionApi,
  deleteSessionById,
  getSessionDetail,
  listSessions,
  patchSession,
} from "../api/client.js";
import { rebuildBlocksFromHistory } from "../stream/blocks.js";
import type { ConfirmOptions } from "@vuagent/ui";
import type { ChatStreamApi } from "./useChatStream";
import type { ScrollToBottomOptions } from "@vuagent/ui";
import type { TurnView, SessionItem, PlanStep } from "../types";

export interface SessionsOptions {
  chat: ChatStreamApi;
  isNewChat: Ref<boolean>;
  activeWorkspaceId: Ref<string>;
  /** 当前会话绑定的权限模式（切换会话时从 session.permission 恢复） */
  activePermission: Ref<string>;
  /** 种子消息里展示的工作区路径（原 currentWorkspace.value?.rootPath） */
  getWorkspaceRootPath: () => string;
  /** 切换会话/加载历史后用 { force: true } 强制回底 */
  scrollToBottom: (options?: ScrollToBottomOptions) => void;
  /** 删除的是当前激活会话时回调（原 startNewChat） */
  onActiveDeleted: () => void;
  /**
   * 模态确认交互注入（P1-S6；原实现直用 @vuagent/ui 模态确认组件）：
   * 缺省 no-op 恒 false（fail-closed，删除永不执行）——宿主装配传入真实实现。
   */
  confirm?: (options: ConfirmOptions) => Promise<boolean>;
}

export function useSessions(options: SessionsOptions, copy: VaCopyFn = identityCopy) {
  const t = copy;
  const { chat } = options;

  const sessions = ref<SessionItem[]>([]);
  const activeSessionId = ref("");

  const activeSessions = computed(() => {
    return sessions.value.filter((s) => !s.archived && s.status !== "archived");
  });

  const archivedSessions = computed(() => {
    return sessions.value.filter((s) => s.archived || s.status === "archived");
  });

  const sessionsLoading = ref(false);
  /** 会话切换请求序号：防止较慢返回的旧会话详情覆盖当前已切换的会话视图 */
  let selectRequestSeq = 0;

  /**
   * 拉取会话列表
   * @param options.silent 是否静默刷新（缺省当内存中已有会话数据时自动静默，避免打翻重挂会话树骨架屏）
   */
  async function fetchSessions(options?: { silent?: boolean }) {
    const isSilent = options?.silent ?? sessions.value.length > 0;
    if (!isSilent) {
      sessionsLoading.value = true;
    }
    try {
      const data = await listSessions();
      if (data) {
        sessions.value = data;
      }
    } catch (e) {
      console.error("加载会话失败:", e);
    } finally {
      if (!isSilent) {
        sessionsLoading.value = false;
      }
    }
  }

  /** 新会话首条消息时创建服务端会话记录（原 handleSend 的会话创建段） */
  async function createSessionForPrompt(payload: {
    workspaceId: string;
    title: string;
    activeModelProfileId?: string;
    permission?: string;
    /** 模式绑定（mode-profile-design.md）：新建默认模式由调用方读取本地偏好传入 */
    modeId?: string;
  }): Promise<SessionItem | null> {
    try {
      const newSess = await createSessionApi(payload);
      if (newSess) {
        sessions.value.unshift(newSess);
        activeSessionId.value = newSess.id;
      }
      return newSess;
    } catch (e) {
      console.error("创建会话记录失败:", e);
      return null;
    }
  }

  /**
   * 切换会话：本地缓存秒级恢复 → 服务端历史解包 → 活跃运行时断点重连
   * 与原实现逐行对应
   */
  async function selectSession(session: SessionItem) {
    const requestSeq = ++selectRequestSeq;
    // 0. 切走即断开旧会话持久订阅（目标清除，重连调度失效）
    chat.detachPersistentStream();
    // 1. 切换前暂存当前离开会话的视图消息，防止会话切换状态丢失
    if (activeSessionId.value && chat.chatTurns.value.length > 0) {
      chat.cacheTurns(activeSessionId.value, [...chat.chatTurns.value]);
    }

    activeSessionId.value = session.id;
    options.activeWorkspaceId.value = session.workspaceId;
    options.isNewChat.value = false;
    // 权限模式随会话恢复，避免跨会话互相影响
    options.activePermission.value = session.permission || "review";
    // 计划面板按会话分桶：桶保留离开时的实时快照（切回即恢复，不依赖下次计划
    // 更新才重现）；历史水合只在桶空时补——进行中轮次的 plan 未落库，不能拿
    // 空水合覆盖实时快照
    // 先归零上下文仪表，随后由历史 telemetry 水合（或运行时 usage 事件覆盖），
    // 避免残留上一个会话的数值
    chat.contextUsed.value = 0;
    // 会话累计消耗：优先后台实时账本，无则待历史 telemetry 水合（下方循环累加）
    chat.sessionTokensUsed.value = chat.sessionTokensUsedMap.get(session.id) ?? 0;

    const isCurrentlyStreaming = Boolean(chat.sessionRunningMap.get(session.id));

    // 2. 若本地内存中已有该会话且正在流式输出，直接秒级恢复！
    const cachedTurns = isCurrentlyStreaming ? chat.getCachedTurns(session.id) : undefined;
    if (cachedTurns) {
      chat.chatTurns.value = cachedTurns;
      // isRunning/中止控制器均为 registry 派生，切换激活会话后自动跟随，无需回写
      // 切换到正在流式的会话：强制回底
      options.scrollToBottom({ force: true });
      return;
    }

    // 3. 从服务端加载会话历史与运行态
    try {
      const detail = await getSessionDetail(session.id);
      // 过期响应守卫：等待期间用户已切到其他会话，丢弃本次迟到结果
      if (requestSeq !== selectRequestSeq || activeSessionId.value !== session.id) return;
      if (detail) {
        // 计划面板水合收集器：last-wins 记录最新一轮的 plan，循环外统一落桶
        let hydratedPlanSteps: PlanStep[] | undefined;
        const unpacked: TurnView[] = [];

        if (detail.turns && detail.turns.length > 0) {
          // 历史会话累计消耗水合：Σ 各 turn 计费口径 totalTokens（TelemetryLedger 同源）
          chat.sessionTokensUsed.value = 0;
          for (const turn of detail.turns) {
            const billed = turn.telemetry?.totalTokens;
            if (typeof billed === "number" && billed > 0) {
              chat.sessionTokensUsed.value += billed;
            }
            if (turn.role) {
              unpacked.push({
                id: turn.id || `turn-${Date.now()}`,
                role: turn.role,
                content: turn.content || "",
                thought: turn.thought || "",
                thoughtExpanded: false,
                thoughtDuration: turn.thoughtDuration || 0,
                cards: turn.cards || [],
                timestamp: turn.timestamp || Date.now(),
              });
            } else {
              // 用最后一个带 contextTokens 的 turn 水合上下文仪表
              // （该值为本 turn 最后一步的真实窗口占用；旧数据无此字段则保持 0）
              const ctxTokens = turn.telemetry?.contextTokens;
              if (typeof ctxTokens === "number" && ctxTokens > 0) {
                chat.contextUsed.value = ctxTokens;
              }

              // 运行中的轮次行 + 服务端确认仍在执行：活跃运行块（下方 activeRun）
              // 已渲染「实时提问 + 流式助手」对话对，历史占位不再重复推送——
              // 否则会出现 假「已完成」气泡 + 提问重复 + 实时轮 三段并排（评审 Required 回归）
              if (turn.status === "running" && detail.isRunning) {
                continue;
              }

              if (turn.prompt) {
                // auto-turn 轮（2026-12-25 拍板：特使事件通知只进模型上下文）不在消息区出
                // 用户气泡——聊天区只出 assistant 正文；auto-turn prompt 恒以 [系统： 头
                // （missionNotificationPrompt），prompt 原文保留在 TurnEntity（模型历史不受影响）
                const isAutoTurnRow =
                  typeof turn.prompt === "string" && turn.prompt.startsWith("[系统：");
                if (!isAutoTurnRow) {
                  unpacked.push({
                    id: `turn-user-${turn.id}`,
                    role: "user",
                    content: turn.prompt,
                    // 附件元数据（TASK-050）：历史恢复无 dataUrl，渲染占位形态
                    ...(Array.isArray(turn.attachments) && turn.attachments.length
                      ? { attachments: turn.attachments as TurnView["attachments"] }
                      : {}),
                    timestamp: turn.createdAt || Date.now(),
                  });
                }
              }

              let asstContent = turn.content;
              if (!asstContent && turn.checkpoints && turn.checkpoints.length > 0) {
                const lastCp = turn.checkpoints[turn.checkpoints.length - 1];
                if (lastCp && Array.isArray(lastCp.messagesSnapshot)) {
                  const found = [...lastCp.messagesSnapshot]
                    .reverse()
                    .find((m: any) => m.role === "assistant" && m.content);
                  if (found) asstContent = found.content;
                }
              }
              const turnMeta = turn as { abortedReason?: string; errorMessage?: string };
              const isRestartError =
                turn.status === "error" &&
                (turnMeta.abortedReason === "process_restart" || turnMeta.errorMessage === "process_restart");
              // 服务端无活跃 run（如刚重启、恢复扫描尚未落库），但库内仍停留 running：
              // 诚实呈现「已中断」，绝不落入 turnDoneFallback 谎称已完成
              const isOrphanRunningTurn = turn.status === "running" && !detail.isRunning;

              if (!asstContent) {
                if (isRestartError) {
                  asstContent = t("console.sessions.turnRestartFallback");
                } else if (turn.status === "error") {
                  asstContent = t("console.sessions.turnErrorFallback");
                } else if (isOrphanRunningTurn) {
                  asstContent = t("console.sessions.turnInterruptedFallback");
                } else if (turn.telemetry?.durationMs) {
                  asstContent = t("console.sessions.turnDoneWithDuration", {
                    duration: Math.round(turn.telemetry.durationMs / 100) / 10,
                  });
                } else {
                  asstContent = t("console.sessions.turnDoneFallback");
                }
              }

              // TASK-006 兜底：轮次已结束但 toolcall 卡仍停留 running 态（执行中被中止），
              // 收敛为 error 防止 VaToolCallCard 计时器永远空转
              const restoredCards = (turn.cards || []).map((c: any) => {
                // TASK-092 + L3 协作持久化（评审修订）：server 落库的交互挂起卡
                // （ui 通道，component = 真实工具名 + interactionLevel L2/L3）归一为
                // form ActionCard，复用 CardRenderer 交互分支渲染与信封提交接线。
                // - 新卡：按 interactionLevel 识别（L2 全家族 + L3 协作 ui_agent_plan）；
                // - 旧库兼容：无 interactionLevel 的 ui_form 卡按组件名兜底
                //   （早期实现把所有 L2 挂起卡硬编码落成 ui_form，真实组件名已丢失，
                //   只能按 ui_form 渲染——数据不可恢复，属已知历史限制）；
                // - 状态保留 done | cancelled | timeout | pending（挂起中刷新可续填/续协作）。
                const isInteractive =
                  c.type === "ui" &&
                  (c.data?.interactionLevel === "L2" ||
                    c.data?.interactionLevel === "L3" ||
                    c.data?.component === "ui_form");
                if (isInteractive) {
                  return {
                    id: c.data.actionId || c.id,
                    type: "form",
                    data: {
                      actionId: c.data.actionId,
                      toolName: c.data.component,
                      interactionLevel: c.data.interactionLevel,
                      formArgs: c.data.props || {},
                      status: c.data.status || "done",
                    },
                  };
                }
                if (
                  c.type === "toolcall" &&
                  (c.data?.status === "streaming" || c.data?.status === "executing")
                ) {
                  return {
                    ...c,
                    data: { ...c.data, status: "error", error: t("console.sessions.abortedCardError") },
                  };
                }
                return c;
              });

              unpacked.push({
                id: `turn-asst-${turn.id}`,
                role: "assistant",
                content: asstContent,
                thought: turn.thought || "",
                thoughtExpanded: false,
                thoughtDuration: turn.telemetry?.durationMs
                  ? Math.round(turn.telemetry.durationMs / 100) / 10
                  : 0,
                cards: restoredCards,
                // 按 contentOffset 重建输出时序块（审批卡回到发生位置）
                blocks: rebuildBlocksFromHistory(asstContent, restoredCards),
                // R8：中止徽标历史恢复（server 落库的 abortedReason；旧数据兼容 errorMessage 推导；
                // 修复此前误把取词函数 t 当作 turn 读取导致历史徽标丢失的问题）
                abortedReason:
                  turnMeta.abortedReason ??
                  (turnMeta.errorMessage === "process_restart" || isOrphanRunningTurn
                    ? "process_restart"
                    : undefined),
                // 恢复三泳道轨迹（落库时 detail/result 已截断）
                trajEvents: (turn.telemetry?.events as TurnView["trajEvents"]) || [],
                timestamp: turn.completedAt || turn.createdAt || Date.now(),
              });

              // last-wins：记录最新一轮的 plan，循环外统一落桶（首写胜出会让
              // 最旧一轮的过期计划压住新计划）
              if (turn.plan?.steps) {
                hydratedPlanSteps = turn.plan.steps;
              }
            }
          }
        }


        // 4. 服务端此会话正处于活跃运行态（支持刷新页面后断点重连继续输出）
        if (detail.isRunning) {
          chat.sessionRunningMap.set(session.id, true);

          // auto-turn live 窗口（2026-12-25 拍板：通知不做渲染面）不出占位用户气泡——
          // auto-turn prompt 恒以 [系统： 头（missionNotificationPrompt），据此判定；
          // assistant 轮由持久订阅 replay 重建
          const isAutoTurnLive =
            typeof detail.activeRun?.prompt === "string" &&
            detail.activeRun.prompt.startsWith("[系统：");
          if (!isAutoTurnLive) {
            const activePrompt = detail.activeRun?.prompt || t("console.sessions.activeRunPromptFallback");
            unpacked.push({
              id: `turn-user-live-${Date.now()}`,
              role: "user",
              content: activePrompt,
              timestamp: detail.activeRun?.startedAt || Date.now(),
            });
          }

          // 运行中的 assistant turn 由持久订阅的 replay 重建（历史装载跳过 running 行，
          // 避免与重放内容重复）——此处不再手工创建占位 turn
          chat.chatTurns.value = unpacked;
          chat.cacheTurns(session.id, chat.chatTurns.value);

        } else {
          // 无需显式归 false：运行中会话被 LRU 淘汰豁免（cacheTurns 跳过 running），
          // 走到这里 map 必然非 true，派生 isRunning 天然为 false
          // 计划面板水合：只补空桶（不覆盖实时快照），取最新一轮的 plan（last-wins）
          if (hydratedPlanSteps && !chat.plan.hasSteps(session.id)) {
            chat.plan.setPlanSteps(hydratedPlanSteps, session.id);
          }

          if (unpacked.length === 0) {
            unpacked.push({
              id: `turn-seed-${session.id}`,
              role: "assistant",
              content: t("console.sessions.sessionLoadedSeed", {
              title: session.title,
              rootPath: options.getWorkspaceRootPath(),
            }),
              timestamp: session.updatedAt,
            });
          }
          chat.chatTurns.value = unpacked;
          chat.cacheTurns(session.id, chat.chatTurns.value);
        }

        // 挂持久订阅（幂等，**无条件**——空闲会话也必须监听）：server 发起源的
        // 轮次（envoy auto-turn 等）只在会话打开期间经由本订阅到达消息区。
        // 运行中挂载：重放运行中事件 + 实时追加；空闲挂载：纯监听（idle 心跳循环）。
        chat.ensurePersistentStream(session.id);
      }
    } catch (e) {
      // 过期守卫同样覆盖拒绝路径：等待期间已切会话时，旧会话的失败不骚扰当前视图
      if (requestSeq !== selectRequestSeq || activeSessionId.value !== session.id) return;
      console.error("加载会话详情失败:", e);
    }

    // 历史加载完成：强制回底
    options.scrollToBottom({ force: true });
  }

  async function toggleArchiveSession(id: string, archived: boolean) {
    try {
      await patchSession(id, {
        archived,
        status: archived ? "archived" : "active",
      });
      const s = sessions.value.find((x) => x.id === id);
      if (s) {
        s.archived = archived;
        s.status = archived ? "archived" : "active";
      }
    } catch (e) {
      console.error("归档操作失败:", e);
    }
  }

  /** 置顶/取消置顶（VaSessionTree togglePin 事件）：落库 + 本地同步，列表排序由侧栏负责 */
  async function togglePinSession(id: string) {
    const current = sessions.value.find((s) => s.id === id);
    if (!current) return;
    const pinned = !current.pinned;
    try {
      await patchSession(id, { pinned });
      current.pinned = pinned;
    } catch (e) {
      console.error("置顶操作失败:", e);
    }
  }

  /** 重命名会话（VaSessionTree rename 事件：组件内编辑，提交即落库） */
  async function renameSession(id: string, title: string) {
    const newTitle = title.trim();
    if (!newTitle) return;
    try {
      const updated = await patchSession(id, { title: newTitle });
      if (updated) {
        const target = sessions.value.find((s) => s.id === id);
        if (target) target.title = newTitle;
      }
    } catch (e) {
      console.error("重命名会话失败:", e);
    }
  }

  /** 删除会话：模态确认（danger tone，初始聚焦取消——安全默认），确认后才发删除请求 */
  async function askDeleteSession(sessionId: string) {
    const target = sessions.value.find((s) => s.id === sessionId);
    const ok = await (options.confirm ?? (async () => false))({
      title: t("console.sessions.deleteConfirmTitle"),
      description: t("console.sessions.deleteConfirmDesc", {
        title: target?.title || t("console.sessions.untitledSession"),
      }),
      confirmText: t("console.common.delete"),
      tone: "danger",
      icon: true,
    });
    if (ok) await deleteSession(sessionId);
  }

  async function deleteSession(sessionId: string) {
    try {
      await deleteSessionById(sessionId);
      sessions.value = sessions.value.filter((s) => s.id !== sessionId);
      if (activeSessionId.value === sessionId) {
        options.onActiveDeleted();
      }
    } catch (e) {
      console.error("删除会话失败:", e);
    }
  }

  return {
    sessions,
    activeSessionId,
    activeSessions,
    archivedSessions,
    fetchSessions,
  sessionsLoading,
    createSessionForPrompt,
    selectSession,
    renameSession,
    toggleArchiveSession,
    togglePinSession,
    askDeleteSession,
    deleteSession,
  };
}

export type SessionsApi = ReturnType<typeof useSessions>;
