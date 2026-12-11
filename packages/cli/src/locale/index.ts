/**
 * CLI 文案目录与取词入口（i18n-plan §3.3，Phase 3）。
 *
 * 设计契约：
 * - **就地实现**：不跨包 import @vuagent/ui / @vuagent/server 的 locale——cli 保持独立；
 * - 语言选择优先级：`--lang` flag > `VUAGENT_LANG` env > 默认 zh（flag/env 由 main.ts
 *   在参数解析处读取一次并把 `t` 传给各命令处理函数）；
 * - 难以穿透的深层模块（lib/db.ts、lib/lock.ts）用
 *   `resolveCliCopy(process.env.VUAGENT_LANG)` 兜底；
 * - 插值：`{name}` 命名占位符，未提供的占位符原样保留（便于发现漏传参数）。
 */
import { cliZhCN, type CliMessageKey } from "./zh-CN.js";
import { cliEnUS } from "./en-US.js";

export { cliZhCN } from "./zh-CN.js";
export type { CliMessageKey } from "./zh-CN.js";
export { cliEnUS } from "./en-US.js";

/** 插值器类型（命令处理函数可选尾参透传用）。 */
export type CliCopyFn = (key: CliMessageKey | string, params?: Record<string, string | number>) => string;

/**
 * 归一化语言标识："en"/"en-US" 开头（大小写不敏感）→ "en"，其余 → "zh"。
 * 给 `--lang` flag 校验与 env 兜底共用。
 */
export function normalizeLang(lang?: string): "zh" | "en" {
  return (lang ?? "").trim().toLowerCase().startsWith("en") ? "en" : "zh";
}

/**
 * 按语言解析出 `t()` 插值器。
 *
 * - "en" / "en-US" 开头 → en-US 目录；其余（含 undefined / "zh" / "zh-CN"）→ zh-CN 默认目录；
 * - 未知键原样返回键名（开发期可见，不静默空串）。
 *
 * 插值：`t("c.backup.done", { out: "/x.db" })` → "✓ 备份完成：/x.db"。
 */
export function resolveCliCopy(lang?: string): CliCopyFn {
  const messages: Record<CliMessageKey, string> = normalizeLang(lang) === "en" ? cliEnUS : cliZhCN;
  return (key, params) => {
    const raw = messages[key as CliMessageKey] ?? key;
    if (!params) return raw;
    return raw.replace(/\{(\w+)\}/g, (m, name: string) =>
      params[name] === undefined ? m : String(params[name]),
    );
  };
}
