import fs from "node:fs";
import path from "node:path";
import { SQLiteStorageDriver } from "../storage/drivers/sqlite.driver.js";
import {
  ENVOY_EVENT_PROTOCOL_VERSION,
  EVENTS_RETAIN_CAP,
  MISSIONS_COLLECTION,
  TERMINAL_STATUSES,
  exitCodeToStatus,
  isControlEvent,
  reportStatusToMissionStatus,
  MissionSupervisorError,
  type MissionEscalation,
  type MissionStatus,
} from "./mission-events.js";
import {
  realMissionSpawn,
  resolveEnvoyLaunch,
  type MissionChildHandle,
  type MissionSpawnFn,
} from "./mission-process.js";
import type { ActionResponse } from "./action-hub.js";
import { MissionMailHub, type MissionMailEntry } from "./mission-mailbox.js";
import { MissionStore } from "./mission-persistence.js";

// 兼容再导出：observatory / tests / envoy 包等历史消费方从本模块 import，
// 拆分（2026-12-25）后入口保持不变——契约在 mission-events，进程面在 mission-process。
export {
  ENVOY_EVENT_PROTOCOL_VERSION,
  EVENTS_RETAIN_CAP,
  MISSIONS_COLLECTION,
  TERMINAL_STATUSES,
  exitCodeToStatus,
  isControlEvent,
  reportStatusToMissionStatus,
  MissionSupervisorError,
} from "./mission-events.js";
export type { MissionStatus, MissionEscalation } from "./mission-events.js";
export {
  realMissionSpawn,
  resolveEnvoyLaunch,
  type EnvoyLaunch,
  type MissionChildHandle,
  type MissionSpawnFn,
  type MissionSpawnOpts,
} from "./mission-process.js";
export { MissionMailHub } from "./mission-mailbox.js";
export type { MissionMailEntry } from "./mission-mailbox.js";

/** mission 运行态（paused 为 supervisor 侧状态——子进程被 OS 冻结不自知） */


/** EnvoyReport 的结构等价子集（server 侧 duck-type，容忍字段缺失） */
export interface MissionReportLike {
  status?: string;
  finishReason?: string;
  sessionId?: string;
  summary?: string;
  /** 产物清单（finish_task deliverables 编译：结论契约的输出面） */
  artifacts?: Array<{ path: string; kind?: string }>;
  deliverables?: unknown[];
  metrics?: Record<string, unknown>;
  error?: { code?: string; message?: string };
}

export interface MissionRunState {
  missionId: string;
  title?: string;
  /** 派发方会话（编排工具组自动挂载；观测面按此过滤"我派出的特使"） */
  parentSessionId?: string;
  status: MissionStatus;
  /** progress NDJSON 事件缓冲（原始事件，观测面直接消费） */
  events: unknown[];
  /** 事件订阅者（实时流式详情：console 详情页实时消费子进程 stdout） */
  subscribers: Set<(event: unknown) => void>;
  escalations: MissionEscalation[];
  report?: MissionReportLike;
  sessionId?: string;
  exitCode?: number;
  exitError?: string;
  startedAt: number;
  finishedAt?: number;
}

export interface MissionSupervisorOptions {
  /** 数据目录（missions.db 解析为 <dataDir>/missions.db；原样传给子进程 --data-dir） */
  dataDir: string;
  /** 进程级并发硬闸；默认 4；0 = 不限 */
  maxConcurrent?: number;
  /** cancel 后等待子进程优雅退出的宽限（超时 SIGKILL）；默认 5000ms */
  cancelGraceMs?: number;
  /** spawn 注入位（测试替身）；缺省真 spawn */
  spawnFn?: MissionSpawnFn;
  /** 平台注入（测试用）；缺省 process.platform——pause 仅 POSIX */
  platform?: NodeJS.Platform;
  /** envoy CLI 入口覆盖；缺省 VUAGENT_ENVOY_ENTRY env → 模块解析 @vuagent/cli 包根（布局无关，见 mission-process.ts） */
  envoyEntry?: string;
  /**
   * 事件到达回调（2026-12-24：事件驱动而非轮询——新事件入信箱时立即通知，
   * 宿主据此判断是否启动空闲 auto-turn）。抛异常不阻断事件投递。
   */
  onEvent?: (sessionId: string) => void;
  /** 悬挂提醒 sweep 周期（ms；测试注入小值）——缺省 30s */
  sweepIntervalMs?: number;
  /** escalation 无裁决悬挂提醒阈值（ms）——缺省 5 分钟 */
  escalationRemindMs?: number;
  /** answer 写入后无 ack 的判定超时（ms）——缺省 10s */
  answerAckTimeoutMs?: number;
}

