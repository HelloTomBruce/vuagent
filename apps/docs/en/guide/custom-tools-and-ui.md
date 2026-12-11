# Wiring in project-specific tools and custom UI

> What an AI Agent product is missing is not another chat box, but the ability to actually **call business tools** and **render dedicated business UI** in the interface.

This guide walks through a real business scenario in an existing Vue project:

1. Writing a dedicated business Vue card component;
2. Declaring its **interaction** capability and registering it with the runtime dispatcher;
3. Declaring the matching business tool on the server (`HarnessTool` + `interaction`);
4. Letting the user act on the card, sending a **contracted envelope** back to the server, and resuming the suspended coroutine to drive the business loop to completion.

> This page covers the minimal loop of "making a business card able to send back". One level deeper — return-value Schema (L2 form collection), timeout semantics, `ask`-driven next turns — see [Custom interactive components (interaction contract)](/en/guide/custom-interactive-components); the full table of callback endpoints and response codes is in [HITL actions & approval callbacks](/en/protocol/actions).

---

## Business scenario: smart after-sales refund

Suppose you're building an e-commerce after-sales console. An operator types into the Agent chat:

> *"A customer requested a ¥199 refund for order ORD-98231. Please verify and process it."*

After analyzing, the model triggers the business-specific tool `ui_order_refund`. The UI must not be a cold line of JSON — it should pop a **custom Refund Review Card** right in the chat stream (showing order details, amount, refund reason, plus **Confirm refund** and **Reject request** buttons). Once the user clicks, the Agent continues with the rest of the workflow.

---

## Flow overview

```text
 1. The model decides to call tool ui_order_refund (with args: orderId, amount, reason)
                          │
                          ▼ (SSE: tool_call_start / args_delta)
 2. The frontend VaAgentRenderer catches the event and finds the registered
    OrderRefundCard.vue in its lookup table
                          │
                          ▼
 3. The refund review card renders in place; the user clicks [Confirm refund]
                          │
                          ▼ (the callback bound by propAdapter builds a
                            UIActionEnvelope and posts it via
                            useAgentChat.submitAction)
 4. POST /api/action/:toolCallId resumes the suspended coroutine on the server
                          │
                          ▼
 5. The server calls the real refund API, the ReAct loop continues, and the
    Agent replies: "The refund has been completed."
```

---

## Step 1: Write the business-specific Vue card component

Create a standard Vue 3 component, e.g. `src/components/agent/OrderRefundCard.vue`.

The card **does not send anything back via custom emits** — the runtime passes `status` and a submit callback in as props (without a `propAdapter`, it passes through `toolCallId / componentName / status / args / result / error / readonly / onSubmitAction / ask` by default). The card only needs to:

- Read the model-inferred business parameters from `args`;
- Render by `status` (`"streaming" | "executing" | "done" | "error"`; gray out the action area when `readonly` is true);
- Call the submit callback from props on user action, sending an **envelope** instead of a bare object.

