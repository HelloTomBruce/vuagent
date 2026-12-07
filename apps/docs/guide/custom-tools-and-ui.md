# 接入项目特有工具与自定义 UI

> AI Agent 产品缺的不是又一个聊天对话框，而是真正能**调用业务工具**并在界面上**呈现专属业务 UI** 的能力。

本指南将通过一个实际业务场景，演示如何在现有的 Vue 项目中：
1. 编写专属业务 Vue 卡片组件；
2. 将卡片**声明交互能力（interaction）**后注册到运行时分发器；
3. 在服务端声明同名业务工具（`HarnessTool` + `interaction`）；
4. 用户在卡片上操作，以**契约化信封**回传服务端，唤醒挂起协程闭环驱动业务。

> 本篇覆盖「让业务卡片能回传」的最小闭环。更深一层——回传值 Schema（L2 表单采集）、超时语义、`ask` 驱动下一轮等——见[自定义交互组件（interaction 契约）](/guide/custom-interactive-components)；回传端点与响应码全表见 [HITL 动作与审批回调](/protocol/actions)。

---

## 业务场景示例：智能售后退款

假设你在开发一个电商售后后台。运营人员在 Agent 聊天框中输入：
> *“客户申请将订单 ORD-98231 退款 199 元，请核实并处理。”*

大模型分析后，触发业务专属工具 `ui_order_refund`。此时界面不能只是一行冷冰冰的 JSON，而是要在聊天流中原地弹出**定制的《退款审核卡片》**（展示订单详情、金额、退款原因，并提供【确认退款】和【驳回申请】按钮）。用户点击后，Agent 继续执行后续业务。

---

## 流程全景图

```text
 1. 模型决策调用工具 ui_order_refund (带参数: orderId, amount, reason)
                          │
                          ▼ (下发 SSE: tool_call_start / args_delta)
 2. 前端 VaAgentRenderer 捕获事件，查表命中已注册的 OrderRefundCard.vue
                          │
                          ▼
 3. 原地渲染退款审核卡片，用户在卡片上点击【确认退款】
                          │
                          ▼ (propAdapter 绑定的回调构造 UIActionEnvelope 信封，
                            经 useAgentChat.submitAction 发起 HTTP 回传)
 4. POST /api/action/:toolCallId 唤醒服务端挂起的协程
                          │
                          ▼
 5. 服务端执行实际退款 API，ReAct 循环继续，Agent 回复：“已为您成功完成退款。”
```

---

## 第一步：编写业务特有的 Vue 卡片组件

新建一个标准的 Vue 3 组件，例如 `src/components/agent/OrderRefundCard.vue`。

卡片**不通过自定义 emit 回传**——运行时把 `status` 与提交回调作为 props 传入（未写 `propAdapter` 时默认透传 `toolCallId / componentName / status / args / result / error / readonly / onSubmitAction / ask`）。卡片只需：

- 从 `args` 读取模型推导出的业务参数；
- 按 `status` 渲染状态（`"streaming" | "executing" | "done" | "error"`；`readonly` 为真时置灰操作区）；
- 用户操作时调用 props 里的提交回调，回传**信封**而非裸对象。

