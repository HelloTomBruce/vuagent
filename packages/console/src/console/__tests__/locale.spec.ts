// @vitest-environment happy-dom
import { describe, expect, it, beforeEach } from "vitest";
import { defineComponent, h } from "vue";
import { mount } from "@vue/test-utils";
import { enUS as uiEnUS, zhCN as uiZhCN, VaLocaleProvider } from "@vuagent/ui";
import { consoleEnUS, consoleZhCN, mergedEnUS, mergedZhCN, useConsoleCopy } from "../locale";
import { createLocaleStore, LOCALE_STORAGE_KEY, useLocaleStore } from "../composables/useLocale";

describe("console locale 目录一致性", () => {
  const zhKeys = Object.keys(consoleZhCN).sort();
  const enKeys = Object.keys(consoleEnUS).sort();

  it("en-US 与 zh-CN 键集合逐字一致", () => {
    expect(enKeys).toEqual(zhKeys);
  });

  it("en-US 值不含中文字符（防漏翻）", () => {
    for (const [k, v] of Object.entries(consoleEnUS)) {
      expect(v, `键 ${k} 含中文`).not.toMatch(/[\u4e00-\u9fff]/);
    }
  });

  it("console 键空间与 ui 目录无重叠（console.* 前缀隔离）", () => {
    const uiKeys = new Set([...Object.keys(uiZhCN), ...Object.keys(uiEnUS)]);
    for (const k of zhKeys) {
      expect(k.startsWith("console."), `键 ${k} 缺 console. 前缀`).toBe(true);
      expect(uiKeys.has(k), `键 ${k} 与 ui 目录冲突`).toBe(false);
    }
  });

  it("两份目录占位符集合一致（插值契约不漂移）", () => {
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const k of zhKeys) {
      expect(ph(consoleEnUS[k as keyof typeof consoleEnUS]), `键 ${k} 占位符不一致`).toEqual(ph(consoleZhCN[k as keyof typeof consoleZhCN]));
    }
  });

  it("合并目录（mountConsole 默认 zh / en）键数 = ui + console 且互不覆盖", () => {
    expect(Object.keys(mergedZhCN).length).toBe(
      Object.keys(uiZhCN).length + zhKeys.length
    );
    expect(Object.keys(mergedEnUS).length).toBe(
      Object.keys(uiEnUS).length + enKeys.length
    );
  });
});

describe("useConsoleCopy", () => {
  const Probe = defineComponent({
    setup() {
      const { t } = useConsoleCopy();
      return () => h("output", t("console.workspaces.untitledWorkspace"));
    },
  });

  it("无 Provider 时回退合并 zh 目录（console 键可显示，非键名）", () => {
    const wrapper = mount(Probe);
    expect(wrapper.find("output").text()).toBe("未命名工作区");
  });

  it("宿主挂 VaLocaleProvider(enUS) 时 console 键与 ui 键均渲染英文", () => {
    const wrapper = mount(VaLocaleProvider, {
      props: { messages: { ...uiEnUS, ...consoleEnUS } },
      slots: { default: () => h(Probe) },
    });
    expect(wrapper.find("output").text()).toBe(consoleEnUS["console.workspaces.untitledWorkspace"]);
    expect(wrapper.find("output").text()).not.toMatch(/[\u4e00-\u9fff]/);
  });
});

describe("语言偏好（useLocaleStore + store 回退）", () => {
  /** 内存 storage（console 测试环境 localStorage 为空壳，惯例注入式——同 interaction-settings.spec） */
  function memoryStorage(): Storage {
    const map = new Map<string, string>();
    return {
      getLength: () => map.size,
      key: (i: number) => [...map.keys()][i] ?? null,
      clear: () => map.clear(),
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    } as unknown as Storage;
  }

  beforeEach(() => localStorage.removeItem?.(LOCALE_STORAGE_KEY));

  it("createLocaleStore：默认 zh-CN，setPreference 持久化到注入 storage", () => {
    const storage = memoryStorage();
    const store = createLocaleStore(storage);
    expect(store.preference.value).toBe("zh-CN");
    store.setPreference("en-US");
    expect(store.preference.value).toBe("en-US");
    expect(storage.getItem(LOCALE_STORAGE_KEY)).toBe("en-US");
  });

  it("坏值回退 zh-CN；storage 不可用时仅内存态不抛错", () => {
    const storage = memoryStorage();
    storage.setItem(LOCALE_STORAGE_KEY, "fr-FR");
    expect(createLocaleStore(storage).preference.value).toBe("zh-CN");
    expect(createLocaleStore(undefined).preference.value).toBe("zh-CN");
  });

  it("设置弹窗切语言 → store 回退响应链 → 无 Provider 同树文案即时变英文", async () => {
    // 架构：useConsoleCopy 无 inject 时读语言偏好 store（响应式）——Vue 的 provide
    // 对组件自身不可见，回退层必须走 store 才能保证根组件与子组件同源切换
    const localeStore = useLocaleStore();
    localeStore.preference.value = "zh-CN";
    const Host = defineComponent({
      setup() {
        const { t } = useConsoleCopy();
        return () =>
          h("div", [
            h("span", { class: "copy-probe" }, t("console.workspaces.untitledWorkspace")),
            h("button", { id: "flip", onClick: () => localeStore.setPreference(localeStore.preference.value === "zh-CN" ? "en-US" : "zh-CN") }),
          ]);
      },
    });
    const wrapper = mount(Host);
    expect(wrapper.find(".copy-probe").text()).toBe("未命名工作区");
    await wrapper.find("#flip").trigger("click");
    await wrapper.vm.$nextTick();
    expect(wrapper.find(".copy-probe").text()).toBe(consoleEnUS["console.workspaces.untitledWorkspace"]);
    // 切回
    await wrapper.find("#flip").trigger("click");
    await wrapper.vm.$nextTick();
    expect(wrapper.find(".copy-probe").text()).toBe("未命名工作区");
    wrapper.unmount();
  });

  it("Provider 优先：有 inject 时跟随注入目录（宿主覆盖语义）", () => {
    const localeStore = useLocaleStore();
    localeStore.preference.value = "zh-CN"; // store 是 zh，但 Provider 给 en → inject 赢
    const Probe = defineComponent({
      setup() {
        const { t } = useConsoleCopy();
        return () => h("output", t("console.workspaces.untitledWorkspace"));
      },
    });
    const wrapper = mount(VaLocaleProvider, {
      props: { messages: { ...uiEnUS, ...consoleEnUS } },
      slots: { default: () => h(Probe) },
    });
    expect(wrapper.find("output").text()).toBe(consoleEnUS["console.workspaces.untitledWorkspace"]);
    wrapper.unmount();
    localeStore.preference.value = "zh-CN";
  });

  it("模块级单例：useLocaleStore 多次取用同一份偏好", () => {
    expect(useLocaleStore().preference).toBe(useLocaleStore().preference);
  });
});
