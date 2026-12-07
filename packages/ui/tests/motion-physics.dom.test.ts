// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import { isInSafeTriangle } from "../src/components/dropdown/useDropdown";
import VaButton from "../src/components/button/VaButton.vue";
import VaDropdown from "../src/components/dropdown/VaDropdown.vue";
import VaPopover from "../src/components/popover/VaPopover.vue";
import { createTriggerClickGuard } from "../src/components/popover";
import VaTaskBoard from "../src/components/task-board/VaTaskBoard.vue";
import VaSegmentedControl from "../src/components/segmented-control/VaSegmentedControl.vue";
import VaDock from "../src/components/dock/VaDock.vue";
import VaApprovalCard from "../src/components/approval-card/VaApprovalCard.vue";
import VaThoughtBox from "../src/components/thought-box/VaThoughtBox.vue";
import VaOtpInput from "../src/components/otp-input/VaOtpInput.vue";
import VaToaster from "../src/components/toaster/VaToaster.vue";
import { vaToaster } from "../src/components/toaster/store";

const mounted: VueWrapper[] = [];
function track<T extends VueWrapper>(w: T): T {
  mounted.push(w);
  return w;
}

afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount();
  while (vaToaster.state.toasts.length) {
    vaToaster.dismiss(vaToaster.state.toasts[0]!.id);
  }
  document.body.innerHTML = "";
});

describe("VaDropdown Safe Triangle 几何判定", () => {
  it("子菜单在右侧时正确识别安全三角内/外光标", () => {
    const origin = { x: 100, y: 120 };
    const subRect = { left: 200, right: 340, top: 100, bottom: 260 };
    // 斜向移往子菜单途中（位于安全三角内）
    expect(isInSafeTriangle({ x: 150, y: 135 }, origin, subRect)).toBe(true);
    // 垂直向下远离安全三角（切向下方普通菜单项）
    expect(isInSafeTriangle({ x: 110, y: 240 }, origin, subRect)).toBe(false);
  });

  it("子菜单翻转到左侧时镜像生效", () => {
    const origin = { x: 260, y: 120 };
    const subRect = { left: 40, right: 180, top: 100, bottom: 260 };
    expect(isInSafeTriangle({ x: 210, y: 150 }, origin, subRect)).toBe(true);
    expect(isInSafeTriangle({ x: 250, y: 240 }, origin, subRect)).toBe(false);
  });

  it("自定义 #trigger 显式绑定 @click='toggle' 时点击一次可正常打开与关闭（不二次翻转）", async () => {
    const ddWrapper = track(
      mount(VaDropdown, {
        props: { items: [{ id: "a", label: "重命名" }] },
        slots: {
          trigger: `<button class="custom-dd-btn" type="button" @click="toggle">操作</button>`,
        },
      }),
    );
    await ddWrapper.find(".custom-dd-btn").trigger("click");
    await nextTick();
    await nextTick();
    expect(document.body.querySelector('.va-dd__menu[role="menu"]')).not.toBeNull();

    await ddWrapper.find(".custom-dd-btn").trigger("click");
    await nextTick();
    await nextTick();
    expect(document.body.querySelector('.va-dd__menu[role="menu"]')).toBeNull();

    const popWrapper = track(
      mount(VaPopover, {
        slots: {
          trigger: `<button class="custom-pop-btn" type="button" @click="toggle">浮层</button>`,
          default: `<div class="custom-pop-body">内容</div>`,
        },
      }),
    );
    await popWrapper.find(".custom-pop-btn").trigger("click");
    await nextTick();
    expect(document.body.querySelector(".custom-pop-body")).not.toBeNull();
  });

  it("真实点击跨监听器执行微任务检查点时，VaButton #trigger + createTriggerClickGuard 仍可去重", async () => {
    const guard = createTriggerClickGuard();
    const ev = new Event("click");
    guard.capture(ev);
    guard.markHandled();
    // 模拟真实浏览器在相邻 DOM 监听器之间清空调用栈并排空 microtask checkpoint
    await Promise.resolve();
    expect(guard.consumeIfHandled(ev)).toBe(true);
    expect(guard.consumeIfHandled(ev)).toBe(false);

    const ddWithVaBtn = track(
      mount(VaDropdown, {
        global: { components: { VaButton } },
        props: { items: [{ id: "rename", label: "重命名" }] },
        slots: {
          trigger: `<VaButton size="sm" variant="secondary" @click="toggle">操作 ▾</VaButton>`,
        },
      }),
    );
    await ddWithVaBtn.find(".va-btn").trigger("click");
    await nextTick();
    await nextTick();
    expect(document.body.querySelector('.va-dd__menu[role="menu"]')).not.toBeNull();
  });
});

describe("VaTaskBoard FLIP 对象恒常性挂载", () => {
  it("卡片携带 data-flip-key 并在跨列迁移后正确更新列归属", async () => {
    const cols = [
      { id: "todo", title: "待办" },
      { id: "done", title: "完成" },
    ];
    const wrapper = track(
      mount(VaTaskBoard, {
        props: {
          columns: cols,
          tasks: [{ id: "t1", title: "补齐动效", columnId: "todo" }],
        },
      }),
    );

    expect(wrapper.find('[data-flip-key="t1"]').exists()).toBe(true);
    await wrapper.setProps({
      tasks: [{ id: "t1", title: "补齐动效", columnId: "done" }],
    });
    await nextTick();
    const doneCol = wrapper.findAll(".va-board__col")[1]!;
    expect(doneCol.find('[data-flip-key="t1"]').exists()).toBe(true);
  });
});

