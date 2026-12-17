import type { UiComponentRenderResult } from "./stream.js";

/**
 * 引擎卡片投影器（统一 UI 卡片投影 · T1）：
 * 工具执行成功后由 Harness 零额外模型 token 投影出动态 UI 卡载荷
 * `{ rendered: true, component, props }`，与模型主动调用 ui_* 工具走同一渲染注册表。
 *
 * 本模块为纯数据/纯函数（零 Vue 依赖），服务端执行器与前端 reducer 共用同一事实源，
 * 消除双端各自 `if (call.name === "bash_run")` 的漂移；props 只承载结构化数据，
 * 展示文案与 i18n 由 @vuagent/ui 的 propAdapter 负责。
 */
export type { UiComponentRenderResult };

export interface ToolCardProjectContext {
  toolCallId: string;
  /** 已解析的工具入参 */
  args: Record<string, unknown>;
  isError: boolean;
  /** 执行环境级别（direct / seatbelt / windows-account） */
  enforcement?: string;
  durationMs?: number;
}

export type ToolCardProjector = (
  result: unknown,
  ctx: ToolCardProjectContext
) => UiComponentRenderResult | null;

const projectors = new Map<string, ToolCardProjector>();
let defaultsRegistered = false;

/** 注册/覆盖指定工具的卡片投影器（与 AgentUIRegistry 同名覆盖语义一致） */
export function registerToolProjector(toolName: string, projector: ToolCardProjector): void {
  projectors.set(toolName, projector);
}

/** 注销工具投影器（测试隔离用） */
export function unregisterToolProjector(toolName: string): boolean {
  return projectors.delete(toolName);
}

const asRecord = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

const asText = (v: unknown): string => (typeof v === "string" ? v : "");

/** 内置：bash_run → ui_terminal_log（结构化字段，展示层组装状态行与多语言文案） */
function projectBashRun(result: unknown, ctx: ToolCardProjectContext): UiComponentRenderResult {
  const record = asRecord(result);
  const stdout = typeof result === "string" ? result : asText(record.stdout);
  const stderr = asText(record.stderr);
  const exitCode = typeof record.exitCode === "number" ? record.exitCode : ctx.isError ? 1 : 0;
  const sandboxRefused = record.sandboxRefused === true;
  const failed = ctx.isError || sandboxRefused || exitCode !== 0;
  return {
    rendered: true,
    component: "ui_terminal_log",
    props: {
      command: asText(ctx.args.command) || asText(record.command),
      stdout,
      stderr,
      exitCode,
      status: failed ? "error" : "done",
      enforcement: ctx.enforcement ?? "direct",
      sandboxRefused,
      ...(typeof record.hint === "string" && record.hint ? { hint: record.hint } : {}),
    },
  };
}

/** 内置：fs_edit → ui_code_diff */
function projectFsEdit(_result: unknown, ctx: ToolCardProjectContext): UiComponentRenderResult {
  return {
    rendered: true,
    component: "ui_code_diff",
    props: {
      fileName: asText(ctx.args.filePath) || "untitled",
      oldText: asText(ctx.args.oldString),
      newText: asText(ctx.args.newString),
      layout: "unified",
    },
  };
}

/** 幂等注册内置投影器（在首次 projectToolCard 时惰性执行，import 无副作用） */
export function registerDefaultToolProjectors(): void {
  if (defaultsRegistered) return;
  defaultsRegistered = true;
  registerToolProjector("bash_run", projectBashRun);
  registerToolProjector("fs_edit", projectFsEdit);
}

/**
 * 求值指定工具的卡片投影；未注册投影器时返回 null（调用方走普通结果处理）。
 * 若工具结果本身已是 `{ rendered: true, component }`（如 ui_* 契约工具），原样透传优先。
 * HITL 驳回/超时信封（`{ approved: false, ... }`）不是执行结果——命令从未运行，
 * 返回 null 防止被投影成 exit 0 的「成功终端」卡（两端共用此判定）。
 */
export function projectToolCard(
  toolName: string,
  result: unknown,
  ctx: ToolCardProjectContext
): UiComponentRenderResult | null {
  const record = asRecord(result);
  if (record.approved === false) return null;
  if (record.rendered === true && typeof record.component === "string") {
    return result as UiComponentRenderResult;
  }
  registerDefaultToolProjectors();
  const projector = projectors.get(toolName);
  return projector ? projector(result, ctx) : null;
}
