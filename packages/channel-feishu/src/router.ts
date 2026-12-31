/**
 * IM 命令路由（平台无关共享逻辑）：ImMessage → 命令解析 → api-client → ImReply[]。
 *
 * 「当前聚焦会话」指针按 chatId 存内存（会话级，进程重启即失——符合设计 §3.1
 * 「不发明新存储」约束）；审批动作直接透传 api-client。
 */

import {
  summarizeSuspension,
  VuagentApiClient,
  type SessionMeta,
  type WorkspaceInfo,
} from "./api-client.js";
import { SessionState } from "./session-state.js";
import os from "node:os";
import type { ChannelConfig, ImMessage, ImReply } from "./types.js";

type Command =
  | { name: "help" }
  | { name: "workspaces" }
  | { name: "sessions"; workspace?: string }
  | { name: "use"; index: number }
  | { name: "new"; title?: string }
  | { name: "stop" }
  | { name: "progress" }
  | { name: "output" }
  | { name: "suspended" }
  | { name: "missions" }
  | { name: "unbind" }
  | { name: "chat"; text: string }
  | { name: "unknown"; raw: string };

const HELP = [
  "📖 命令清单（斜杠与中文等价）",
  "/new [标题] ｜ 新建 [标题] —— 新开会话并聚焦",
  "/list [工作区] ｜ 会话 [工作区] —— 列出会话及状态",
  "/use <序号> ｜ 进入 <序号> —— 切换聚焦会话",
  "/workspaces ｜ 工作区 —— 工作区概览",
  "/missions ｜ 任务 —— envoy 特使任务列表",
  "/status ｜ 进展 —— 聚焦会话实时进展",
  "/diff ｜ 产出 —— 聚焦会话改动文件",
  "/suspended ｜ 挂起 —— 待审批清单",
  "/stop ｜ 停 —— 中止聚焦会话",
  "/unbind ｜ 解绑 —— 解除聚焦（下条消息自动新建会话）",
  "/help ｜ 帮助 —— 本清单",
  "其他任意文本 —— 发给聚焦会话（无聚焦时自动新建会话）",
].join("\n");

/** ~ 展开为用户主目录（channels.json 里配置可能是 ~/code 形态） */
function expandTilde(p: string): string {
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return os.homedir() + p.slice(1);
  return p;
}

function statusMark(s: SessionMeta): string {
  if (s.isRunning) return "🟢 运行中";
  if (s.envoyAlive) return "🚀 特使在跑";
  return "💤 空闲";
}

export class CommandRouter {
  /** chatId → 聚焦会话 id；chatId → 最近一次列出的工作区（新建会话落点） */
  private focus = new Map<string, string>();
  private lastWorkspace = new Map<string, string>();
  /** use 列表序号 → 会话 id 的最近一次快照（切聚焦用） */
  private lastListing = new Map<string, SessionMeta[]>();

  /** 聚焦变化钩子：宿主据此订阅/切换会话流（session-state 数据源） */
  onFocusChange?: (chatId: string, sessionId: string) => void;
  /** 聚焦指针持久化（P1-b：写 channels.json，重启恢复 IM 聚焦） */
  onFocusPersist?: (chatId: string, sessionId: string) => void;
  /** 聚焦指针初值（宿主在构造后、loadFocus() 前注入） */
  initialFocus?: Record<string, string>;
  /** 聚焦会话的实时聚合状态（宿主注入；有数据时「产出」走聚合摘要层） */
  readonly sessionStates = new Map<string, SessionState>();

  constructor(
    private api: VuagentApiClient,
    private cfg: ChannelConfig
  ) {}

  /** 聚焦指针恢复（宿主在构造后调用；initialFocus 未注入则 no-op） */
  loadFocus(): void {
    for (const [chatId, sessionId] of Object.entries(this.initialFocus ?? {})) {
      this.focus.set(chatId, sessionId);
    }
  }

  /** 白名单判定（fail-closed：白名单为空 = 全部拒绝） */
  isAllowed(userId: string): boolean {
    return this.cfg.allowedUserIds.includes(userId);
  }

