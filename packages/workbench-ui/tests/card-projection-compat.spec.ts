// @vitest-environment happy-dom
/**
 * 统一 UI 卡片投影 · 双端一致性与旧卡兼容（TASK-147）
 */
import { describe, it, expect, afterEach } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import {
  registerCardComponent,
  unregisterCardComponent,
  registerAgentComponent,
  getAgentComponent,
} from "@vuagent/ui";
import { applyStreamEvent, applyUiComponentResult, type ActionCard, type TurnView } from "@vuagent/stream-domain";
import CardRenderer from "../src/CardRenderer.vue";

const sink = { setPlanSteps: () => {} };

describe("统一 UI 卡片投影：流式 / 历史恢复 / 旧卡兼容", () => {
  const originalTerminal = getAgentComponent("ui_terminal_log");

  afterEach(() => {
    unregisterCardComponent("ui_terminal_log");
    if (originalTerminal) registerAgentComponent("ui_terminal_log", originalTerminal);
  });

  it("流式 bash_run 事件 → ui_terminal_log 卡 → CardRenderer 渲染本地化状态行与输出", () => {
    const turn: TurnView = { id: "t1", role: "assistant", content: "", thought: "", cards: [], timestamp: 1 };
    applyStreamEvent(
      turn,
      { type: "tool_call_start", messageId: "m", toolCallId: "c1", toolName: "bash_run" },
      { isActiveSession: true },
      sink
    );
    applyStreamEvent(
      turn,
      {
        type: "tool_call_result",
        toolName: "bash_run",
        toolCallId: "c1",
        status: "done",
        data: { stdout: "42 passed", stderr: "", exitCode: 0 },
        enforcement: "seatbelt",
      },
      { isActiveSession: true },
      sink
    );
    const card = turn.cards!.find((c) => c.id === "ui-c1")!;
    const wrapper = mount(CardRenderer, { props: { card } });
    expect(wrapper.text()).toContain("macOS 系统沙箱");
    expect(wrapper.text()).toContain("42 passed");
    expect(wrapper.find(".va-term, [class*='terminal']").exists()).toBe(true);
  });

  it("旧 checkpoint 的 type: 'terminal' 与 type: 'diff' 卡经只读映射正常渲染", () => {
    const legacyTerm: ActionCard = {
      id: "term-old",
      type: "terminal",
      data: { title: "旧终端", lines: [{ text: "$ echo old", kind: "cmd" }] },
    };
    const w1 = mount(CardRenderer, { props: { card: legacyTerm } });
    expect(w1.text()).toContain("旧终端");
    expect(w1.text()).toContain("$ echo old");

    const legacyDiff: ActionCard = {
      id: "diff-old",
      type: "diff",
      data: { file: "a.ts", oldCode: "const a = 1", newCode: "const a = 2", view: "unified" },
    };
    const w2 = mount(CardRenderer, { props: { card: legacyDiff } });
    expect(w2.text()).toContain("a.ts");
    expect(w2.text()).toContain("const a = 2");

    const legacyTree: ActionCard = {
      id: "tree-old",
      type: "tree",
      data: { title: "旧文件树", tree: [{ path: "src", type: "dir" }] },
    };
    const w3 = mount(CardRenderer, { props: { card: legacyTree } });
    expect(w3.text()).toContain("src");
  });

  it("applyUiComponentResult 的 ui_code_diff 统一落 ui 卡并渲染 VaCodeDiff", () => {
    const turn: TurnView = { id: "t2", role: "assistant", content: "", thought: "", cards: [], timestamp: 1 };
    applyUiComponentResult(
      turn,
      { rendered: true, component: "ui_code_diff", props: { fileName: "b.ts", oldText: "1", newText: "2" } },
      "c2",
      sink
    );
    const wrapper = mount(CardRenderer, { props: { card: turn.cards![0] } });
    expect(wrapper.text()).toContain("b.ts");
  });

  it("宿主同名覆盖 ui_terminal_log 时，新旧两种卡片均渲染自定义组件", () => {
    const CustomTerm = defineComponent({
      props: { title: String },
      setup: (p) => () => h("div", { class: "my-custom-term" }, `CUSTOM:${p.title ?? "structured"}`),
    });
    registerCardComponent("ui_terminal_log", CustomTerm);

    const newCard: ActionCard = { id: "ui-new", type: "ui", data: { component: "ui_terminal_log", props: { stdout: "x", exitCode: 0 } } };
    const oldCard: ActionCard = { id: "term-old2", type: "terminal", data: { title: "旧卡", lines: [] } };
    expect(mount(CardRenderer, { props: { card: newCard } }).find(".my-custom-term").exists()).toBe(true);
    expect(mount(CardRenderer, { props: { card: oldCard } }).text()).toContain("CUSTOM:旧卡");
  });
});
