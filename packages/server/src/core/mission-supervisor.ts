import fs from "node:fs";
import path from "node:path";
import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { likePrefix } from "../storage/keys.js";
import { SQLiteStorageDriver } from "../storage/drivers/sqlite.driver.js";

/**
 * MissionSupervisor（envoy-orchestration-p1-design.md §2）：
 * server 侧特使进程池——spawn `envoy run` 子进程（P0 形态复用）、事件缓冲、
 * 等待器队列、裁决回写（stdin 管道）、暂停/恢复/取消、级联删除、并发硬闸。
 *
 * 与 envoy 包的关系：server 不依赖 @vuagent/envoy（依赖方向 envoy → server），
 * 子进程产出经 NDJSON 以结构等价类型消费（duck-type，字段缺失容忍）。
 *
 * 数据面纪律：不写 server 主库；对 missions.db 仅 supervisor 的 paused 标记与
 * 终态级联删除（missions.db 属 envoy 平面库，子进程是唯一常规写者）。
 */

/** mission 运行态（paused 为 supervisor 侧状态——子进程被 OS 冻结不自知） */
export type MissionStatus =
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "budget_exhausted"
  | "approval_denied"
  | "cancelled";

export interface MissionEscalation {
  actionId: string;
  tool: string;
  args: Record<string, unknown>;
  /** 父 agent / answer 是否已回写裁决 */
  resolved: boolean;
  decision?: "approve" | "deny" | "moot";
  /** 答复指导语（顺管道传入子任务上下文，审计留存） */
  note?: string;
}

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
  escalations: MissionEscalation[];
  report?: MissionReportLike;
  sessionId?: string;
  exitCode?: number;
  exitError?: string;
  startedAt: number;
  finishedAt?: number;
}

export interface MissionChildHandle {
  writeStdin(line: string): void;
  kill(signal: string): void;
  onStdoutLine(cb: (line: string) => void): void;
  onStderrLine(cb: (line: string) => void): void;
  onExit(cb: (info: { code: number | null; signal: string | null }) => void): void;
}

export interface MissionSpawnOpts {
  /** 子进程工作目录（tsx 源码形态必须指向 packages/cli） */
  cwd?: string;
}

export type MissionSpawnFn = (
  cmd: string,
  args: string[],
  opts?: MissionSpawnOpts
) => MissionChildHandle;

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
  /** envoy CLI 入口覆盖；缺省 VUAGENT_ENVOY_ENTRY env → monorepo 兄弟包 cli/dist */
  envoyEntry?: string;
  /**
   * 事件到达回调（2026-12-24：事件驱动而非轮询——新事件入信箱时立即通知，
   * 宿主据此判断是否启动空闲 auto-turn）。抛异常不阻断事件投递。
   */
  onEvent?: (sessionId: string) => void;
}

