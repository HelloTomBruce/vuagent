import { computed, inject, provide, toValue } from "vue";
import type { ComputedRef, InjectionKey, MaybeRefOrGetter } from "vue";
import { zhCN, type VaMessageKey, type VaMessages, type VaMessagesOverride } from "./zh-CN";

/** locale 注入键：VaLocaleProvider / provideVaLocale 写入，useVaCopy 读取。 */
export const VA_LOCALE_KEY: InjectionKey<ComputedRef<VaMessages>> = Symbol("va-locale");

/**
 * 在组件树根部（或任意上层）提供文案目录。
 *
 * `messages` 与 zh-CN 默认值做浅合并：宿主只需传想覆盖的键，
 * 未覆盖的键自动回退到 zh-CN 默认值（回退语义见 docs/design/i18n-plan.md）。
 */
export function provideVaLocale(messages?: MaybeRefOrGetter<VaMessagesOverride | null | undefined>) {
  const merged = computed<VaMessages>(() => ({
    ...zhCN,
    ...((toValue(messages) ?? {}) as VaMessagesOverride),
  }));
  provide(VA_LOCALE_KEY, merged);
  return merged;
}

/** 文案插值器类型（propAdapter ctx 等跨边界透传用）。 */
export type VaCopyFn = (key: VaMessageKey | string, params?: Record<string, string | number>) => string;

/**
 * 脱离组件上下文的插值器：恒用 zh-CN 默认目录。
 * 给 runtime 层非 setup 模块（registry propAdapter、校验器等）兜底——
 * 渲染层（VaAgentRenderer）会把注入的 t 经 ctx 透传，未透传时回退本函数。
 */
export function tDefault(key: VaMessageKey | string, params?: Record<string, string | number>) {
  const raw = zhCN[key as VaMessageKey] ?? key;
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, name: string) =>
    params[name] == null ? m : String(params[name]),
  );
}

/**
 * 读取文案目录并返回 `t()`。
 *
 * - 未挂载 Provider 时直接使用 zh-CN 默认值（组件库零配置开箱可用）；
 * - 缺失键回退 zh-CN；连默认值都没有的未知键原样返回键名（开发期可见，不静默空串）。
 *
 * 插值：`t("common.details", { name: "报告" })` → "报告 详情"。
 * 未提供的占位符原样保留 `{name}`，便于发现漏传参数。
 */
export function useVaCopy() {
  const injected = inject(VA_LOCALE_KEY, null);
  const messages = computed<VaMessages>(() => injected?.value ?? zhCN);

  const t: VaCopyFn = (key, params) => {
    const raw = messages.value[key as VaMessageKey] ?? zhCN[key as VaMessageKey] ?? key;
    if (!params) return raw;
    return raw.replace(/\{(\w+)\}/g, (m, name: string) =>
      params[name] == null ? m : String(params[name]),
    );
  };

  return { t, messages };
}
