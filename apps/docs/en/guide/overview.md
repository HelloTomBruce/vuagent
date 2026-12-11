# Positioning and architecture philosophy

> Vuagent is an embeddable agent runtime and ops toolkit for production-grade business systems in the Vue 3 ecosystem.

<script setup>
// Component counts stay in sync with the component reference pages (meta/components.mjs is the single source of truth), so hand-written numbers never drift
import { categories, components } from "../../../../meta/components.mjs";
</script>

Conventional AI chat components are usually limited to "a text input plus streaming Markdown messages". They cannot meet the demands of real business scenarios: **executing complex tasks, approving high-risk operations, observable state, and deep integration with business logic**.

Vuagent breaks through this limitation, built around three core positions:

1. **Deep business fit**: a drop-in Agent UI for existing Vue 3 systems, with support for injecting **project-specific business tools and custom UI cards**, so business logic stays end-to-end;
2. **Protocol-first, client–server decoupled**: the frontend streaming state machine depends only on the standard contract — **any backend that speaks the protocol can drive it**, whether in-house or open source;
3. **Industrial-grade out of the box**: ships with a mature, stable, highly reliable, and maintainable **official harness server**, solving production pain points such as network disconnects, state recovery, approval suspension, and unbounded context growth.

---

## Core positioning in depth

### 1. Seamless embedding and business extension for existing Vue projects

Many teams already run mature Vue 3 admin systems, SaaS platforms, or business portals. One of Vuagent's core missions is to upgrade these existing projects into AI Agent systems with autonomous execution capability — smoothly, within days:

* **Ready-made frontend interactions**: `VaAgentChat` (chat scaffold), `VaAppShell` (app shell), and the core logic composable `useAgentChat` bring up multi-session chat, streaming replies, and interaction panels with zero configuration.
* **Two distribution channels**: install the full package with `npm i @vuagent/ui`, or copy single-file sources shadcn-vue style. The only peer dependency is `vue ^3.5` — no extra heavyweight dependencies.
* **Business-specific tools**: host applications define tool schemas for their own domain (for example, `refund_order` for refund approval or `create_k8s_cluster` for cluster provisioning).
* **Dynamic business UI cards**: through the dynamic render dispatcher (`VaAgentRenderer`), developers register business Vue components with the runtime. When the model triggers a specific tool or state, the frontend renders the matching business card in place — users can act on the card, fill in forms, and send results back to the agent.

---

### 2. Protocol-first, client–server decoupled: connect any harness server

Vuagent is committed to the architectural philosophy of "decoupling UI from execution". The frontend is not a shell bound to any single cloud service or proprietary backend:

* **A single-source-of-truth contract (`@vuagent/protocol`)**:
  * The full pipeline is defined with TypeBox contracts, including a complete set of **18 discriminated-union SSE event streams** (covering turn lifecycle, thought chains, text deltas, the four-phase tool-call lifecycle, UI card rendering, token budget, and observability traces).
  * It includes the standard **HITL (human-in-the-loop) action callback contract** (`/api/action/:id`).
* **Seamless adaptation to any language or custom backend**:
  * Whether your agent harness is built with Python (custom stacks on LangChain, LangGraph, AutoGen, CrewAI), Go, Java, or anything else — **as long as its SSE output conforms to `@vuagent/protocol`, it can drive the `@vuagent/ui` frontend directly**, with no rewrite of frontend state machines or card renderers.

---

### 3. A mature, stable, maintainable official harness server

For teams that would rather skip the cost of building the underlying harness, the project ships `@vuagent/server` out of the box. It is a rigorously engineered, production-grade execution engine:

* **Execution fully decoupled from HTTP connections**:
  * Agent tasks keep running independently inside the server-side execution hub (`SessionExecutionHub`).
  * If users navigate away, close the browser, or lose mobile connectivity, **background tasks are not interrupted**; on reconnect, events are replayed incrementally from the built-in event buffer (deduplicated by `seq`).
