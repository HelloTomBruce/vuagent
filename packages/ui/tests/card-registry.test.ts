import { describe, it, expect, beforeEach } from "vitest";
import { defineComponent, h } from "vue";
import {
  useCardRegistry,
  registerCardComponent,
  unregisterCardComponent,
  getCardComponent,
  clearCardComponents,
} from "../src/composables/useCardRegistry";
import {
  getAgentComponent,
  registerAgentComponent,
  setupDefaultAgentRegistry,
} from "../src/runtime/registry";
import { VaAiAnswer } from "../src/components/ai-answer";

describe("useCardRegistry (场景组件注册表)", () => {
  const DummyStockCard = defineComponent({
    name: "DummyStockCard",
    props: { symbol: String, price: Number },
    setup(props) {
      return () => h("div", { class: "stock-card" }, `${props.symbol}: ${props.price}`);
    },
  });

  beforeEach(() => {
    clearCardComponents();
  });

  it("能成功注册、查询与注销自定义组件", () => {
    expect(getCardComponent("stock_quote")).toBeUndefined();

    registerCardComponent("stock_quote", DummyStockCard);
    expect(getCardComponent("stock_quote")).toBe(DummyStockCard);

    const { components } = useCardRegistry();
    expect(components.value.has("stock_quote")).toBe(true);

    const unregistered = unregisterCardComponent("stock_quote");
    expect(unregistered).toBe(true);
    expect(getCardComponent("stock_quote")).toBeUndefined();
  });

  it("多次注册可覆盖既有组件", () => {
    const AnotherCard = defineComponent({ name: "AnotherCard" });
    registerCardComponent("test_card", DummyStockCard);
    expect(getCardComponent("test_card")).toBe(DummyStockCard);

    registerCardComponent("test_card", AnotherCard);
    expect(getCardComponent("test_card")).toBe(AnotherCard);
  });
});

// Phase 2.1：单轨收口——registerCardComponent 桥接进 AgentUIRegistry，
// 自定义组件与内置组件同一查找路径；未显式给 propAdapter 时自动清洗裸透传。
describe("useCardRegistry 桥接 AgentUIRegistry（Phase 2.1）", () => {
  const Card = defineComponent({ name: "BridgedCard" });
  const SANITIZE_CTX = { toolCallId: "t1", status: "done" as const };

  beforeEach(() => {
    clearCardComponents();
  });

  it("注册即进入统一注册表；注销同步移除", () => {
    registerCardComponent("scene_card_a", Card);
    expect(getAgentComponent("scene_card_a")?.component).toBe(Card);

    unregisterCardComponent("scene_card_a");
    expect(getAgentComponent("scene_card_a")).toBeUndefined();
    expect(getCardComponent("scene_card_a")).toBeUndefined();
  });

  it("未传 propAdapter：默认清洗裸透传（拦截危险键与非对象入参）", () => {
    registerCardComponent("scene_card_b", Card);
    const adapter = getAgentComponent("scene_card_b")!.propAdapter!;

    // 原型污染键剔除
    const polluted = JSON.parse('{"a":1,"__proto__":{"x":9},"constructor":1,"prototype":2}');
    const props = adapter(polluted, SANITIZE_CTX);
    expect(props).toEqual({ a: 1 });
    expect(({} as Record<string, unknown>).x).toBeUndefined();

    // 非对象入参降级为空对象（模型输出不可信）
    expect(adapter(null as never, SANITIZE_CTX)).toEqual({});
    expect(adapter([1, 2] as never, SANITIZE_CTX)).toEqual({});
    expect(adapter("str" as never, SANITIZE_CTX)).toEqual({});
  });

  it("可注册带 L2 交互声明的自定义组件（接入挂起链路）", () => {
    registerCardComponent("custom_picker", Card, {
      interaction: { level: "L2" },
      propAdapter: (args) => ({ options: (args as any)?.options ?? [] }),
    });
    const entry = getAgentComponent("custom_picker")!;
    expect(entry.interaction?.level).toBe("L2");
    expect(entry.propAdapter!({ options: [1] }, SANITIZE_CTX)).toEqual({ options: [1] });
  });

  it("同名注册覆盖内置条目（自定义优先）", () => {
    const builtin = getAgentComponent("ui_metric_chart")!.component;
    registerCardComponent("ui_metric_chart", Card);
    expect(getAgentComponent("ui_metric_chart")!.component).toBe(Card);
    // 清理：注销后内置条目已被覆盖——重放默认注册（幂等标志已置位，手工回填）
    registerAgentComponent("ui_metric_chart", { component: builtin, propAdapter: () => ({}) });
  });

  it("注册顺序防线：业务先注册、默认注册后触发也不被覆盖", () => {
    // defaultsReady 已在其它用例中置位；这里验证桥接内先 setup 的语义：
    // 自定义注册写入统一表后，重复 setupDefaultAgentRegistry() 不覆盖它
    registerCardComponent("ui_ai_answer", Card);
    setupDefaultAgentRegistry();
    expect(getAgentComponent("ui_ai_answer")!.component).toBe(Card);
    // 清理
    clearCardComponents();
    registerAgentComponent("ui_ai_answer", { component: VaAiAnswer, propAdapter: () => ({}) });
  });
});
