/**
 * Console 界面语言偏好（i18n-plan §3.2 运行时切换）
 *
 * 两态模型：zh-CN / en-US（不做 system 态——语言是显式选择，系统探测价值低）
 * - 持久化：localStorage("vuagent:locale")，容错解析，坏值回退 zh-CN
 * - 生效：mountConsole 以 store 驱动 app.provide（响应式 computed）；
 *   组件内 useConsoleCopy 无 inject 时同样直读本 store——两条路径同源，
 *   设置弹窗切换即时全树生效（Vue 的 provide 对组件自身不可见，故不走组件级 provide）
 * - 与 mountConsole 的 locale 选项协作：storage（用户上次选择）> options.locale（宿主默认）> zh-CN；
 *   storage 中的坏值视同无记录（options.locale 可生效）
 */
import { ref, type Ref } from "vue";

export type LocalePreference = "zh-CN" | "en-US";

export const LOCALE_STORAGE_KEY = "vuagent:locale";

const PREFERENCES: LocalePreference[] = ["zh-CN", "en-US"];

function resolveStorage(): Storage | undefined {
  try {
    return typeof localStorage !== "undefined" ? localStorage : undefined;
  } catch {
    return undefined; // 隐私模式等 storage 不可用场景：仅内存态
  }
}

function loadPreference(storage: Storage | undefined): LocalePreference {
  try {
    const raw = storage?.getItem(LOCALE_STORAGE_KEY);
    return PREFERENCES.includes(raw as LocalePreference)
      ? (raw as LocalePreference)
      : "zh-CN";
  } catch {
    return "zh-CN";
  }
}

export interface LocaleStore {
  /** 用户偏好（持久化） */
  preference: Ref<LocalePreference>;
  setPreference(value: LocalePreference): void;
}

export function createLocaleStore(storage: Storage | undefined = resolveStorage()): LocaleStore {
  const preference = ref<LocalePreference>(loadPreference(storage));

  function setPreference(value: LocalePreference): void {
    preference.value = value;
    try {
      storage?.setItem(LOCALE_STORAGE_KEY, value);
    } catch {
      /* storage 不可用：仅内存态（与 useTheme 同口径） */
    }
  }

  return { preference, setPreference };
}

/** 模块级单例：Console.vue 与 mountConsole 共享同一份偏好（切换即时全树生效） */
let singleton: LocaleStore | undefined;

export function useLocaleStore(): LocaleStore {
  singleton ??= createLocaleStore();
  return singleton;
}

/** mountConsole locale 选项语义：显式传入视为「宿主默认」——storage 无**有效**记录时生效（坏值视同无记录） */
export function initLocalePreference(explicit?: "zh-CN" | "en-US"): void {
  if (!explicit) return;
  const storage = resolveStorage();
  let stored: string | null = null;
  try {
    stored = storage?.getItem(LOCALE_STORAGE_KEY) ?? null;
  } catch {
    stored = null;
  }
  if (!PREFERENCES.includes(stored as LocalePreference)) useLocaleStore().preference.value = explicit;
}
