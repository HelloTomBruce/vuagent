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
import { SessionState, conclusionsFromTurns } from "./session-state.js";
import { escapeMd } from "./feishu/cards.js";
import os from "node:os";
import type { ChannelConfig, ImMessage, ImReply } from "./types.js";

/**
 * 命令注册表（单一事实源）：关键词 / 参数形态 / HELP 文案 / 分发实现
 * 一表定义——此前 Command 联合类型、parse 关键词分支、switch case、HELP 手写
 * 清单四处分写，新增一条命令要改四处（评审结构性问题 #1）。
 */
export interface CommandDef {
  /** 命令名（parse 结果与 dispatch 键） */
  name: string;
  /** 触发关键词 [中文, 英文]（/xxx 取英文段） */
  keys: readonly [string, string];
  /** 参数形态：none=忽略余文；number=必填正整数；number?=可选正整数；text?=可选文本 */
  arg: "none" | "number" | "number?" | "text?";
  /** HELP 清单行（由注册表派生，不再手写平行表） */
  help: string;
  run: (chatId: string, arg: number | string | undefined) => Promise<ImReply[]>;
}

/** 解析结果：命令（带归一参数）或对话/未识别兜底 */
export type Command =
  | { name: string; arg?: number | string }
  | { name: "chat"; text: string }
  | { name: "unknown"; raw: string };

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
  /** chatId → 聚焦会话 id */
  private focus = new Map<string, string>();
  /** use 列表序号 → 会话 id 的最近一次快照（切聚焦用） */
  private lastListing = new Map<string, SessionMeta[]>();
  /**
   * 建会话 in-flight 锁（契约 2）：无聚焦时连发两条消息，第二条复用第一条
   * 正在创建的会话（Promise 合并），不再各建一个会话。
   */
  private pendingSession = new Map<string, Promise<string>>();

  /** 聚焦变化钩子：宿主据此订阅/切换会话流（session-state 数据源） */
  onFocusChange?: (chatId: string, sessionId: string) => void;
  /** 聚焦指针持久化（P1-b：写 channels.json，重启恢复 IM 聚焦） */
  onFocusPersist?: (chatId: string, sessionId: string) => void;
  /** 聚焦指针初值（宿主在构造后、loadFocus() 前注入） */
  initialFocus?: Record<string, string>;
  /**
   * 开 turn ack（契约 5）：chat() 发出后立即回调（宿主接 transport.sendText），
   * 消除长 turn 期间「消息没被消费」的沉默体感。仅真实对话 turn 触发，快命令不触发。
   */
  onTurnAck?: (chatId: string) => void;
  /** 聚焦会话的实时聚合状态（宿主注入；有数据时「产出」走聚合摘要层） */
  readonly sessionStates = new Map<string, SessionState>();

  /** 命令注册表（单一事实源——新增命令只改这里） */
  private readonly defs: CommandDef[] = [
    {
      name: "help", keys: ["帮助", "help"], arg: "none",
      help: "/help ｜ 帮助 —— 本清单",
      run: async () => [{ kind: "text", text: this.helpText() }],
    },
    {
      name: "new", keys: ["新建", "new"], arg: "text?",
      help: "/new [标题] ｜ 新建 [标题] —— 新开会话并聚焦",
      run: (chatId, arg) => this.createSession(chatId, typeof arg === "string" ? arg : undefined),
    },
    {
      name: "sessions", keys: ["会话", "list"], arg: "text?",
      help: "/list [工作区] ｜ 会话 [工作区] —— 列出会话及状态",
      run: (chatId, arg) => this.listSessions(chatId, typeof arg === "string" ? arg : undefined),
    },
    {
      name: "use", keys: ["进入", "use"], arg: "number",
      help: "/use <序号> ｜ 进入 <序号> —— 切换聚焦会话",
      run: (chatId, arg) => this.use(chatId, Number(arg)),
    },
    {
      name: "workspaces", keys: ["工作区", "ws"], arg: "none",
      help: "/workspaces ｜ 工作区 —— 工作区概览",
      run: () => this.listWorkspaces(),
    },
    {
      name: "missions", keys: ["任务", "missions"], arg: "none",
      help: "/missions ｜ 任务 —— envoy 特使任务列表",
      run: () => this.listMissions(),
    },
    {
      name: "progress", keys: ["进展", "status"], arg: "none",
      help: "/status ｜ 进展 —— 聚焦会话实时进展",
      run: (chatId) => this.progress(chatId),
    },
    {
      name: "output", keys: ["产出", "diff"], arg: "none",
      help: "/diff ｜ 产出 —— 聚焦会话改动文件",
      run: (chatId) => this.output(chatId),
    },
    {
      name: "conclusion", keys: ["结论", "conclusion"], arg: "number?",
      help: "/conclusion [轮] ｜ 结论 —— 某轮结论（不带轮号 = 清单）",
      run: (chatId, arg) => this.conclusion(chatId, typeof arg === "number" ? arg : undefined),
    },
    {
      name: "suspended", keys: ["挂起", "suspended"], arg: "none",
      help: "/suspended ｜ 挂起 —— 待审批清单",
      run: () => this.listSuspended(),
    },
    {
      name: "stop", keys: ["停", "stop"], arg: "none",
      help: "/stop ｜ 停 —— 中止聚焦会话",
      run: (chatId) => this.stop(chatId),
    },
    {
      name: "unbind", keys: ["解绑", "unbind"], arg: "none",
      help: "/unbind ｜ 解绑 —— 解除聚焦（下条消息自动新建会话）",
      run: async (chatId) => {
        this.focus.delete(chatId);
        return [{ kind: "text", text: "🔓 已解除聚焦。下一条文本将自动新建会话（管家工作区）。" }];
      },
    },
  ];

  /** 关键词 → 命令查找表（keys 展平；含斜杠英文段） */
  private readonly keyMap: Map<string, CommandDef> = (() => {
    const m = new Map<string, CommandDef>();
    for (const d of this.defs) {
      m.set(d.keys[0], d);
      m.set(d.keys[1], d);
    }
    return m;
  })();

  /** HELP 全文：由注册表派生（不再手写平行清单） */
  private helpText(): string {
    const lines = this.defs.map((d) => d.help);
    return [
      "📖 命令清单（斜杠与中文等价）",
      ...lines,
      "其他任意文本 —— 发给聚焦会话（无聚焦时自动新建会话）",
    ].join("\n");
  }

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
    const cmd: Command = this.parse(msg.text);
    if (cmd.name === "chat" && "text" in cmd) return this.chat(msg.chatId, cmd.text);
    if (cmd.name === "unknown" && "raw" in cmd) {
      return [
        {
          kind: "text",
          text: `未识别指令「${escapeMd(cmd.raw)}」。\n回复「帮助」查看命令清单；直接发文本即对话（需先 进入/新建 会话）。`,
        },
      ];
    }
    const def = this.defs.find((d) => d.name === cmd.name);
    if (!def) return this.chat(msg.chatId, msg.text); // 不可能路径：防御性回落对话
    const arg = "arg" in cmd ? cmd.arg : undefined;
    return def.run(msg.chatId, arg);
  }

  /* ------------------------------- 命令解析 ------------------------------- */

  parse(raw: string): Command {
    const t = raw.trim();
    // 自然语式归一（否则会被当对话发给 agent）：
    // 「看/查看/显示」前缀剥一层再解析（看进展 → 进展）；
    // 「第 N 轮(的)结论」→ 结论 N（含带前缀的「看第 2 轮的结论」）。
    const conclusionForm = t.match(/^第\s*(\d+)\s*轮的?结论$/);
    if (conclusionForm) return { name: "conclusion", arg: Number(conclusionForm[1]) };
    const prefixed = t.match(/^(?:看|查看|显示)\s*(.+)$/);
    if (prefixed) {
      const inner = prefixed[1].trim();
      const cm = inner.match(/^第\s*(\d+)\s*轮的?结论$/);
      if (cm) return { name: "conclusion", arg: Number(cm[1]) };
      const sub = this.parse(inner);
      if (sub.name !== "chat") return sub; // 前缀内是命令 → 走命令
      // 否则整体仍是对话（「看到结果了吗」不能被吞）
    }
    // 关键词 = 首个空白前的词；/xxx 形式取斜杠段，中文命令取首词
    const tokens = t.split(/\s+/);
    const first = tokens[0] ?? "";
    const slash = first.match(/^\/(\w+)$/);
    const kw = slash ? slash[1] : first;
    const rest = tokens.slice(1).join(" ").trim();
    const def = this.keyMap.get(kw);
    if (!def) return { name: "chat", text: t };
    // 参数形态校验（单一实现点，此前散在各关键词分支）
    if (def.arg === "number" || def.arg === "number?") {
      if (rest === "") {
        if (def.arg === "number") return { name: "unknown", raw: t };
        return { name: def.name };
      }
      const n = Number(rest);
      if (!Number.isInteger(n) || n <= 0) return { name: "unknown", raw: t };
      return { name: def.name, arg: n };
    }
    return rest === "" ? { name: def.name } : { name: def.name, arg: rest };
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
    // 无参「会话」不再隐式改写新建落点（契约 3：lastWorkspace 概念已删除）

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

  /**
   * 唯一落点函数（契约 3）：/new 与「开口即对话」共用。
   * 配置的管家工作区按 id / 名称 / rootPath（~ 展开）匹配；未配置或匹配不到 →
   * 抛错（含可用工作区清单），绝不静默落第一个——「先列表后新建」落错工作区
   * 的病灶（lastWorkspace 隐式状态）已随本函数删除。
   */
  private async resolveStewardWorkspace(): Promise<WorkspaceInfo> {
    const ws = await this.api.listWorkspaces().catch(() => []);
    const want = this.cfg.steward?.workspace;
    const target = want
      ? ws.find(
          (w) => w.id === want || w.name === want || w.rootPath === expandTilde(want),
        )
      : undefined;
    if (!target) {
      const available = ws.map((w) => `· ${w.name}（${w.rootPath}）`).join("\n");
      throw new Error(
        want
          ? `配置的管家工作区「${want}」在当前服务上不存在。可用工作区：\n${available}\n\n请在 console（同一服务）里重新选择目录并启用。`
          : `未配置管家工作区${ws.length > 0 ? `。可用工作区：\n${available}\n\n` : "（请先创建工作区）。"}请在 console 的 IM 通道面板选择会话落点目录。`,
      );
    }
    return target;
  }

  private async createSession(chatId: string, title?: string): Promise<ImReply[]> {
    let target: WorkspaceInfo;
    try {
      target = await this.resolveStewardWorkspace();
    } catch (err) {
      // /new 的落点错误以文本回执呈现（不中断命令面）
      return [{ kind: "text", text: `⚠️ ${err instanceof Error ? err.message : String(err)}` }];
    }
    const s = await this.api.createSession(target.id, title, this.cfg.steward?.mode);
    this.focus.set(chatId, s.id);
    this.onFocusPersist?.(chatId, s.id);
    this.onFocusChange?.(chatId, s.id);
    return [{ kind: "text", text: `🆕 会话已创建并聚焦「${s.title || title || "(未命名)"}」（${target.name}）。直接发文本开始对话。` }];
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

  /** 「结论」：按轮查看 assistant 结论文本（不带轮号 = 近期各轮清单） */
  private async conclusion(chatId: string, turn?: number): Promise<ImReply[]> {
    const id = this.focus.get(chatId);
    if (!id) return [{ kind: "text", text: "当前没有聚焦会话。先「会话」+「进入 <序号>」。" }];
    // 首选：SSE 聚合（live/回放）；冷会话聚合空时兜底直读持久化轮次
    // （GET /api/sessions/:id 的 turns——本地/Redis 形态通吃，跨重启可见）
    let conclusions = this.sessionStates.get(id)?.snapshot().turnConclusions ?? [];
    if (conclusions.length === 0) {
      const s = await this.api.getSession(id).catch(() => null);
      conclusions = conclusionsFromTurns(s?.turns ?? []);
    }
    if (conclusions.length === 0) {
      return [
        {
          kind: "text",
          text: "该会话暂无轮结论（可能尚无已完成轮次）。",
        },
      ];
    }
    if (turn === undefined) {
      // 清单：每轮截断 120 字，最多列最近 10 轮
      const lines = conclusions.slice(-10).map(
        (c) => `第 ${c.turn} 轮 ｜ ${c.text.length > 120 ? c.text.slice(0, 120) + "…" : c.text}`
      );
      return [
        {
          kind: "text",
          text: `💬 轮结论（共 ${conclusions.length} 轮，最近 ${Math.min(conclusions.length, 10)} 轮）\n\n${lines.join("\n\n")}\n\n回复「结论 <轮号>」看完整内容。`,
        },
      ];
    }
    const hit = conclusions.find((c) => c.turn === turn);
    if (!hit) {
      return [
        {
          kind: "text",
          text: `第 ${turn} 轮没有结论（可用轮号：${conclusions.map((c) => c.turn).join("、")}）。`,
        },
      ];
    }
    return [{ kind: "text", text: `💬 第 ${turn} 轮结论\n\n${hit.text}` }];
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
      // in-flight 合并（契约 2）：并发第二条消息复用同一次创建，不重复建会话。
      let creating = this.pendingSession.get(chatId);
      if (!creating) {
        creating = this.createStewardSession(chatId, text).finally(() => {
          this.pendingSession.delete(chatId);
        });
        this.pendingSession.set(chatId, creating);
      }
      id = await creating;
    }
    // 开 turn ack（契约 5）：不等 turn 结束，用户先收到「在跑了」
    this.onTurnAck?.(chatId);
    const { text: reply, suspended, usage } = await this.api.chat(id, text);
    const parts: string[] = [];
    if (reply) parts.push(reply);
    if (usage) parts.push(`(${usage})`);
    if (suspended) parts.push("\n⏸️ 会话已挂起，等待你的审批/答复（稍后推送卡片）。");
    if (parts.length === 0) parts.push("(agent 未产出文本回复)");
    return [{ kind: "text", text: parts.join("\n") }];
  }

  /** 无聚焦时的会话创建（含管家工作区解析与聚焦登记）；失败向上抛由队列层回执 */
  private async createStewardSession(chatId: string, text: string): Promise<string> {
    const target = await this.resolveStewardWorkspace();
    const created = await this.api.createSession(
      target.id,
      text.slice(0, 24),
      this.cfg.steward?.mode
    );
    this.focus.set(chatId, created.id);
    this.onFocusPersist?.(chatId, created.id);
    this.onFocusChange?.(chatId, created.id);
    return created.id;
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
