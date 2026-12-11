/**
 * 文档站 landing 组件双语基建（docs i18n Phase 2）
 *
 * VitePress 按 locale 各自 SSG 构建，`useData().lang` 每页为常量——
 * 取词不需响应式响应链，按当前页语言选目录即可。
 *
 * 用法：各 landing 组件持 `const COPY = { zh: {...}, en: {...} }`（模板文案全量入库），
 * 模板经 `copy.xxx` 取值；`${x}` 模板插值用 `fmt(copy.key, { x })`。
 */
import { computed } from "vue";
import { useData, withBase } from "vitepress";

export function useDocsLocale() {
  const { lang } = useData();
  const isEn = computed(() => lang.value.startsWith("en"));
  /** 按当前语言选目录：en 缺键回退 zh（防漏翻静默空串） */
  function copy<T extends Record<string, string>>(catalog: { zh: T; en: Partial<T> }): T {
    return (isEn.value ? { ...catalog.zh, ...catalog.en } : catalog.zh) as T;
  }
  /**
   * 站内链接按当前 locale 加前缀（en 页 CTA 指向 /en/ 侧，zh 页原样）。
   * 外链与已带 /en 前缀的链接原样返回。
   */
  function localePath(link: string) {
    const localized =
      isEn.value && link.startsWith("/") && !link.startsWith("/en") ? "/en" + link : link;
    return withBase(localized);
  }
  return { isEn, lang, copy, localePath };
}

/** 文案插值："{name}" → params.name；缺失参数原样保留（与 @vuagent/ui locale 同口径） */
export function fmt(raw: string, params?: Record<string, string | number>) {
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, name: string) =>
    params[name] === undefined ? m : String(params[name]),
  );
}
