# Protocol Overview & Contract Design

> `@vuagent/protocol` is the single-source-of-truth contract layer at the heart of the Vuagent architecture. It fully decouples the frontend UI (`@vuagent/ui`) from the backend execution engine, so that any Harness Server conforming to the protocol can drive the frontend seamlessly.

---

## Why a Standalone Contract Layer?

In traditional agent frontend/backend integration, the most common systemic problem is **data drift**:

* The JSON field names produced by the model, the SSE event names emitted by the server, and the Props names consumed by frontend components are each maintained separately;
* When the server omits a field or misspells a property, the frontend usually just fails **silently — garbled rendering or a blank screen** — which is extremely costly to debug;
* Frontend and backend are tightly coupled: swapping a Node.js backend for Python or Go means rewriting nearly the entire UI.

Vuagent adopts the **TypeBox Schema** as the single source of truth across the whole chain:

```text
             TypeBox Schema (single source of truth)
            /                                      \
Static<typeof Schema> derivation          Value.Check()
      ▼                                         ▼
TypeScript static types                   Cross-process runtime validation
(compile-time only, zero drift)           (rejects invalid payloads at SSE / HTTP boundaries)
```

One contract, doing its job at three critical boundaries:

1. **Model function-calling constraints**: exported directly as the `parameters` definition for the LLM;
2. **Compile-time constraints on frontend Props**: TypeScript types are derived one-way — never hand-duplicated interfaces;
3. **SSE transport boundary validation**: guards data validity at the serialization boundary — lenient in, strict out — so dirty values never pollute the UI.

---

## Communication Channels & Protocol Standards

The frontend communicates with the Harness server over standard HTTP and **Server-Sent Events (SSE)**:

### 1. Negotiation & Versioning
* **Downstream response headers**: must include `Content-Type: text/event-stream`.
* **Protocol version header**: when opening the SSE response, the server is encouraged to send `x-vuagent-protocol-version: 1`, reserving a negotiation channel for future breaking changes.

### 2. SSE Event Frame Spec
Each event is delivered according to the standard SSE spec:
```text
data: {"type":"turn_start","turnId":"t_01","startedAt":1700000000000,"seq":1}

data: {"type":"text_delta","messageId":"msg_01","delta":"您好，","seq":2}

data: {"type":"turn_end","stepCount":1,"durationMs":680,"seq":3}
```
* The payload must be a valid JSON string;
* A double newline `\n\n` terminates each message;
* `seq`: optional broadcast sequence number (monotonically increasing from 1), used by the frontend to deduplicate and fill gaps after reconnecting.

### 3. Upstream Action Callbacks (Action)
When the user makes a decision on a frontend card (e.g. clicking approve, or submitting an interactive form), it is sent back via a standard HTTP POST:
```http
POST /api/action/:actionId HTTP/1.1
Content-Type: application/json

{
  "approved": true,
  "note": "同意执行该操作"
}
```

---

## Forward-Compatible Philosophy: Lenient In, Strict Out

By default, the Schemas in `@vuagent/protocol` **do not set `additionalProperties: false`**:

* **Forward compatibility**: when the server adds new fields in the future, older frontend validators safely ignore them instead of crashing;
* **Strict rejection**: if a known core field has the wrong type (e.g. `stepCount` sent as a string) or a required field is missing, the validator flags it immediately.

---

## Protocol Module Composition

The contract is split into the following subdomains, each with a clear responsibility:

| Module | Responsibility | Core types / Schemas |
| :--- | :--- | :--- |
| `stream` | Complete definitions and validators for the 18 SSE streaming events | `HarnessStreamEvent`, `HarnessStreamEventSchema` |
| `tools` | Parameter constraints for the 10 built-in UI tools (plan / diff / chart, etc.) | `VuagentToolName`, `UiAgentPlanArgs` |
| `system-tools` | Schemas for the 8 system tools (fs, bash, glob, grep, etc.) | `FsWriteSchema`, `BashSchema` |
| `lifecycle` | Four-state lifecycle model for frontend components | `ComponentLifecycleState`, `MessageBlock` |

Continue with:
👉 [All 18 streaming events](/en/protocol/events)
👉 [Integrating a custom backend (Python / Go / Java)](/en/protocol/custom-backend)
