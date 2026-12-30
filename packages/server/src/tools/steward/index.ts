import { Type } from "@sinclair/typebox";
import type { HarnessTool } from "../../core/types.js";
import type { SessionRepository } from "../../storage/repositories/session.repository.js";
import type { WorkspaceRepository } from "../../storage/repositories/workspace.repository.js";
import type { SessionExecutionHub } from "../../core/session-execution-hub.js";

/**
 * 管家工具集（steward-mode-design.md §D2 / mode-profile-design.md P1）：
 * 管家会话（modeId=steward）操控 console 所需的管理工具——直调仓储与执行中心
 * （进程内，与 REST 路由同层），受工具守卫链/审批闸/硬底线约束，无任何旁路。
 *
 * - 只读件 auto（workspace_list / session_list / session_detail）；
 * - 操作件 requiresApproval（workspace_create / session_create / session_abort /
 *   session_send），默认 review 档 → 挂起时经审批闸走人工（IM 卡片/console）；
 * - session_send 派生目标会话轮次后**即时返回**（非阻塞）：管家轮询
 *   session_detail 看进展；不做轮内等待（工具超时会截断长任务）。
 * - 全组 writesWorkspace=false：管家不落工作区文件（读视角投影 + 会话操作）。
 * - 工具名单 STEWARD_TOOLSET 归 core/mode-resolver（解析层白名单需要），此处只实现。
 */

export interface StewardToolDeps {
  workspaceRepo: WorkspaceRepository;
  sessionRepo: SessionRepository;
  executionHub: SessionExecutionHub;
  /** 会话派生轮次的缺省权限档（chat 路由同源的 defaultPermissionMode） */
  defaultPermissionMode: string;
}

function statusLine(isRunning: boolean): string {
  return isRunning ? "运行中" : "空闲";
}

function summarizeSession(
  s: { id: string; title: string; workspaceId: string; updatedAt?: number },
  isRunning: boolean,
): Record<string, unknown> {
  return {
    id: s.id,
    title: s.title,
    workspaceId: s.workspaceId,
    state: statusLine(isRunning),
    updatedAt: s.updatedAt ?? 0,
  };
}