export class MissionSupervisorError extends Error {
  constructor(
    readonly code:
      | "MISSION_NOT_FOUND"
      | "CAP_REACHED"
      | "PAUSE_UNSUPPORTED"
      | "INVALID_STATE"
      | "ENTRY_NOT_FOUND",
    message: string
  ) {
    super(message);
  }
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

export interface MissionMailEntry {
  seq: number;
  missionId: string;
  parentSessionId?: string;
  kind: "escalation" | "settled" | "paused";
  payload: Record<string, unknown>;
  at: number;
}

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

const TERMINAL_STATUSES: ReadonlySet<MissionStatus> = new Set([
  "completed",
  "failed",
  "budget_exhausted",
  "approval_denied",
  "cancelled",
]);

const MISSIONS_COLLECTION = "envoy_missions";
/** envoy 编排诊断日志开关（VUAGENT_ENVOY_DEBUG=1 时输出 stderr 轨迹） */
const ENVOY_DEBUG = process.env.VUAGENT_ENVOY_DEBUG === "1";
export { MISSIONS_COLLECTION };
const SESSIONS_COLLECTION = "sessions";
const TURNS_COLLECTION = "session_turns";
const CHECKPOINTS_COLLECTION = "session_checkpoints";

/**
 * 启动形态解析（envoy 子进程如何被拉起）。
 *
 * ⚠ dev（monorepo）必须走 tsx + CLI 源码：workspace 包的 package.json main 指向
 * **TS 源码**（source-face 发布风格），node 直跑 cli/dist/main.js 会在
 * @vuagent/server → src/index.ts 的 ESM .js 后缀解析上崩（ERR_MODULE_NOT_FOUND，
 * 已在真实 pnpm console 环境复现——特使秒 failed 无 report 的根因）。
 * 顺序：显式 entry（编译产物形态）> VUAGENT_ENVOY_ENTRY > dev tsx 形态 > dist fallback。
 */
export interface EnvoyLaunch {
  cmd: string;
  /** spawn 的参数前缀（后续由 supervisor 追加 envoy run --spec ... --data-dir ...） */
  baseArgs: string[];
  /** 子进程工作目录（tsx 形态必须 = packages/cli，源码相对导入与依赖解析依赖它） */
  cwd?: string;
}

export function resolveEnvoyLaunch(explicitEntry?: string): EnvoyLaunch {
  const entry = explicitEntry ?? process.env.VUAGENT_ENVOY_ENTRY;
  if (entry) return { cmd: process.execPath, baseArgs: [entry] };
  const cliDir = fileURLToPath(new URL("../../../cli", import.meta.url));
  const cliSrc = path.join(cliDir, "src", "main.ts");
  const tsxBin = fileURLToPath(
    new URL("../../../server/node_modules/.bin/tsx", import.meta.url)
  );
  if (fs.existsSync(cliSrc) && fs.existsSync(tsxBin)) {
    return { cmd: tsxBin, baseArgs: [cliSrc], cwd: cliDir };
  }
  const dist = path.join(cliDir, "dist", "main.js");
  if (fs.existsSync(dist)) return { cmd: process.execPath, baseArgs: [dist] };
  throw new MissionSupervisorError(
    "ENTRY_NOT_FOUND",
    "找不到 envoy CLI 入口：设置 VUAGENT_ENVOY_ENTRY，或构建 packages/cli（pnpm --filter @vuagent/cli build），或在 monorepo 内开发（自动 tsx 直跑源码）"
  );
}

/** 真实 spawn 适配器：child_process → MissionChildHandle（stdout 按行拆分） */
export function realMissionSpawn(cmd: string, args: string[], opts?: MissionSpawnOpts): MissionChildHandle {
  const child: ChildProcess = nodeSpawn(cmd, args, {
    stdio: ["pipe", "pipe", "pipe"],
    env: process.env,
    ...(opts?.cwd ? { cwd: opts.cwd } : {}),
  });
  const splitLines = (stream: NodeJS.ReadableStream | null, cb: (line: string) => void) => {
    if (!stream) return;
    let buf = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
      buf += chunk;
      let idx: number;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line) cb(line);
      }
    });
  };
  return {
    writeStdin: (line) => child.stdin?.write(`${line}\n`),
    kill: (signal) => child.kill(signal as NodeJS.Signals),
    onStdoutLine: (cb) => splitLines(child.stdout, cb),
    onStderrLine: (cb) => splitLines(child.stderr, cb),
    onExit: (cb) => {
      child.on("exit", (code, signal) => cb({ code, signal }));
      child.on("error", () => cb({ code: null, signal: "spawn-error" }));
    },
  };
}

function exitCodeToStatus(code: number, hasReport: boolean): MissionStatus {
  if (code === 130) return "cancelled";
  if (code === 2) return "budget_exhausted";
  if (code === 3) return "approval_denied";
  if (code === 0) return hasReport ? "completed" : "failed";
  return "failed";
}

function reportStatusToMissionStatus(raw: string): MissionStatus {
  switch (raw) {
    case "completed":
    case "failed":
    case "budget_exhausted":
    case "approval_denied":
    case "cancelled":
      return raw;
    default:
      return "failed";
  }
}

interface MissionEntry {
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
  private missionsDb?: SQLiteStorageDriver;
  /** session 级事件队列（空闲自动触发的数据源，2026-12-24） */
  private eventQueues = new Map<string, Array<Record<string, unknown>>>();
  /** 连续 auto-turn 计数器（防无限循环） */
  private autoTurnCounters = new Map<string, number>();
  /** 事件信箱（envoy-orchestration-p1-design.md：pull 式 hook——check_missions 消费） */
  private mail: MissionMailEntry[] = [];
  private mailSeq = 0;
  /** 各父会话的已消费水位（信箱语义：check 即读走，保持父上下文精瘦） */
  private mailWatermarks = new Map<string, number>();
  private seq = 0;
  /** 运行期覆盖（设置中心 PATCH 即时生效；优先于构造参） */
  private maxConcurrentOverride?: number;

  constructor(private readonly options: MissionSupervisorOptions) {}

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
    entry.state.events.push(event);

