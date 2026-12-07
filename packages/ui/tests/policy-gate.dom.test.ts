// @vitest-environment happy-dom
/**
 * 接入策略闸回归（v0.14 评审修复 C1 / O4）。
 *
 * 此前 `deny` 只闭锁提交、被排除组件仍完整渲染（`VaAgentRenderer.activeComponent`
 * 未参与策略判定），`onBlocked:"fallback"` 的降级卡分支是死代码。本文件钉死：
 * - deny / allow 真正拦截渲染 → 降级卡（args 可见）；
 * - onBlocked:"hidden" → 整块不渲染；
 * - 被策略拦截的卡片拿不到 `ask`（不得驱动下一轮）；
 * - L1/L2 内建交互卡（审批/表单）豁免策略闸（挂起的唯一人工出口）。
 */
import { describe, it, expect, beforeAll } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import VaMessageStream from "../src/components/message-stream/VaMessageStream.vue";
import {
  registerCardComponent,
  setupDefaultAgentRegistry,
} from "../src/index.js";
import type { ChatMessage } from "../src/runtime/useAgentChat.js";

beforeAll(() => {
  setupDefaultAgentRegistry();
});

function msgWith(componentName: string, id = "blk-c1"): ChatMessage {
  return {
    id: "msg-1",
    role: "assistant",
    createdAt: Date.now(),
    blocks: [
      {
        id,
        kind: "component",
        componentName,
        toolCallId: "call-1",
        status: "done",
        args: { files: [] },
        result: {},
      },
    ],
  };
}

const mountOpts = (components?: Record<string, unknown>) => ({
  props: { messages: [msgWith("ui_code_diff")], ...(components ? { components } : {}) },
});

describe("VaMessageStream 接入策略闸", () => {
  it("deny：被排除的已注册组件渲染降级卡（不渲真身），args 可见", () => {
    const wrapper = mount(VaMessageStream, mountOpts({ deny: ["ui_code_diff"], onBlocked: "fallback" }));
    expect(wrapper.find(".va-agent-fallback").exists()).toBe(true);
    expect(wrapper.find(".va-agent-fallback").attributes("data-blocked")).toBe("true");
    expect(wrapper.text()).toContain("组件未启用: ui_code_diff");
    expect(wrapper.find(".va-cdiff").exists()).toBe(false);
  });

  it("onBlocked:hidden：被排除组件整块不渲染", () => {
    const wrapper = mount(VaMessageStream, mountOpts({ deny: ["ui_code_diff"], onBlocked: "hidden" }));
    expect(wrapper.find(".va-agent-fallback").exists()).toBe(false);
    expect(wrapper.find(".va-cdiff").exists()).toBe(false);
  });

  it("allow 白名单：未列入的组件落降级卡", () => {
    const wrapper = mount(VaMessageStream, mountOpts({ allow: ["ui_task_board"] }));
    expect(wrapper.find(".va-agent-fallback").exists()).toBe(true);
    expect(wrapper.text()).toContain("组件未启用: ui_code_diff");
  });

  it("缺省（无策略）：已注册组件正常渲染真身", () => {
    const wrapper = mount(VaMessageStream, mountOpts());
    expect(wrapper.find(".va-agent-fallback").exists()).toBe(false);
    expect(wrapper.find(".va-cdiff").exists()).toBe(true);
  });

  it("O4：L1 内建审批卡豁免策略闸（deny + hidden 也不得关闭唯一审批出口）", () => {
    const wrapper = mount(VaMessageStream, {
      props: {
        messages: [msgWith("ui_approval_card")],
        components: { deny: ["ui_approval_card"], onBlocked: "hidden" },
      },
    });
    // 豁免 → 不隐藏、不降级，审批卡照常渲染（用户仍可决策）
    expect(wrapper.find(".va-agent-fallback").exists()).toBe(false);
    expect(wrapper.find(".va-acd").exists()).toBe(true);
  });

  it("C1：被策略拦截的卡片拿不到 ask（ask 通道闭锁）", () => {
    const askCalls: string[] = [];
    const AskCard = defineComponent({
      props: { ask: { type: Function, default: undefined } },
      setup(props) {
        return () =>
          h("button", {
            class: "ask-probe",
            onClick: () => (props.ask as ((p: string) => void) | undefined)?.("继续"),
          });
      },
    });
    registerCardComponent("test_ask_card", AskCard, {});

    // 允许时：点击触发宿主 ask
    const allowed = mount(VaMessageStream, {
      props: {
        messages: [msgWith("test_ask_card")],
        ask: (p: string) => askCalls.push(p),
      },
    });
    allowed.find(".ask-probe").trigger("click");
    expect(askCalls).toEqual(["继续"]);
    allowed.unmount();

    // 被 deny 时：真身不渲染（降级卡），ask 自然不可达
    askCalls.length = 0;
    const blocked = mount(VaMessageStream, {
      props: {
        messages: [msgWith("test_ask_card")],
        components: { deny: ["test_ask_card"], onBlocked: "fallback" },
        ask: (p: string) => askCalls.push(p),
      },
    });
    expect(blocked.find(".ask-probe").exists()).toBe(false);
    expect(blocked.find(".va-agent-fallback").exists()).toBe(true);
    expect(askCalls).toEqual([]);
  });
});
