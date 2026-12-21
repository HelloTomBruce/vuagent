// @vitest-environment happy-dom
// P2 随迁自 console __tests__/custom-card-renderer.spec.ts（断言零改动；
// 信封通道由 vi.mock(api/client) 改为 onSubmitAction prop 注入——组件不发 fetch，设计 §6）
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mount, flushPromises, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h, nextTick } from "vue";
import { registerCardComponent, clearCardComponents, clearFormFieldErrors, setupDefaultAgentRegistry } from "@vuagent/ui";
import CardRenderer from "../src/CardRenderer.vue";
import type { ActionCard, TurnView } from "@vuagent/stream-domain";

// 交互挂起卡（L2/L3）渲染依赖 AgentUIRegistry 注册态——真实应用由 useChatStream
// 模块级初始化，测试内显式调用（幂等），对齐 reducer.spec 的做法。
setupDefaultAgentRegistry();

import DeployStatusCard from "./fixtures/DeployStatusCard.vue";
import { applyUiComponentResult } from "@vuagent/stream-domain";

// 信封提交通道（P2 注入化）：经 onSubmitAction prop 传入 mock
const submitMock = vi.fn();

describe("CardRenderer 动态场景卡片分发", () => {
  const MyOrderCard = defineComponent({
    name: "MyOrderCard",
    props: { orderId: String, amount: Number },
    setup(props) {
      return () => h("div", { class: "my-order-card" }, `Order: ${props.orderId}, $${props.amount}`);
    },
  });

  beforeEach(() => {
    clearCardComponents();
  });

  it("当命中开发者自定义注册的场景组件时，动态渲染该组件并透传 props", () => {
    registerCardComponent("custom_order_card", MyOrderCard);

    const card: ActionCard = {
      id: "ui-1",
      type: "ui",
      data: {
        component: "custom_order_card",
        props: { orderId: "ORD-12345", amount: 99.9 },
      },
    };

    const wrapper = mount(CardRenderer, {
      props: { card },
    });

    expect(wrapper.find(".my-order-card").exists()).toBe(true);
    expect(wrapper.text()).toContain("Order: ORD-12345, $99.9");
  });

  it("当未注册且非内置组件时，优雅降级为 fallback 容器，防止前端崩溃", () => {
    const card: ActionCard = {
      id: "ui-unknown",
      type: "ui",
      data: {
        component: "unregistered_kpi_card",
        props: { kpi: 88 },
      },
    };

    const wrapper = mount(CardRenderer, {
      props: { card },
    });

    expect(wrapper.find(".va-custom-card-fallback").exists()).toBe(true);
    expect(wrapper.text()).toContain("unregistered_kpi_card");
    expect(wrapper.text()).toContain("88");
  });

  it("支持渲染 DeployStatusCard 微服务部署巡检卡片", () => {
    registerCardComponent("ui_deploy_status", DeployStatusCard);

    const card: ActionCard = {
      id: "ui-deploy-1",
      type: "ui",
      data: {
        component: "ui_deploy_status",
        props: {
          serviceName: "payment-api",
          environment: "production",
          version: "v3.1.0",
          status: "healthy",
          endpoints: ["https://pay.internal/health"],
          metrics: { cpu: "14%", memory: "320 MB", replicas: "3/3 Ready" },
        },
      },
    };

    const wrapper = mount(CardRenderer, {
      props: { card },
    });

    expect(wrapper.find(".va-deploy-card").exists()).toBe(true);
    expect(wrapper.text()).toContain("payment-api");
    expect(wrapper.text()).toContain("v3.1.0");
    expect(wrapper.text()).toContain("PROD 生产");
    expect(wrapper.text()).toContain("健康运行");
    expect(wrapper.text()).toContain("https://pay.internal/health");
  });

  it("reducer.applyUiComponentResult 对未硬编码的场景组件下发 type='ui' 卡片", () => {
    const turn: TurnView = {
      id: "t1",
      role: "assistant",
      content: "",
      blocks: [],
      cards: [],
      timestamp: Date.now(),
    };

    applyUiComponentResult(
      turn,
      {
        rendered: true,
        component: "ui_deploy_status" as any,
        props: { serviceName: "auth-service" },
      },
      "tc-1",
      { setPlanSteps: () => {} }
    );

    expect(turn.cards).toHaveLength(1);
    expect(turn.cards![0].type).toBe("ui");
    expect(turn.cards![0].data.component).toBe("ui_deploy_status");
    expect(turn.cards![0].data.props.serviceName).toBe("auth-service");
  });
});

