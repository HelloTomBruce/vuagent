# Session Execution Hub & Reconnection

> This is the single most important architectural decision in `@vuagent/server`: **fully decoupling the agent execution lifecycle from the HTTP connection**.

---

## Why must an agent never be bound to an HTTP connection?

In many open-source or toy agent demos, the execution logic lives directly inside the SSE route handler:
```text
[Browser] ─── opens SSE ───▶ [Node.js route] ───▶ starts ReAct async loop
   │                              │                      │
   └── user switches tab / network drops ─ connection lost ─ loop abandoned or killed ❌
```

In real production this leads to a catastrophic experience:
* The user switches sessions, refreshes the page, or the phone screen locks for 3 seconds — an in-flight database query or code change task dies on the spot;
* After reconnecting, all previously generated reasoning and tool output is lost;
* There is no way for multiple tabs, or a phone and a PC, to observe the same long-running task at once.

---

## Core architecture of the execution hub

Vuagent introduces the **Session Execution Hub (`SessionExecutionHub`)**, splitting the two apart completely:

```text
               ┌──────────────────────────────────────────────────────────────┐
               │             SessionExecutionHub (background hub)             │
               │                                                              │
               │   AgentLoop (ReAct loop runs independently of client         │
               │   connections)                                               │
               │                      │                                       │
               │                      ▼ (write & broadcast)                   │
               │       Ring event replay buffer (deduped by seq number)       │
               │                      │                                       │
               └──────────┬───────────┼──────────────┬────────────────────────┘
                          │           │              │
               (subscriber A)  (subscriber B)  (subscriber C)
                          ▼           ▼              ▼
                    [PC browser]  [mobile web]  [admin console]
```

### 1. Detached Execution
After the user submits a question via `/api/chat`, the Hub spawns the agent coroutine in the server background. Even if the frontend closes the page immediately, **the server-side tool calls, file reads/writes, and model inference still run to completion, smoothly and in full**, and are safely persisted.

### 2. Ring Replay Buffer & Incremental Catch-up
The Hub maintains an in-memory ring buffer for every active session. Every emitted event carries a broadcast sequence number `seq`, monotonically increasing from 1:
* **Reconnect**: when the client network recovers, the client reconnects carrying the last received `lastSeq`;
* **Incremental delivery**: the Hub replays only the gap of events with `seq > lastSeq` — no duplicate typing, no missing cards;
* **Full snapshot**: if the client was offline so long that the gap exceeds the ring buffer, the latest complete view is restored from the persistent checkpoint.

### 3. Multi-client Broadcasting
The same session can be subscribed to over SSE by multiple clients at once (e.g. several browser tabs, mobile web, and the PC admin console). When any side triggers an action, the Hub broadcasts the event to all subscribers simultaneously, achieving millisecond-level multi-client state sync.

### 4. Concurrency Arbitration & Smooth Preemption
If the user forcefully issues a new instruction while the previous task in the same session is still running:
* **Default policy**: return `409 Conflict`, rejecting the conflict;
* **Preempt policy**: if the request allows preemption, the Hub sends an abort signal to the previous task — but **never kills the process by force**. Instead, the previous task drains its produced data gracefully and persists it safely, then the new task starts seamlessly, guaranteeing data consistency and database integrity.