```vue
<!-- src/components/agent/OrderRefundCard.vue -->
<script setup lang="ts">
import { computed } from "vue";
import type { AgentComponentStatus } from "@vuagent/ui";

export interface OrderRefundProps {
  orderId?: string;
  amount?: number;
  reason?: string;
  /** Runtime status: submissions outside the executing state are intercepted
      by the render-layer guard (the callback is a no-op stub) */
  status?: AgentComponentStatus;
  readonly?: boolean;
  /** Interaction channel (bound by propAdapter, see step 2) */
  onSubmit?: (payload: { approved: boolean; note?: string }) => void;
}

const props = withDefaults(defineProps<OrderRefundProps>(), {
  orderId: "Unknown order",
  amount: 0,
  reason: "No reason given",
  status: "done",
  readonly: false,
});

const formattedAmount = computed(() => `¥${props.amount.toFixed(2)}`);

function handleDecision(approved: boolean) {
  props.onSubmit?.({
    approved,
    note: approved ? "Approved by operator" : "Amount or reason mismatch — rejected",
  });
}
</script>

<template>
  <div class="order-refund-card" :class="status">
    <div class="card-badge">After-sales business card</div>

    <div class="card-header">
      <h4>Refund approval</h4>
      <span class="order-no">{{ orderId }}</span>
    </div>

    <div class="card-body">
      <div class="data-row">
        <span class="label">Refund amount:</span>
        <span class="value price">{{ formattedAmount }}</span>
      </div>
      <div class="data-row">
        <span class="label">Refund reason:</span>
        <span class="value">{{ reason }}</span>
      </div>
    </div>

    <!-- Action area: grayed out when already handled (terminal state) or
         read-only; the runtime collapses done/error to terminal states, so
         the buttons are no longer rendered -->
    <div v-if="!readonly && status === 'executing'" class="card-actions">
      <button class="btn btn-reject" @click="handleDecision(false)">Reject</button>
      <button class="btn btn-approve" @click="handleDecision(true)">Confirm refund</button>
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

## Step 2: Declare `interaction` and register with the global runtime dispatcher

Two key points:

1. **The `interaction` declaration decides whether a send-back channel exists.** Components registered via `registerAgentComponent` default to **L0 display-only** — they render fine, but `onSubmitAction` is a render-layer interception stub: no matter how many buttons the user clicks, the model hears nothing. Only after declaring `level: "L1"` (decision-type) does the `executing` state get a working channel; an invalid declaration is rejected at **registration time** by `assertValidInteraction`.
2. **The payload sent back is a `UIActionEnvelope` discriminated union** (`kind: "submit" | "cancel" | "patch"`), not bare JSON. What the model receives is a semantically self-describing result envelope.

While the model streams arguments, the input may be incomplete or temporarily null. Vuagent provides a **`propAdapter` defense mechanism** (whose second parameter `ctx` carries `toolCallId / status / result / onSubmitAction / ask`) that safely filters whatever dirty data the model emits before it reaches your component.

Register in your project entry (e.g. `main.ts` or a dedicated `agent-setup.ts`):

```ts
// src/agent-setup.ts
import { registerAgentComponent } from "@vuagent/ui";
import OrderRefundCard from "./components/agent/OrderRefundCard.vue";

export function setupCustomAgentTools() {
  // The registered name must match the `component` name returned by the server tool
  registerAgentComponent("ui_order_refund", {
    component: OrderRefundCard,
    // Whether to render progressively as the model streams args
    // (default false: show a skeleton during streaming)
    progressive: true,

    // Interaction declaration: L1 decision-type (approve / reject);
    // timeout defaults to deny (treated as a rejection)
    interaction: { level: "L1", timeoutMeaning: "deny" },

    // Arg adapter and type guard: prevents crashes from reading raw args,
    // and binds the card's action callbacks to ctx.onSubmitAction (produces envelopes)
    propAdapter: (rawArgs, ctx) => {
      const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
      const submit = (approved: boolean, note: string) => {
        if (ctx.status !== "executing" || !ctx.onSubmitAction) return; // belt-and-braces self-check
        void ctx.onSubmitAction({
          kind: "submit",
          values: { approved, note },
          meta: { editedFields: [] }, // Fields the user edited by hand (L1 decisions have no prefill, so always empty)
        });
      };
      return {
        orderId: typeof args.orderId === "string" ? args.orderId : undefined,
        amount: typeof args.amount === "number" ? args.amount : 0,
        reason: typeof args.reason === "string" ? args.reason : undefined,
        status: ctx.status,
        result: ctx.result, // Terminal rendering (approved / rejected / error) is derived by the card from result
        onSubmit: (payload: { approved: boolean; note?: string }) =>
          submit(payload.approved, payload.note ?? "manual"),
      };
    },
  });
}
```

Call it in `main.ts`:

```ts
// main.ts
import { createApp } from "vue";
import App from "./App.vue";
import { setupCustomAgentTools } from "./agent-setup";

setupCustomAgentTools(); // Register business-specific components