describe("VaSegmentedControl 拖拽划选与尺寸监听", () => {
  it("横向拖拽越过 Touch Slop 后按指针落点切换选项", async () => {
    const wrapper = track(
      mount(VaSegmentedControl, {
        props: {
          modelValue: "a",
          options: [
            { value: "a", label: "选项 A" },
            { value: "b", label: "选项 B" },
          ],
        },
      }),
    );
    const btns = wrapper.findAll("[data-idx]");
    vi.spyOn(btns[0]!.element, "getBoundingClientRect").mockReturnValue({
      left: 0,
      right: 80,
      top: 0,
      bottom: 30,
      width: 80,
      height: 30,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    vi.spyOn(btns[1]!.element, "getBoundingClientRect").mockReturnValue({
      left: 82,
      right: 162,
      top: 0,
      bottom: 30,
      width: 80,
      height: 30,
      x: 82,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    const root = wrapper.find(".va-seg");
    await root.trigger("pointerdown", { pointerId: 1, button: 0, pointerType: "mouse", clientX: 20 });
    await root.trigger("pointermove", { pointerId: 1, clientX: 110 });
    await root.trigger("pointerup", { pointerId: 1, clientX: 110 });
    // 紧随 pointerup 的起手按钮 click 不得把选项覆盖回 "a"
    await btns[0]!.trigger("click");

    expect(wrapper.emitted("update:modelValue")?.at(-1)).toEqual(["b"]);
  });
});

describe("VaDock 中线磁吸与双击复位", () => {
  it("拖动接近 0.5 时磁吸到 0.5，双击分隔条复位 0.5", async () => {
    const wrapper = track(
      mount(VaDock, {
        props: {
          ratio: 0.65,
          panes: [
            { id: "p1", activeId: "t1", tabs: [{ id: "t1", label: "A" }] },
            { id: "p2", activeId: "t2", tabs: [{ id: "t2", label: "B" }] },
          ],
        },
      }),
    );

    const dockEl = wrapper.find(".va-dock").element as HTMLElement;
    vi.spyOn(dockEl, "getBoundingClientRect").mockReturnValue({
      left: 0,
      right: 1000,
      top: 0,
      bottom: 400,
      width: 1000,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    const divider = wrapper.find(".va-dock__divider");
    await divider.trigger("pointerdown", { pointerId: 1, clientX: 650 });
    expect(wrapper.find(".va-dock").attributes("data-dragging")).toBe("true");
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 492 }));
    window.dispatchEvent(new PointerEvent("pointercancel"));
    await nextTick();
    expect(wrapper.find(".va-dock").attributes("data-dragging")).toBeUndefined();
    expect(wrapper.emitted("resize")?.at(-1)).toEqual([0.5]);

    await divider.trigger("dblclick");
    expect(wrapper.emitted("resize")?.at(-1)).toEqual([0.5]);
  });
});

describe("VaApprovalCard & VaThoughtBox 平滑折叠容器", () => {
  it("VaApprovalCard 通过 grid-rows 容器控制折叠且同步 aria-expanded", async () => {
    const wrapper = track(
      mount(VaApprovalCard, {
        props: { title: "执行脚本", detail: "详情内容" },
      }),
    );
    const btn = wrapper.find(".va-acd__collapse-btn");
    const body = wrapper.find(".va-acd__body");
    expect(btn.attributes("aria-expanded")).toBe("true");
    expect(body.attributes("inert")).toBeUndefined();
    await btn.trigger("click");
    expect(wrapper.classes()).toContain("va-acd--collapsed");
    expect(btn.attributes("aria-expanded")).toBe("false");
    expect(body.attributes("inert")).toBeDefined();
  });

  it("VaThoughtBox 折叠时保留 DOM 内容节点并通过 --open 类及 inert 收展", async () => {
    const wrapper = track(
      mount(VaThoughtBox, {
        props: { thought: "推理过程", expanded: false },
      }),
    );
    expect(wrapper.classes()).not.toContain("va-thought-box--open");
    expect(wrapper.find(".va-thought-box__content").exists()).toBe(true);
    expect(wrapper.find(".va-thought-box__btn").attributes("aria-expanded")).toBe("false");
    expect(wrapper.find(".va-thought-box__body").attributes("inert")).toBeDefined();
  });
});

describe("VaOtpInput & VaToaster 交互细节", () => {
  it("VaOtpInput 填满后渲染完成勾标", () => {
    const wrapper = track(mount(VaOtpInput, { props: { length: 4, modelValue: "1234" } }));
    expect(wrapper.find(".va-otp__done").exists()).toBe(true);
  });

  it("VaToaster 横向轻扫超过 35% 阈值关闭，小幅抖动不关闭", async () => {
    const wrapper = track(mount(VaToaster));
    const id = vaToaster.add({ title: "构建完成", duration: 0 });
    await nextTick();

    const item = wrapper.find(".va-toast__item");
    Object.defineProperty(item.element, "offsetWidth", { value: 300, configurable: true });

    // 小幅抖动 4px (< 8px touch slop)
    await item.trigger("pointerdown", { pointerId: 1, clientX: 100, clientY: 10 });
    await item.trigger("pointermove", { pointerId: 1, clientX: 104, clientY: 10 });
    await item.trigger("pointerup", { pointerId: 1, clientX: 104, clientY: 10 });
    expect(vaToaster.state.toasts.some((t) => t.id === id)).toBe(true);

    // 超过 35% (120px / 300px) → 关闭
    await item.trigger("pointerdown", { pointerId: 2, clientX: 100, clientY: 10 });
    await item.trigger("pointermove", { pointerId: 2, clientX: 220, clientY: 10 });
    await item.trigger("pointerup", { pointerId: 2, clientX: 220, clientY: 10 });
    expect(vaToaster.state.toasts.some((t) => t.id === id)).toBe(false);
  });
});