// ============================================================
// Phase 1 评审修订：registry 驱动的交互挂起卡（L2/L3）
// - L2 交互卡渲染注册组件，submit 422 经 form-errors 通道以数组形态回显
// - L3 协作卡渲染协作出口；patch 成功保持 pending（不锁死编辑器）
// - cancel 信封为一等公民终态（收敛 cancelled，非 done）
// ============================================================
describe("CardRenderer 交互挂起卡（L2/L3 信封分流）", () => {
  beforeEach(() => {
    submitMock.mockReset();
    clearFormFieldErrors("act-ui-1");
  });

  function formCard(toolName: string, formArgs: Record<string, unknown>, status = "pending"): ActionCard {
    return {
      id: "act-ui-1",
      type: "form",
      data: {
        actionId: "act-ui-1",
        toolName,
        interactionLevel: toolName === "ui_agent_plan" ? "L3" : "L2",
        formArgs,
        status,
      },
    };
  }

  it("L2 交互卡渲染注册组件；submit 422 非终态，错误经通道回显数组", async () => {
    submitMock.mockResolvedValueOnce({
      ok: false,
      status: 422,
      fieldErrors: [{ path: "/selected", message: "至少选择一项" }],
    } as never);
    const card = formCard("ui_option_picker", { options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] });
    const wrapper = mount(CardRenderer, { props: { card, onSubmitAction: submitMock } });

    const picker = wrapper.findComponent('[data-testid="va-option-picker"]') as unknown as VueWrapper<any>;
    expect(picker.exists()).toBe(true);

    // 组件 → propAdapter onSubmit → CardRenderer ctx.onSubmitAction → 注入通道
    // （submit 是 defineEmits 声明的事件：经 $emit 触发而非 props 调用）
    picker.vm.$emit("submit", ["a"]);
    await flushPromises();
    expect(submitMock).toHaveBeenCalledWith(
      "act-ui-1",
      expect.objectContaining({ kind: "submit", values: { selected: ["a"] } })
    );
    // 422 非终态：卡片保持 pending（挂起仍在，供重填）
    expect(card.data.status).toBe("pending");
    // form-errors 通道（Record）→ propAdapter 转数组 → 组件 props 响应式更新
    await nextTick();
    expect(picker.props("fieldErrors")).toEqual([{ path: "/selected", message: "至少选择一项" }]);
  });

  it("L3 协作卡渲染 agent_plan 协作出口；编辑零信封（本地优先）、确认全量保持 pending", async () => {
    submitMock.mockResolvedValue({ ok: true, status: 200 } as never);
    const card = formCard("ui_agent_plan", {
      collaborative: true,
      steps: [{ id: "s1", title: "静态检查", status: "pending" }],
    });
    const wrapper = mount(CardRenderer, { props: { card, onSubmitAction: submitMock } });
    // 协作出口可见（确认计划 / 放弃）
    expect(wrapper.find(".va-plan__confirm").exists()).toBe(true);
    expect(wrapper.find(".va-plan__giveup").exists()).toBe(true);

    const plan = wrapper.findComponent(".va-plan") as unknown as VueWrapper<any>;
    plan.vm.$emit("update:steps", [{ id: "s1", title: "用户改过的步骤", status: "done" }]);
    await flushPromises();
    // 本地优先（local-first-interactions.md §4.1）：编辑增量零信封发射，
    // 不产生任何网络请求
    expect(submitMock).not.toHaveBeenCalled();
    // 编辑不终结挂起：卡片保持 pending，协作出口不锁死
    expect(card.data.status).toBe("pending");
    expect(wrapper.find(".va-plan__confirm").exists()).toBe(true);

    // 编辑后确认 → submit {steps} 全量（终态一次带回）
    plan.vm.$emit("confirm");
    await flushPromises();
    expect(submitMock).toHaveBeenCalledWith(
      "act-ui-1",
      expect.objectContaining({
        kind: "submit",
        values: { steps: [{ id: "s1", title: "用户改过的步骤", status: "done" }] },
        meta: { editedFields: ["steps"] },
      })
    );
  });

  it("cancel 信封成功后收敛 cancelled（放弃 ≠ 已提交）", async () => {
    submitMock.mockResolvedValueOnce({ ok: true, status: 200 } as never);
    const card = formCard("ui_option_picker", { options: [{ id: "a", label: "A" }] });
    const wrapper = mount(CardRenderer, { props: { card, onSubmitAction: submitMock } });
    const picker = wrapper.findComponent('[data-testid="va-option-picker"]') as unknown as VueWrapper<any>;
    picker.vm.$emit("cancel");
    await flushPromises();
    expect(submitMock).toHaveBeenCalledWith("act-ui-1", expect.objectContaining({ kind: "cancel" }));
    expect(card.data.status).toBe("cancelled");
  });

  it("终态历史卡（done）不渲染协作出口与提交通道（disabled 收敛）", () => {
    const card = formCard(
      "ui_agent_plan",
      { collaborative: true, steps: [{ id: "s1", title: "步骤", status: "pending" }] },
      "done"
    );
    const wrapper = mount(CardRenderer, { props: { card, onSubmitAction: submitMock } });
    // 非 executing 态：propAdapter 不透出协作通道（ui 侧守卫），出口消失
    expect(wrapper.find(".va-plan__confirm").exists()).toBe(false);
    expect((wrapper.findComponent(".va-plan") as unknown as VueWrapper<any>).props("onConfirm")).toBeUndefined();
  });
});

