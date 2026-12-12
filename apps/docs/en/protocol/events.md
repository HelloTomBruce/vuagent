# The 18 Streaming Events

> `HarnessStreamEvent` is the core data payload exchanged between the frontend and the backend. It is a discriminated union of 18 events keyed by the `type` field, covering the full lifecycle of an agent task — from kickoff, streaming generation and card rendering, to human-in-the-loop collaboration and final convergence.

---

## Event Overview

| Group | Event (`type`) | Business semantics |
| :--- | :--- | :--- |
| **Turn control** | `turn_start` | A turn begins; the frontend enters its loading state. Turns resumed from a checkpoint carry the `resumed` attribution fields |
| | `turn_end` | The turn completed successfully; carries the total step count and total duration |
| | `aborted` | The task was explicitly aborted (user cancel / timeout / preemption / budget exhausted) |
| | `error` | An unrecoverable execution error occurred |
| | `suspended` | A high-risk tool was triggered; the coroutine suspends and waits for user approval (HITL) |
| | `resumed` | The user made a decision; the suspension is lifted and execution resumes |
| **Text deltas** | `thought_delta` | The model's reasoning chain (Reasoning / Thinking), streamed token by token |
| | `text_delta` | The assistant's main reply, streamed token by token |
| **Four-phase tool call** | `tool_call_start` | The model initiates a tool call; the frontend declares a card placeholder |
| | `tool_call_args_delta` | Fault-tolerant partial JSON arguments; the frontend progressively parses partial Props |
| | `tool_call_executing` | Arguments are complete; the tool enters the executing state |
| | `tool_call_result` | The tool call wraps up (success or failure); the payload enters the context |
| **UI cards** | `ui_agent_plan` | A structured execution plan (multiple steps with statuses) |
| | `ui_code_diff` | A code change diff card (old code vs. new code) |
| | `ui_terminal_log` | A terminal output card (colorized stdout / stderr) |
| | `ui_metric_chart` | A time-series metric trend chart card |
| **Observability** | `usage` | Token consumption breakdown (system prompt / history / tools) and accounting |
| | `traj` | Execution trajectory ledger timeline (three-lane ledger) |

---

## 1. Turn Lifecycle Events

### `turn_start` (turn start)
Broadcast by the server before the model starts any reasoning; the frontend resets its state machine and shows the first-token loading animation:
```json
{
  "type": "turn_start",
  "turnId": "turn_98721389",
  "startedAt": 1700000000000,
  "seq": 1
}
```

**Resume attribution (promoted in v0.14)**: mid-turn resume turns (explicitly initiated by the host with
`resumeFromCheckpointId`) carry two additional optional fields:

```json
{
  "type": "turn_start",
  "turnId": "turn_98721390",
  "startedAt": 1700000000000,
  "seq": 2,
  "resumed": true,
  "resumedCheckpointId": "cp-turn_98721389-3"
}
```

- `resumed: boolean` — whether this turn was resumed from a checkpoint; absent on regular turns (default-path behavior is unchanged);
- `resumedCheckpointId: string` — the snapshot id of the resume origin, same source as the ops ledger `TURN_RESUMED`.

Frontend consumption: the `resumedFromCheckpointId` reactive value of `useAgentChat` (non-empty on resumed turns); hosts render a "resumed from checkpoint" badge from it. Honest semantics: resume is always an opt-in overlay — a crash only produces honest `error/process_restart` markers by default, and a resume must be explicitly initiated by the host.

### `turn_end` (turn end)
Sent when the ReAct loop converges and the model issues no further tool calls, marking the definitive end of this interaction:
```json
{
  "type": "turn_end",
  "stepCount": 3,
  "durationMs": 4210,
  "seq": 25
}
```

### `suspended` and `resumed` (HITL approval suspend & resume)
Sent when a high-risk tool (e.g. writing files, running bash, issuing a refund) requires human approval:
```json
// 1. Coroutine suspends
{
  "type": "suspended",
  "actionId": "act_876123",
  "toolName": "order_refund",
  "args": { "orderId": "ORD-123", "amount": 100 },
  "timeoutMs": 60000,
  "riskLevel": "high",        // optional: low | medium | high, drives the card's coloring
  "enforcement": "seatbelt",  // optional: isolation level of this call — direct | seatbelt | windows-account
  "floor": "hard-floor",      // optional: hard-floor hit — no permission mode can wave it through
  "seq": 14
}

// 2. Resumed after user decision
{
  "type": "resumed",
  "actionId": "act_876123",
  "payload": { "approved": true },
  "seq": 15
}
```

