/**
 * 模式解析器（mode-profile-design.md §4/§7.8）：模式生效逻辑的单点纯函数。
 *
 * 解析链：会话显式覆盖 > 模式预设 > 全局配置命名空间（兜底层）。
 * 本文件只产出「模式叠加层」；无模式（global/未设/模式已被删）→ 空叠加，
 * 行为与既有逐字节一致（独立性验收门）。硬底线判定（evaluateHardFloor）
 * 永远先于模式裁剪——模式不能把危险工具洗白成 auto 档。
 */

import type { ModeEntity, ModeRefSet } from "../storage/interfaces.js";
import { isMcpToolName, mcpServerOfTool } from "./mcp-names.js";
export { MCP_TOOL_PREFIX, isMcpToolName, mcpServerOfTool } from "./mcp-names.js";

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
 * 按 enabled 白名单 / disabled 黑名单过滤命名条目（技能通用）。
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

/** 单个名字是否被引用面放行（与 filterByRefSet 同语义；技能执行期门控等消费） */
export function isNameAllowedByRef(name: string, ref: ModeRefSet | undefined): boolean {
  if (!ref) return true;
  if (ref.enabled) return ref.enabled.includes(name);
  if (ref.disabled && ref.disabled.length > 0) return !ref.disabled.includes(name);
  return true;
}

/**
 * MCP 面是否为工具级新语义：显式标记（新编辑器保存写入）或窗口期内已写入
 * MCP 工具名的 mcp 引用（旧数据 mcp 只可能是 server 名）。
 */
function isMcpToolLevelMode(mode: ModeEntity | null | undefined): boolean {
  if (!mode) return false;
  if (mode.mcpToolRefs === true) return true;
  const mcp = mode.mcp;
  if (!mcp) return false;
  return (mcp.enabled ?? []).some(isMcpToolName) || (mcp.disabled ?? []).some(isMcpToolName);
}

/**
 * 模式 → 叠加层。引用失效按 §7.5 动态过滤：白名单里已不存在的工具名不会产生
 * 任何效果（disabled = 注册集 − enabled，天然只对真实存在的工具生效）；黑名单
 * 里已不存在的名字对 agent-loop 是 no-op，原样透传无害。
 * 无模式（null/undefined）也返回叠加层：管家工具仅管家模式可见，其余会话全禁。
 */
