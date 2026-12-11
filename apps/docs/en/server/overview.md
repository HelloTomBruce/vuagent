# Official Harness Server Architecture Overview

> `@vuagent/server` is an agent Harness execution engine purpose-built to solve enterprise-grade production pain points. Built on TypeScript and modern async primitives, it drives model–tool collaboration through a ReAct loop, with built-in connection decoupling, HITL approval suspension, tool sandboxing, crash self-healing, and dual-track observability.

---

## Overall Architecture Design

The server adopts an onion-layered architecture, cleanly divided into the admission layer, the scheduling hub, the core loop, the tool gate, and the model driver layer, with storage, the config center, and the security baseline cutting across:

```text
 ┌────────────────────────────────────────────────────────────────────────────────┐
 │ 1. HTTP admission & security baseline (Hono routing layer)                     │
 │    Origin allowlist / Bearer token auth / credential redaction /               │
 │    concurrency & quota onion middleware                                        │
 └──────────────────────────────────────┬─────────────────────────────────────────┘
                                        │
 ┌──────────────────────────────────────▼─────────────────────────────────────────┐
 │ 2. Session execution hub (SessionExecutionHub)                                 │
 │    * Execution decoupled from HTTP connections (runs in background)            │
 │    * Event replay ring buffer / multi-client synced subscriptions              │
 └──────────────────────────────────────┬─────────────────────────────────────────┘
                                        │
 ┌──────────────────────────────────────▼─────────────────────────────────────────┐
 │ 3. ReAct main loop (AgentLoop)                                                 │
 │    parse args -> assemble context -> [model streaming -> tool                  │
 │    execution phase -> feed results back] x N -> finalize                       │
 │         │                        │                                             │
 │         ▼                        ▼                                             │
 │    Token budget compactor        Tool execution phase (ToolGuards)             │
 │    (sliding window / summary)    enable/disable arbitration -> workspace gate  │
 │                                  -> permission intersection -> HITL approval   │
 │                                  suspend -> sandboxed execution                │
 └────────────┬─────────────────────────────────────────┬─────────────────────────┘
 ┌────────────▼───────────────────────────┐  ┌──────────▼─────────────────────────────┐
 │ 4. Model driver adapter (IModelDriver) │  │ 5. Cross-cutting infrastructure        │
 │    OpenAI-compatible endpoints /       │  │    Storage layer (SQLite / Redis)      │
 │    Anthropic native                    │  │    Dual-track observability            │
 │    exponential backoff, fallback chain │  │    (ops audit + UI trace)              │
 └────────────────────────────────────────┘  └────────────────────────────────────────┘
```

---

## Complete Lifecycle of a Conversation

When an agent request comes in, the server goes through five strict phases:

1. **Admission gate**: pass security baseline checks (auth, Origin validation) → per-session concurrency arbitration (reject, or gracefully take over, when the same session is already running);
2. **Persist the initial row (Running)**: the running marker is written to storage before execution starts, so even after a sudden power loss or host restart, the row is honestly marked as an abnormal interruption on reboot and its history restored — no fabricated state;
3. **ReAct loop iterations**:
   * Assemble context (inject the system prompt, tool definitions, history messages, and high-water-mark token truncation);
   * Drive model streaming output (`thought_delta` reasoning traces and `text_delta` body text);
4. **Tool guard phase (every step)**:
   * **Enable/disable arbitration**: disabled tools are removed from the model view automatically;
   * **Workspace gate**: write tools are blocked inside read-only directories;
   * **Permission intersection**: high-risk operations trigger a **HITL approval coroutine suspension**, waiting for frontend confirmation;
   * **Sandboxed execution**: arguments are validated at runtime by TypeBox, execution races a timeout, and the result is fed back into the context in place;
5. **Terminal-state convergence**: replace the running row with the completed state, record exact token usage and cost, and broadcast `turn_end`.

---

## Provider 1:N Model Layered Architecture

To solve the pain of wiring up multiple models with frequently rotated keys, the server decouples **providers (Provider) from model profiles (Model Profile)** in a two-layer design:

```text
 Provider (ProviderEntity)  --- 1:N ---  Model profile (ModelProfileEntity)
 (endpoint baseUrl / plaintext apiKey)   (model name / context window / reasoning tier / modalities)
```

* **Configure credentials once, effective everywhere**: change a provider's API key and all of its models (e.g. DeepSeek-V3, DeepSeek-R1) sync immediately — no key is hardcoded into any model;
* **Capability discovery (Discover)**: one call to `GET /api/settings/providers/:id/models/discover` and the server sends the endpoint probe for you, auto-detecting each model's context window, vision modality, and reasoning capability;
* **Capability-driven runtime (conservative strategy)**: advanced parameters (e.g. reasoning depth `reasoning_effort`, multimodal images, token caching) are only attached to a request when the profile declares the corresponding capability — no blind guessing, no failed calls.

---

## Next Steps

Dig deeper into the core subsystems of the official server:
👉 [Session execution hub & reconnection](/en/server/execution-hub)
👉 [Permission model & HITL approval suspension](/en/server/permissions-and-hitl)
👉 [Token budget & context management](/en/server/context-management)
👉 [Deployment & production operations](/en/server/deployment)