interface MissionWaiter {
  resolve: (outcome: MissionWaitOutcome) => void;
  timer?: NodeJS.Timeout;
}

export type MissionWaitOutcome =
  | { kind: "settled"; state: MissionRunState }
  | { kind: "suspended"; missionId: string; escalation: MissionEscalation }
  | { kind: "paused"; missionId: string }
  | { kind: "timeout"; missionId: string };


export interface MissionMailbox {
  /** 需要裁决的询问（answer_mission 消费） */
  pendingAnswers: Array<{
    missionId: string;
    actionId: string;
    tool: string;
    args: Record<string, unknown>;
  }>;
  /** 新终态（含 report 摘要） */
  newlySettled: Array<{
    missionId: string;
    status: MissionStatus;
    summary?: string;
    metrics?: Record<string, unknown>;
    error?: { code?: string; message?: string };
    sessionId?: string;
  }>;
  paused: Array<{ missionId: string }>;
  /** 仍在运行的特使数（统筹参考） */
  stillRunning: number;
}

/**
 * 启动形态解析（envoy 子进程如何被拉起）。
 *
 * ⚠ dev（monorepo）必须走 tsx + CLI 源码：workspace 包的 package.json main 指向
 * **TS 源码**（source-face 发布风格），node 直跑 cli/dist/main.js 会在
 * @vuagent/server → src/index.ts 的 ESM .js 后缀解析上崩（ERR_MODULE_NOT_FOUND，
 * 已在真实 pnpm console 环境复现——特使秒 failed 无 report 的根因）。
 * 优先级：显式 entry / VUAGENT_ENVOY_ENTRY（同一层的 `??` 备选）> dev tsx 源码形态
 * > dist 编译产物形态。定位统一走 Node 模块解析（无目录形状假设），
 * 部署矩阵见 envoy-design.md §5.3。
 */
interface MissionEntry {
  /** 协议 stamp 漂移已留痕（每 mission 至多告警一次） */
  protocolWarned?: boolean;
  state: MissionRunState;
  child: MissionChildHandle;
  specPath: string;
  waiters: Set<MissionWaiter>;
  paused: boolean;
  pendingExit?: { code: number | null; signal: string | null };
  cancelKillTimer?: NodeJS.Timeout;
}

export class MissionSupervisor {
  private readonly entries = new Map<string, MissionEntry>();
  /** missions.db 读写面（paused 标记 / 级联删除 / 孤儿回收）——见 mission-persistence.ts */
  private readonly store: MissionStore;
  /** 事件信箱 + session 队列 + 防循环计数——见 mission-mailbox.ts */
  private readonly mailHub: MissionMailHub;
  private seq = 0;
  /** 运行期覆盖（设置中心 PATCH 即时生效；优先于构造参） */
  private maxConcurrentOverride?: number;

  /** 悬挂提醒 sweep（escalation 长期未裁决 → 一次性提醒入队；answer 无 ack → 诊断留痕） */
  private sweepTimer?: ReturnType<typeof setInterval>;

  constructor(private readonly options: MissionSupervisorOptions) {
    this.mailHub = new MissionMailHub(options.onEvent);
    this.store = new MissionStore(options.dataDir);
    // 挂起等裁决的特使没有超时（设计特性），但"等人"不能静默——
    // sweep 周期巡检：超阈值未裁决的询问一次性提醒（入 auto-turn 队列），
    // 已裁决但 ack 超时的答复 stderr 留痕（管道投递失败可见）。
    const sweepInterval = this.options.sweepIntervalMs ?? 30_000;
    this.sweepTimer = setInterval(() => this.sweepEscalations(), sweepInterval);
    (this.sweepTimer as { unref?: () => void }).unref?.();
  }

