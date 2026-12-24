import type { SessionRepository } from "../storage/repositories/session.repository.js";
import type { CheckpointRepository } from "../storage/repositories/checkpoint.repository.js";
import type { CheckpointEntity, CheckpointMeta, TurnEntity } from "../storage/interfaces.js";
import { toCheckpointMeta } from "../storage/interfaces.js";
import { IMAGE_PLACEHOLDER, type ChatContentPart, type ChatMessage } from "./context-compactor.js";
import type { CostRecorder } from "./pricing-table.js";
import { TelemetryLedger, clipTrajectoryEvent } from "./telemetry.js";
import type { OpsReporter } from "./ops-reporter.js";

/**
 * checkpoint 存储（0.7.0 W2 拆行）：快照 append-only 落 session_checkpoints 集合，
 * turn 行只留 CheckpointMeta——写放大 O(步数²) → O(1)/步。
 *
 * 0.7.0 曾保留 `VUAGENT_CHECKPOINT_STORE=inline` 环境变量作线上回滚开关
 * （承诺一个发布周期，0.9.0 兑现移除）：写路径自此恒为拆行；inline **读取**
 * 兼容（0.6.x 老库 / 回退期写入的行）由仓储层惰性迁移承担，与开关无关。
 * 无 checkpointsRepo（部分单测的轻量构造）保持行内快照降级——结构性兜底，
 * 非 env 可达路径。
 */

/**
 * 该轮是否出现过图片输入（TASK-083 历史占位判定，收尾算好落 turn.hasImages）：
 * ① 轮次附件元数据含图 → 直接 true；
 * ② 否则在**本轮锚点消息**上看图片 parts / `[图片]` 占位块（快照落库前 base64
 *    已降级，见 sanitizeMessagesForCheckpoint）。
 *
 * ⚠️ 必须按本轮 prompt 锚定：checkpoint 快照是**累积**的（含此前所有轮次），
 * 直接扫「任意 user 带图 parts」会把图片轮之后的所有轮次都误判为有图（评审 R1），
 * 进而给无图轮次的 prompt 追加 `[图片]` 注记，模型被喂了不存在的图。
 */
export function deriveHasImages(
  attachments: TurnFinalState["attachments"],
  checkpoints: CheckpointEntity[],
  turnPrompt: string,
): boolean {
  if (attachments?.some((a) => a.kind === "image")) return true;
  const last = checkpoints[checkpoints.length - 1];
  if (!last || !Array.isArray(last.messagesSnapshot)) return false;
  const snapshot = last.messagesSnapshot as ChatMessage[];
  const anchor = snapshot.find((item) => {
    if (item.role !== "user") return false;
    if (item.content === turnPrompt) return true;
    return (
      Array.isArray(item.content) &&
      (item.content as ChatContentPart[])[0]?.type === "text" &&
      ((item.content as ChatContentPart[])[0] as { text?: string }).text === turnPrompt
    );
  });
  if (!anchor || !Array.isArray(anchor.content)) return false;
  return (anchor.content as ChatContentPart[]).some(
    (p) => p.type === "image_url" || (p.type === "text" && p.text === IMAGE_PLACEHOLDER),
  );
}

/** checkpoint 数组 → 元数据（拆行形态的 turn 行载荷） */
function toMetas(checkpoints: CheckpointEntity[]): CheckpointMeta[] {
  return checkpoints.map(toCheckpointMeta);
}

/**
 * 轮次持久化助手（TASK-057 自 agent-loop.ts 拆出）：
 * 收走 runTurn 体内五段落库逻辑——running 行即时落库、每 step 增量 updateTurn、
 * 终态 upsert（done/error 幂等替换 running 行）、落库二次失败告警、成本记账闭包。
 *
 * 全部路径保持 best-effort / fail-open 口径：落库失败不阻断主链路。
 */
export interface TurnPersistenceOptions {
  sessionRepo: SessionRepository;
  /** checkpoint 独立仓储（拆行写路径）；缺省=轻量构造降级为行内快照（单测） */
  checkpointsRepo?: CheckpointRepository;
  costRecorder?: CostRecorder;
  ops: OpsReporter;
  telemetry: TelemetryLedger;
  sessionId: string;
  turnId: string;
  /** 本轮用户输入（hasImages 判定的锚点文本，评审 R1） */
  turnPrompt: string;
}

