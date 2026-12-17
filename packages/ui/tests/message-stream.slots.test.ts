// @vitest-environment happy-dom
/**
 * VaMessageStream 插槽化扩展回归（B2 迁移设计）：
 * 缺省渲染零变化（VaAgentChat 契约）+ 各插槽覆盖语义 +
 * #component 绕过 registry 门控 + messageAttrs/data-turn-id 行锚点 + isPinned expose。
 */
import { describe, it, expect } from "vitest";
import { defineComponent, h, nextTick, reactive } from "vue";
import { mount } from "@vue/test-utils";
import VaMessageStream from "../src/components/message-stream/VaMessageStream.vue";
import type { ChatMessage } from "../src/runtime/useAgentChat.js";

const assistantMsg: ChatMessage = {
  id: "msg-a1",
  role: "assistant",
  createdAt: Date.now(),
  blocks: [
    { id: "blk-t", kind: "thought", content: "先查水位" },
    { id: "blk-x", kind: "text", content: "发现内存超限" },
    { id: "blk-c", kind: "component", componentName: "host_card_not_registered", toolCallId: "call-1", status: "done", args: {}, result: { ok: true } },
  ],
};

const userMsg: ChatMessage = {
  id: "msg-u1",
  role: "user",
  content: "帮我巡检",
  createdAt: Date.now(),
};

function mountStream(props: Record<string, unknown> = {}, slots: Record<string, any> = {}) {
  return mount(VaMessageStream, {
    props: { messages: [userMsg, assistantMsg], ...props },
    slots,
  });
}

describe("VaMessageStream 缺省行为（零变化契约）", () => {
  it("无插槽：用户气泡/思考框/markdown 默认渲染；未注册组件块静默隐藏", () => {
    const wrapper = mountStream();
    expect(wrapper.find(".va-user-bubble, [class*='user-bubble']").exists()).toBe(true);
    expect(wrapper.text()).toContain("先查水位");
    expect(wrapper.text()).toContain("发现内存超限");
    // 未注册组件块：默认静默（不出降级卡）
    expect(wrapper.text()).not.toContain("host_card_not_registered");
    // 行锚点原生渲染
    expect(wrapper.find('[data-turn-id="msg-u1"]').exists()).toBe(true);
    expect(wrapper.find('[data-turn-id="msg-a1"]').exists()).toBe(true);
  });

  it("showUnregistered 开启时未注册块以降级卡呈现（既有行为保持）", () => {
    const wrapper = mountStream({ showUnregistered: true });
    expect(wrapper.text()).toContain("host_card_not_registered");
  });

  it("expose：scrollToBottom / streamEl / isPinned", () => {
    const wrapper = mountStream();
    const exposed = wrapper.vm as unknown as {
      scrollToBottom: Function;
      streamEl: unknown;
      isPinned: { value: boolean };
    };
    expect(typeof exposed.scrollToBottom).toBe("function");
    expect(exposed.isPinned).toBeDefined();
  });
});