  private sweepEscalations(): void {
    const remindMs = this.options.escalationRemindMs ?? 5 * 60_000;
    const ackMs = this.options.answerAckTimeoutMs ?? 10_000;
    const now = Date.now();
    for (const entry of this.entries.values()) {
      if (TERMINAL_STATUSES.has(entry.state.status)) continue;
      for (const escalation of entry.state.escalations) {
        if (!escalation.resolved) {
          // 悬挂提醒：每条询问至多一次（重复提醒由父 agent 重新处置触发新事件）
          if (!escalation.reminded && now - escalation.askedAt > remindMs) {
            escalation.reminded = true;
            this.appendMail(entry, "escalation", {
              actionId: escalation.actionId,
              tool: escalation.tool,
              args: escalation.args,
              reminder: true,
            });
          }
        } else if (
          escalation.decisionAt !== undefined &&
          escalation.ackAt === undefined &&
          !escalation.deliveryUnconfirmed &&
          now - escalation.decisionAt > ackMs
        ) {
          escalation.deliveryUnconfirmed = true;
          console.error(
            `[envoy:answer] ACK 超时 mission=${entry.state.missionId} actionId=${escalation.actionId}——裁决行可能未被子进程消费（管道断/版本漂移），请检查子进程状态`
          );
        }
      }
    }
  }

  /** 设置中心接线（envoy.maxConcurrentMissions；0 = 不限；非法值忽略） */
  setMaxConcurrent(n: number): void {
    if (!Number.isFinite(n) || n < 0) return;
    this.maxConcurrentOverride = n;
  }

  private get maxConcurrent(): number {
    if (this.maxConcurrentOverride !== undefined) return this.maxConcurrentOverride;
    return this.options.maxConcurrent ?? 4;
  }

  private get activeCount(): number {
    let n = 0;
    for (const entry of this.entries.values()) {
      if (!TERMINAL_STATUSES.has(entry.state.status)) n += 1;
    }
    return n;
  }

  /**
   * 派发：specText（编译好的 envelope JSON）落临时文件 → spawn envoy run。
   * 同步返回 missionId（spec 写盘与 spawn 均同步完成，dispatch 后立即可 get/wait）。
   * 并发超限抛 CAP_REACHED；入口缺失抛 ENTRY_NOT_FOUND。
   */
  dispatch(specText: string, meta?: { title?: string; parentSessionId?: string }): string {
    if (this.maxConcurrent > 0 && this.activeCount >= this.maxConcurrent) {
      throw new MissionSupervisorError(
        "CAP_REACHED",
        `特使并发已达上限 ${this.maxConcurrent}（envoy.maxConcurrentMissions），请等待或提高配置`
      );
    }
    const launch = resolveEnvoyLaunch(this.options.envoyEntry);
    const missionId = `mission-${Date.now()}-${(this.seq += 1)}-${Math.random().toString(36).slice(2, 6)}`;
    const spawnFn = this.options.spawnFn ?? realMissionSpawn;

    const specPath = path.join(tempRoot(), `${missionId}.spec.json`);
    // ID 统一（2026-12-24 修复双 ID 分裂）：missionId 注入 envelope——子进程用同一
    // id 落库，父内存键 / 库行 id / console 操作 id 三处一致
    let specOut = specText;
    try {
      specOut = JSON.stringify({ ...JSON.parse(specText), missionId });
    } catch {
      // spec 非法 JSON：子进程解析会按 exit 4 拒绝，此处原样透传
    }
    fs.writeFileSync(specPath, specOut, "utf8");
    const child = spawnFn(
      launch.cmd,
      [...launch.baseArgs, "envoy", "run", "--spec", specPath, "--data-dir", this.options.dataDir],
      { cwd: launch.cwd }
    );
    const now = Date.now();
    const entry: MissionEntry = {
      state: {
        missionId,
        ...(meta?.title ? { title: meta.title } : {}),
        ...(meta?.parentSessionId ? { parentSessionId: meta.parentSessionId } : {}),
        status: "running",
        events: [],
        subscribers: new Set(),
        escalations: [],
        startedAt: now,
      },
      child,
      specPath,
      waiters: new Set(),
      paused: false,
    };
    this.entries.set(missionId, entry);

    child.onStdoutLine((line) => this.handleLine(entry, line));
    child.onStderrLine((line) => {
      // stderr 仅留痕（诊断），不进事件缓冲
      entry.state.exitError = `${entry.state.exitError ?? ""}${line}\n`.slice(-4_000);
    });
    child.onExit(({ code }) => this.finalize(entry, code));
    return missionId;
  }

