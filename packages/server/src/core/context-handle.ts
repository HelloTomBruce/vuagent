import type { ContextArchiveEntity } from "../storage/interfaces.js";
import {
  ARCHIVE_STUB_PREFIX,
  archiveStubText,
  CONTEXT_PRESSURE_PREFIX,
  SLASH_SKILL_INJECTION_PREFIX,
  matchTurnAnchor,
  splitTurnBlocks,
  type ChatMessage,
  type ContextCompactor,
  type ContextPartEstimate,
} from "./context-compactor.js";
import { contentAsText, IMAGE_PLACEHOLDER } from "./context-compactor.js";

/**
 * 模型自管上下文 · 运行时句柄（TASK-104/105，方案见
 * docs/design/model-managed-context-implementation-plan.md）
 *
 * ContextHandle 是「当前 agent 轮次上下文」的操作面：agent-loop 每轮构造一次，
 * 闭包持有 in-flight messages 的活引用；context.* 工具经 ToolExecutionContext.contextHandle
 * 操作上下文，从而保持 ToolRegistry 执行链通用（无需 finish_task 式的执行前拦截）。
 *
 * 投影事实源契约：archiveRange 严格按「校验（V1–V7）→ 写库 → 原地 splice 投影」顺序
 * 执行——写库成功后才改写 in-flight 数组；checkpoint 快照只是加速缓存，历史重建以
 * session.archives 记录重算投影（CTX-C），写库与下一步 checkpoint 之间 abort 也不会
 * 状态错乱。stub 永不合并（每次归档追加自己的 stub），保住前缀 KV cache。
 */

/** 轮次块：一条 user 消息起到下一条 user 之前（含其间 assistant/tool_calls/tool），与 manualCompact 同口径 */
export interface ContextBlockInfo {
  /** 块编号（0 起，暴露给模型选段） */
  index: number;
  /** 起始消息下标（含，原始 messages 数组下标，供 archive 投影 splice 用） */
  startMsgIndex: number;
  /** 结束消息下标（含） */
  endMsgIndex: number;
  /** 形态摘要，如 "user→assistant+tool×3" */
  roles: string;
  tokens: number;
  /** 块首 user 消息前 80 字符预览 */
  preview: string;
  /**
   * 是否可被 archive 归档：块首 user 须能锚定到 session.turns 的某轮 prompt
   * （matchTurnAnchor 命中），且不是既有归档 stub。session 未提供 turns 时
   * （轻量构造）回落「非斜杠注入即视为可锚定」的保守启发式。
   */
  anchorable: boolean;
  /** 锚定到的 turn 下标（未锚定 -1） */
  turnIndex: number;
}

/** 上下文占用估算（读数 + 剩余预算，NOOA 三件套之「读数」） */
export interface ContextEstimate {
  /** 未投影的完整历史占用（含自动滑窗可能已裁掉的早期块，以及当前 tools 定义占用） */
  totalTokens: number;
  /**
   * 模型**实际收到**的请求占用（按当前预算投影一次得到 + tools 定义占用，等同下一步发往模型的请求体规模）。
   * 评审 R-4：status 原只报 totalTokens，自动滑窗裁剪后模型看到的请求更小，
   * 读数偏高会诱发无谓归档（NOOA：校准错 → 行为错）。remainingTokens 按本字段计算。
   */
  requestTokens: number;
  budgetTokens: number;
  remainingTokens: number;
  /** 当前下发给模型的工具定义（tools schema）估算占用（未传入读取器或为 0 时缺省） */
  toolDefinitionsTokens?: number;
  /** 完整历史的分段估算（工具结果/历史/系统提示，工具定义归入 system 段） */
  parts: ContextPartEstimate[];
}

export interface ArchiveRangeRequest {
  startBlock: number;
  endBlock: number;
  summary: string;
  tags: string[];
}

export interface ArchiveRangeResult {
  archiveId: string;
  stubText: string;
  freedTokens: number;
}

export interface ArchiveMeta {
  id: string;
  tags: string[];
  summary: string;
  fromTurn: number;
  toTurn: number;
  createdAt: number;
}

