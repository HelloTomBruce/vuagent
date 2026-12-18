// @vitest-environment happy-dom
/**
 * 过程折叠全链路回归（用户反馈）：
 * 已完成摘要条 → 点击展开 → 手动折叠思考框 → 再点「展开」应恢复展开（折叠往返）。
 * 同时钉住：摘要条展开后消息操作区前出现「折叠过程」入口（点击回到摘要条）。
 */
import { describe, it, expect } from "vitest";
import { nextTick, reactive } from "vue";
import { mount } from "@vue/test-utils";
import ConsoleChatView from "../components/ConsoleChatView.vue";
import type { ActionCard, MessageTurn } from "../types";

function finishedTurn(id = "turn-1"): MessageTurn {
  const card: ActionCard = {
    id: "call-1",
    type: "toolcall",
    data: { name: "bash_run", args: { command: "echo hi" }, status: "done", startedAt: Date.now() },
  } as unknown as ActionCard;
  return {
    id,
    role: "assistant",
    content: "完成",
    thought: "先想想",
    thoughtExpanded: false,
    thoughtDuration: 3,
    isStreaming: false,
    cards: [card],
    blocks: [
      { kind: "card", cardId: "call-1" },
      { kind: "thought", content: "工具后的再思考" },
      { kind: "text", content: "完成" },
    ],
    timestamp: Date.now(),
  } as unknown as MessageTurn;
}

function mountView(turns: MessageTurn[]) {
  // 真实 app 中 turns 来自深层响应式 store——测试须用 reactive 数组，
  // 否则 turn.thoughtExpanded 等字段变更不触发重渲染（测试失真）
  return mount(ConsoleChatView, {
    props: { turns: reactive(turns), isRunning: false, active: true },
  });
}

describe("ConsoleChatView · 过程折叠全链路", () => {
  it("完成态：摘要条在场；点击展开 → 详细思考框 + 卡片可见；内联思考段随折叠隐藏", async () => {
    const wrapper = mountView([finishedTurn(`turn-${Math.random().toString(36).slice(2, 8)}`)]);
    await nextTick();
    // 完成态自动落摘要条（summary bar）
    expect(wrapper.find(".va-thought-box__summary").exists()).toBe(true);
    // 内联思考段在折叠态不渲染（随过程折叠隐藏——用户反馈问题 1）
    expect(wrapper.text()).not.toContain("工具后的再思考");

    // 点击摘要条展开
    await wrapper.find(".va-thought-box__summary").trigger("click");
    expect(wrapper.find(".va-thought-box--open").exists()).toBe(true);
    expect(wrapper.text()).toContain("工具后的再思考");
  });

  it("展开后：手动折叠思考框 → 再点「展开」可再次展开（往返不失效）", async () => {
    const wrapper = mountView([finishedTurn(`turn-${Math.random().toString(36).slice(2, 8)}`)]);
    await nextTick();
    await wrapper.find(".va-thought-box__summary").trigger("click");
    expect(wrapper.find(".va-thought-box--open").exists()).toBe(true);

    // 手动折叠
    await wrapper.find(".va-thought-box__btn").trigger("click");
    expect(wrapper.find(".va-thought-box--open").exists()).toBe(false);

    // 再点「展开」（右侧按钮）——用户反馈此步无效
    await wrapper.find(".va-thought-box__btn").trigger("click");
    expect(wrapper.find(".va-thought-box--open").exists()).toBe(true);
  });

  it("展开后：消息操作区出现「折叠过程」图标，点击回到摘要条", async () => {
    const wrapper = mountView([finishedTurn(`turn-${Math.random().toString(36).slice(2, 8)}`)]);
    await nextTick();
    await wrapper.find(".va-thought-box__summary").trigger("click");
    const collapseBtn = wrapper.find('[data-test="collapse-process"]');
    expect(collapseBtn.exists()).toBe(true);
    expect(collapseBtn.text()).toBe(""); // 纯图标：无文字
    await collapseBtn.trigger("click");
    await nextTick();
    expect(wrapper.find(".va-thought-box__summary").exists()).toBe(true);
    expect(wrapper.find('[data-test="collapse-process"]').exists()).toBe(false);
  });

  it("流式渲染中不显示折叠图标；渲染完成展开态才显示（用户反馈回归）", async () => {
    const streaming = finishedTurn(`turn-${Math.random().toString(36).slice(2, 8)}`);
    streaming.isStreaming = true;
    const wrapper = mountView([streaming]);
    await nextTick();
    // 渲染中：折叠图标不可见（此时内容仍在到达，折叠无意义）
    expect(wrapper.find('[data-test="collapse-process"]').exists()).toBe(false);

    // 完成后（展开态）：图标出现
    await wrapper.setProps({ turns: reactive([finishedTurn(`turn-${Math.random().toString(36).slice(2, 8)}`)]) });
    await wrapper.find(".va-thought-box__summary").trigger("click");
    expect(wrapper.find('[data-test="collapse-process"]').exists()).toBe(true);
  });

  it("内联思考段折叠↔展开往返（评审问题 3 回归：折叠后点「展开」必须生效）", async () => {
    const wrapper = mountView([finishedTurn(`turn-${Math.random().toString(36).slice(2, 8)}`)]);
    await nextTick();
    await wrapper.find(".va-thought-box__summary").trigger("click");
    // 内联段默认收起：找到内联段的「展开」按钮（第二个 thought box 的 btn）
    const inlineBox = wrapper.findAll(".va-thought-box").find((b) => b.text().includes("工具后的再思考"))!;
    expect(inlineBox.classes()).not.toContain("va-thought-box--open");
    // 点击右侧展开按钮
    await inlineBox.find(".va-thought-box__btn").trigger("click");
    await nextTick();
    expect(inlineBox.classes()).toContain("va-thought-box--open");
    // 再折叠回去
    await inlineBox.find(".va-thought-box__btn").trigger("click");
    await nextTick();
    expect(inlineBox.classes()).not.toContain("va-thought-box--open");
  });
});
