/**
 * 模式解析器（mode-profile-design.md §4/§7.8）：模式生效逻辑的单点纯函数。
 *
 * 解析链：会话显式覆盖 > 模式预设 > 全局配置命名空间（兜底层）。
 * 本文件只产出「模式叠加层」；无模式（global/未设/模式已被删）→ 空叠加，
 * 行为与既有逐字节一致（独立性验收门）。硬底线判定（evaluateHardFloor）
 * 永远先于模式裁剪——模式不能把危险工具洗白成 auto 档。
 */

import type { ModeEntity, ModeRefSet } from "../storage/interfaces.js";

/**
 * 模式白名单永不禁用的 harness 关键工具（mode-profile-design §4 硬底线先于模式裁剪
 * 的推论）：enabled 白名单的补集如果盖住 finish_task，agent 无法声明终态、只能烧到
 * 步数/超时上限——这是白名单作者最容易踩的脚枪，在解析层根治而非依赖作者自觉。
 */
export const MODE_PROTECTED_TOOLS = ["finish_task"] as const;

/**
 * 管家工具集名单（steward-mode-design §D2）：stewardToolset 模式的会话**只**见这些
 * 管理工具（注册集其余全部禁用——含 bash_run/fs_*，管家的手是管理工具不是 shell）。
 * 名单归 core 策略层持有（解析需要）；tools/steward 的实现按名单注册。
 */
export const STEWARD_TOOLSET = new Set([
  "workspace_list",
  "workspace_create",
  "session_list",
  "session_detail",
  "session_turn_detail",
  "session_create",
  "session_abort",
  "session_send",
]);

export interface ModeOverlay {
  /** 服务端权威禁用集（agent-loop 与 globalDisabledAtStart 取并集；客户端
   *  disabledTools 只能叠加不能移除） */
  disabledTools: string[];
  /** 缺省权限档（会话/请求未显式指定时用） */
  permission?: "review" | "auto" | "readonly";
  /** 缺省模型档案（请求与会话都未显式指定时用） */
  modelProfileId?: string;
  /** 附加 systemContext（追加在 session.systemContext 之后） */
  systemContextAppend?: string;
}

const EMPTY_OVERLAY: ModeOverlay = { disabledTools: [] };

/** 模式引用面（技能/MCP）的生效视图：P0-c 解析链补维用 */
export interface ModeRefs {
  skills?: ModeRefSet;
  mcp?: ModeRefSet;
}

/** 取模式的技能/MCP 引用面（无模式 → 空） */
export function resolveModeRefs(mode: ModeEntity | null | undefined): ModeRefs {
  if (!mode) return {};
  return {
    ...(mode.skills ? { skills: mode.skills } : {}),
    ...(mode.mcp ? { mcp: mode.mcp } : {}),
  };
}

/**
 * 按 enabled 白名单 / disabled 黑名单过滤命名条目（技能/MCP 通用）。
 * 「模式存意图，解析时不猜」（mode-profile-design §7.5）：引用了全局已不存在
 * 的名字是天然 no-op（白名单里多写不影响、黑名单里多写无对象可禁）。
 */
export function filterByRefSet<T extends { name: string }>(
  items: readonly T[],
  ref: ModeRefSet | undefined
): T[] {
  if (!ref) return [...items];
  // enabled 一旦声明（即使空数组）= 白名单语义：空名单 = 全禁
  // （steward 技能白名单先为空的用法，mode-profile-design §7）
  if (ref.enabled) {
    const enabled = new Set(ref.enabled);
    return items.filter((item) => enabled.has(item.name));
  }
  if (ref.disabled && ref.disabled.length > 0) {
    const disabled = new Set(ref.disabled);
    return items.filter((item) => !disabled.has(item.name));
  }
  return [...items];
}

/**
 * 模式 → 叠加层。引用失效按 §7.5 动态过滤：白名单里已不存在的工具名不会产生
 * 任何效果（disabled = 注册集 − enabled，天然只对真实存在的工具生效）；黑名单
 * 里已不存在的名字对 agent-loop 是 no-op，原样透传无害。
 */
export function resolveModeOverlay(
  mode: ModeEntity | null | undefined,
  registeredToolNames: ReadonlySet<string>
): ModeOverlay {
  if (!mode) return EMPTY_OVERLAY;

  const disabled = new Set<string>();
  const ref = mode.tools;
  if (ref?.enabled && ref.enabled.length > 0) {
    const enabled = new Set(ref.enabled);
    for (const name of registeredToolNames) {
      if (!enabled.has(name)) disabled.add(name);
    }
  } else if (ref?.disabled) {
    for (const name of ref.disabled) disabled.add(name);
  }
  if (ref?.stewardToolset) {
    // 白名单语义：注册集 − 管家工具集 = 禁用（bash_run/fs_* 天然被排除——
    // 管家的手是管理工具不是 shell，steward-mode-design §D4）
    for (const name of registeredToolNames) {
      if (!STEWARD_TOOLSET.has(name)) disabled.add(name);
    }
  }
  // 硬底线推论（最终位）：关键工具从模式禁用集中豁免——任何裁剪（白名单补集/
  // 黑名单/steward 白名单）之后兜底（黑名单写它也无效）
  for (const name of MODE_PROTECTED_TOOLS) disabled.delete(name);

  return {
    disabledTools: [...disabled],
    ...(mode.permission ? { permission: mode.permission } : {}),
    ...(mode.modelProfileId ? { modelProfileId: mode.modelProfileId } : {}),
    ...(mode.systemContext?.trim() ? { systemContextAppend: mode.systemContext.trim() } : {}),
  };
}