* **Honest state recovery and crash self-healing**:
  * Critical turns and snapshots are persisted transactionally (SQLite / Redis supported).
  * Even after an unexpected service restart, pending tasks and in-flight approvals recover honestly — no state black box.
* **True coroutine-level HITL approval suspension**:
  * When the model triggers a high-risk tool, the execution coroutine suspends automatically (Promise semantics) and broadcasts an approval event; the user's decision resumes it via an HTTP callback, with an automatic timeout cutoff — no inefficient frontend/backend polling.
* **Strict token budget and context governance**:
  * Real token accounting with a sliding-window mechanism, combined with automatic summarization and folding of conversation history, prevents the performance collapse and runaway costs caused by unbounded context growth.
* **1:N vendor decoupling with capability adaptation**:
  * OpenAI-compatible and native Anthropic drivers, with unified credential abstraction and tiered model management;
  * Advanced capabilities (reasoning effort tiers, multimodal attachments, tiered cache-discount pricing) are enabled conservatively.

---

## Overall architecture and data flow

```text
            @vuagent/protocol — single source of truth (TypeBox)
              /                                             \
 Tool schemas + 18-event stream spec      Component lifecycle model & render API
               │                                             │
               ▼                                             ▼
    Harness Server (backend side)                Frontend application layer
┌──────────────────────────────┐              ┌──────────────────────────────┐
│ Official @vuagent/server or  │              │ Host Vue 3 project           │
│ any protocol-compliant       │              │                              │
│ custom backend               │              │ Full runtime (@vuagent/ui)   │
│ (Python/Go/Java)             │              │ Business-specific UI cards   │
│                              │              │ useAgentChat stream machine  │
│ ReAct loop · HITL suspension │              │ VaAgentRenderer dispatcher   │
│ Tool sandbox · Crash recovery│              │                              │
└──────────────┬───────────────┘              └──────────────▲───────────────┘
               │                                             │
               │ 1. Downstream SSE event stream              │
               │    (18 event types)                         │
               ├─────────────────────────────────────────────┘
               │
               │ 2. Upstream POST /api/action/:id (user decisions & card interactions resume the turn)
               ▼
```

### Lifecycle of a typical interaction

1. **Task initiation**: the host frontend sends an execution request to the harness server through `useAgentChat()`;
2. **Progressive reasoning**: the server enters the ReAct loop and streams `thought_delta` (the reasoning process) and `text_delta` (body text) to the frontend;
3. **Tool calls and card rendering**: when the model invokes a business tool, the server sends `tool_call_start` with argument deltas. The frontend `VaAgentRenderer` matches a registered business card and renders a skeleton or progressive UI;
4. **Human approval interruption (HITL)**: for high-risk operations, the server suspends the coroutine and emits `suspended`; the frontend renders an approval card. The user clicks approve or reject, the action is posted back via `/api/action`, and the server coroutine wakes immediately and continues;
5. **Task completion**: when execution finishes, the server broadcasts `usage` (segmented token accounting) and `turn_end`, closing the loop end to end.

---

## Package responsibilities and selection guide

| Module | Package | Responsibility | Audience / scenario |
| :--- | :--- | :--- | :--- |
| **Contract layer** | [`@vuagent/protocol`](/en/protocol/overview) | Defines the TypeBox schemas, the 18 streaming event kinds, tool declarations, and lifecycle shared across the whole pipeline. | All developers, and teams building their own harness server. |
| **UI layer** | [`@vuagent/ui`](/en/guide/getting-started) | Provides {{ components.length }} Agent Ops components across {{ categories.length }} categories (Agent-Ops / Chat / Basics / Forms / Feedback / Charts / Screens / Blocks / Illustrations / Effects), the streaming state machine, the dynamic render dispatcher, and style tokens. | Engineers building Agent pages or embedding cards in Vue projects. |
| **Execution layer** | [`@vuagent/server`](/en/server/overview) | The official production-grade agent harness: ReAct loop, disconnect recovery, HITL suspension, context governance, and model driving. | Teams that need a plug-and-play, industrial-grade agent backend. |