    if (e.type === "suspended" && typeof e.actionId === "string") {
      entry.state.escalations.push({
        actionId: e.actionId,
        tool: typeof e.toolName === "string" ? e.toolName : "unknown",
        args: (e.args as Record<string, unknown>) ?? {},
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
  private appendMail(
    entry: MissionEntry,
    kind: MissionMailEntry["kind"],
    payload: Record<string, unknown>
  ): void {
    // 事件队列同步投递（空闲自动触发的数据源，2026-12-24）
    const parentSessionId = entry.state.parentSessionId;
    if (ENVOY_DEBUG) {
      console.error(`[envoy:event] appendMail kind=${kind} missionId=${entry.state.missionId} parentSessionId=${parentSessionId ?? "undefined"} payload=${JSON.stringify(payload).slice(0, 120)}`);
    }
    if (parentSessionId) {
      const queue = this.eventQueues.get(parentSessionId) ?? [];
      queue.push({
        seq: this.mailSeq + 1, // 与信箱共用 seq
        missionId: entry.state.missionId,
        kind,
        payload,
        at: Date.now(),
      });
      this.eventQueues.set(parentSessionId, queue);
    }
    this.mail.push({
      seq: (this.mailSeq += 1),
      missionId: entry.state.missionId,
      parentSessionId: entry.state.parentSessionId,
      kind,
      payload,
      at: Date.now(),
    });
    // 内存信箱有界：保留最近 500 条（正常情况下消费水位推进，不会堆积）
    if (this.mail.length > 500) this.mail.splice(0, this.mail.length - 500);
    // 事件到达回调（事件驱动，非轮询——宿主据此启动空闲 auto-turn）
    if (parentSessionId) {
      if (ENVOY_DEBUG) {
        console.error(`[envoy:event] firing onEvent for session=${parentSessionId} hasCallback=${typeof this.options.onEvent === "function"}`);
      }
      try {
        this.options.onEvent?.(parentSessionId);
      } catch (err) {
        if (ENVOY_DEBUG) {
          console.error(`[envoy:event] onEvent callback error: ${err instanceof Error ? err.message : err}`);
        }
      }
    }
  }

  /**
   * 信箱检查（envoy-orchestration-p1-design.md：pull 式 hook）：
   * 返回指定父会话自上次检查以来的新增事件（pendingAnswers/newlySettled/paused），
   * 并推进该会话消费水位——信箱语义「check 即读走」，保持父上下文精瘦。
   */
  check(parentSessionId?: string): MissionMailbox {
    const watermark = this.mailWatermarks.get(parentSessionId ?? "") ?? 0;
    const fresh = this.mail.filter(
      (m) => m.seq > watermark && (m.parentSessionId ?? "") === (parentSessionId ?? "")
    );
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
    const lastSeq = fresh.length > 0 ? fresh[fresh.length - 1].seq : watermark;
    this.mailWatermarks.set(parentSessionId ?? "", lastSeq);
    return box;
  }

  /** session 是否有待处理特使事件 */
  hasEvents(sessionId: string): boolean {
    return (this.eventQueues.get(sessionId)?.length ?? 0) > 0;
  }

  /**
   * session 是否有进行中的特使（含挂起等待审批的）
   * 供 /api/sessions isRunning 联动 + maybeAutoTurn 空闲判定
   */
  hasRunningMissionsForSession(sessionId: string): boolean {
    return this.list().some(
      (s) => s.parentSessionId === sessionId && (s.status === "running" || s.status === "paused")
    );
  }

  /** 获取所有有待处理事件的 session id 列表（空闲自动触发扫描用） */
  eventQueueSessions(): string[] {
    return [...this.eventQueues.keys()].filter((k) => (this.eventQueues.get(k)?.length ?? 0) > 0);
  }

  /** 取走指定 session 的全部事件（drain 清空，防重复触发） */
  drainEvents(sessionId: string): Array<Record<string, unknown>> {
    const events = this.eventQueues.get(sessionId) ?? [];
    this.eventQueues.delete(sessionId);
    return events;
  }

  /** 连续 auto-turn 计数 +1；返回当前计数 */
  incrementAutoTurn(sessionId: string): number {
    const n = (this.autoTurnCounters.get(sessionId) ?? 0) + 1;
    this.autoTurnCounters.set(sessionId, n);
    return n;
  }

  /** 用户主动发消息 → 重置计数（新意图优先于事件处理） */
  resetAutoTurnCounter(sessionId: string): void {
    this.autoTurnCounters.delete(sessionId);
  }

  /**
   * 读单个 mission 的完整 report（结论契约消费面）：
   * 内存命中（活 mission，瞬时）→ miss（重启/5min 清理后/外部 CLI 派发）走 missions.db 行。
   * console 详情 API 同款读取面（observatory），agent 工具复用不另挖库。
   */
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
      const row = await this.missionsDbDriver().get<{
        id?: string;
        lineage?: { parentSessionId?: string };
        report?: MissionReportLike;
      }>(MISSIONS_COLLECTION, missionId);
      if (!row) return undefined;
      if (ownerSessionId && row.lineage?.parentSessionId !== ownerSessionId) return undefined;
      return row.report;
    } catch {
      return undefined; // 读取失败按未知处理（fail-closed，不向调用方泄露差异）
    }
  }

  get(missionId: string): MissionRunState | undefined {
    return this.entries.get(missionId)?.state;
  }

  list(): MissionRunState[] {
    return [...this.entries.values()]
      .map((entry) => entry.state)
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  /** 回写裁决（note 顺管道传入子任务上下文） */
  answer(
    missionId: string,
    actionId: string,
    decision: "approve" | "deny",
    note?: string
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
      })
    );
    escalation.resolved = true;
    escalation.decision = decision;
    if (note) escalation.note = note;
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
    void this.markPauseInDb(missionId, true);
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
    void this.markPauseInDb(missionId, false);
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
    const driver = this.missionsDbDriver();
    let sessionId: string | undefined = entry?.state.sessionId ?? entry?.state.report?.sessionId;
    if (!entry) {
      const row = await driver.get<{ status?: string; sessionId?: string }>(
        MISSIONS_COLLECTION,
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
    await driver.delete(MISSIONS_COLLECTION, missionId);
    if (!sessionId) return;
    await driver.delete(SESSIONS_COLLECTION, sessionId);
    // session_turns / session_checkpoints：生产行是 wrapper { index, turn }——
    // 行内无顶层 id 可判，级联删除改走 kv_store 键前缀直删（keys.ts likePrefix
    // 与仓储同源：先转义元字符再追加通配符）
    const database = (
      driver as unknown as {
        database?: {
          prepare: (sql: string) => { run: (...params: unknown[]) => void };
        };
      }
    ).database;
    if (database) {
      const prefix = likePrefix(`${sessionId}:`);
      database
        .prepare("DELETE FROM kv_store WHERE collection = ? AND id LIKE ? ESCAPE '\\'")
        .run(TURNS_COLLECTION, prefix);
      database
        .prepare("DELETE FROM kv_store WHERE collection = ? AND id LIKE ? ESCAPE '\\'")
        .run(CHECKPOINTS_COLLECTION, prefix);
    } else {
      // 非 SQLite 形态（理论不达）：退化为全表扫描 + 行内判断（wrapper/顶层双兼容）
      const turns = await driver.list<{ id?: string; turn?: { id?: string } }>(TURNS_COLLECTION);
      for (const row of turns) {
        const rowId = typeof row.id === "string" ? row.id : row.turn?.id;
        if (typeof rowId === "string" && rowId.startsWith(`${sessionId}:`)) {
          await driver.delete(TURNS_COLLECTION, rowId);
        }
      }
      const checkpoints = await driver.list<{ id?: string; turn?: { id?: string } }>(
        CHECKPOINTS_COLLECTION
      );
      for (const row of checkpoints) {
        const rowId = typeof row.id === "string" ? row.id : row.turn?.id;
        if (typeof rowId === "string" && rowId.startsWith(`${sessionId}:`)) {
          await driver.delete(CHECKPOINTS_COLLECTION, rowId);
        }
      }
    }
    if (entry) this.entries.delete(missionId);
  }

  /** missions.db 只读访问器（观测面 API 数据源；同属 envoy 平面库） */
  getMissionDb(): SQLiteStorageDriver {
    return this.missionsDbDriver();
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
      const driver = this.missionsDbDriver();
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

  /** missions.db 惰性单例（paused 标记 / 级联删除用） */
  private missionsDbDriver(): SQLiteStorageDriver {
    if (!this.missionsDb) {
      this.missionsDb = new SQLiteStorageDriver(
        path.join(this.options.dataDir, "missions.db")
      );
    }
    return this.missionsDb;
  }

  /** paused 标记落 mission 记录（同属 envoy 平面库；fail-open） */
  private async markPauseInDb(missionId: string, paused: boolean): Promise<void> {
    try {
      const driver = this.missionsDbDriver();
      const row = await driver.get<{ status?: string } & Record<string, unknown>>(
        MISSIONS_COLLECTION,
        missionId
      );
      if (!row) return;
      await driver.set(MISSIONS_COLLECTION, missionId, {
        ...row,
        status: paused ? "paused" : "running",
      });
    } catch {
      // 观测面状态标记 fail-open（子进程报告仍是事实源）
    }
  }
}

function tempRoot(): string {
  return process.env.TMPDIR || process.env.TEMP || "/tmp";
}