/**
 * 当前轮次上下文的操作面。
 * P0 观察通道（listBlocks/estimate/listArchives）+ P1 折叠/找回（archiveRange/recallArchive）。
 */
export interface ContextHandle {
  /** 轮次块列表（含既有归档 stub 块——anchorable=false 标识；archive 只能锚定可归档块） */
  listBlocks(): ContextBlockInfo[];
  /** 占用读数 + 剩余预算（budget = effectiveWindow × contextBudgetRatio） */
  estimate(): ContextEstimate;
  /** 归档库存（元数据 + 摘要，不含原文） */
  listArchives(): ArchiveMeta[];
  /** 归档：V1–V7 校验 → 写库 → splice 投影。校验失败 throw（错误文案可被模型自愈修正） */
  archiveRange(req: ArchiveRangeRequest): Promise<ArchiveRangeResult>;
  /** 取回归档原文（tag 精确 / keyword 模糊 / full 分页） */
  recallArchive(req: {
    tag?: string;
    keyword?: string;
    full?: boolean;
    offset?: number;
    limit?: number;
  }): Promise<unknown>;
}

/** 块形态摘要：统计块内 assistant 的 tool_calls 数与 tool 响应数 */
function describeRoles(block: ChatMessage[]): string {
  const first = block[0]?.role ?? "?";
  let calls = 0;
  let toolResults = 0;
  let assistants = 0;
  for (const m of block) {
    if (m.role === "assistant") {
      assistants += 1;
      calls += m.tool_calls?.length ?? 0;
    } else if (m.role === "tool") {
      toolResults += 1;
    }
  }
  const suffix =
    assistants > 0
      ? `assistant×${assistants}${calls > 0 ? `+tool×${toolResults}` : ""}`
      : "";
  return suffix ? `${first}→${suffix}` : first;
}

/** 块首预览：首个非空正文的前 80 字符（图片块以占位符参与） */
function blockPreview(block: ChatMessage[]): string {
  for (const m of block) {
    const text = contentAsText(m).replace(/\s+/g, " ").trim();
    if (text) return text.length > 80 ? `${text.slice(0, 80)}…` : text;
  }
  return IMAGE_PLACEHOLDER;
}

/** 块首是否为既有归档 stub（同一轮内 V1 连续扩展的判据） */
function isStubBlockStart(msg: ChatMessage): boolean {
  return msg.role === "user" && typeof msg.content === "string" && msg.content.startsWith(ARCHIVE_STUB_PREFIX);
}

/** 归档限制（来自 execution 命名空间配置，agent-loop 每轮传入） */
export interface ContextArchiveLimits {
  /** V5：归档后整个上下文必须减少的最少 token（省不了这么多就别归档） */
  minFreedTokens: number;
  /** V2：末尾保护——最后 N 个可归档块不可归档（当前上下文不折叠） */
  keepRecentTurns: number;
  /** V6：单条归档原文序列化后的字节上限（session 文档体积防护） */
  maxOriginalBytes: number;
}

export const DEFAULT_ARCHIVE_LIMITS: ContextArchiveLimits = {
  minFreedTokens: 1000,
  keepRecentTurns: 2,
  maxOriginalBytes: 200 * 1024,
};

/**
 * 上下文预算比例的策略解析（评审 O-1 拍板，纯函数便于单测）：
 * - harness：沿用 contextBudgetRatio（默认 0.85）——框架滑窗是唯一手段，水位保守；
 * - hybrid：抬高到 contextHybridCompactRatio（默认 0.95）——先给模型自主归档的机会，
 *   滑窗退居最后兜底；读数预算与压缩水位**必须同源**，否则 remainingTokens 系统性偏低；
 * - model：不跑滑窗，预算口径同样用抬高值（provider 溢出才自愈）。
 */
export function resolveEffectiveBudgetRatio(input: {
  mode: "harness" | "hybrid" | "model";
  contextBudgetRatio: number;
  hybridCompactRatio: number;
}): number {
  return input.mode === "harness" ? input.contextBudgetRatio : input.hybridCompactRatio;
}