/** 每 step 增量落盘所需的累积态快照（由调用方从循环局部变量装配） */
export interface TurnProgressState {
  content: string;
  thought: string;
  cards: Array<{ id: string; type: string; data: any }>;
  stepCount: number;
  checkpoints: CheckpointEntity[];
  /** 本 turn 最后一步的真实上下文占用（最后一步 prompt + completion） */
  contextTokens: number;
}

/** 终态实体装配所需的累积态快照（done / error 两段 upsert 共用） */
export interface TurnFinalState {
  prompt: string;
  /** 附件元数据（TASK-050 回显，轻量不含内容） */
  attachments?: Array<{ name: string; kind: "image" | "file"; size: number }>;
  content: string;
  thought: string;
  cards: Array<{ id: string; type: string; data: any }>;
  /** R8：中止成因（协议 reason 枚举），落库持久化供历史恢复呈现徽标 */
  abortedReason?: "user" | "timeout" | "preempt" | "token_budget";
  /** 轮次收尾形态：explicit（finish_task 显式宣告）/ natural（自然停机）/ truncated（步数耗尽） */
  finishReason?: "explicit" | "natural" | "truncated";
  stepCount: number;
  checkpoints: CheckpointEntity[];
  startAt: number;
  /** done 实体 telemetry 用：整轮耗时与末步真实上下文占用 */
  durationMs?: number;
  contextTokens?: number;
  /**
   * 任务计划终态（ui_agent_plan 兜底归一化结果）：
   * 模型收尾步忘更状态时由 agent-loop 归一（done→running 置 done；error/中止置 error）
   * 后落库——历史恢复的计划条不再停在 running，也补齐了此前真实轮次不落 plan 的缺口。
   */
  plan?: {
    title: string;
    steps: Array<{
      id: string;
      title: string;
      status: "pending" | "running" | "done" | "error";
      duration?: number;
    }>;
  };
}

export class TurnPersistence {
  /** TASK-091：turn 内进度落盘防抖窗口——窗口内多次 step 合并为一次 updateTurn（永远写最新态） */
  static readonly PROGRESS_WINDOW_MS = 250;

  private progressTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingProgress: { state: TurnProgressState; startAt: number } | null = null;

  constructor(private opts: TurnPersistenceOptions) {}

  /**
   * 每步 checkpoint 即时落独立集合（拆行写路径）。
   * 快照大对象一次小行 append + turn 元数据同事务维护——进度落盘从此不再背快照。
   * fail-open：落库失败静默（拆行形态下进度行不再带快照，本步快照丢失只影响
   * 崩溃恢复窗口的完整性，不阻断主链路，与 appendRunningRow 的口径一致）。
   * 无 checkpointsRepo（单测轻量构造）：no-op（快照随 updateTurn/appendTurn 行内落库）。
   */
  async appendCheckpoint(cp: CheckpointEntity): Promise<void> {
    if (!this.opts.checkpointsRepo) return;
    try {
      await this.opts.checkpointsRepo.appendCheckpoint(this.opts.sessionId, this.opts.turnId, cp);
    } catch {
      // 静默：快照落库失败不阻断主链路（诚实口径见方法注释）
    }
  }

  /** 进度/终态行的 checkpoint 载荷：拆行 = meta + count + hasImages + 标记；无 repo = 全量行内（轻量降级） */
  private checkpointPayload(
    state: { checkpoints: CheckpointEntity[] },
    attachments?: TurnFinalState["attachments"],
  ): Pick<TurnEntity, "checkpoints"> & { checkpointCount?: number; hasImages?: boolean; checkpointsSplit?: boolean } {
    if (!this.opts.checkpointsRepo) {
      return { checkpoints: state.checkpoints };
    }
    const metas = toMetas(state.checkpoints);
    return {
      checkpoints: metas,
      checkpointCount: metas.length,
      hasImages: deriveHasImages(attachments, state.checkpoints, this.opts.turnPrompt),
      // 终态 appendTurn 是整行 upsert：不带标记会冲掉 appendCheckpoint 写下的拆行标记
      checkpointsSplit: true,
    };
  }

