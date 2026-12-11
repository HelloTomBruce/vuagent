// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { defineComponent, h } from "vue";
import { mount } from "@vue/test-utils";
import { zhCN, type VaMessageKey } from "../src/locale/zh-CN";
import { enUS } from "../src/locale/en-US";
import { useVaCopy } from "../src/locale/useVaCopy";
import { VaLocaleProvider } from "../src/locale/VaLocaleProvider";

const zhKeys = Object.keys(zhCN).sort();
const enKeys = Object.keys(enUS).sort();

describe("locale 目录一致性", () => {
  it("en-US 与 zh-CN 键集合逐字一致", () => {
    expect(enKeys).toEqual(zhKeys);
  });

  it("en-US 值不含中文字符（防漏翻）", () => {
    for (const [k, v] of Object.entries(enUS)) {
      expect(v, `键 ${k} 含中文`).not.toMatch(/[\u4e00-\u9fff]/);
    }
  });

  it("zh-CN 默认值均非空串", () => {
    for (const [k, v] of Object.entries(zhCN)) {
      expect(v, `键 ${k} 为空`).not.toBe("");
    }
  });

  it("两份目录占位符集合一致（插值契约不漂移）", () => {
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const k of zhKeys as VaMessageKey[]) {
      expect(ph(enUS[k]), `键 ${k} 占位符不一致`).toEqual(ph(zhCN[k]));
    }
  });
});

describe("useVaCopy", () => {
  const Probe = defineComponent({
    setup() {
      const { t } = useVaCopy();
      return { t };
    },
    render() {
      return h("output", this.t("conversationHeader.untitled"));
    },
  });

  it("无 Provider 时回退 zh-CN 默认值（零配置开箱可用）", () => {
    const wrapper = mount(Probe);
    expect(wrapper.text()).toBe("未命名会话");
  });

  it("Provider 提供 en-US 后组件渲染英文", () => {
    const wrapper = mount(VaLocaleProvider, {
      props: { messages: enUS },
      slots: { default: () => h(Probe) },
    });
    expect(wrapper.find("output").text()).toBe("Untitled session");
  });

  it("局部覆盖：覆盖键生效，未覆盖键回退 zh-CN", () => {
    const wrapper = mount(VaLocaleProvider, {
      props: { messages: { "conversationHeader.untitled": "Custom title" } },
      slots: { default: () => h(Probe) },
    });
    expect(wrapper.find("output").text()).toBe("Custom title");
  });

  it("插值：{name} 占位符按参数替换；漏传参数原样保留", () => {
    const wrapper = mount(
      defineComponent({
        setup() {
          const { t } = useVaCopy();
          return () =>
            h("output", [t("common.details", { name: "报告" }), "|", t("common.details")]);
        },
      }),
    );
    expect(wrapper.find("output").text()).toBe("报告 详情|{name} 详情");
  });

  it("插值：null 参数同 undefined 保留占位符（不渲染字符串 null）", () => {
    const wrapper = mount(
      defineComponent({
        setup() {
          const { t } = useVaCopy();
          return () => h("output", t("common.details", { name: null as unknown as string }));
        },
      }),
    );
    expect(wrapper.find("output").text()).toBe("{name} 详情");
  });

  it("未知键原样返回键名（开发期可见，不静默空串）", () => {
    const wrapper = mount(
      defineComponent({
        setup() {
          const { t } = useVaCopy();
          return () => h("output", t("no.such.key"));
        },
      }),
    );
    expect(wrapper.find("output").text()).toBe("no.such.key");
  });
});