/** LiveContextHandle 构造入参：messages 为 agent-loop 的 in-flight 活引用 */
export interface LiveContextHandleOptions {
  messages: ChatMessage[];
  compactor: Pick<ContextCompactor, "estimateTokens" | "estimateParts" | "compact">;
  /** 模型真实上下文窗口（token），agent-loop 每轮已解析 */
  effectiveWindowTokens: number;
  /** execution.contextBudgetRatio（默认 0.85） */
  budgetRatio: number;
  /** 读取当前步下发给模型的 tools 定义 token 开销（含 schema 体积；缺省 0） */
  getToolDefinitionsTokens?: () => number;
  /** 所属会话（轮次锚定比对 + 归档持久化目标）；缺省空会话（轻量构造/单测） */
  session?: { id: string; turns: Array<{ prompt: string }> };
  /** 会话既有归档（跨轮/重启恢复后由 history 投影重建的 stub 与记录对齐） */
  initialArchives?: ContextArchiveEntity[];
  /** 归档限制；缺省 DEFAULT_ARCHIVE_LIMITS */
  limits?: Partial<ContextArchiveLimits>;
  /**
   * 归档持久化回调（V7：写库成功才投影）。生产路径由 agent-loop 注入
   * sessionRepo.update(sessionId, { archives })；缺省 no-op（单测）。
   * 抛错 = 写库失败：归档拒绝、in-flight 数组不动。
   */
  persistArchives?: (archives: ContextArchiveEntity[]) => Promise<void>;
  /**
   * 上下文事件回调（TASK-106）：归档成功/被拒/找回。生产路径由 agent-loop 注入
   * OpsReporter.contextEvent（CONTEXT_ARCHIVED / CONTEXT_ARCHIVE_REJECTED / CONTEXT_RECALL）。
   */
  onEvent?: (event: { kind: "archived" | "recalled" | "rejected"; detail: string }) => void;
}

/**
 * 每轮一个实例：全部观察方法基于构造时的 messages 活引用实时计算，
 * 无内部缓存——工具调用之间发生的上下文变化（含 archive 投影）即刻可见。
 */
export class LiveContextHandle implements ContextHandle {
  readonly #messages: ChatMessage[];
  readonly #compactor: Pick<ContextCompactor, "estimateTokens" | "estimateParts" | "compact">;
  readonly #budgetTokens: number;
  readonly #getToolDefinitionsTokens: () => number;
  readonly #turnPrompts: string[];
  readonly #limits: ContextArchiveLimits;
  readonly #persistArchives: (archives: ContextArchiveEntity[]) => Promise<void>;
  readonly #onEvent: (event: { kind: "archived" | "recalled" | "rejected"; detail: string }) => void;
  /** 归档串行队列尾（评审 R-3：并发 archiveRange 的下标快照会互相踩踏） */
  #archiveChain: Promise<unknown> = Promise.resolve();
  /** 会话归档（含本轮新落库的；投影后 in-flight 数组与之一致） */
  #archives: ContextArchiveEntity[];