export function createStewardTools(deps: StewardToolDeps): HarnessTool[] {
  const { workspaceRepo, sessionRepo, executionHub, defaultPermissionMode } = deps;

  const WorkspaceListTool: HarnessTool = {
    name: "workspace_list",
    description:
      "列出所有工作区及会话概览（总数/运行中）。管家操控入口：先看全局，再定位到具体工作区/会话。",
    parameters: Type.Object({}),
    riskLevel: "low",
    requiresApproval: false,
    writesWorkspace: false,
    category: "system",
    deferrable: false,
    execute: async () => {
      const workspaces = await workspaceRepo.list();
      const sessions = await sessionRepo.list();
      const byWs = new Map<string, typeof sessions>();
      for (const sess of sessions) {
        const list = byWs.get(sess.workspaceId) ?? [];
        list.push(sess);
        byWs.set(sess.workspaceId, list);
      }
      const rows = workspaces.map((w) => {
        const list = byWs.get(w.id) ?? [];
        return {
          id: w.id,
          name: w.name,
          rootPath: w.rootPath,
          sessionTotal: list.length,
          running: list.filter((s) => executionHub.isRunning(s.id)).length,
        };
      });
      return {
        workspaces: rows,
        hint:
          rows.length > 0
            ? "用 session_list(workspaceId) 查看某工作区的会话明细。"
            : "暂无工作区；可用 workspace_create 创建。",
      };
    },
  };

  const WorkspaceCreateTool: HarnessTool = {
    name: "workspace_create",
    description:
      "创建工作区（name + rootPath 绝对路径）。rootPath 必须是本机已存在的目录；权限固定 read-write。",
    parameters: Type.Object({
      name: Type.String({ description: "工作区显示名" }),
      rootPath: Type.String({ description: "绝对路径；必须是已存在的目录" }),
    }),
    riskLevel: "medium",
    requiresApproval: true,
    writesWorkspace: false,
    category: "system",
    deferrable: false,
    execute: async (ctx) => {
      const { name, rootPath } = ctx.args as { name: string; rootPath: string };
      const created = await workspaceRepo.create({
        name: name.trim(),
        rootPath,
        permission: "read-write",
      });
      return { workspaceId: created.id, name: created.name, rootPath: created.rootPath };
    },
  };

  const SessionListTool: HarnessTool = {
    name: "session_list",
    description:
      "列出会话及状态（运行中/空闲）。workspaceId 缺省列全部工作区的会话；按更新时间倒序。",
    parameters: Type.Object({
      workspaceId: Type.Optional(Type.String({ description: "限定工作区；缺省列全部" })),
    }),
    riskLevel: "low",
    requiresApproval: false,
    writesWorkspace: false,
    category: "system",
    deferrable: false,
    execute: async (ctx) => {
      const { workspaceId } = ctx.args as { workspaceId?: string };
      const sessions = await sessionRepo.list();
      const filtered = workspaceId
        ? sessions.filter((s) => s.workspaceId === workspaceId)
        : sessions;
      const rows = filtered
        .slice()
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
        .map((s) => summarizeSession(s, executionHub.isRunning(s.id)));
      return {
        sessions: rows,
        hint:
          rows.length > 0
            ? "用 session_detail(id) 看单会话详情；session_send(id, prompt) 派任务。"
            : "该范围暂无会话；可用 session_create 创建。",
      };
    },
  };

  const SessionDetailTool: HarnessTool = {
    name: "session_detail",
    description: "单会话详情：标题/状态/所在工作区/最近更新时间/轮次数。",
    parameters: Type.Object({
      sessionId: Type.String({ description: "会话 id" }),
    }),
    riskLevel: "low",
    requiresApproval: false,
    writesWorkspace: false,
    category: "system",
    deferrable: false,
    execute: async (ctx) => {
      const { sessionId } = ctx.args as { sessionId: string };
      const s = await sessionRepo.get(sessionId);
      if (!s) return { error: `会话不存在：${sessionId}` };
      return {
        ...summarizeSession(s, executionHub.isRunning(s.id)),
        turnCount: s.turnCount ?? 0,
      };
    },
  };

  const SessionCreateTool: HarnessTool = {
    name: "session_create",
    description: "在指定工作区新建会话（可选标题）。创建后用 session_send 发任务。",
    parameters: Type.Object({
      workspaceId: Type.String({ description: "目标工作区 id（先 workspace_list 拿）" }),
      title: Type.Optional(Type.String({ description: "会话标题；缺省「新建 Agent 对话」" })),
    }),
    riskLevel: "medium",
    requiresApproval: true,
    writesWorkspace: false,
    category: "system",
    deferrable: false,
    execute: async (ctx) => {
      const { workspaceId, title } = ctx.args as { workspaceId: string; title?: string };
      const ws = await workspaceRepo.get(workspaceId);
      if (!ws) return { error: `工作区不存在：${workspaceId}` };
      const created = await sessionRepo.create({
        workspaceId,
        title: title?.trim() || undefined,
      });
      return summarizeSession(created, false);
    },
  };

  const SessionAbortTool: HarnessTool = {
    name: "session_abort",
    description: "中止目标会话的运行中轮次（幂等：未在运行也返回成功）。",
    parameters: Type.Object({
      sessionId: Type.String({ description: "会话 id" }),
    }),
    riskLevel: "medium",
    requiresApproval: true,
    writesWorkspace: false,
    category: "system",
    deferrable: false,
    execute: async (ctx) => {
      const { sessionId } = ctx.args as { sessionId: string };
      const s = await sessionRepo.get(sessionId);
      if (!s) return { error: `会话不存在：${sessionId}` };
      executionHub.abort(sessionId, "user");
      return { aborted: true, sessionId };
    },
  };

  const SessionSendTool: HarnessTool = {
    name: "session_send",
    description:
      "向目标会话派发一条用户消息（驱动其 agent 开跑）。**非阻塞**：立即返回 turnId，进展用 session_detail 轮询。目标会话运行中会返回冲突（先 session_abort 或稍后再试）。",
    parameters: Type.Object({
      sessionId: Type.String({ description: "目标会话 id" }),
      prompt: Type.String({ description: "发给目标会话 agent 的任务/消息" }),
    }),
    riskLevel: "medium",
    requiresApproval: true,
    writesWorkspace: false,
    category: "system",
    deferrable: false,
    execute: async (ctx) => {
      const { sessionId, prompt: rawPrompt } = ctx.args as {
        sessionId: string;
        prompt: string;
      };
      const target = await sessionRepo.get(sessionId);
      if (!target) return { error: `会话不存在：${sessionId}` };
      const prompt = rawPrompt.trim();
      if (!prompt) return { error: "prompt 不能为空" };
      const claim = await executionHub.claimTurn({
        sessionId: target.id,
        workspaceId: target.workspaceId,
        prompt,
        permission:
          (target.permission as "review" | "auto" | "readonly") || defaultPermissionMode,
      });
      if (!claim.ok) {
        return {
          error:
            claim.reason === "running"
              ? "目标会话已在运行中（冲突）；先 session_abort 或稍后再试。"
              : `派发失败：${claim.reason}`,
          reason: claim.reason,
        };
      }
      return {
        started: true,
        sessionId: target.id,
        turnId: claim.turnId,
        hint: "轮次已派生；进展用 session_detail 轮询。",
      };
    },
  };

  return [
    WorkspaceListTool,
    WorkspaceCreateTool,
    SessionListTool,
    SessionDetailTool,
    SessionCreateTool,
    SessionAbortTool,
    SessionSendTool,
  ];
}