  async handle(msg: ImMessage): Promise<ImReply[]> {
    if (!this.isAllowed(msg.userId)) {
      // 白名单外静默忽略（不回执，避免暴露 channel 存在）
      return [];
    }
    // 卡片回调（审批）不走文本命令解析
    if (msg.action?.kind === "approval") {
      return this.resolveApproval(msg);
    }
    const cmd = this.parse(msg.text);
    switch (cmd.name) {
      case "help":
        return [{ kind: "text", text: HELP }];
      case "workspaces":
        return this.listWorkspaces();
      case "sessions":
        return this.listSessions(msg.chatId, cmd.workspace);
      case "use":
        return this.use(msg.chatId, cmd.index);
      case "new":
        return this.createSession(msg.chatId, cmd.title);
      case "stop":
        return this.stop(msg.chatId);
      case "progress":
        return this.progress(msg.chatId);
      case "output":
        return this.output(msg.chatId);
      case "suspended":
        return this.listSuspended();
      case "missions":
        return this.listMissions();
      case "unbind":
        this.focus.delete(msg.chatId);
        return [{ kind: "text", text: "🔓 已解除聚焦。下一条文本将自动新建会话（管家工作区）。" }];
      case "chat":
        return this.chat(msg.chatId, cmd.text);
      case "unknown":
        return [
          {
            kind: "text",
            text: `未识别指令「${cmd.raw}」。\n回复「帮助」查看命令清单；直接发文本即对话（需先 进入/新建 会话）。`,
          },
        ];
    }
  }

  /* ------------------------------- 命令解析 ------------------------------- */

  parse(raw: string): Command {
    const t = raw.trim();
    // 关键词 = 首个空白前的词；/xxx 形式取斜杠段，中文命令取首词
    const tokens = t.split(/\s+/);
    const first = tokens[0] ?? "";
    const slash = first.match(/^\/(\w+)$/);
    const kw = slash ? slash[1] : first;
    const rest = tokens.slice(1).join(" ").trim();
    if (kw === "帮助" || kw === "help") return { name: "help" };
    if (kw === "工作区" || kw === "ws") return { name: "workspaces" };
    if (kw === "会话" || kw === "list") return { name: "sessions", workspace: rest || undefined };
    if (kw === "进入" || kw === "use") {
      const n = Number(rest);
      return Number.isInteger(n) && n > 0 ? { name: "use", index: n } : { name: "unknown", raw: t };
    }
    if (kw === "新建" || kw === "new") return { name: "new", title: rest || undefined };
    if (kw === "停" || kw === "stop") return { name: "stop" };
    if (kw === "进展" || kw === "status") return { name: "progress" };
    if (kw === "产出" || kw === "diff") return { name: "output" };
    if (kw === "挂起" || kw === "suspended") return { name: "suspended" };
    if (kw === "任务" || kw === "missions") return { name: "missions" };
    if (kw === "解绑" || kw === "unbind") return { name: "unbind" };
    return { name: "chat", text: t };
  }

  /* --------------------------------- 实现 --------------------------------- */

  private async listWorkspaces(): Promise<ImReply[]> {
    const ws = await this.api.listWorkspaces();
    if (ws.length === 0) return [{ kind: "text", text: "暂无工作区。请在 console 里先创建。" }];
    // 一次拉全量会话按 workspaceId 分组（评审 Consider：消除逐工作区 N+1）
    const allSessions = await this.api.listSessions().catch(() => []);
    const byWs = new Map<string, typeof allSessions>();
    for (const sess of allSessions) {
      const list = byWs.get(sess.workspaceId) ?? [];
      list.push(sess);
      byWs.set(sess.workspaceId, list);
    }
    const withCounts = ws.map(
      (w): WorkspaceInfo & { running: number; waiting: number; total: number } => {
        const sessions = byWs.get(w.id) ?? [];
        return {
          ...w,
          total: sessions.length,
          running: sessions.filter((s) => s.isRunning || s.envoyAlive).length,
          waiting: 0, // P0-2 审批桥接入后由 suspended 列表按 workspaceId 补齐
        };
      }
    );
    const lines = withCounts.map(
      (w, i) => `${i + 1}. ${w.name}（${w.rootPath}）｜ 会话 ${w.total} ｜ 运行中 ${w.running}`
    );
    return [{ kind: "text", text: `📦 工作区概览\n${lines.join("\n")}\n\n回复「会话 <名称>」查看某工作区的会话。` }];
  }