  /**
   * TASK-049 即时落库：轮次开始即落 running 行（中途崩溃留痕），
   * 终态 appendTurn upsert 兜底（幂等替换，不产生重复行）。
   * 初始落库失败不阻断执行；终态 appendTurn 仍会兜底落库。
   */
  async appendRunningRow(input: {
    prompt: string;
    startAt: number;
    attachments?: Array<{ name: string; kind: "image" | "file"; size: number }>;
    source?: "user" | "system";
  }): Promise<void> {
    try {
      await this.opts.sessionRepo.appendTurn(this.opts.sessionId, {
        id: this.opts.turnId,
        sessionId: this.opts.sessionId,
        prompt: input.prompt,
        ...(input.source ? { source: input.source } : {}),
        ...(input.attachments?.length ? { attachments: input.attachments } : {}),
        status: "running",
        stepCount: 0,
        checkpoints: [],
        cards: [],
        createdAt: input.startAt,
      });
    } catch {
      // 初始落库失败不阻断执行；终态 appendTurn 仍会兜底落库
    }
  }

  /**
   * TASK-091 进度落盘防抖：step 边界只更新缓冲并调度时间窗（缺省已有定时器则不重复调度），
   * 窗口到期一次性写最新态。step 级运维事件（TASK-051）每步照发——观测轨不受落盘合并影响。
   * 强制落盘点：HITL 挂起前（beforeSuspend）；终态收尾走 dropProgressBuffer——终态 upsert
   * 整体替换 running 行，缓冲再写一次是纯浪费。
   */
  scheduleProgress(state: TurnProgressState, startAt: number): void {
    // TASK-051：step 级运维事件
    this.opts.ops.stepFinish({
      step: state.stepCount,
      durationMs: Date.now() - startAt,
    });
    this.pendingProgress = { state, startAt };
    if (this.progressTimer) return;
    this.progressTimer = setTimeout(() => {
      this.progressTimer = null;
      void this.flushProgress().catch(() => {
        // 落盘失败静默：终态收尾仍会兜底
      });
    }, TurnPersistence.PROGRESS_WINDOW_MS);
  }

  /** 强制落盘缓冲中的最新进度（HITL 挂起前调用；挂起窗口可达 180s，期间崩溃须留痕） */
  async flushProgress(): Promise<void> {
    if (this.progressTimer) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
    const pending = this.pendingProgress;
    this.pendingProgress = null;
    if (!pending) return;
    await this.persistProgress(pending.state, pending.startAt);
  }

  /** 丢弃未落盘缓冲（终态 upsert 整体替换 running 行，缓冲写入了也是白写） */
  dropProgressBuffer(): void {
    if (this.progressTimer) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
    this.pendingProgress = null;
  }

  /**
   * 每 step 结束后的增量进度落盘（best-effort，失败不影响主链路）：
   * updateTurn（含本步 checkpoint，崩溃时已完成步骤留痕）。
   * TASK-091：仅由 flushProgress 内部调用——step 边界入口已改为 scheduleProgress。
   */
  private async persistProgress(state: TurnProgressState, startAt: number): Promise<void> {
    try {
      await this.opts.sessionRepo.updateTurn(this.opts.sessionId, this.opts.turnId, {
        status: "running",
        content: state.content,
        thought: state.thought,
        cards: state.cards,
        stepCount: state.stepCount,
        // W2 拆行：快照已 append 进独立集合，这里只带元数据（checkpointPayload 按模式）
        ...this.checkpointPayload(state),
        telemetry: {
          durationMs: Date.now() - startAt,
          ttftMs: this.opts.telemetry.exportSummary().ttftMs,
          totalTokens: this.opts.telemetry.exportSummary().tokens.totalTokens,
          promptTokens: this.opts.telemetry.exportSummary().tokens.promptTokens,
          completionTokens: this.opts.telemetry.exportSummary().tokens.completionTokens,
          contextTokens: state.contextTokens,
          laneEventsCount: this.opts.telemetry.getEvents().length,
          events: this.opts.telemetry.getEvents().map(clipTrajectoryEvent),
        },
      });
    } catch {
      // 增量落盘失败静默：终态收尾仍会兜底
    }
  }

  /** 终态 upsert：done / error 实体整体落库（幂等替换 running 行）。
   * TASK-091：先丢弃进度缓冲——终态实体即全量，缓冲写入是重复劳动。 */
  async finalizeTurn(entity: TurnEntity): Promise<void> {
    this.dropProgressBuffer();
    await this.opts.sessionRepo.appendTurn(this.opts.sessionId, entity);
  }

