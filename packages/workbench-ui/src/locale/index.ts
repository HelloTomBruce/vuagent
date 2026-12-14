/**
 * workbench-ui 组件取词（useConsoleCopy 模式上移，设计 §6）：
 * 缺省读内置 wb.* zh 目录（组件独立挂载/测试不包 Provider 也显示中文）；
 * console 内使用时经组件的 `copy` prop 注入桥接取词器（console locale 的
 * wbConsoleCopy：wb.* → console.* 键名桥），跟随宿主语言——键迁移零、行为漂移零。
 * TODO(locale)：组件独立多语言时补 inject(VA_LOCALE_KEY)/语言协商路径。
 */
import type { VaCopyFn } from "@vuagent/ui";
import { wbZhCN } from "./zh-CN";

function interpolate(raw: string, params?: Record<string, string | number>) {
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, name: string) =>
    params[name] === undefined ? m : String(params[name]),
  );
}

/** 模块级默认取词器（读 wb zh 目录）：纯函数/缺省场景用 */
export const wbDefaultCopy: VaCopyFn = (key, params) => {
  const raw = wbZhCN[key as keyof typeof wbZhCN] ?? key;
  return interpolate(raw, params);
};

/** 组件 setup 内的取词 hook（当前静态 wb zh；见文件头 TODO） */
export function useWbCopy() {
  const t: VaCopyFn = (key, params) => wbDefaultCopy(key, params);
  return { t };
}

/** copy prop 缺省合成：宿主注入优先，否则 wb 内置目录 */
export function resolveCopy(injected: VaCopyFn | undefined, fallback: VaCopyFn): VaCopyFn {
  return injected ?? fallback;
}