describe("分段思考交错（展示交错契约）", () => {
  it("首段 thought 顶部承载，后续段内联渲染（首段不重复出现）", () => {
    // 夹具注意：内联段的成立条件是「非思考块分隔」（组件/文本打断前导连续段）——
    // 连续相邻的 thought 块按位置规则同属顶部前导段
    const segMsg: ChatMessage = {
      id: "msg-seg",
      role: "assistant",
      createdAt: Date.now(),
      blocks: [
        { id: "blk-th1", kind: "thought", content: "开场思考" },
        { id: "blk-c", kind: "component", componentName: "unregistered_tool", toolCallId: "c1", status: "done", args: {}, result: {} },
        { id: "blk-th2", kind: "thought", content: "工具后的再思考" },
        { id: "blk-t2", kind: "text", content: "正文结论" },
      ],
    };
    const wrapper = mount(VaMessageStream, { props: { messages: [segMsg] } });
    const text = wrapper.text();
    expect(text).toContain("开场思考");
    expect(text).toContain("工具后的再思考");
    expect(text).toContain("正文结论");
    // 首段只出现一次（顶部承载），不得在 blocks 循环中重复渲染
    expect(text.split("开场思考").length - 1).toBe(1);
    // 时序：首段 → 内联段 → 正文
    expect(text.indexOf("开场思考")).toBeLessThan(text.indexOf("工具后的再思考"));
    expect(text.indexOf("工具后的再思考")).toBeLessThan(text.indexOf("正文结论"));
  });

  it("已完成消息（streaming:false）不被全局 isStreaming 误标「正在思考中」", () => {
    const done: ChatMessage = {
      id: "msg-done",
      role: "assistant",
      createdAt: Date.now(),
      streaming: false,
      blocks: [
        { id: "blk-t1", kind: "thought", content: "首段" },
        { id: "blk-t2", kind: "thought", content: "第二段" },
        { id: "blk-t3", kind: "text", content: "正文" },
      ],
    };
    // 全局 isStreaming=true（同会话另一轮在跑）：完成轮的思考段不得出现思考中脉冲
    const wrapper = mount(VaMessageStream, { props: { messages: [done], isStreaming: true } });
    expect(wrapper.findAll(".va-thought-box__pulse-icon")).toHaveLength(0);
    expect(wrapper.text()).not.toContain("正在思考");
  });

  it("工具优先轮（首块为卡片）：thought 段按 blocks 时序内联渲染，不被提升到卡片之上（评审 Required 回归）", () => {
    const toolFirst: ChatMessage = {
      id: "msg-tf",
      role: "assistant",
      createdAt: Date.now(),
      streaming: false,
      blocks: [
        { id: "blk-c", kind: "component", componentName: "unregistered_tool", toolCallId: "c1", status: "done", args: {}, result: {} },
        { id: "blk-th", kind: "thought", content: "工具后的思考" },
        { id: "blk-tx", kind: "text", content: "正文" },
      ],
    };
    const wrapper = mount(VaMessageStream, { props: { messages: [toolFirst] } });
    const text = wrapper.text();
    // 无前导思考段：顶部承载为空，分段只出现在 blocks 时序位置（卡片之后）
    expect(text).toContain("工具后的思考");
    expect(text.indexOf("工具后的思考")).toBeGreaterThan(-1);
    expect(text.indexOf("正文")).toBeGreaterThan(text.indexOf("工具后的思考"));
  });

  it("hideInlineThoughtBlocks：回调返回 true 时内联段不渲染（宿主过程折叠契约）", () => {
    const segMsg: ChatMessage = {
      id: "msg-hide",
      role: "assistant",
      createdAt: Date.now(),
      blocks: [
        { id: "blk-h1", kind: "thought", content: "前导段" },
        { id: "blk-hc", kind: "component", componentName: "unregistered_tool", toolCallId: "c1", status: "done", args: {}, result: {} },
        { id: "blk-h2", kind: "thought", content: "应被隐藏的分段" },
        { id: "blk-hx", kind: "text", content: "正文" },
      ],
    };
    const wrapper = mount(VaMessageStream, {
      props: { messages: [segMsg], hideInlineThoughtBlocks: (m: ChatMessage) => m.id === "msg-hide" },
    });
    expect(wrapper.text()).toContain("前导段");
    expect(wrapper.text()).not.toContain("应被隐藏的分段");
  });

  it("流式消息（streaming:true）最后一个内联段自动展开并带思考中脉冲", () => {
    const live: ChatMessage = {
      id: "msg-live",
      role: "assistant",
      createdAt: Date.now(),
      streaming: true,
      blocks: [
        { id: "blk-l1", kind: "thought", content: "首段" },
        { id: "blk-l2", kind: "thought", content: "思考中分段" },
      ],
    };
    const wrapper = mount(VaMessageStream, { props: { messages: [live], isStreaming: true } });
    const lastBox = wrapper.findAll(".va-thought-box").find((b) => b.text().includes("思考中分段"))!;
    expect(lastBox.classes()).toContain("va-thought-box--open");
    expect(lastBox.find(".va-thought-box__pulse-icon").classes()).toContain("va-thought-box__pulse-icon");
  });
});