  /**
   * 终态 upsert（done 段）：实体装配 + 落库。
   * R8：优雅中止（loop-top break）以 done 落库但仍标记中止成因。
   * 落库失败向调用方抛出（由外层错误收尾兜底）。
   */
  async finalizeDone(state: TurnFinalState): Promise<void> {
    const turnEntity: TurnEntity = {
      id: this.opts.turnId,
      sessionId: this.opts.sessionId,
      prompt: state.prompt,
      ...(state.attachments?.length ? { attachments: state.attachments } : {}),
      content: state.content,
      thought: state.thought,
      cards: state.cards,
      status: "done",
      // R8：优雅中止（loop-top break）以 done 落库但仍标记中止成因
      ...(state.abortedReason ? { abortedReason: state.abortedReason } : {}),
      ...(state.finishReason ? { finishReason: state.finishReason } : {}),
      ...(state.plan ? { plan: state.plan } : {}),
      stepCount: state.stepCount,
      ...this.checkpointPayload(state, state.attachments),
      telemetry: {
        durationMs: state.durationMs ?? 0,
        ttftMs: this.opts.telemetry.exportSummary().ttftMs,
        totalTokens: this.opts.telemetry.exportSummary().tokens.totalTokens,
        promptTokens: this.opts.telemetry.exportSummary().tokens.promptTokens,
        completionTokens: this.opts.telemetry.exportSummary().tokens.completionTokens,
        contextTokens: state.contextTokens,
        laneEventsCount: this.opts.telemetry.getEvents().length,
        // 轨迹事件明细落库（detail/result 截断），历史会话的 turn 内联轨迹由此恢复
        events: this.opts.telemetry.getEvents().map(clipTrajectoryEvent),
      },
      createdAt: state.startAt,
      completedAt: Date.now(),
    };
    await this.finalizeTurn(turnEntity);
  }

  /**
   * 终态 upsert（error 段）：实体装配 + 落库 + 成本记账。
   * R8：异常中止（catch 路径）同样标记中止成因。
   * 落库二次失败显式告警（不再完全静默），不向调用方抛出。
   */
  async finalizeError(state: TurnFinalState & { errorMessage: string }, model: string): Promise<void> {
    try {
      const errorTurn: TurnEntity = {
        id: this.opts.turnId,
        sessionId: this.opts.sessionId,
        prompt: state.prompt,
        ...(state.attachments?.length ? { attachments: state.attachments } : {}),
        content: state.content || `⚠️ 执行过程中发生错误: ${state.errorMessage}`,
        thought: state.thought,
        cards: state.cards,
        status: "error",
        errorMessage: state.errorMessage,
        // R8：异常中止（catch 路径）同样标记中止成因
        ...(state.abortedReason ? { abortedReason: state.abortedReason } : {}),
        ...(state.plan ? { plan: state.plan } : {}),
        stepCount: state.stepCount,
        ...this.checkpointPayload(state, state.attachments),
        createdAt: state.startAt,
        completedAt: Date.now(),
      };
      await this.finalizeTurn(errorTurn);
      this.recordCost(model);
    } catch (persistErr: unknown) {
      // TASK-051：落库二次失败显式告警（不再完全静默）
      this.reportPersistFailure(persistErr);
    }
  }

  /** 终态落库二次失败显式告警（不再完全静默） */
  reportPersistFailure(err: unknown): void {
    this.opts.ops.persistFailed(err);
  }

  /**
   * TASK-052 成本记账（fire-and-forget fail-open）：
   * done/error/abort 收尾均记，口径=telemetry 累计。
   */
  recordCost(model: string): void {
    const rec = this.opts.costRecorder;
    if (!rec) return;
    const summary = this.opts.telemetry.exportSummary();
    if (summary.tokens.totalTokens <= 0) return;
    rec({
      turnId: this.opts.turnId,
      sessionId: this.opts.sessionId,
      model,
      promptTokens: summary.tokens.promptTokens,
      completionTokens: summary.tokens.completionTokens,
      finishedAt: Date.now(),
      // 分档计价数据源（能力运行时 P1）：累计为 0（端点不提供）时省略，
      // computeCostUsd 对缺省值按整段单价回落
      ...(summary.tokens.reasoningTokens > 0 ? { reasoningTokens: summary.tokens.reasoningTokens } : {}),
      ...(summary.tokens.cachedTokens > 0 ? { cachedTokens: summary.tokens.cachedTokens } : {}),
      ...(summary.tokens.cacheCreationTokens > 0
        ? { cacheCreationTokens: summary.tokens.cacheCreationTokens }
        : {}),
    }).catch(() => {
      this.opts.ops.costRecordFailed();
    });
  }
}