export function resolveModeOverlay(
  mode: ModeEntity | null | undefined,
  registeredToolNames: ReadonlySet<string>
): ModeOverlay {
  const disabled = new Set<string>();
  const ref = mode?.tools;
  const mcpRef = mode?.mcp;
  const stewardToolset = ref?.stewardToolset === true;

  const mcpTools: string[] = [];
  const nativeTools: string[] = [];
  for (const name of registeredToolNames) {
    (isMcpToolName(name) ? mcpTools : nativeTools).push(name);
  }

  /** enabled 一旦声明（含空数组）= 白名单语义（空名单 = 全禁），与 filterByRefSet 对齐 */
  const applyRef = (names: readonly string[], r: ModeRefSet | undefined): void => {
    if (r?.enabled) {
      const whitelist = new Set(r.enabled);
      for (const name of names) if (!whitelist.has(name)) disabled.add(name);
    } else if (r?.disabled && r.disabled.length > 0) {
      // 黑名单原样透传（失效名无对象可禁，与旧口径一致）
      for (const name of r.disabled) disabled.add(name);
    }
  };
  /** MCP 面门控：引用值是 MCP 工具名；兼容旧 server 名（匹配该 server 的全部工具） */
  const matchesMcp = (name: string, set: Set<string>): boolean => {
    if (set.has(name)) return true;
    const server = mcpServerOfTool(name);
    return server !== undefined && set.has(server);
  };
  const applyMcpRef = (r: ModeRefSet): void => {
    if (r.enabled) {
      const whitelist = new Set(r.enabled);
      for (const name of mcpTools) if (!matchesMcp(name, whitelist)) disabled.add(name);
    } else if (r.disabled && r.disabled.length > 0) {
      const blacklist = new Set(r.disabled);
      for (const name of mcpTools) if (matchesMcp(name, blacklist)) disabled.add(name);
    }
  };

  // 面语义分治（mode-profile-design §9 拍板 7/11）：
  // - 新语义（mcpToolRefs 标记或 mcp 引用已是工具名）：工具面只门控非 MCP，MCP 面门控 MCP；
  // - 旧数据（无标记且 mcp 为 server 名/缺省）：沿用旧口径——工具面白名单同时门控 MCP
  //   工具（未列入 = 禁用），mcp 引用只用于服务端 brief。避免存量模式被静默放宽。
  if (isMcpToolLevelMode(mode)) {
    applyRef(nativeTools, ref);
    if (mcpRef) applyMcpRef(mcpRef);
  } else {
    applyRef([...nativeTools, ...mcpTools], ref);
  }

  if (stewardToolset) {
    // 白名单语义：注册集 − 管家工具集 = 禁用（bash_run/fs_* 天然被排除——
    // 管家的手是管理工具不是 shell，steward-mode-design §D4）；MCP 工具同样不在
    // 管家工具集内 → 一并禁用（覆盖工具面/MCP 面的任何声明）
    for (const name of registeredToolNames) {
      if (!STEWARD_TOOLSET.has(name)) disabled.add(name);
    }
  } else {
    // 管家工具仅管家模式可见：全局/自定义模式/无模式会话一律隐藏（即使白名单
    // 里写了也不生效——防「管家工具影响全局」）
    for (const name of registeredToolNames) {
      if (STEWARD_TOOLSET.has(name)) disabled.add(name);
    }
  }
  // 硬底线推论（最终位）：关键工具从模式禁用集中豁免——任何裁剪（白名单补集/
  // 黑名单/steward 白名单）之后兜底（黑名单写它也无效）
  for (const name of MODE_PROTECTED_TOOLS) disabled.delete(name);

  return {
    disabledTools: [...disabled],
    ...(mode?.permission ? { permission: mode.permission } : {}),
    ...(mode?.modelProfileId ? { modelProfileId: mode.modelProfileId } : {}),
    ...(mode?.systemContext?.trim() ? { systemContextAppend: mode.systemContext.trim() } : {}),
  };
}

/** MCP server 全貌块的最小形状（system-prompt.McpPromptBrief 的结构子集） */
export interface McpBriefLike {
  name: string;
  tools: Array<{ name: string }>;
}

/**
 * MCP 面（工具名白名单/黑名单，兼容旧 server 名）→ 过滤 server 全貌块：
 * - enabled：Server 条目本身在名单内 → 保留全部工具；否则只保留名单内的工具，
 *   过滤后无工具的 server 不注入；
 * - disabled：Server 条目被禁 → 整条剔除；工具条目被禁 → 只从工具列表剔除。
 */
export function filterMcpBriefsByRef<T extends McpBriefLike>(
  briefs: readonly T[],
  ref: ModeRefSet | undefined
): T[] {
  if (!ref) return [...briefs];
  if (ref.enabled) {
    const whitelist = new Set(ref.enabled);
    const out: T[] = [];
    for (const brief of briefs) {
      if (whitelist.has(brief.name)) {
        out.push(brief);
        continue;
      }
      const tools = brief.tools.filter((t) => whitelist.has(t.name));
      if (tools.length > 0) out.push({ ...brief, tools });
    }
    return out;
  }
  if (ref.disabled && ref.disabled.length > 0) {
    const blacklist = new Set(ref.disabled);
    const out: T[] = [];
    for (const brief of briefs) {
      if (blacklist.has(brief.name)) continue;
      const tools = brief.tools.filter((t) => !blacklist.has(t.name));
      // 原本有工具、过滤后一台可用都没有 → 整条不注入（与白名单口径一致）
      if (brief.tools.length > 0 && tools.length === 0) continue;
      out.push(tools.length === brief.tools.length ? brief : { ...brief, tools });
    }
    return out;
  }
  return [...briefs];
}