  private async listSessions(chatId: string, workspaceName?: string): Promise<ImReply[]> {
    const ws = await this.api.listWorkspaces();
    let target: WorkspaceInfo | undefined;
    if (workspaceName) {
      target = ws.find((w) => w.name === workspaceName || w.name.includes(workspaceName));
      if (!target)
        return [{ kind: "text", text: `未找到工作区「${workspaceName}」。回复「工作区」查看列表。` }];
    } else {
      target = ws[0];
    }
    if (!target) return [{ kind: "text", text: "暂无工作区。" }];
    this.lastWorkspace.set(chatId, target.id);

    const sessions = (await this.api.listSessions(target.id)).sort(
      (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
    );
    this.lastListing.set(chatId, sessions);
    if (sessions.length === 0)
      return [{ kind: "text", text: `📋 「${target.name}」暂无会话。回复「新建」创建一个。` }];
    const lines = sessions.map(
      (s, i) => `${i + 1}. ${s.title || "(未命名)"} ｜ ${statusMark(s)}`
    );
    return [
      {
        kind: "text",
        text: `📋 ${target.name} 的会话\n${lines.join("\n")}\n\n回复「进入 <序号>」聚焦某个会话。`,
      },
    ];
  }

  private async use(chatId: string, index: number): Promise<ImReply[]> {
    const listing = this.lastListing.get(chatId);
    const s = listing?.[index - 1];
    if (!s)
      return [
        { kind: "text", text: `序号 ${index} 不存在。请先回复「会话」刷新列表再进入。` },
      ];
    this.focus.set(chatId, s.id);
    this.onFocusPersist?.(chatId, s.id);
    this.onFocusChange?.(chatId, s.id);
    return [{ kind: "text", text: `✅ 已聚焦「${s.title || "(未命名)"}」｜ ${statusMark(s)}。直接发文本即对话。` }];
  }

  private async createSession(chatId: string, title?: string): Promise<ImReply[]> {
    const wsId = this.lastWorkspace.get(chatId);
    let workspaceId = wsId;
    if (!workspaceId) {
      const ws = await this.api.listWorkspaces();
      workspaceId = ws[0]?.id;
    }
    if (!workspaceId) return [{ kind: "text", text: "暂无工作区，无法新建会话。" }];
    const s = await this.api.createSession(workspaceId, title, this.cfg.steward?.mode);
    this.focus.set(chatId, s.id);
    this.onFocusPersist?.(chatId, s.id);
    this.onFocusChange?.(chatId, s.id);
    return [{ kind: "text", text: `🆕 会话已创建并聚焦「${s.title || title || "(未命名)"}」。直接发文本开始对话。` }];
  }

  private async stop(chatId: string): Promise<ImReply[]> {
    const id = this.focus.get(chatId);
    if (!id) return [{ kind: "text", text: "当前没有聚焦会话。先「会话」+「进入 <序号>」。" }];
    await this.api.abortSession(id);
    return [{ kind: "text", text: "🛑 已发送中止指令。" }];
  }

  private async progress(chatId: string): Promise<ImReply[]> {
    const id = this.focus.get(chatId);
    if (!id) return [{ kind: "text", text: "当前没有聚焦会话。" }];
    const s = await this.api.getSession(id);
    const cost = await this.api.sessionCost(id);
    const lines = [`📊 「${s.title || "(未命名)"}」｜ ${statusMark(s)}`];
    const state = this.sessionStates.get(id);
    if (state) {
      const snap = state.snapshot();
      lines.push(`▸ ${snap.turnCount} 个 turn · ${snap.recentActions.length} 步近期动作`);
      const latest = snap.recentActions[0];
      if (latest) lines.push(`▸ 最近动作：[${latest.toolName}] ${latest.summary}`);
      if (snap.totalTokens > 0) lines.push(`▸ tokens ${snap.totalTokens}`);
    }
    const tokens = Number(cost.totalTokens ?? cost.tokens);
    const totalCost = Number(cost.totalCost ?? cost.cost);
    if (Number.isFinite(tokens) && tokens > 0) lines.push(`▸ tokens ${tokens}`);
    if (Number.isFinite(totalCost) && totalCost > 0) lines.push(`▸ 成本 ¥${totalCost.toFixed(2)}`);
    const suspended = (await this.api.listSuspended().catch(() => [])).filter(
      (a) => a.sessionId === id
    );
    lines.push(suspended.length > 0 ? `⚠️ 待审批 ${suspended.length} 项（回复「挂起」处理）` : "▸ 无待审批");
    return [{ kind: "text", text: lines.join("\n") }];
  }

  private async output(chatId: string): Promise<ImReply[]> {
    const id = this.focus.get(chatId);
    if (!id) return [{ kind: "text", text: "当前没有聚焦会话。" }];
    const state = this.sessionStates.get(id);
    const rendered = state?.renderOutput();
    if (rendered) {
      const cost = await this.api.sessionCost(id);
      const total = Number(cost.totalCost ?? cost.cost);
      const costLine = Number.isFinite(total) && total > 0 ? `\n\n💰 累计成本 ¥${total.toFixed(2)}` : "";
      return [{ kind: "text", text: `📦 会话产出\n${rendered}${costLine}\n\n（git 差异层：回复 diff 将在 P1 接入工作区对比）` }];
    }
    // 无流聚合数据（如进程刚重启未订阅）→ 回退到会话详情兜底
    const s = await this.api.getSession(id);
    return [
      {
        kind: "text",
        text: `📊 「${s.title || "(未命名)"}」｜ ${statusMark(s)}\n暂无实时聚合数据（重新「进入」该会话即可建立订阅）。`,
      },
    ];
  }

  private async listMissions(): Promise<ImReply[]> {
    const rows = (await this.api.listMissions()) ?? [];
    if (rows.length === 0) return [{ kind: "text", text: "🚀 暂无 envoy 任务。派发：聚焦会话里直接说，或用 dispatch（工具面）。" }];
    const title = (r: { title?: string }) => r.title || "(未命名)";
    const lines = rows
      .slice(0, 10)
      .map((r) => `${r.pendingAnswer ? "⚠️ 等答复" : r.status === "running" ? "🟢" : "✅"} ${title(r)}（${r.status ?? "?"}）`);
    if (rows.length > 10) lines.push(`… 共 ${rows.length} 条`);
    return [{ kind: "text", text: `🚀 envoy 任务（${rows.length}）\n${lines.join("\n")}` }];
  }

  private async listSuspended(): Promise<ImReply[]> {
    const all = await this.api.listSuspended();
    if (all.length === 0) return [{ kind: "text", text: "✅ 无待审批。" }];
    const sessions = await this.api.listSessions().catch(() => []);
    const titleOf = (sid?: string) =>
      sessions.find((s) => s.id === sid)?.title || "(未知会话)";
    const lines = all.map(
      (a, i) =>
        `${i + 1}. [${a.toolName}] ${summarizeSuspension(a)}\n    会话「${titleOf(a.sessionId)}」`
    );
    return [
      {
        kind: "text",
        text: `⚠️ 待审批 ${all.length} 项\n${lines.join("\n")}\n\n审批请通过推送的交互卡片操作（ approve / deny 按钮）。`,
      },
    ];
  }

  private async chat(chatId: string, text: string): Promise<ImReply[]> {
    let id = this.focus.get(chatId);
    if (!id) {
      // 开口即对话（steward-mode-design P1-b）：无聚焦会话时自动建会话——
      // 落点 = 配置的管家工作区（按 id / 名称 / rootPath 匹配，~ 展开）。
      // 匹配不到 → **显式报错并列出可用工作区**，绝不静默落第一个
      // （静默错着陆 = agent 在错误目录干活，评审 Required 口径）。
      const ws = await this.api.listWorkspaces().catch(() => []);
      const want = this.cfg.steward?.workspace;
      const target = want
        ? ws.find(
            (w) => w.id === want || w.name === want || w.rootPath === expandTilde(want),
          )
        : ws[0];
      if (!target) {
        const available = ws.map((w) => `· ${w.name}（${w.rootPath}）`).join("\n");
        return [
          {
            kind: "text",
            text: want
              ? `⚠️ 配置的管家工作区「${want}」在当前服务上不存在。\n可用工作区：\n${available}\n\n请在 console（同一服务）里重新选择目录并启用。`
              : "暂无工作区，无法开始对话；请先创建工作区。",
          },
        ];
      }
      const created = await this.api.createSession(
        target.id,
        text.slice(0, 24),
        this.cfg.steward?.mode
      );
      id = created.id;
      this.lastWorkspace.set(chatId, target.id);
      this.focus.set(chatId, id);
      this.onFocusPersist?.(chatId, id);
      this.onFocusChange?.(chatId, id);
    }
    const { text: reply, suspended, usage } = await this.api.chat(id, text);
    const parts: string[] = [];
    if (reply) parts.push(reply);
    if (usage) parts.push(`(${usage})`);
    if (suspended) parts.push("\n⏸️ 会话已挂起，等待你的审批/答复（稍后推送卡片）。");
    if (parts.length === 0) parts.push("(agent 未产出文本回复)");
    return [{ kind: "text", text: parts.join("\n") }];
  }

  /* ------------------------------- 审批处置 ------------------------------- */

  private async resolveApproval(msg: ImMessage): Promise<ImReply[]> {
    const a = msg.action;
    if (a?.kind !== "approval") return [];
    try {
      await this.api.resolveAction(a.actionId, a.approved, a.note);
      return [
        { kind: "text", text: `${a.approved ? "✅ 已批准" : "❌ 已拒绝"}（${a.actionId.slice(0, 8)}…），会话将继续。` },
      ];
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return [{ kind: "text", text: `审批处置失败：${message}` }];
    }
  }
}