describe("插槽覆盖语义", () => {
  it("#user-bubble：覆盖用户气泡（附件回显场景，默认 VaUserBubble 不渲染）", () => {
    const wrapper = mount(VaMessageStream, {
      props: { messages: [userMsg, assistantMsg] },
      slots: { "user-bubble": `<div class="host-bubble">附件回显</div>` },
    });
    expect(wrapper.find(".host-bubble").exists()).toBe(true);
    expect(wrapper.text()).toContain("附件回显");
  });

  it("#thought：完全接管（默认思考框不渲染；scope 携带 thought/expanded/updateExpanded）", async () => {
    let scope: any = null;
    const wrapper = mount(VaMessageStream, {
      props: { messages: [userMsg, assistantMsg] },
      slots: {
        // VTU 字符串插槽：slot props 直接暴露给内容模板，无需 <template #thought> 包装层
        thought: `<div class="host-thought" :data-expanded="String(expanded)">{{ thought }}<button class="host-collapse" @click="updateExpanded(!expanded)">x</button></div>`,
      },
    });
    // 默认 VaThoughtBox 不渲染（宿主接管出现与否）
    expect(wrapper.find(".va-thought-box, [class*='thought-box']").exists()).toBe(false);
    expect(wrapper.find(".host-thought").text()).toContain("先查水位");
    // updateExpanded 双向生效
    await wrapper.find(".host-collapse").trigger("click");
    scope = wrapper.find(".host-thought").attributes("data-expanded");
    expect(scope).toBe("false");
  });

  it("#component：绕过 registry 门控——未注册块经宿主插槽渲染（scope 携带块引用）", () => {
    const wrapper = mount(VaMessageStream, {
      props: { messages: [userMsg, assistantMsg] },
      slots: {
        component: `<div class="host-card">{{ block.result.ok ? "宿主渲染:" + block.componentName : "" }}</div>`,
      },
    });
    expect(wrapper.find(".host-card").exists()).toBe(true);
    expect(wrapper.text()).toContain("宿主渲染:host_card_not_registered");
  });

  it("#actions：消息尾部操作区（scope 携带 text/isStreaming）", () => {
    const wrapper = mount(VaMessageStream, {
      props: { messages: [userMsg, assistantMsg], isStreaming: false },
      slots: { actions: `<div class="host-actions">{{ text }}</div>` },
    });
    const actions = wrapper.find(".host-actions");
    expect(actions.exists()).toBe(true);
    expect(actions.text()).toContain("发现内存超限");
  });

  it("#abort-badge：覆盖默认徽标（scope.reason 透传）", () => {
    const wrapper = mount(VaMessageStream, {
      props: { messages: [userMsg, assistantMsg], abortedReason: "user" },
      slots: { "abort-badge": `<div class="host-abort">成因:{{ reason }}</div>` },
    });
    expect(wrapper.find(".host-abort").text()).toBe("成因:user");
    expect(wrapper.find(".va-chat__abort-badge").exists()).toBe(false);
  });

  it("#streaming-indicator：覆盖默认三点指示器", () => {
    const wrapper = mount(VaMessageStream, {
      props: { messages: [userMsg, assistantMsg], isStreaming: true },
      slots: { "streaming-indicator": `<div class="host-cursor">▍</div>` },
    });
    expect(wrapper.find(".host-cursor").exists()).toBe(true);
    expect(wrapper.find(".va-chat__bubble--thinking").exists()).toBe(false);
  });

  it("messageAttrs：行级动态属性绑定（渲染预算类等宿主策略）", () => {
    const wrapper = mountStream({
      messageAttrs: (m: ChatMessage) =>
        m.role === "assistant" ? { class: "budget-row", "data-budget": "1" } : {},
    });
    const agentRow = wrapper.find('[data-turn-id="msg-a1"]');
    expect(agentRow.classes()).toContain("budget-row");
    expect(agentRow.attributes("data-budget")).toBe("1");
    const userRow = wrapper.find('[data-turn-id="msg-u1"]');
    expect(userRow.classes()).not.toContain("budget-row");
  });
});

describe("钉底跟随（v0.14 评审修复 R1）", () => {
  /** 流式助手消息（原地增长单文本块） */
  const streamingMsg = (): ChatMessage => ({
    id: "msg-s1",
    role: "assistant",
    createdAt: Date.now(),
    blocks: [{ id: "blk-s1", kind: "text", content: "第一段" }],
  });

  /** 以 reactive 父级挂载（原地增长需要深度响应式，直接改 props 不触发依赖） */
  function mountReactive() {
    const state = reactive<{ messages: ChatMessage[]; isStreaming: boolean }>({
      messages: [streamingMsg()],
      isStreaming: true,
    });
    const events: number[] = [];
    const wrapper = mount(
      defineComponent({
        setup: () => () =>
          h(VaMessageStream, {
            messages: state.messages,
            isStreaming: state.isStreaming,
            onScrollToBottom: () => events.push(1),
          }),
      })
    );
    const stream = wrapper.findComponent(VaMessageStream);
    return { state, events, stream, wrapper };
  }

  it("流式正文原地增长（消息数不变）也触发跟随", async () => {
    const { state, events } = mountReactive();
    await nextTick();
    const before = events.length;

    const block = state.messages[0].blocks![0];
    if (block.kind === "text") block.content += "，继续输出";
    await nextTick();

    expect(events.length).toBeGreaterThan(before);
  });

  it("用户上翻（钉底解除）后增长不再拽回底部", async () => {
    const { state, events, wrapper } = mountReactive();
    await nextTick();

    // happy-dom 无布局：显式给出几何量，再模拟「用户输入意图 + 滚动」
    // （关注期内只有 wheel/touch/key 才算用户上翻，纯 scroll 事件会被忽略）
    const el = wrapper.find(".va-chat__stream").element as HTMLElement;
    Object.defineProperty(el, "scrollHeight", { value: 1000, configurable: true });
    Object.defineProperty(el, "clientHeight", { value: 400, configurable: true });
    Object.defineProperty(el, "scrollTop", { value: 100, writable: true, configurable: true });
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: -200, bubbles: true }));
    el.dispatchEvent(new Event("scroll"));
    await nextTick();
    const before = events.length;

    const block = state.messages[0].blocks![0];
    if (block.kind === "text") block.content += "，再一段";
    await nextTick();

    expect(events.length).toBe(before);
  });
});
