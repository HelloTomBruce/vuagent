/**
 * AppearancePanel 结构测试（外观设置页：模式 × 主题）
 * 用测试固化交互契约：
 *   1. 渲染 SKINS 全量主题卡（4 张），当前主题卡带选中态与「当前」徽标
 *   2. 点击主题卡调用 setSkin 并写 data-skin（活体预览容器挂 data-skin/data-theme）
 *   3. 模式分段切换调用 setPreference
 */
// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import AppearancePanel from "./AppearancePanel.vue";
import { useTheme } from "../../composables/useTheme";

describe("AppearancePanel", () => {
  it("渲染 4 张主题卡，当前主题带选中态与「当前」徽标", () => {
    const wrapper = mount(AppearancePanel);
    const cards = wrapper.findAll(".va-appearance__card");
    expect(cards).toHaveLength(4);
    // 默认 calm 选中
    expect(wrapper.findAll(".va-appearance__card--on")).toHaveLength(1);
    expect(wrapper.find(".va-appearance__cur").exists()).toBe(true);
    // 活体预览容器挂 data-skin + data-theme（预览即真实渲染）
    expect(wrapper.find('[data-skin="calm"].va-appearance__tp').exists()).toBe(true);
    expect(wrapper.find(".va-appearance__tp").attributes("data-theme")).toBe("light");
  });

  it("点击主题卡切换 skin：data-skin 落 DOM、选中态迁移", async () => {
    const wrapper = mount(AppearancePanel);
    // data-skin 挂在卡内预览容器（button 本身无该属性）；SKINS 顺序 calm/porcelain/ink/sakura
    const inkCard = wrapper.findAll(".va-appearance__card")[2];
    await inkCard.trigger("click");

    const theme = useTheme();
    expect(theme.skin.value).toBe("ink");
    expect(document.documentElement.dataset.skin).toBe("ink");
    expect(wrapper.findAll(".va-appearance__card--on")).toHaveLength(1);
    expect(wrapper.find(".va-appearance__card--on .va-appearance__name").text()).toContain("Ink");
  });

  it("模式分段切换调用 setPreference：data-theme 随之翻转", async () => {
    const wrapper = mount(AppearancePanel);
    const seg = wrapper.findComponent({ name: "VaSegmentedControl" });
    await seg.vm.$emit("update:model-value", "dark");

    const theme = useTheme();
    expect(theme.preference.value).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    // 活体预览容器 data-theme 跟随生效模式（暗色下预览暗皮肤）
    expect(wrapper.find(".va-appearance__tp").attributes("data-theme")).toBe("dark");
  });
});
