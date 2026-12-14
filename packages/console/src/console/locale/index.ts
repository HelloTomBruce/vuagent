export { consoleZhCN } from "./zh-CN";
export { consoleEnUS } from "./en-US";
export { VA_LOCALE_KEY, provideVaLocale, VaLocaleProvider } from "@vuagent/ui";
export type { VaCopyFn, VaMessageKey, VaMessages, VaMessagesOverride } from "@vuagent/ui";
import { getCurrentInstance, inject } from "vue";
import { VA_LOCALE_KEY, type VaCopyFn } from "@vuagent/ui";
import { consoleZhCN } from "./zh-CN";
import { consoleEnUS } from "./en-US";
import { zhCN as uiZhCN, enUS as uiEnUS } from "@vuagent/ui";
import { useLocaleStore } from "../composables/useLocale";

/** 合并目录：ui 键 + console 键（互不重叠，mountConsole 与本模块共用同一口径） */
export const mergedZhCN = { ...uiZhCN, ...consoleZhCN };
export const mergedEnUS = { ...uiEnUS, ...consoleEnUS };

function interpolate(raw: string, params?: Record<string, string | number>) {
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, name: string) =>
    params[name] === undefined ? m : String(params[name]),
  );
}

/**
 * console 侧模块级函数的默认取词器（读合并后的 zh 目录）。
 *
 * 为什么不是 ui 的 tDefault：tDefault 只读 ui zhCN，对 console.* 键会原样返回键名；
 * 模块级纯函数（api/reducer/纯 composable）默认走本函数保证「不传 t 也回中文」，
 * 运行时调用方注入 useVaCopy().t 以跟随宿主语言。
 */
export const defaultConsoleCopy: VaCopyFn = (key, params) => {
  const raw = mergedZhCN[key as keyof typeof mergedZhCN] ?? key;
  return interpolate(raw, params);
};

/**
 * console 组件/composable 的取词 hook。
 *
 * 目录来源两级：
 * 1. inject 优先（mountConsole 的 app.provide 或宿主 VaLocaleProvider，跟随宿主覆盖）；
 * 2. 无 inject 时读语言偏好 store（响应式）——**不能用静态回退**：Vue 的 provide
 *    对组件自身不可见，Console.vue 自己的模板若走静态目录，切换语言会出现
 *    「子组件英文、根组件中文」的裂面（真机回归实证）。
 * store 回退层含合并目录（ui + console 键），单组件挂载/测试不包 Provider 也显示中文。
 *
 * 已知边界：不经 mountConsole 的裸挂载且宿主无 Provider 时，**ui 组件内部**默认文案
 * （ui 的 useVaCopy 静态回退 zhCN）不跟随本 store——当前两个宿主均走 mountConsole，
 * 若未来出现该入口，由宿主补挂 VaLocaleProvider（mergedEnUS）解决。
 */
export function useConsoleCopy() {
  // getCurrentInstance 守卫：裸 composable（非 setup 上下文）调用时 inject 会发 dev 警告——
  // 无实例即无 inject 可得，直接走 store 回退（与有实例且无 Provider 的路径同源）
  const injected = getCurrentInstance() ? inject(VA_LOCALE_KEY, null) : null;
  const { preference } = useLocaleStore();
  const t: VaCopyFn = (key, params) => {
    const dict = (injected?.value ?? (preference.value === "en-US" ? mergedEnUS : mergedZhCN)) as Record<string, string>;
    const raw = dict[key as string] ?? key;
    return interpolate(raw, params);
  };
  return { t };
}


/** en-US 完整合并目录（mountConsole locale="en-US" 使用） */
export { consoleEnUS as consoleEnUSCatalog };

/**
 * workbench-ui 取词桥（P2）：workbench-ui 组件内部用 wb.* 键（其内置目录缺省 zh），
 * console 内使用时经组件的 copy prop 注入本桥——键名 wb.* → console.* 映射后走
 * useConsoleCopy（merged 目录跟随宿主语言）。键零迁移、行为零漂移；
 * 组件独立多语言时再迁 wb.* 目录（workbench-ui locale 留有 TODO）。
 */
export function wbConsoleCopy(): VaCopyFn {
  const { t } = useConsoleCopy();
  return (key, params) => t(key.replace(/^wb\./, "console."), params);
}

