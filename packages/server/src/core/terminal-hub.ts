/**
 * 工作区终端会话池（node-pty）：控制台右栏「终端」tab 的服务端内核。
 *
 * 安全 / 边界：
 * - shell 与 argv 固定（不接受客户端传参，无注入面），cwd 锁定工作区 rootPath；
 * - 环境变量取最小集（PATH/HOME/USER/SHELL/TERM/LANG/TMPDIR），不透传完整进程环境；
 * - 终端数上限 MAX_TERMINALS，超出直接拒绝（409 语义交由路由层表达）。
 *
 * 生命周期：
 * - SSE 断连不杀终端（刷新页面重连可回放环形缓冲）；显式 dispose / pty 自行退出才回收；
 * - killAll 供服务端优雅停机回收全部子进程树。
 * 输出：onData 原样扇出给订阅者，同时写入环形回放缓冲（新订阅者先补后播）。
 */
import { randomUUID } from "node:crypto";
import { spawn, type IPty } from "node-pty";

/** 回放环形缓冲上限（字符）：足够覆盖刷新前的最后一屏 */
const REPLAY_CAP_CHARS = 32_000;
/** 全局终端数上限 */
export const MAX_TERMINALS = 4;

/** 尺寸钳制上下界（与 xterm 常规视口对齐）；非有限值回退默认 */
function clampSize(value: number, fallback: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/** 终端数达上限时抛出（路由层凭 code 转 409，避免对 message 做字符串匹配） */
export class TerminalLimitError extends Error {
  readonly code = "TERMINAL_LIMIT" as const;
  constructor() {
    super(`终端数已达上限（${MAX_TERMINALS}），请先关闭不用的终端`);
    this.name = "TerminalLimitError";
  }
}

export interface TerminalSnapshot {
  id: string;
  workspaceId: string;
  /** true = pty 已退出（exitCode 可用；订阅只会收到 exit 事件与回放） */
  exited: boolean;
  exitCode?: number;
}

/** 路由消费的终端池最小接口（测试可注入内存假实现，无需真实 pty） */
export interface TerminalHubLike {
  create(workspaceId: string, rootPath: string, cols?: number, rows?: number): string;
  subscribe(id: string, onData: (chunk: string) => void): TerminalSubscription | null;
  write(id: string, data: string): boolean;
  resize(id: string, cols: number, rows: number): boolean;
  snapshot(id: string): TerminalSnapshot | null;
  dispose(id: string): boolean;
  killAll(): void;
}

interface TerminalEntry extends TerminalSnapshot {
  pty: IPty;
  subscribers: Set<(chunk: string) => void>;
  replay: string;
}

export interface TerminalSubscription {
  /** 订阅时刻之前的输出回放（环形缓冲内） */
  replay: string;
  exited: boolean;
  exitCode?: number;
  unsubscribe: () => void;
}

function resolveShell(): string {
  if (process.platform === "win32") return process.env.ComSpec ?? "powershell.exe";
  const shell = process.env.SHELL;
  if (shell) return shell;
  return process.platform === "darwin" ? "/bin/zsh" : "/bin/bash";
}

/** 最小环境集：shell 可运行即可，不透传完整进程环境（避免泄漏服务端敏感变量） */
function terminalEnv(): Record<string, string> {
  const env: Record<string, string> = { TERM: "xterm-256color", LANG: "zh_CN.UTF-8" };
  for (const key of ["PATH", "HOME", "USER", "SHELL", "TMPDIR", "LOGNAME"]) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  return env;
}

export class TerminalHub implements TerminalHubLike {
  /** shell 可注入（测试用 /bin/cat 之类确定性程序；缺省取用户 shell） */
  constructor(private readonly options: { shell?: string } = {}) {}

  private readonly terminals = new Map<string, TerminalEntry>();

  /** 当前存活终端数 */
  get size(): number {
    return this.terminals.size;
  }

  /** 在工作区根目录启动一个交互 shell；超上限抛 TerminalLimitError（路由层转 409） */
  create(workspaceId: string, rootPath: string, cols = 80, rows = 24): string {
    if (this.terminals.size >= MAX_TERMINALS) throw new TerminalLimitError();

    const id = randomUUID();
    const entry: TerminalEntry = {
      id,
      workspaceId,
      exited: false,
      subscribers: new Set(),
      replay: "",
      pty: undefined as unknown as IPty,
    };

    let pty: IPty;
    try {
      pty = spawn(this.options.shell ?? resolveShell(), [], {
        name: "xterm-256color",
        // 创建尺寸与 resize 同口径钳制（客户端传入不做信任假设）
        cols: clampSize(cols, 80, 2, 500),
        rows: clampSize(rows, 24, 2, 200),
        cwd: rootPath,
        env: terminalEnv(),
      });
    } catch (e) {
      // shell 启动失败（罕见）：不入池直接抛，路由层转 500 信封
      throw new Error(`终端启动失败：${e instanceof Error ? e.message : String(e)}`);
    }

    entry.pty = pty;
    this.terminals.set(id, entry);

    pty.onData((chunk) => {
      entry.replay = (entry.replay + chunk).slice(-REPLAY_CAP_CHARS);
      for (const fn of entry.subscribers) fn(chunk);
    });
    pty.onExit(({ exitCode }) => {
      entry.exited = true;
      entry.exitCode = exitCode;
      for (const fn of entry.subscribers) fn(""); // 空串触发路由侧退出事件下发
    });

    return id;
  }

  /** 订阅输出；返回回放与退出状态。终端不存在返回 null */
  subscribe(id: string, onData: (chunk: string) => void): TerminalSubscription | null {
    const entry = this.terminals.get(id);
    if (!entry) return null;
    entry.subscribers.add(onData);
    return {
      replay: entry.replay,
      exited: entry.exited,
      exitCode: entry.exitCode,
      unsubscribe: () => entry.subscribers.delete(onData),
    };
  }

  /** 向终端写入（用户键入）；终端不存在或已退出返回 false */
  write(id: string, data: string): boolean {
    const entry = this.terminals.get(id);
    if (!entry || entry.exited) return false;
    entry.pty.write(data);
    return true;
  }

  /** 调整尺寸（前端 xterm fit 后调用）；越界/非法值钳制 */
  resize(id: string, cols: number, rows: number): boolean {
    const entry = this.terminals.get(id);
    if (!entry || entry.exited) return false;
    try {
      entry.pty.resize(clampSize(cols, 80, 2, 500), clampSize(rows, 24, 2, 200));
      return true;
    } catch {
      return false; // 已退出等竞态：静默
    }
  }

  /** 终端快照（是否存在 / 是否已退出） */
  snapshot(id: string): TerminalSnapshot | null {
    const entry = this.terminals.get(id);
    if (!entry) return null;
    return {
      id: entry.id,
      workspaceId: entry.workspaceId,
      exited: entry.exited,
      exitCode: entry.exitCode,
    };
  }

  /** 显式关闭（tab 关闭 / 前端卸载时调用） */
  dispose(id: string): boolean {
    const entry = this.terminals.get(id);
    if (!entry) return false;
    this.terminals.delete(id);
    if (!entry.exited) {
      try {
        entry.pty.kill();
      } catch {
        // 已退出等竞态：静默
      }
    }
    return true;
  }

  /** 服务端优雅停机：回收全部子进程 */
  killAll(): void {
    for (const id of [...this.terminals.keys()]) this.dispose(id);
  }
}
