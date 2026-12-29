// @vitest-environment happy-dom
/**
 * useTheme（宿主主题状态：模式 × 主题两维）单元测试
 * 覆盖：模式三态（默认跟随系统、持久化恢复、坏值回退、setPreference 持久化 + DOM 同步、
 * system 态 matchMedia change 实时跟随）、主题维（skin 持久化/白名单/data-skin 写删/
 * theme-color meta 跟随/FOUC 脚本一致性）。matchMedia 用可控假实现注入，storage 用内存实现。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SKIN, SKINS } from "@vuagent/ui";
import {
  SKIN_STORAGE_KEY,
  THEME_STORAGE_KEY,
  createThemeStore,
} from "../composables/useTheme";

/** 可控 matchMedia 假实现：记录监听器，手动翻转 matches 并派发 change */
function makeMedia(initialMatches: boolean) {
  const listeners: Array<() => void> = [];
  return {
    matches: initialMatches,
    addEventListener(type: string, cb: () => void) {
      if (type === "change") listeners.push(cb);
    },
    /** 翻转系统偏好并通知监听者（模拟用户改系统主题） */
    flip() {
      this.matches = !this.matches;
      for (const cb of listeners) cb();
    },
  };
}

type Media = ReturnType<typeof makeMedia>;

/** 内存 storage 假实现（只需 getItem/setItem 结构） */
function makeStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  } as Storage;
}