  private handleLine(entry: MissionEntry, line: string): void {
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      return; // 非法行忽略（前向兼容口径）
    }
    if (typeof event !== "object" || event === null) return;
    const e = event as Record<string, unknown>;
    // 协议 stamp 漂移留痕（#6）：子进程（外部 CLI 可能与服务端不同版本）写入的
    // stream 平面事件缺 pv 或版本不符 → stderr 告警（每 mission 一次），事件照收（前向兼容）
    if (
      typeof e.type === "string" &&
      !entry.protocolWarned &&
      e.pv !== ENVOY_EVENT_PROTOCOL_VERSION
    ) {
      entry.protocolWarned = true;
      console.error(
        `[envoy:pipe] 协议版本漂移 mission=${entry.state.missionId} 事件 pv=${String(e.pv)} 期望 ${ENVOY_EVENT_PROTOCOL_VERSION}——外部 CLI 与 server 版本可能不一致，事件按前向兼容口径处理`
      );
    }
    entry.state.events.push(event);
    // 缓冲裁剪（#5）：delta 级事件只作实时扇出，超限从最旧开始删非控制面事件
    // （suspended/aborted/action_ack/report 永不淘汰）——长跑 mission 内存不再随时长线性膨胀
    if (entry.state.events.length > EVENTS_RETAIN_CAP) {
      let need = entry.state.events.length - EVENTS_RETAIN_CAP;
      let i = 0;
      while (need > 0 && i < entry.state.events.length) {
        const ev = entry.state.events[i];
        if (typeof ev === "object" && ev !== null && isControlEvent(ev as Record<string, unknown>)) {
          i += 1; // 控制面事件跳过不删
          continue;
        }
        entry.state.events.splice(i, 1);
        need -= 1;
      }
    }
    // 实时广播（详情页订阅者）
    for (const sub of entry.state.subscribers) {
      try { sub(event); } catch { /* 单个订阅者异常不阻断 */ }
    }

    if (e.type === "action_ack" && typeof e.actionId === "string") {
      // 裁决回执（#3）：子进程确认消费裁决行——送达闭环
      const escalation = entry.state.escalations.find((a) => a.actionId === e.actionId);
      if (escalation) escalation.ackAt = Date.now();
    }

