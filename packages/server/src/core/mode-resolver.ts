/**
 * 模式解析器（mode-profile-design.md §4/§7.8）：模式生效逻辑的单点纯函数。
 *
 * 解析链：会话显式覆盖 > 模式预设 > 全局配置命名空间（兜底层）。
 * 本文件只产出「模式叠加层」；无模式（global/未设/模式已被删）→ 空叠加，
 * 行为与既有逐字节一致（独立性验收门）。硬底线判定（evaluateHardFloor）
 * 永远先于模式裁剪——模式不能把危险工具洗白成 auto 档。
 */

import type { ModeEntity } from "../storage/interfaces.js";

/** 管家禁手（steward-mode-design §D4）：管家的手是管理工具不是 shell */
export const STEWARD_DISABLED_TOOLS = ["bash_run", "fs_write", "fs_edit", "fs_delete"] as const;

/**
 * 模式白名单永不禁用的 harness 关键工具（mode-profile-design §4 硬底线先于模式裁剪
 * 的推论）：enabled 白名单的补集如果盖住 finish_task，agent 无法声明终态、只能烧到
 * 步数/超时上限——这是白名单作者最容易踩的脚枪，在解析层根治而非依赖作者自觉。
 */
export const MODE_PROTECTED_TOOLS = ["finish_task"] as const;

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
  // 硬底线推论：关键工具从模式禁用集中豁免（黑名单写它也无效）
  for (const name of MODE_PROTECTED_TOOLS) disabled.delete(name);
  if (ref?.stewardToolset) {
    for (const name of STEWARD_DISABLED_TOOLS) disabled.add(name);
  }

  return {
    disabledTools: [...disabled],
    ...(mode.permission ? { permission: mode.permission } : {}),
    ...(mode.modelProfileId ? { modelProfileId: mode.modelProfileId } : {}),
    ...(mode.systemContext?.trim() ? { systemContextAppend: mode.systemContext.trim() } : {}),
  };
}