```vue
<!-- src/components/agent/OrderRefundCard.vue -->
<script setup lang="ts">
import { computed } from "vue";
import type { AgentComponentStatus } from "@vuagent/ui";

export interface OrderRefundProps {
  orderId?: string;
  amount?: number;
  reason?: string;
  /** 运行时状态：非 executing 态提交会被渲染层守卫拦截（回调是 no-op 桩） */
  status?: AgentComponentStatus;
  readonly?: boolean;
  /** 交互回传通道（由 propAdapter 绑定，见第二步） */
  onSubmit?: (payload: { approved: boolean; note?: string }) => void;
}

const props = withDefaults(defineProps<OrderRefundProps>(), {
  orderId: "未知订单",
  amount: 0,
  reason: "未注明原因",
  status: "done",
  readonly: false,
});

const formattedAmount = computed(() => `¥${props.amount.toFixed(2)}`);

function handleDecision(approved: boolean) {
  props.onSubmit?.({
    approved,
    note: approved ? "运营人员审核通过" : "退款金额或理由不符，驳回",
  });
}
</script>

<template>
  <div class="order-refund-card" :class="status">
    <div class="card-badge">售后业务卡片</div>

    <div class="card-header">
      <h4>退款审批确认</h4>
      <span class="order-no">{{ orderId }}</span>
    </div>

    <div class="card-body">
      <div class="data-row">
        <span class="label">申请退款金额：</span>
        <span class="value price">{{ formattedAmount }}</span>
      </div>
      <div class="data-row">
        <span class="label">退款原因：</span>
        <span class="value">{{ reason }}</span>
      </div>
    </div>

    <!-- 操作区：已被操作过（终态）或只读模式则置灰；
         status 为 done/error 时运行时已收敛为终态，按钮不再渲染 -->
    <div v-if="!readonly && status === 'executing'" class="card-actions">
      <button class="btn btn-reject" @click="handleDecision(false)">驳回</button>
      <button class="btn btn-approve" @click="handleDecision(true)">确认退款</button>
    </div>
  </div>
</template>

<style scoped>
.order-refund-card {
  border: 1px solid var(--va-color-border, #e2e8f0);
  background: var(--va-color-surface, #ffffff);
  border-radius: 8px;
  padding: 16px;
  margin: 8px 0;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05);
}
.card-badge {
  font-size: 12px;
  color: #64748b;
  margin-bottom: 8px;
}
.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}
.card-header h4 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.price {
  color: #ef4444;
  font-weight: 600;
  font-size: 16px;
}
.card-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 14px;
}
.btn {
  padding: 6px 14px;
  border-radius: 6px;
  cursor: pointer;
  border: 1px solid transparent;
  font-size: 13px;
}
.btn-approve {
  background: #10b981;
  color: #fff;
}
.btn-reject {
  background: #f1f5f9;
  color: #475569;
}
</style>
```

---

## 第二步：声明 interaction 并注册到全局运行时分发器

两个要点：

1. **`interaction` 声明决定回传通道是否存在**。`registerAgentComponent` 注册的组件缺省是 **L0 纯展示**——渲染没问题，但 `onSubmitAction` 拿到的是渲染层拦截桩，用户点再多按钮模型也一无所知。声明 `level: "L1"`（决策型）后，`executing` 态才获得可用回传通道；声明错误会在**注册期**被 `assertValidInteraction` 拦下。
2. **回传播载荷是 `UIActionEnvelope` 判别联合**（`kind: "submit" | "cancel" | "patch"`），不是裸 JSON。模型收到的是语义自解释的结果信封。

在大模型生成流式参数时，入参可能不完整或存在临时空值。Vuagent 提供了 **`propAdapter` 防御机制**（第二参 `ctx` 携带 `toolCallId / status / result / onSubmitAction / ask`），确保大模型输出的任意脏数据在进入组件前被安全过滤收敛。

在项目初始化入口（如 `main.ts` 或专门的 `agent-setup.ts`）中进行注册：

```ts
// src/agent-setup.ts
import { registerAgentComponent } from "@vuagent/ui";
import OrderRefundCard from "./components/agent/OrderRefundCard.vue";

export function setupCustomAgentTools() {
  // 注册组件名（需与服务端工具返回的 component 名保持一致）
  registerAgentComponent("ui_order_refund", {
    component: OrderRefundCard,
    // 是否支持随大模型输出渐进流式渲染（默认 false，流式阶段展示骨架屏）
    progressive: true,

    // 交互能力声明：L1 决策型（批准 / 驳回），超时缺省语义 deny（视为拒绝）
    interaction: { level: "L1", timeoutMeaning: "deny" },

    // 入参适配与类型防御守卫：避免裸取 args 导致渲染崩溃；
    // 并把卡片的操作回调绑定到 ctx.onSubmitAction（产出信封）
    propAdapter: (rawArgs, ctx) => {
      const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
      const submit = (approved: boolean, note: string) => {
        if (ctx.status !== "executing" || !ctx.onSubmitAction) return; // 双保险自查
        void ctx.onSubmitAction({
          kind: "submit",
          values: { approved, note },
          meta: { editedFields: [] }, // 用户亲自修改过的字段（L1 决策无预填，恒为空）
        });
      };
      return {
        orderId: typeof args.orderId === "string" ? args.orderId : undefined,
        amount: typeof args.amount === "number" ? args.amount : 0,
        reason: typeof args.reason === "string" ? args.reason : undefined,
        status: ctx.status,
        result: ctx.result, // 终态呈现（已批准 / 已驳回 / 出错）由卡片按 result 收敛
        onSubmit: (payload: { approved: boolean; note?: string }) =>
          submit(payload.approved, payload.note ?? "manual"),
      };
    },
  });
}
```

在 `main.ts` 中调用：

```ts
// main.ts
import { createApp } from "vue";
import App from "./App.vue";
import { setupCustomAgentTools } from "./agent-setup";

setupCustomAgentTools(); // 注册业务专属组件

createApp(App).mount("#app");
```