**Audit fields (M5, all optional; older servers omit them and the frontend reads them as `direct` / no hit)**:

* `riskLevel`: risk level, used for the card's coloring;
* `enforcement`: the isolation level this call actually ran under — `direct` = no OS sandbox (default), `seatbelt` = macOS system sandbox, `windows-account` = reserved;
* `floor`: present means a **hard-floor hit** — a dangerous command or sensitive path that **no permission mode (including `auto`) can approve**; the frontend also hides the "always allow this session" entry for such cards.

### `aborted` (task aborted)
Replaces the older approach of signaling interruption through fake text output, with a clear machine-readable reason:
```json
{
  "type": "aborted",
  "turnId": "turn_98721389",
  "reason": "user", // "user" | "timeout" | "preempt" | "process_restart" | "token_budget"
  "seq": 16
}
```

---

## 2. Streaming Text & Reasoning Chains

### `thought_delta` (reasoning, token by token)
For models with explicit reasoning chains (Thinking / Reasoning), such as DeepSeek-R1 and Claude 3.7 Sonnet:
```json
{
  "type": "thought_delta",
  "delta": "我们需要先检查订单是否存在...",
  "messageId": "msg_001",
  "seq": 2
}
```

### `text_delta` (reply text, token by token)
Regular assistant reply content:
```json
{
  "type": "text_delta",
  "messageId": "msg_001",
  "delta": "正在为您查询订单信息...",
  "seq": 3
}
```

---

## 3. The Four-Phase Tool Call Chain

To prevent the frontend from sitting in a long, dead-looking wait while a tool executes, the protocol refines a tool call into four phases:

```text
tool_call_start ──▶ tool_call_args_delta ──▶ tool_call_executing ──▶ tool_call_result
   (placeholder)         (progressive args)      (executing/waiting)      (final update)
```

1. **`tool_call_start`**: declares the unique identifier and name of the tool call;
2. **`tool_call_args_delta`**: the server repairs the fragmentary JSON streamed from the model into a safe, valid partial object and sends it down, so the frontend can progressively fill in the card form;
3. **`tool_call_executing`**: the arguments are fully closed and the tool officially enters the executing state;
4. **`tool_call_result`**: execution finished; the result or error information is delivered (the trailer also carries the audit fields `enforcement` / `floor`, so each call can be labeled with its isolation strength and the reason it was force-suspended):
```json
{
  "type": "tool_call_result",
  "toolCallId": "call_98127391",
  "toolName": "query_database",
  "status": "done",
  "data": { "rowCount": 15 },
  "enforcement": "direct",  // optional: direct | seatbelt | windows-account
  "floor": "hard-floor",    // optional: only when this call was force-suspended by the hard floor
  "seq": 10
}
```

---

## 4. Proactive Rendering of Structured UI Cards

The model can do more than call tools — it can proactively trigger structured rendering:

* **`ui_agent_plan`**: delivers an execution step list (pending / in progress / done);
* **`ui_code_diff`**: a code diff card; the frontend renders the red/green comparison automatically;
* **`ui_terminal_log`**: a terminal output card with standard console color highlighting built in;
* **`ui_metric_chart`**: a time-series line chart card.

---

## 5. Observability & Governance Events

### `usage` (token usage breakdown)
Reflects the token consumption of the current step, plus the watermark estimates for the three segments: system prompt, conversation history, and tools:
```json
{
  "type": "usage",
  "promptTokens": 1820,
  "completionTokens": 320,
  "totalTokens": 2140,
  "contextWindow": 128000,
  "parts": [
    { "id": "sys", "label": "系统提示", "tokens": 620, "kind": "system" },
    { "id": "hist", "label": "上下文历史", "tokens": 980, "kind": "history" },
    { "id": "tool", "label": "工具定义", "tokens": 220, "kind": "tools" }
  ],
  "reasoningTokens": 150,
  "cachedTokens": 500,
  "seq": 24
}
```

---

## Summary

With these 18 clearly defined events, your backend — whether the official `@vuagent/server` or a self-built service — can establish an unambiguous conversational protocol with the frontend.
Continue with:
👉 [Integrating a custom backend (Python / Go / Java)](/en/protocol/custom-backend)