createApp(App).mount("#app");
```

> The render layer already ships a guard: in `streaming` (partial args) / `done` / `error` states, `ctx.onSubmitAction` is a no-op interception stub — the component should still self-check `ctx.status` (as above), but never null-check it (the stub is always a function).

---

## Step 3: Declare the matching business tool on the server

With the official `@vuagent/server`, declare the tool as a `HarnessTool`: `parameters` describes model input with a TypeBox Schema; `interaction` is an **isomorphic declaration** matching the ui side (once declared, suspend/resume payloads are parsed by the envelope contract, and tool results use a two-layer content of "semantic summary + JSON appendix"); `execute` returns a "render card" result whose component name matches the name registered in step 2:

::: code-group

```ts [Official @vuagent/server / TypeScript]
import { Type } from "@sinclair/typebox";
import type { HarnessTool } from "@vuagent/server";

export const OrderRefundTool: HarnessTool = {
  name: "ui_order_refund",
  description: "Issues an after-sales refund approval card for human review and confirmation",
  parameters: Type.Object({
    orderId: Type.String({ description: "Order number to process, e.g. ORD-98231" }),
    amount: Type.Number({ description: "Refund amount (CNY)" }),
    reason: Type.String({ description: "Refund reason" }),
  }),
  riskLevel: "low",
  requiresApproval: false, // Suspension is driven by interaction.level, decoupled from the HITL approval gate
  interaction: { level: "L1", timeoutMeaning: "deny" },
  execute: async (ctx) => ({
    rendered: true,
    component: "ui_order_refund", // Matches the frontend registerAgentComponent name
    props: ctx.args,
  }),
};

// Assembly: createHarnessServer({ customTools: [OrderRefundTool, /* … */] })
```

```json [Custom backend / OpenAI Function Calling JSON Schema]
{
  "name": "ui_order_refund",
  "description": "Issues an after-sales refund approval card for human review and confirmation",
  "parameters": {
    "type": "object",
    "properties": {
      "orderId": { "type": "string", "description": "Order number" },
      "amount": { "type": "number", "description": "Refund amount" },
      "reason": { "type": "string", "description": "Refund reason" }
    },
    "required": ["orderId", "amount", "reason"]
  }
}
```

:::

A custom backend only needs to follow the same protocol: deliver the card name and arguments via `tool_call_start / args_delta`, then broadcast the `suspended` event and wait to be resumed by `/api/action/:id`.

---

## Step 4: The interaction loop and action callbacks

When the user clicks **Confirm refund** in `OrderRefundCard.vue`, the callback bound by `propAdapter` builds the envelope `{ kind: "submit", values: { approved: true, note: "Approved by operator" } }`.

### What happens under the hood?

1. The envelope enters `useAgentChat.submitAction` via `ctx.onSubmitAction`;
2. If the component declared a `resultSchema`, a **local pre-validation** runs first (on failure no request is sent and a `UIActionLocalValidationError` is thrown); L1 decision cards without a schema pass straight through;
3. A request is sent to the server:
   ```http
   POST /api/action/call_98a7sdf876sdf
   Content-Type: application/json

   {
     "kind": "submit",
     "values": { "approved": true, "note": "Approved by operator" },
     "meta": { "editedFields": [] }
   }
   ```
4. The coroutine suspended on the server is resumed on the spot and continues with the decision parameters;
5. The event stream delivers `result` and the terminal state: the card collapses via `ctx.status / ctx.result` into a handled state (`readonly`), preventing duplicate clicks.

> Replay and idempotency are enforced by the server: same actionId + same body replays idempotently (`200 delivered:false`); same actionId + different body is rejected with `422`. Full table: [HITL actions & approval callbacks](/en/protocol/actions).

---

## Summary

With these four steps, your existing Vue project now has:

- **AI understands intent** ➔ **invokes a business-specific Tool** ➔ **frontend renders a custom business Vue card** ➔ **user acts on the card and sends back an envelope** ➔ **backend completes the real business execution**.

That is the core value of Vuagent as a **business-grade Agent Ops runtime**. To go further:

- **Form collection / collaborative editing / `ask`-driven next turns**: [Custom interactive components (interaction contract)](/en/guide/custom-interactive-components)
- **L0–L3 levels and the three interaction paths**: [Interactive components (L0–L3)](/en/guide/interactive-components)
- **Full table of callback endpoints and response codes**: [HITL actions & approval callbacks](/en/protocol/actions)
