/**
 * 宿主主题状态（模式 × 主题两维；TASK-006/TASK-067 起家，主题维见下方说明）
 *
 * 模式维（light / dark / system，跟随 prefers-color-scheme）
 * - 持久化：localStorage("vuagent:theme")，容错解析，坏值回退 system
 * - 生效：写 documentElement 的 data-theme 属性 + color-scheme（原生滚动条/
 *   表单控件跟随），tokens.css 双选择器 [data-theme="dark"], .dark 均命中
 * - system 态监听 matchMedia change 实时跟随系统切换
 *
 * 主题维（skin：calm / porcelain / ink / sakura，@vuagent/ui skins.ts + skins.css）
 * - 持久化：localStorage("vuagent:skin")，白名单校验（isSkinId），坏值回退 calm
 * - 生效：写 documentElement 的 data-skin 属性（calm 为默认主题，删除属性——
 *   tokens.css 即 Calm，保持默认 DOM 与历史一致）；样式层 skins.css 按属性覆盖
 *   L1 性格令牌（色板/圆角/阴影边框/光影），与模式维自由组合
 * - theme-color meta 跟随 skin × mode 的 accent（SKINS 元数据，移动端浏览器着色）
 * - 与 index.html 内联首屏脚本（FOUC 防护）使用同一 storage key 与解析规则
 *   （守卫测试锁两壳逐字一致）
 */
import { ref, watchEffect, type Ref } from "vue";
import { DEFAULT_SKIN, isSkinId, skinDescriptorOf, type SkinId } from "@vuagent/ui";

export type ThemePreference = "light" | "dark" | "system";
/** 实际生效主题模式（system 解析后） */
export type ResolvedTheme = "light" | "dark";
export type { SkinId };

export const THEME_STORAGE_KEY = "vuagent:theme";
export const SKIN_STORAGE_KEY = "vuagent:skin";

const PREFERENCES: ThemePreference[] = ["light", "dark", "system"];

function resolveStorage(): Storage | undefined {
  try {
    return typeof localStorage !== "undefined" ? localStorage : undefined;
  } catch {
    return undefined; // 隐私模式等 storage 不可用场景：仅内存态
  }
}

function loadPreference(storage: Storage | undefined): ThemePreference {
  try {
    const raw = storage?.getItem(THEME_STORAGE_KEY);
    return PREFERENCES.includes(raw as ThemePreference)
      ? (raw as ThemePreference)
      : "system";
  } catch {
    return "system";
  }
}

function loadSkin(storage: Storage | undefined): SkinId {
  try {
    const raw = storage?.getItem(SKIN_STORAGE_KEY);
    return isSkinId(raw) ? raw : DEFAULT_SKIN;
  } catch {
    return DEFAULT_SKIN;
  }
}

export interface ThemeStore {
  /** 用户偏好（三态模式） */
  preference: Ref<ThemePreference>;
  /** 实际生效模式（system 解析结果），供 UI 显示当前态 */
  resolved: Ref<ResolvedTheme>;
  /** 当前主题（skin 维，默认 calm） */
  skin: Ref<SkinId>;
  setPreference(value: ThemePreference): void;
  setSkin(value: SkinId): void;
}

export function createThemeStore(storage: Storage | undefined = resolveStorage()): ThemeStore {
  const preference = ref<ThemePreference>(loadPreference(storage));
  const resolved = ref<ResolvedTheme>("light");
  const skin = ref<SkinId>(loadSkin(storage));

  const media =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : undefined;

  function apply(): void {
    const dark =
      preference.value === "dark" || (preference.value === "system" && !!media?.matches);
    resolved.value = dark ? "dark" : "light";
    if (typeof document !== "undefined") {
      const root = document.documentElement;
      root.dataset.theme = resolved.value;
      root.style.colorScheme = resolved.value;
      // 主题维：calm 为默认（tokens.css 即 Calm），删属性保持默认 DOM 与历史一致
      if (skin.value === DEFAULT_SKIN) delete root.dataset.skin;
      else root.dataset.skin = skin.value;
      // theme-color meta 跟随 skin × mode 的 accent（浏览器壳着色；meta 缺失则跳过）
      const meta = document.querySelector('meta[name="theme-color"]');
      const desc = skinDescriptorOf(skin.value);
      if (meta) meta.setAttribute("content", dark ? desc.accentDark : desc.accentLight);
    }
  }

  // system 态实时跟随系统切换
  if (media) {
    media.addEventListener("change", () => {
      if (preference.value === "system") apply();
    });
  }

  function persist(): void {
    try {
      storage?.setItem(THEME_STORAGE_KEY, preference.value);
      storage?.setItem(SKIN_STORAGE_KEY, skin.value);
    } catch {
      // 持久化失败不阻断运行态
    }
  }

  // 偏好变更 → 持久化 + 重应用
  watchEffect(() => {
    persist();
    apply();
  });

  return {
    preference,
    resolved,
    skin,
    setPreference(value: ThemePreference) {
      preference.value = value;
      // 同步持久化 + 应用（watchEffect 重跑是微任务级，这里立即生效保证切换
      // 当帧可见且写盘确定；watchEffect 随后仍会执行一次幂等的 persist + apply）
      persist();
      apply();
    },
    setSkin(value: SkinId) {
      if (!isSkinId(value)) return; // 白名单外静默忽略（防御宿主误传）
      skin.value = value;
      persist();
      apply();
    },
  };
}

/** 模块级单例：App.vue 与设置面板共享同一主题状态 */
let singleton: ThemeStore | null = null;

export function useTheme(): ThemeStore {
  if (!singleton) singleton = createThemeStore();
  return singleton;
}
