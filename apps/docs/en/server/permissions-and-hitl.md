# Permission Model & HITL Approval Suspension

> Security is the make-or-break point for enterprise-grade agents. `@vuagent/server` defends with three layers — "single-source declaration, intersection-based adjudication, true coroutine suspension" — keeping sensitive operations under complete control.

---

## Permission model: intersection resolution & the Fail-Closed principle

The system supports three security modes:
1. `auto`: fully automatic mode (only for purely read-only, non-destructive tools; rarely enabled globally);
2. `review`: human-in-the-loop approval mode (medium/high-risk tools require a manual click to authorize);
3. `read-only`: read-only guard mode (intercepts all write tools and command-line tools).

### 1. Strict intersection evaluation
The effective mode for each request is the **intersection of request-level config ∩ session-level config**, and the **stricter side always wins**:
```text
           request: auto   ∩   session: review    ──▶ effective: review
           request: review ∩   session: read-only ──▶ effective: read-only
```
If a request declares no permission, the server defaults to `review`; if an unrecognized mode string is passed, the system forcibly downgrades to `review` — **the security semantics are absolutely Fail-Closed, never default-allow**.

### 2. Deny-Wins approval override
When configuring tool approval policies, the **Deny-Wins** rule applies:
* A config file may add manual approval for low-risk tools;
* But a config file **must never** privately exempt system tools already marked high-risk by the engine (such as `bash`, `fs_write`). Security settings can only be raised, never lowered.

### 3. Single-source prompt declaration
The rules told to the model and the rules enforced by the server-side tool guard come from **the same pure-function computation**.
This fundamentally eliminates model–code cognitive drift, such as "the prompt says it's allowed, but the call gets intercepted" or "the prompt says approval is required, but the tool executes directly".

---

## HITL approval: true coroutine suspension (Promise semantics)

Many implementations on the market use the inefficient approach of "write a pending flag to the database ➔ frontend polls the database every second ➔ trigger the callback on a hit", which causes high latency and massive pointless database IO.

Vuagent uses a modern async **coroutine suspension mechanism**:

```text
1. Execution hits a high-risk tool
   │
   ▼
2. Create an async suspension Promise; register the handle
   with SessionPendingActionManager
   │
   ▼
3. Emit the suspended event; the coroutine parks in memory
   (consuming zero CPU)
   │
   ▼
4. The user approves in the frontend; the callback hits
   POST /api/action/:id
   │
   ▼
5. The handle resolve()s immediately; the suspended coroutine
   wakes with zero delay and continues the remaining tool calls
```

---

## Checkpoint persistence & crash self-healing

What happens if the machine suddenly restarts while the coroutine is suspended waiting for user approval?

* **Snapshot on suspension**: at the very moment the coroutine suspends, the full context snapshot of the current turn, the pending tool arguments, and the `actionId` are synchronously written to the persistent store (SQLite/Redis);
* **Recovery on restart**: after the service restarts, the recovery scanner honestly restores the suspended task to its waiting state. When the user reconnects from the frontend, the approval card is still there and can be clicked to wake the task as usual — **the task is never swallowed and never deadlocks**.

---

## Timeout watchdog

Every suspended action is bound to a watchdog timer:
* If no decision arrives within the default timeout (e.g. 60 seconds), the watchdog automatically fires `reject(new TimeoutError())`;
* The coroutine is woken automatically and terminates the operation safely, broadcasting an `aborted` event to the frontend;
* This completely prevents coroutines from leaking in memory indefinitely.