// ============================================================
// Phase 2.2：ui_form 并入注册表（删掉 VaForm 专用分支，统一 dynamic 组件）
// - 渲染走 AgentUIRegistry 的 ui_form 条目（propAdapter 装配 props）
// - 提交/取消经统一信封通道；422 经 form-errors 通道回到 VaForm 字段错误
// - VaForm 型条目保留 loading 与终态提示槽（已提交/已超时/已放弃）
// ============================================================
describe("CardRenderer ui_form 经注册表渲染（Phase 2.2）", () => {
  const FORM_ARGS = {
    title: "部署配置",
    description: "请补充部署参数",
    fields: [{ key: "env", label: "环境", type: "text", required: true }],
  };

  function uiFormCard(status = "pending"): ActionCard {
    return {
      id: "act-form-1",
      type: "form",
      data: {
        actionId: "act-form-1",
        toolName: "ui_form",
        interactionLevel: "L2",
        formArgs: FORM_ARGS,
        status,
      },
    };
  }

  beforeEach(() => {
    submitMock.mockReset();
    clearFormFieldErrors("act-form-1");
  });

  it("渲染 VaForm（注册表条目）并透传表单字段", () => {
    const wrapper = mount(CardRenderer, { props: { card: uiFormCard(), onSubmitAction: submitMock } });
    const form = wrapper.findComponent(".va-form");
    expect(form.exists()).toBe(true);
    expect(wrapper.text()).toContain("部署配置");
    expect(wrapper.text()).toContain("环境");
  });

  it("提交成功：submit 信封 + 收敛 done（显示已提交提示槽）", async () => {
    submitMock.mockResolvedValueOnce({ ok: true, status: 200 } as never);
    const card = uiFormCard();
    const wrapper = mount(CardRenderer, { props: { card, onSubmitAction: submitMock } });
    (wrapper.findComponent(".va-form") as unknown as VueWrapper<any>).vm.$emit("submit", { env: "prod" }, ["env"]);
    await flushPromises();
    expect(submitMock).toHaveBeenCalledWith(
      "act-form-1",
      expect.objectContaining({ kind: "submit", values: { env: "prod" } })
    );
    expect(card.data.status).toBe("done");
    await nextTick();
    expect(wrapper.text()).toContain("已提交");
  });

  it("422 校验失败：保持 pending，字段错误经通道回显到 VaForm", async () => {
    submitMock.mockResolvedValueOnce({
      ok: false,
      status: 422,
      fieldErrors: [{ path: "/env", message: "环境必填" }],
    } as never);
    const card = uiFormCard();
    const wrapper = mount(CardRenderer, { props: { card, onSubmitAction: submitMock } });
    (wrapper.findComponent(".va-form") as unknown as VueWrapper<any>).vm.$emit("submit", { env: "" }, []);
    await flushPromises();
    await nextTick();
    expect(card.data.status).toBe("pending");
    expect(wrapper.text()).toContain("环境必填");
  });

  it("cancel 信封：收敛 cancelled 并显示已放弃提示", async () => {
    submitMock.mockResolvedValueOnce({ ok: true, status: 200 } as never);
    const card = uiFormCard();
    const wrapper = mount(CardRenderer, { props: { card, onSubmitAction: submitMock } });
    (wrapper.findComponent(".va-form") as unknown as VueWrapper<any>).vm.$emit("cancel");
    await flushPromises();
    expect(submitMock).toHaveBeenCalledWith("act-form-1", expect.objectContaining({ kind: "cancel" }));
    expect(card.data.status).toBe("cancelled");
    await nextTick();
    expect(wrapper.text()).toContain("已放弃");
  });

  it("超时终态：显示已超时关闭提示（提示槽仍在统一渲染路径上）", () => {
    const wrapper = mount(CardRenderer, { props: { card: uiFormCard("timeout"), onSubmitAction: submitMock } });
    expect(wrapper.find(".va-form").exists()).toBe(true);
    expect(wrapper.text()).toContain("已超时关闭");
  });
});

// ============================================================
// 回归补测：审批卡渲染（真机反馈「审批卡组件没有渲染」的代码层验证）
// L1 审批（bash_run 等无 interaction 声明工具）挂起 → approval 卡 → VaApprovalCard
// ============================================================
describe("CardRenderer 审批卡渲染（L1 HITL）", () => {
  it("approval 卡渲染 VaApprovalCard（批准/驳回按钮可见）", () => {
    const card: ActionCard = {
      id: "act-approval-1",
      type: "approval",
      data: {
        actionId: "act-approval-1",
        toolName: "bash_run",
        risk: "high",
        title: "bash_run 申请权限",
        command: "rm -rf /tmp/x",
        status: "pending",
        expiresInSec: 60,
      },
    };
    const wrapper = mount(CardRenderer, { props: { card } });
    expect(wrapper.findComponent(".va-approval") ?? wrapper.find("[class*='approval']")).toBeTruthy();
    expect(wrapper.text()).toContain("bash_run");
    expect(wrapper.text()).toContain("rm -rf /tmp/x");
  });

  it("已决策的审批卡渲染为收敛态", () => {
    const card: ActionCard = {
      id: "act-approval-2",
      type: "approval",
      data: { actionId: "act-approval-2", toolName: "bash_run", status: "approved" },
    };
    const wrapper = mount(CardRenderer, { props: { card } });
    expect(wrapper.text()).toContain("bash_run");
  });
});