  constructor(options: LiveContextHandleOptions) {
    this.#messages = options.messages;
    this.#compactor = options.compactor;
    this.#budgetTokens = Math.max(
      1,
      Math.floor(options.effectiveWindowTokens * options.budgetRatio)
    );
    this.#getToolDefinitionsTokens = options.getToolDefinitionsTokens ?? (() => 0);
    this.#turnPrompts = options.session?.turns.map((t) => t.prompt) ?? [];
    this.#limits = { ...DEFAULT_ARCHIVE_LIMITS, ...options.limits };
    this.#persistArchives = options.persistArchives ?? (async () => {});
    this.#onEvent = options.onEvent ?? (() => {});
    this.#archives = options.initialArchives ? [...options.initialArchives] : [];
  }

  /** 块划分（注解感知：压力警告并入当前块，不起新块——它们不是轮次） */
  listBlocks(): ContextBlockInfo[] {
    const blocks = splitTurnBlocks(this.#messages, { annotationAware: true });
    return blocks.map((b, index) => {
      const first = b.messages[0];
      const stub = isStubBlockStart(first);
      let turnIndex = matchTurnAnchor(first.content, this.#turnPrompts);
      if (turnIndex < 0 && this.#turnPrompts.length === 0) {
        // 轻量构造（无 turns 信息）回落保守启发式：非斜杠注入/非 stub 视为可锚定
        const text = typeof first.content === "string" ? first.content : contentAsText(first);
        const slashInjected = text.startsWith(SLASH_SKILL_INJECTION_PREFIX);
        const warned = text.startsWith(CONTEXT_PRESSURE_PREFIX);
        turnIndex = !slashInjected && !warned && !stub && first.role === "user" ? 0 : -1;
      }
      return {
        index,
        startMsgIndex: b.startMsgIndex,
        endMsgIndex: b.endMsgIndex,
        roles: describeRoles(b.messages),
        tokens: this.#compactor.estimateTokens(b.messages) - 2, // 去掉序列级对话边界开销
        preview: blockPreview(b.messages),
        anchorable: !stub && turnIndex >= 0,
        turnIndex,
      };
    });
  }

  estimate(): ContextEstimate {
    const toolDefsTokens = Math.max(0, Math.floor(this.#getToolDefinitionsTokens()));
    const totalTokens = this.#compactor.estimateTokens(this.#messages) + toolDefsTokens;
    // 投影一次得到「模型实际收到的请求」口径（R-4），从可用窗口扣除 tools 定义占用：
    // compact 是纯投影、不改入参，代价与 agent-loop 每步本来就要做的一次持平；context_status 属低频调用，可接受。
    const maxMessageBudget = Math.max(1, this.#budgetTokens - toolDefsTokens);
    const requestTokens =
      this.#compactor.estimateTokens(
        this.#compactor.compact(this.#messages, { maxTokens: maxMessageBudget })
      ) + toolDefsTokens;
    return {
      totalTokens,
      requestTokens,
      budgetTokens: this.#budgetTokens,
      remainingTokens: this.#budgetTokens - requestTokens,
      ...(toolDefsTokens > 0 ? { toolDefinitionsTokens: toolDefsTokens } : {}),
      parts: this.#compactor.estimateParts(
        this.#messages,
        toolDefsTokens > 0 ? { toolDefinitionTokens: toolDefsTokens } : undefined
      ),
    };
  }

  listArchives(): ArchiveMeta[] {
    return this.#archives.map((a) => ({
      id: a.id,
      tags: a.tags,
      summary: a.summary,
      fromTurn: a.fromTurn,
      toTurn: a.toTurn,
      createdAt: a.createdAt,
    }));
  }

  /**
   * 归档主流程入口：**串行队列**（评审 R-3，Critical）+ 事件上报包装（TASK-106）。
   *
   * 为什么必须串行：archiveRange 的 V1–V5 校验基于 listBlocks() 的下标快照，
   * 而写库（await persistArchives）之后才 splice 投影——同一模型的并行工具调用
   * （execution.parallelTools 默认开）会让第二个调用用**过期下标** splice，
   * 静默删除未归档轮次的原文（已复现：C/D 两轮消息丢失）。队列保证
   * 「读快照 → 写库 → 投影」整体互斥，后到者看到的是前一次完成后的新快照。
   */
  async archiveRange(req: ArchiveRangeRequest): Promise<ArchiveRangeResult> {
    const run = this.#archiveChain.then(() => this.#archiveRangeOnce(req));
    // 链尾吞掉错误（失败也要放行后续调用），返回值仍向调用方抛原始错误
    this.#archiveChain = run.catch(() => undefined);
    return run;
  }

  async #archiveRangeOnce(req: ArchiveRangeRequest): Promise<ArchiveRangeResult> {
    try {
      const result = await this.#archiveRangeInner(req);
      this.#onEvent({
        kind: "archived",
        detail: `归档 ${result.archiveId} 写库并投影（释放 ${result.freedTokens} tokens，stub 已入上下文）`,
      });
      return result;
    } catch (err) {
      this.#onEvent({
        kind: "rejected",
        detail: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  async #archiveRangeInner(req: ArchiveRangeRequest): Promise<ArchiveRangeResult> {
    const blocks = this.listBlocks();

    // V1：startBlock 必须 = 第一个可归档块（归档只从最老未归档块连续向前扩展，
    // 保证 stub 恒在已归档头部——前缀稳定，KV cache 不碎）
    const archiveableIdx = blocks.filter((b) => b.anchorable).map((b) => b.index);
    if (archiveableIdx.length === 0) {
      throw new Error("当前没有可归档的轮次块（历史尚短或全部为归档 stub/不可锚定块）");
    }
    const firstArchiveable = archiveableIdx[0];
    if (req.startBlock !== firstArchiveable) {
      throw new Error(
        `startBlock 必须是第一个可归档块（当前为 ${firstArchiveable}，收到 ${req.startBlock}）。` +
          "归档只能从最老的未归档块开始连续扩展；请先调用 context_status 确认块列表。"
      );
    }

    // V2：末尾保护——最后 keepRecentTurns 个可归档块不可归档
    const keepRecent = Math.max(0, this.#limits.keepRecentTurns);
    if (archiveableIdx.length <= keepRecent) {
      throw new Error(
        `可归档块不足：末尾 ${keepRecent} 个块受保护不可归档（当前可归档 ${archiveableIdx.length} 个）`
      );
    }
    const maxAllowedEnd = archiveableIdx[archiveableIdx.length - 1 - keepRecent];
    if (!Number.isInteger(req.endBlock) || req.endBlock < req.startBlock) {
      throw new Error(`endBlock（${req.endBlock}）必须是不小于 startBlock 的有效块编号`);
    }
    if (req.endBlock > maxAllowedEnd) {
      throw new Error(
        `endBlock（${req.endBlock}）超出上限：末尾 ${keepRecent} 个可归档块受保护，` +
          `本次最多归档到块 ${maxAllowedEnd}。请缩小归档范围。`
      );
    }

    // V3：范围内所有块必须可锚定（斜杠注入等非轮次块不能被归档吞噬——
    // 投影按轮次跳过，非轮次消息会变成孤儿）。范围被此类块分隔时提示拆分归档。
    for (let i = req.startBlock; i <= req.endBlock; i++) {
      if (!blocks[i].anchorable) {
        throw new Error(
          `范围 [${req.startBlock}, ${req.endBlock}] 内的块 ${i} 不可归档` +
            `（非会话轮次：注入消息或归档 stub）。请把范围缩小到 [${req.startBlock}, ${i - 1}]` +
            (i < req.endBlock ? `，其后的内容用下一次归档处理（从块 ${i + 1} 或更后开始）。` : "。")
        );
      }
    }

    // V4：摘要与标签防御（schema 已校验一层，这里兜底语义）
    const summary = String(req.summary ?? "").trim();
    if (!summary) throw new Error("summary 不能为空：请亲自撰写该段历史的要点摘要");
    const tags = Array.from(new Set((req.tags ?? []).map((t) => String(t).trim()).filter(Boolean)));
    if (tags.length === 0 || tags.length > 5) {
      throw new Error("tags 需要提供 1–5 个 kebab-case 标签（供 context_recall 检索）");
    }

    // 范围消息与原文体积（V6）
    const rangeBlocks = blocks.slice(req.startBlock, req.endBlock + 1);
    const rangeMessages: ChatMessage[] = rangeBlocks.flatMap((b) =>
      this.#messages.slice(b.startMsgIndex, b.endMsgIndex + 1)
    );
    const originalBytes = Buffer.byteLength(JSON.stringify(rangeMessages), "utf8");
    if (originalBytes > this.#limits.maxOriginalBytes) {
      throw new Error(
        `归档原文体积超限（${originalBytes} > ${this.#limits.maxOriginalBytes} 字节）。` +
          "请缩小归档范围（少包含一些块），分多次归档。"
      );
    }

    // V5：省量校验——归档后整个上下文的 token 下降必须达标（没变小就放弃，Gemini 教训）
    const beforeTokens = this.#compactor.estimateTokens(this.#messages);
    const archiveId = `arc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const stubText = archiveStubText({ id: archiveId, tags, summary });
    const stubMessage: ChatMessage = { role: "user", content: stubText };
    const rangeTokens = this.#compactor.estimateTokens(rangeMessages) - 2;
    const stubTokens = this.#compactor.estimateTokens([stubMessage]) - 2;
    const freedTokens = rangeTokens - stubTokens;
    if (freedTokens < this.#limits.minFreedTokens) {
      throw new Error(
        `该范围仅能释放 ${freedTokens} tokens（低于阈值 ${this.#limits.minFreedTokens}）。` +
          "过小的归档不值得碎缓存——请扩大归档范围到完整任务段落，或暂不归档。"
      );
    }

    // 实体（fromTurn/toTurn 由块锚定得出；范围内全部块已通过 V3 锚定校验）。
    // afterTokens 在写库前按精确等价算出（估算按消息逐条累加，stub 替换区间后
    // 总量 = before − freed），V7 保证落库记录自始至终完整。
    const entity: ContextArchiveEntity = {
      id: archiveId,
      fromTurn: rangeBlocks[0].turnIndex,
      toTurn: rangeBlocks[rangeBlocks.length - 1].turnIndex,
      summary,
      tags,
      originalMessages: rangeMessages,
      beforeTokens,
      afterTokens: beforeTokens - freedTokens,
      createdAt: Date.now(),
    };

    // V7：写库成功才投影（投影事实源 = archives 记录；快照只是加速缓存）
    const nextArchives = [...this.#archives, entity];
    await this.#persistArchives(nextArchives);

    // 原地投影：替换区间为 stub（活引用，下一步模型调用即刻可见）
    const startMsgIndex = rangeBlocks[0].startMsgIndex;
    const endMsgIndex = rangeBlocks[rangeBlocks.length - 1].endMsgIndex;
    this.#messages.splice(startMsgIndex, endMsgIndex - startMsgIndex + 1, stubMessage);
    this.#archives = nextArchives;

    return { archiveId, stubText, freedTokens };
  }

  /**
   * 找回：tag 精确 / keyword 摘要+原文模糊（大小写不敏感）。full=true 返回原文分页
   * （offset/limit 作用于匹配归档按 createdAt 序展平的消息列表，单页上限 200 条）。
   * CONTEXT_RECALL 事件按匹配数上报（TASK-106）。
   */
  async recallArchive(req: {
    tag?: string;
    keyword?: string;
    full?: boolean;
    offset?: number;
    limit?: number;
  }): Promise<unknown> {
    const result = await this.#recallInner(req);
    const total = (result as { total?: number }).total ?? 0;
    this.#onEvent({
      kind: "recalled",
      detail: `找回 ${total} 条归档（tag=${req.tag ?? "-"}，keyword=${req.keyword ?? "-"}，full=${req.full === true}）`,
    });
    return result;
  }

  async #recallInner(req: {
    tag?: string;
    keyword?: string;
    full?: boolean;
    offset?: number;
    limit?: number;
  }): Promise<unknown> {
    const kw = req.keyword?.trim().toLowerCase();
    const matched = this.#archives.filter((a) => {
      if (req.tag && !a.tags.includes(req.tag)) return false;
      if (kw) {
        const inSummary = a.summary.toLowerCase().includes(kw);
        const inOriginal = JSON.stringify(a.originalMessages).toLowerCase().includes(kw);
        if (!inSummary && !inOriginal) return false;
      }
      return true;
    });
    if (matched.length === 0) {
      return Promise.resolve({
        total: 0,
        hint: "没有匹配的归档。可用归档见 context_status 的 archives 列表（含 tags）。",
        archives: [],
      });
    }
    const metas = matched.map((a) => ({
      id: a.id,
      tags: a.tags,
      summary: a.summary,
      fromTurn: a.fromTurn,
      toTurn: a.toTurn,
      createdAt: a.createdAt,
    }));
    if (!req.full) {
      return Promise.resolve({ total: matched.length, archives: metas });
    }
    const entries = matched.flatMap((a) =>
      a.originalMessages.map((m) => ({ archiveId: a.id, message: m }))
    );
    const offset = Math.max(0, Math.floor(req.offset ?? 0));
    const limit = Math.min(200, Math.max(1, Math.floor(req.limit ?? 50)));
    return Promise.resolve({
      total: entries.length,
      offset,
      limit,
      hasMore: offset + limit < entries.length,
      archives: metas,
      messages: entries.slice(offset, offset + limit),
    });
  }
}