> 渲染层已内置守卫：`streaming`（参数半截）/ `done` / `error` 态下 `ctx.onSubmitAction` 是 no-op 拦截桩——组件侧仍建议自查 `ctx.status`（如上例），但不判空（桩恒为函数）。

---

## 第三步：在服务端声明同名业务工具

使用官方 `@vuagent/server` 时，以 `HarnessTool` 声明工具：`parameters` 用 TypeBox Schema 描述模型入参，`interaction` 与 ui 侧**同构声明**（声明后挂起回传按信封契约解析，工具结果走「语义摘要 + JSON 附录」双层 content），`execute` 返回「渲染卡」结果——组件名与第二步注册名一致：

::: code-group

```ts [官方 @vuagent/server / TypeScript]
import { Type } from "@sinclair/typebox";
import type { HarnessTool } from "@vuagent/server";

export const OrderRefundTool: HarnessTool = {
  name: "ui_order_refund",
  description: "发起售后退款审批卡片，要求用户人工核对并确认",
  parameters: Type.Object({
    orderId: Type.String({ description: "待处理的订单号，如 ORD-98231" }),
    amount: Type.Number({ description: "退款金额（元）" }),
    reason: Type.String({ description: "退款原因说明" }),
  }),
  riskLevel: "low",
  requiresApproval: false, // 挂起由 interaction.level 驱动，与 HITL 审批守卫解耦
  interaction: { level: "L1", timeoutMeaning: "deny" },
  execute: async (ctx) => ({
    rendered: true,
    component: "ui_order_refund", // 与前端 registerAgentComponent 的名字一致
    props: ctx.args,
  }),
};

// 装配：createHarnessServer({ customTools: [OrderRefundTool, /* … */] })
```

```json [自定义后端 / OpenAI Function Calling JSON Schema]
{
  "name": "ui_order_refund",
  "description": "发起售后退款审批卡片，要求用户人工核对并确认",
  "parameters": {
    "type": "object",
    "properties": {
      "orderId": { "type": "string", "description": "订单号" },
      "amount": { "type": "number", "description": "退款金额" },
      "reason": { "type": "string", "description": "退款原因" }
    },
    "required": ["orderId", "amount", "reason"]
  }
}
```

:::

自研后端只需遵守同一条协议：工具调用以 `tool_call_start / args_delta` 下发卡片名与参数，随后广播 `suspended` 挂起事件，等待 `/api/action/:id` 回传唤醒。

---

## 第四步：交互闭环与动作回传（Action 回调）

当用户在 `OrderRefundCard.vue` 点击【确认退款】时，`propAdapter` 绑定的回调构造出 `{ kind: "submit", values: { approved: true, note: "运营人员审核通过" } }` 信封。

### 底层发生了什么？
1. 信封经 `ctx.onSubmitAction` 进入 `useAgentChat.submitAction`；
2. 组件声明了 `resultSchema` 时先做**本地预校验**（失败不发请求，抛 `UIActionLocalValidationError`）；L1 决策卡未声明则直接放行；
3. 向服务端发起请求：
   ```http
   POST /api/action/call_98a7sdf876sdf
   Content-Type: application/json

   {
     "kind": "submit",
     "values": { "approved": true, "note": "运营人员审核通过" },
     "meta": { "editedFields": [] }
   }
   ```
4. 服务端原本处于挂起等待状态的协程被当场唤醒，拿到决策参数继续往下走；
5. 事件流回传 `result` 与终态：卡片经 `ctx.status / ctx.result` 收敛为已处理态（`readonly`），防止用户重复点击。

> 重放与幂等由服务端把关：同 actionId 同体重放幂等直达（`200 delivered:false`），异体重放 `422` 拒绝。全表见 [HITL 动作与审批回调](/protocol/actions)。

---

## 总结

通过上述四步，你现有的 Vue 项目就具备了：
- **AI 理解意图** ➔ **调起业务专属 Tool** ➔ **前端渲染定制业务 Vue 卡片** ➔ **用户在卡片操作、以信封回传** ➔ **后端完成真实业务执行**。

这正是 Vuagent 作为**业务级 Agent Ops 运行时**的核心价值。想更进一步：

- **表单采集 / 协作编辑 / `ask` 驱动下一轮**：[自定义交互组件（interaction 契约）](/guide/custom-interactive-components)
- **L0–L3 分级与三条交互链路**：[可交互组件（L0–L3）](/guide/interactive-components)
- **回传端点与响应码全表**：[HITL 动作与审批回调](/protocol/actions)