/** 创建 store 的统一入口：注入假 matchMedia，返回 media 便于手动翻转 */
function mount(media: Media, storage: Storage = makeStorage()) {
  vi.stubGlobal("matchMedia", () => media);
  const store = createThemeStore(storage);
  return { store, storage };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useTheme", () => {
  it("无持久化值默认 system：解析 matchMedia(false) → light，同步 DOM", () => {
    const media = makeMedia(false);
    const { store } = mount(media);

    expect(store.preference.value).toBe("system");
    expect(store.resolved.value).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("system 态 + matchMedia(true) → dark（首帧即暗色的宿主侧等价行为）", () => {
    const { store } = mount(makeMedia(true));

    expect(store.preference.value).toBe("system");
    expect(store.resolved.value).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });

  it("已持久化 dark 偏好优先于系统偏好（手动覆盖 system）", () => {
    const { store } = mount(makeMedia(false), makeStorage({ [THEME_STORAGE_KEY]: "dark" }));

    expect(store.preference.value).toBe("dark");
    expect(store.resolved.value).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("持久化坏值回退 system，不抛异常", () => {
    const { store } = mount(makeMedia(false), makeStorage({ [THEME_STORAGE_KEY]: "sepia" }));

    expect(store.preference.value).toBe("system");
    expect(store.resolved.value).toBe("light");
  });

  it("setPreference 写 DOM 并持久化到 storage", () => {
    const media = makeMedia(false);
    const { store, storage } = mount(media);

    store.setPreference("dark");
    expect(store.preference.value).toBe("dark");
    expect(store.resolved.value).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe("dark");

    // 亮暗切换实时生效
    store.setPreference("light");
    expect(store.resolved.value).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("system 态监听 matchMedia change：系统切换实时跟随", () => {
    const media = makeMedia(false);
    const { store } = mount(media);

    expect(store.resolved.value).toBe("light");
    media.flip(); // 系统 → dark
    expect(store.resolved.value).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    media.flip(); // 系统 → light
    expect(store.resolved.value).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("手动 dark 态不受系统切换影响（覆盖语义）", () => {
    const media = makeMedia(false);
    const { store } = mount(media);

    store.setPreference("dark");
    media.flip(); // 系统切到 light
    expect(store.resolved.value).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("storage 抛异常时优雅降级为内存态（隐私模式）", () => {
    const media = makeMedia(false);
    const throwing = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
    } as unknown as Storage;
    vi.stubGlobal("matchMedia", () => media);
    const store = createThemeStore(throwing);

    store.setPreference("dark"); // 写入失败但不阻断运行态
    expect(store.resolved.value).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("FOUC 内联脚本与 useTheme 解析规则一致（防漂移守卫）", () => {
    // 两个宿主壳（生产 apps/console / 开发 apps/playground）各有一份 index.html 内联脚本，
    // 与 useTheme.ts 是同一规则的多份实现——任一侧单改（key/白名单/回退）都会造成
    // 首帧主题与运行态分叉。此处逐个锁死解析规则，并额外断言两份脚本逐字一致。
    const shells = [
      resolve(process.cwd(), "../../apps/console/index.html"),
      resolve(process.cwd(), "../../apps/playground/index.html"),
    ];
    const scripts: string[] = [];
    for (const file of shells) {
      const html = readFileSync(file, "utf8");
      const m = /<script>([\s\S]*?)<\/script>/.exec(html);
      expect(m, `${file} 缺内联主题脚本`).toBeTruthy();
      const script = m![1];
      scripts.push(script.replace(/\s+/g, " ").trim());

      expect(script).toContain(`localStorage.getItem("${THEME_STORAGE_KEY}")`);
      for (const pref of ["light", "dark", "system"]) {
        expect(script).toContain(`"${pref}"`);
      }
      expect(script).toContain("prefers-color-scheme: dark");
      expect(script).toContain("dataset.theme");
      expect(script).toContain("colorScheme");
    }
    // 防漂移：两个宿主壳的主题引导脚本必须完全相同
    expect(scripts[0]).toBe(scripts[1]);
  });
});

describe("useTheme · 主题维（skin）", () => {
  it("默认 calm：不写 data-skin 属性（tokens.css 即 Calm，保持默认 DOM 与历史一致）", () => {
    const media = makeMedia(false);
    const { store } = mount(media);

    expect(store.skin.value).toBe("calm");
    expect(document.documentElement.dataset.skin).toBeUndefined();
  });

  it("setSkin 写 data-skin 并持久化；切回 calm 删除属性", () => {
    const media = makeMedia(false);
    const { store, storage } = mount(media);

    store.setSkin("porcelain");
    expect(document.documentElement.dataset.skin).toBe("porcelain");
    expect(storage.getItem(SKIN_STORAGE_KEY)).toBe("porcelain");

    store.setSkin("calm");
    expect(document.documentElement.dataset.skin).toBeUndefined();
    expect(storage.getItem(SKIN_STORAGE_KEY)).toBe("calm");
  });

  it("持久化 skin 恢复；坏值回退 calm", () => {
    const media = makeMedia(false);
    const { store } = mount(media, makeStorage({ [SKIN_STORAGE_KEY]: "ink" }));
    expect(store.skin.value).toBe("ink");
    expect(document.documentElement.dataset.skin).toBe("ink");

    const { store: fallback } = mount(makeMedia(false), makeStorage({ [SKIN_STORAGE_KEY]: "neon" }));
    expect(fallback.skin.value).toBe("calm");
    expect(document.documentElement.dataset.skin).toBeUndefined();
  });

  it("白名单外 setSkin 静默忽略（防御宿主误传）", () => {
    const media = makeMedia(false);
    const { store, storage } = mount(media);

    store.setSkin("neon" as never);
    expect(store.skin.value).toBe("calm");
    // mount 时 watchEffect 幂等持久化已写入默认值，拒绝后不得变为非法值
    expect(storage.getItem(SKIN_STORAGE_KEY)).toBe("calm");
    expect(document.documentElement.dataset.skin).toBeUndefined();
  });

  it("theme-color meta 跟随 skin × mode 的 accent（SKINS 元数据）", () => {
    document.head.innerHTML = '<meta name="theme-color" content="#c2410c">';
    const { store } = mount(makeMedia(false));

    store.setSkin("porcelain");
    const meta = document.querySelector('meta[name="theme-color"]');
    expect(meta?.getAttribute("content")).toBe("#2563eb");

    store.setPreference("dark");
    expect(meta?.getAttribute("content")).toBe("#6d9df6");
  });

  it("FOUC 内联脚本与 useTheme 的 skin 解析规则一致（防漂移守卫）", () => {
    // 与模式维守卫同一方法论：两壳各有一份内联脚本，任一侧单改（skin 白名单/
    // storage key）都会造成首帧主题与运行态分叉。白名单遍历 SKINS 非默认主题——
    // 未来新增皮肤时两壳脚本若漏改，此处即红（而非等到真机首帧闪错主题）。
    // calm 不在白名单——tokens.css 即 Calm，无持久化值时不得写 data-skin 属性。
    const expectedSkins = SKINS.filter((s) => s.id !== DEFAULT_SKIN).map((s) => s.id);
    const shells = [
      resolve(process.cwd(), "../../apps/console/index.html"),
      resolve(process.cwd(), "../../apps/playground/index.html"),
    ];
    for (const file of shells) {
      const html = readFileSync(file, "utf8");
      const m = /<script>([\s\S]*?)<\/script>/.exec(html);
      expect(m, `${file} 缺内联主题脚本`).toBeTruthy();
      const script = m![1];
      expect(script).toContain(`localStorage.getItem("${SKIN_STORAGE_KEY}")`);
      for (const id of expectedSkins) {
        expect(script, `${file} FOUC 白名单缺皮肤 "${id}"（新增皮肤须同步两壳内联脚本）`).toContain(`"${id}"`);
      }
      expect(script).toContain("dataset.skin");
      expect(script).not.toContain('"calm"');
    }
  });
});
