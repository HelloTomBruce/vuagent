import { serverZhCN } from "./zh-CN.js";
import { serverEnUS } from "./en-US.js";
import type { ServerCopyKey } from "./zh-CN.js";

export { serverZhCN, serverEnUS };
export type { ServerCopyKey } from "./zh-CN.js";

/** 插值参数：值统一字符串化后替换占位符 */
export type ServerCopyParams = Record<string, string | number>;

/**
 * server 侧取词器（与 ui 侧 VaCopyFn 同形状、同插值语义）：
 * 缺失键原样返回键名；未提供的 `{name}` 占位符原样保留（漏传参数可见）。
 */
export type ServerCopyFn = (key: ServerCopyKey | string, params?: ServerCopyParams) => string;

function interpolate(raw: string, params?: ServerCopyParams): string {
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, name: string) =>
    params[name] === undefined ? m : String(params[name]),
  );
}

function makeCopy(dict: Record<string, string>): ServerCopyFn {
  return (key, params) => interpolate(dict[key as string] ?? key, params);
}

/**
 * 模块级默认取词器（恒 zh-CN）：给非 handler 的核心模块兜底——
 * 工具执行上下文 / 守卫链 / SSE 卡片未透传语言时回中文，保证 zh 默认零行为变化。
 * handler 与中间件应使用 resolveServerCopy(acceptLanguage) 跟随请求语言。
 */
export const defaultServerCopy: ServerCopyFn = makeCopy(serverZhCN as unknown as Record<string, string>);

/**
 * 按 Accept-Language 解析取词器（i18n-plan §3.3）：
 * - 按逗号切分各语言标签，首个命中受支持语言（zh/en 前缀）的标签获胜；
 *   `fr-FR,en;q=0.9` → en、`en;q=0.1,zh;q=0.8` → en（q 值不参与——双语言产品下
 *   「任一受支持语言出现即选它」，避免字符串序误判）；无命中/缺省 → zh-CN。
 */
export function resolveServerCopy(acceptLanguage?: string | null): ServerCopyFn {
  const tags = (acceptLanguage ?? "")
    .split(",")
    .map((seg) => seg.split(";")[0]?.trim().toLowerCase() ?? "");
  // 首个命中受支持语言的标签获胜（Accept-Language 标签顺序即用户偏好序）
  const picked = tags.find((tag) => tag.startsWith("en") || tag.startsWith("zh"));
  return makeCopy(
    picked?.startsWith("en")
      ? (serverEnUS as unknown as Record<string, string>)
      : (serverZhCN as unknown as Record<string, string>),
  );
}