    if (e.type === "suspended" && typeof e.actionId === "string") {
      entry.state.escalations.push({
        actionId: e.actionId,
        tool: typeof e.toolName === "string" ? e.toolName : "unknown",
        args: (e.args as Record<string, unknown>) ?? {},
        askedAt: Date.now(),
        resolved: false,
      });
      this.appendMail(entry, "escalation", {
        actionId: e.actionId,
        tool: entry.state.escalations[entry.state.escalations.length - 1].tool,
        args: (e.args as Record<string, unknown>) ?? {},
      });
    } else if (typeof e.reportVersion === "string") {
      // 末行 EnvoyReport（duck-type）：记录事实但**不在此唤醒**——settled 等
      // exit finalize（exitCode/finishedAt 落全后再交等待器，避免半截终态）
      const report = e as unknown as MissionReportLike;
      entry.state.report = report;
      if (typeof report.sessionId === "string") entry.state.sessionId = report.sessionId;
      if (typeof report.status === "string") {
        entry.state.status = reportStatusToMissionStatus(report.status);
      }
    }
    if (!TERMINAL_STATUSES.has(entry.state.status)) this.wakeAll(entry);
  }

  private finalize(entry: MissionEntry, code: number | null): void {
    if (entry.pendingExit) return;
    entry.pendingExit = { code, signal: null };
    if (entry.cancelKillTimer) clearTimeout(entry.cancelKillTimer);
    entry.state.exitCode = code ?? -1;
    entry.state.finishedAt = Date.now();
    if (!TERMINAL_STATUSES.has(entry.state.status)) {
      entry.state.status = exitCodeToStatus(entry.state.exitCode, Boolean(entry.state.report));
    }
    // 终态清理：未决询问随 mission 终止一并关闭（不然 check_missions 会把它们
    // 当 pendingAnswers 递给父 agent——批了也不会复活的僵死询问）
    for (const escalation of entry.state.escalations) {
      if (!escalation.resolved) {
        escalation.resolved = true;
        escalation.decision = "moot"; // 非主动拒绝——任务终态使审批失去裁决对象
        escalation.note = "mission 已终态，审批失去对象";
      }
    }
    if (!entry.state.report && entry.state.exitError?.trim()) {
      // 无报告的异常退出：stderr 留痕转 error 摘要
      entry.state.exitError = entry.state.exitError.slice(-2_000);
    }
    this.appendMail(entry, "settled", {
      status: entry.state.status,
      summary: entry.state.report?.summary,
      artifacts: entry.state.report?.artifacts,
      metrics: entry.state.report?.metrics,
      error: entry.state.report?.error,
      sessionId: entry.state.sessionId,
    });
    try { fs.rmSync(entry.specPath, { force: true }); } catch { /* tmp 清理 fail-open */ }
    this.wakeAll(entry);
    // 终态 entry 延迟释放（5 分钟读取窗口后清理，防 events 数组无界增长）
    const timerRef = setTimeout(() => {
      const current = this.entries.get(entry.state.missionId);
      if (current === entry && TERMINAL_STATUSES.has(current.state.status)) {
        this.entries.delete(entry.state.missionId);
      }
    }, 5 * 60 * 1000);
    // unref：不阻止进程退出；回调幂等（delete 不存在的 key 无害）
    (timerRef as { unref?: () => void }).unref?.();
  }

  private evaluate(entry: MissionEntry): MissionWaitOutcome | null {
    if (TERMINAL_STATUSES.has(entry.state.status)) {
      return { kind: "settled", state: entry.state };
    }
    if (entry.paused) {
      return { kind: "paused", missionId: entry.state.missionId };
    }
    const escalation = entry.state.escalations.find((a) => !a.resolved);
    if (escalation) {
      return { kind: "suspended", missionId: entry.state.missionId, escalation };
    }
    return null; // 继续等
  }

  private wakeAll(entry: MissionEntry): void {
    for (const waiter of [...entry.waiters]) {
      const outcome = this.evaluate(entry);
      if (!outcome) break;
      if (waiter.timer) clearTimeout(waiter.timer);
      entry.waiters.delete(waiter);
      waiter.resolve(outcome);
    }
  }

  /** 等待 mission 出现可行动状态（终态 / 询问 / 暂停）或超时 */
  async wait(missionId: string, timeoutMs = 600_000): Promise<MissionWaitOutcome> {
    const entry = this.entries.get(missionId);
    if (!entry) throw new MissionSupervisorError("MISSION_NOT_FOUND", `未知 mission: ${missionId}`);
    const immediate = this.evaluate(entry);
    if (immediate) return immediate;
    return new Promise<MissionWaitOutcome>((resolve) => {
      const waiter: MissionWaiter = {
        resolve: (outcome) => {
          if (waiter.timer) clearTimeout(waiter.timer);
          resolve(outcome);
        },
      };
      waiter.timer = setTimeout(() => {
        entry.waiters.delete(waiter);
        resolve({ kind: "timeout", missionId });
      }, timeoutMs);
      entry.waiters.add(waiter);
    });
  }

  /** 信箱投递（内存态：随 server 生命周期；父上下文精瘦靠 seq 水位消费） */
  /** 投递事件（信箱/队列/回调细节在 MissionMailHub） */
  private appendMail(
    entry: MissionEntry,
    kind: MissionMailEntry["kind"],
    payload: Record<string, unknown>
  ): void {
    this.mailHub.append(
      { missionId: entry.state.missionId, parentSessionId: entry.state.parentSessionId },
      kind,
      payload
    );
  }

  /**
   * 信箱检查（envoy-orchestration-p1-design.md：pull 式 hook）：
   * 返回指定父会话自上次检查以来的新增事件（pendingAnswers/newlySettled/paused），
   * 并推进该会话消费水位——信箱语义「check 即读走」，保持父上下文精瘦。
   */
  check(parentSessionId?: string): MissionMailbox {
    const fresh = this.mailHub.freshSince(parentSessionId);
    const box: MissionMailbox = {
      pendingAnswers: [],
      newlySettled: [],
      paused: [],
      stillRunning: 0,
    };
    for (const m of fresh) {
      const state = this.entries.get(m.missionId)?.state;
      // 终态 mission 的事件不再投递 pendingAnswers（纵深防御：finalize 已清理，
      // 但迟到的 escalation 事件可能晚于 finalize 到达信箱）
      if (state && TERMINAL_STATUSES.has(state.status) && m.kind === "escalation") continue;
      if (m.kind === "escalation") {
        const escalation = state?.escalations.find((e) => e.actionId === m.payload.actionId);
        if (escalation && !escalation.resolved) {
          box.pendingAnswers.push({
            missionId: m.missionId,
            actionId: escalation.actionId,
            tool: escalation.tool,
            args: escalation.args,
          });
        }
      } else if (m.kind === "settled") {
        box.newlySettled.push({
          missionId: m.missionId,
          status: (m.payload.status as MissionStatus) ?? "failed",
          ...(typeof m.payload.summary === "string" ? { summary: m.payload.summary } : {}),
          metrics: (m.payload.metrics as Record<string, unknown>) ?? {},
          ...(m.payload.error ? { error: m.payload.error as { code?: string; message?: string } } : {}),
          ...(typeof m.payload.sessionId === "string" ? { sessionId: m.payload.sessionId } : {}),
        });
      } else if (m.kind === "paused") {
        box.paused.push({ missionId: m.missionId });
      }
    }
    if (parentSessionId !== undefined) {
      box.stillRunning = this.list().filter(
        (s) => s.parentSessionId === parentSessionId && s.status === "running"
      ).length;
    }
    return box;
  }

  /** session 是否有待处理特使事件 */
  hasEvents(sessionId: string): boolean {
    return this.mailHub.hasEvents(sessionId);
  }

  /**
   * session 是否有进行中的特使（含挂起等待审批的）
   * 供 /api/sessions（列表）与 /api/sessions/:id（详情）的 envoyAlive 字段
   * （断裂4/TASK-167：与 isRunning 分维度，不再合并进同一布尔）
   */
  hasRunningMissionsForSession(sessionId: string): boolean {
    return this.list().some(
      (s) => s.parentSessionId === sessionId && (s.status === "running" || s.status === "paused")
    );
  }

  /** 获取所有有待处理事件的 session id 列表（空闲自动触发扫描用） */
  eventQueueSessions(): string[] {
    return this.mailHub.eventQueueSessions();
  }

  /** 取走指定 session 的全部事件（drain 清空，防重复触发） */
  drainEvents(sessionId: string): Array<Record<string, unknown>> {
    return this.mailHub.drainEvents(sessionId);
  }

  /** 连续 auto-turn 计数 +1；返回当前计数 */
  incrementAutoTurn(sessionId: string): number {
    return this.mailHub.incrementAutoTurn(sessionId);
  }

  /** 用户主动发消息 → 重置计数（新意图优先于事件处理） */
  resetAutoTurnCounter(sessionId: string): void {
    this.mailHub.resetAutoTurnCounter(sessionId);
  }

  async readReport(
    missionId: string,
    /** 属主校验（可选）：非该会话派发的 mission 返回 undefined（防跨会话读取） */
    ownerSessionId?: string
  ): Promise<MissionReportLike | undefined> {
    const entry = this.entries.get(missionId);
    if (entry) {
      if (ownerSessionId && entry.state.parentSessionId !== ownerSessionId) return undefined;
      return entry.state.report;
    }
    try {
      const row = await this.store.getMissionRow<{
        id?: string;
        lineage?: { parentSessionId?: string };
        report?: MissionReportLike;
      }>(missionId);
      if (!row) return undefined;
      if (ownerSessionId && row.lineage?.parentSessionId !== ownerSessionId) return undefined;
      return row.report;
    } catch {
      return undefined; // 读取失败按未知处理（fail-closed，不向调用方泄露差异）
    }
  }

  /** 订阅特使事件流（实时详情：回放缓冲 + 实时追加；终态后补 [DONE]） */
  subscribeMissionEvents(
    missionId: string,
    onEvent: (event: unknown) => void
  ): (() => void) | null {
    const entry = this.entries.get(missionId);
    if (!entry) return null;
    for (const ev of entry.state.events) onEvent(ev);
    if (TERMINAL_STATUSES.has(entry.state.status)) {
      onEvent({ type: "[DONE]" });
      return () => {};
    }
    entry.state.subscribers.add(onEvent);
    return () => entry.state.subscribers.delete(onEvent);
  }

  get(missionId: string): MissionRunState | undefined {
    return this.entries.get(missionId)?.state;
  }

  list(): MissionRunState[] {
    return [...this.entries.values()]
      .map((entry) => entry.state)
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  /** 回写裁决（note 顺管道传入子任务上下文；budgetPatch 仅 budget_request 询问携带） */
  answer(
    missionId: string,
    actionId: string,
    decision: "approve" | "deny",
    note?: string,
    budgetPatch?: ActionResponse["budgetPatch"]
  ): boolean {
    const entry = this.entries.get(missionId);
    if (!entry) return false;
    const escalation = entry.state.escalations.find(
      (a) => a.actionId === actionId && !a.resolved
    );
    if (!escalation) return false;
    entry.child.writeStdin(
      JSON.stringify({
        type: "approval-response",
        actionId,
        decision,
        ...(note ? { note } : {}),
        ...(budgetPatch ? { budget: budgetPatch } : {}),
      })
    );
    escalation.resolved = true;
    escalation.decision = decision;
    escalation.decisionAt = Date.now();
    if (note) escalation.note = note;
    if (budgetPatch) escalation.budgetPatch = budgetPatch;
    this.wakeAll(entry);
    return true;
  }

  /** 进程级冻结（POSIX；SIGSTOP 连同预算看门狗计时器一并冻结） */
  pause(missionId: string): void {
    if ((this.options.platform ?? process.platform) === "win32") {
      throw new MissionSupervisorError(
        "PAUSE_UNSUPPORTED",
        "Windows 不支持进程级暂停（SIGSTOP 语义缺失）；可改用取消"
      );
    }
    const entry = this.requireActive(missionId);
    if (entry.paused) return;
    entry.child.kill("SIGSTOP");
    entry.paused = true;
    entry.state.status = "paused";
    this.appendMail(entry, "paused", {});
    void this.store.markPaused(missionId, true);
    this.wakeAll(entry);
  }

  resume(missionId: string): void {
    if ((this.options.platform ?? process.platform) === "win32") {
      throw new MissionSupervisorError("PAUSE_UNSUPPORTED", "Windows 不支持进程级恢复");
    }
    const entry = this.entries.get(missionId);
    if (!entry) throw new MissionSupervisorError("MISSION_NOT_FOUND", `未知 mission: ${missionId}`);
    if (!entry.paused) return;
    entry.child.kill("SIGCONT");
    entry.paused = false;
    entry.state.status = "running";
    void this.store.markPaused(missionId, false);
    this.wakeAll(entry);
  }

  /** 取消：SIGINT 优雅收尾（宽限后 SIGKILL 兜底），落 cancelled */
  cancel(missionId: string): void {
    const entry = this.entries.get(missionId);
    if (!entry) throw new MissionSupervisorError("MISSION_NOT_FOUND", `未知 mission: ${missionId}`);
    if (TERMINAL_STATUSES.has(entry.state.status)) return;
    entry.child.kill("SIGINT");
    entry.cancelKillTimer = setTimeout(() => {
      if (!entry.pendingExit) entry.child.kill("SIGKILL");
    }, this.options.cancelGraceMs ?? 5_000);
  }

  /**
   * 级联删除（仅终态；运行中/暂停抛 INVALID_STATE——先取消）：missions.db 内
   * mission 记录 + sessions + session_turns / session_checkpoints（会话前缀）全链删除。
   * agent 无删除工具——本方法仅被 console 操作 API 消费（审计事实源人工清理）。
   * 跨进程行（本进程无内存条目）：库行状态是唯一事实源，running/paused 同样拒绝。
   */
  async delete(missionId: string): Promise<void> {
    const entry = this.entries.get(missionId);
    if (entry && !TERMINAL_STATUSES.has(entry.state.status)) {
      throw new MissionSupervisorError("INVALID_STATE", "运行中的 mission 不可删除，请先取消");
    }
    let sessionId: string | undefined = entry?.state.sessionId ?? entry?.state.report?.sessionId;
    if (!entry) {
      const row = await this.store.getMissionRow<{ status?: string; sessionId?: string }>(
        missionId
      );
      if (!row) {
        throw new MissionSupervisorError("MISSION_NOT_FOUND", `未知 mission: ${missionId}`);
      }
      if (row.status === "running" || row.status === "paused") {
        throw new MissionSupervisorError(
          "INVALID_STATE",
          "运行中/暂停的 mission 不可删除，请先取消"
        );
      }
      if (typeof row.sessionId === "string") sessionId = row.sessionId;
    }
    await this.store.cascadeDelete(missionId, sessionId);
    if (entry) this.entries.delete(missionId);
  }

  /** missions.db 只读访问器（观测面 API 数据源；同属 envoy 平面库） */
  getMissionDb(): SQLiteStorageDriver {
    return this.store.db();
  }

  /** 收尾：全部子进程终止 + 计时器清理（server close 时调用） */
  /**
   * 孤儿回收（server 重启后调，fire-and-forget）：missions.db 里 running/paused
   * 且本进程无内存条目的行 = 前世子进程的遗留。pid 存活探测分流：
   * - pid 已死 / 无 pid（server 旧实例的子进程，shutdown 时已随 SIGTERM 死亡）
   *   → 标 failed（process_restart，对齐 server turn 恢复语义）；
   * - pid 仍活（外部 CLI 直派的特使，独立于 server 生命周期）→ 保留不动
   *   （本进程无法 pause/cancel 外部进程，操作 API 会明确 404）。
   */
  async recoverStaleRows(): Promise<void> {
    try {
      const driver = this.store.db();
      const rows = await driver.list<{ id: string; status?: string; pid?: number }>(
        MISSIONS_COLLECTION
      );
      for (const row of rows) {
        if (row.status !== "running" && row.status !== "paused") continue;
        if (this.entries.has(row.id)) continue;
        const pid = row.pid;
        const alive =
          typeof pid === "number" &&
          (() => {
            try {
              process.kill(pid, 0);
              return true;
            } catch (err) {
              return (err as NodeJS.ErrnoException).code === "EPERM"; // 存在但无权限=活
            }
          })();
        if (alive) continue;
        await driver.set(MISSIONS_COLLECTION, row.id, {
          ...row,
          status: "failed",
          exitError: "process_restart: 承载该特使的进程已随服务重启中断，进度不可恢复",
          finishedAt: Date.now(),
          updatedAt: Date.now(),
        });
      }
    } catch {
      // 回收 fail-open：失败不影响服务启动
    }
  }

  shutdown(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    for (const entry of this.entries.values()) {
      if (entry.cancelKillTimer) clearTimeout(entry.cancelKillTimer);
      if (!TERMINAL_STATUSES.has(entry.state.status)) {
        try {
          entry.child.kill("SIGTERM");
        } catch {
          // 已退出忽略
        }
      }
    }
    this.entries.clear();
  }

  private requireActive(missionId: string): MissionEntry {
    const entry = this.entries.get(missionId);
    if (!entry) throw new MissionSupervisorError("MISSION_NOT_FOUND", `未知 mission: ${missionId}`);
    if (TERMINAL_STATUSES.has(entry.state.status)) {
      throw new MissionSupervisorError("INVALID_STATE", "mission 已终态");
    }
    return entry;
  }

}

function tempRoot(): string {
  return process.env.TMPDIR || process.env.TEMP || "/tmp";
}
