# Envoy: the headless executor for agent-dispatched missions

> `@vuagent/envoy` is the **second entry point of the same agent kernel**: the control plane switches from the console (human-facing) to an agent / dispatcher. Subprocess-shaped, zero ports, zero listeners, approvals governed by the dispatcher — the console chat is "human drives agent", Envoy is "agent drives agent".

---

## Why a second entry point?

When the main agent faces a large task (cross-directory research, batch refactoring, long-running jobs), a single turn's context gets flooded by intermediate steps. Envoy hands each decomposed subtask to an independent headless harness process:

```text
console session (main agent)                   Envoy subprocess (envoy)
      │                                              │
      │  dispatch_mission (mission envelope)         │
      ├─────────────────────────────────────────────▶│ Same ReAct kernel (@vuagent/server
      │                                              │ createHarnessServer, assembled in-process)
      │  permission tiers · HITL · budget gate ·      │
      │  checkpoints                                  │
      │                                              │
      │◀─────────────────────────────────────────────┤ auto-turn prose notification on settle
      │  summary / artifacts / exit code              │ (or fetch via get_mission_report)
```

Key properties:

* **Same kernel, same semantics**: permission tiers, tool guards, HITL coroutine suspension, checkpoint persistence — all flow through the same kernel pure functions as the main session; there are never two sets of security semantics;
* **Zero ports, zero listeners**: subprocess form; stdout carries the NDJSON protocol channel and stdin carries ruling write-back — no network listener is introduced;
* **Approvals externalized**: decisions requiring a human in the envoy (actions in the `review` tier) travel the escalate channel back to the **dispatcher** — the human clicks on the approval card in the main session, no extra terminal needed.

---

## Quick start

```bash
# Minimal dispatch (envelope read from file or stdin; the exit code carries mission semantics, see below)
vuagent envoy run --spec /tmp/mission.json --data-dir /tmp/vuagent
```

Minimal envelope shape (full schema in `@vuagent/envoy`'s `src/envelope.ts`: unknown fields stripped by allowlist, invalid values rejected fail-closed):

```jsonc
{
  "specVersion": "1",
  "missionId": "mission-optional-but-recommended", // shared parent/child key: pause/cancel/report all use it
  "mission": {
    "prompt": "Self-contained task instruction (the envoy cannot see the dispatching session's context — write the background in full)",
    "workspace": "/abs/path",                  // working directory is the boundary; absolute path required
    "budget": { "maxSteps": 30, "timeoutMs": 1800000, "maxCostUsd": 2 },
    "permission": "auto"                        // three tiers; defaults to review
  },
  "llm": { "profileId": "..." },               // or BYO inline profile; defaults to the parent session's current model
  "resumeOf": "original missionId",             // optional: resume from checkpoint with a different modelProfileId
  "tools": { "mcp": ["server-name"] }           // optional: MCP allowlist — no server enabled by default
}
```

Field notes:

| Field | Meaning |
| :--- | :--- |
| `mission.prompt` / `mission.promptFile` | Task instruction body or file path — **exactly one** (long text goes through `promptFile`, never argv/stdin) |
| `mission.budget` | **Required (no budget, no launch)**: `maxSteps` (min-merged with settings), `timeoutMs` (whole-run watchdog), `maxCostUsd` (cost hard gate; 0/omitted not allowed), optional `maxRunTokens` and `escalationTimeoutMs` |
| `llm` | Three-level source: BYO inline profile > `profileId` reference into the data-directory profiles > env fallback; model profiles and safety floors configured in the console are fully inherited |
| `resumeOf` | Resume an earlier mission (see the resume section) |
| `tools` | Tool-surface allowlist (see the tool surface section) |

---

## Permission tiers and the deployment floor

Permissions are set **once at dispatch time**, isomorphic with the main agent:

| Tier | Semantics |
| :--- | :--- |
| `auto` | Kernel executes without approval (hard floor excepted) — fits trusted read-only research and other high-frequency scenarios |
| `review` (default) | Actions needing approval suspend → escalate to the dispatcher (continue after `answer` write-back via stdin) |
| `read-only` | Kernel mechanically removes write tools, keeping only the read surface |

Two governance rules:

* 🔒 **Deployment floor `envoy.maxPermission`** (settings center) clamps dispatched values by min_privilege — the dispatch side can only tighten, never loosen the trust ceiling the deployer grants;
* The old policy DSL is retired: `deny` rules compile to `tools.deny` (deny = tool removed from the surface); `escalate` / `auto` rules are subsumed by tier semantics.

Unattended fallback: `budget.escalationTimeoutMs` (default 0 = no timeout, same policy as tool approvals — the dispatcher is expected in the loop). When set, a budget inquiry waiting longer than this resolves as **deny soft landing**, never hanging forever.

---

## Tool surface (allowlist to start)

The subprocess tool surface is minimal by default, enabled explicitly per item:

* **Skills**: off by default; only `tools.skills: ["*"]` enables them (per-name narrowing is not yet supported and honestly refuses);
* **MCP servers**: off by default; only `tools.mcp: [name]` allowlist entries are enabled;
* **Orchestration tools**: **not registered** in the subprocess — dispatching/orchestrating is the parent session's job, and a child harness's orchestration tools would point at its own supervisor with entirely wrong semantics; nested dispatch is structurally impossible.

---

## Budget: three lines of defense with soft landing

Dispatched budgets **min-merge** with the settings center's `execution` namespace (only tighter); when `maxRunTokens` is omitted the settings chain governs entirely (`0 = unlimited`). The cost dimension has a real hard gate: `costProvider` aggregates cost records per session through the storage layer (`aggregateCostRecords`), verified live within the turn.

Hitting a budget no longer means "mid-stream circuit-break terminal failure" — three lines of defense preserve completed work:

```text
Step-boundary usage check (every step)
   │
   ├─ ① A dimension crosses the 80% warning line (not yet asked) ──▶ budget_request pseudo-tool suspension
   │      (reuses the ActionHub suspension lifecycle; the watchdog pauses while awaiting the answer, resumes with extension)
   │
   ├─ ② Dispatcher approves (answer_mission carries a budget patch; the patched value is the new absolute ceiling)
   │      ──▶ resumes in the same process and session; zero waste of completed work
   │
   ├─ ②' Dispatcher denies ──▶ soft-landing reminder injected + a 2-step wrap-up window
   │      ──▶ completed + full conclusion summary (the model finishes via finish_task normally)
   │
   └─ ③ Hard-line fallback truncation ──▶ budget_exhausted (now a rare path)
          Unattended: escalationTimeoutMs resolves as deny soft landing
```

Auditable: approved budget patches land in `policyDecisions.budgetPatch` inside the EnvoyReport — "who added how much budget, and when" is replayable.

---

## Resume (resumeOf): continue from the checkpoint with a different model

After an envoy fails on 429 / rate limiting, the parent agent can re-dispatch with a different `llm.profileId` while referencing the original `missionId`:

* The original mission's **child session and workspace** are reused; execution continues from the latest checkpoint message snapshot — completed work is not redone;
* Fail-closed validation: original mission missing / workspace mismatch / old row missing its workspacePath snapshot / no resumable checkpoint → refuse with FAILED;
* A resume creates a **new mission row** (the ledger shows lineage; the original row is never overwritten).

Notification coupling: settled notification lines for 429 / rate-limit failures carry an explicit "resume with a different `modelProfileId`" action hint, so the main agent can decide without querying the database.

---

## Exit codes and the report contract

The exit code of `vuagent envoy run` is the mission's coarse semantics (a **different scope** from the top-level CLI's `vuagent start` exit codes; orchestrators use this table for coarse routing and `EnvoyReport.status` for fine-grained state):

| code | status | Meaning |
| :--- | :--- | :--- |
| `0` | `completed` | Deliverable assertion passed |
| `1` | `failed` | Model / infrastructure error (retry candidate) |
| `2` | `budget_exhausted` | Any budget dimension exhausted (rare after soft landing) |
| `3` | `approval_denied` | Policy rejected a critical action with no bypass (human intervention) |
| `4` | — | Envelope validation failure / spec incompatible (caller bug) |
| `130` | `cancelled` | SIGINT / dispatcher kill |

**Report contract**: the last stdout line is a single-line JSON `EnvoyReport` (`status` / `finishReason` / **`summary`** / **`artifacts`** list / `metrics` / `policyDecisions` / `error`); with `channel.report=file` it is written to a file.

The `summary` / `deliverables` of `finish_task` are the conclusion. The dispatcher consumes it in two ways, both **without querying the database**:

* **Passive**: the server automatically notifies the main agent with a prose line opening a new auto-turn (the chat area shows the main agent's prose response);
* **Active**: the `get_mission_report` tool fetches the full report.

---

## Orchestration (P1): the main agent's nine orchestration tools

The main agent inside a console session holds nine orchestration tools, closing the "dispatch → observe → answer → harvest" loop in conversation:

| Tool | Role |
| :--- | :--- |
| `dispatch_mission` | Dispatch an envoy (envelope as above; `modelProfileId` defaults to the parent session's model; multiple in parallel) |
| `check_missions` / `get_missions` | Query envoy status and list (ledger) |
| `get_mission_report` | Fetch the full report (summary / artifacts / metrics / policyDecisions) |
| `answer_mission` | Actively answer envoy inquiries (the `budget_request` approval may carry a budget patch; `timeoutMs` contract is 30s..1h, aligned with the kernel watchdog) |
| `pause_mission` / `resume_mission` / `cancel_mission` | Lifecycle control |
| `list_models` | List available model profiles (for model-switching resumes) |

Supporting mechanics:

* **Event delivery**: envoy events are delivered to the main agent as a prose notification opening a new auto-turn (no polling; notifications have no human-facing rendering surface — the prose line in the auto-turn prompt is the sole communication carrier, and the chat area shows only the main agent's response);
* **Console observation surface**: the session's "Envoys" tab provides live detail and full replay, with pause / cancel / delete; the sidebar "envoy active" badge is presented separately from the main turn's running state.

---

## Package structure and boundaries

```
src/
├── envelope.ts        envelope schema/parse (allowlist stripping + fail-closed validation)
├── executor.ts        single-process executor (createHarnessServer assembly + terminal mapping + report compilation)
├── policy.ts/hub.ts   policy schema + PolicyActionHub (the "ask the dispatcher" channel)
├── channel-stdio.ts   NDJSON outbound (unified pv protocol stamp) + stdin ruling write-back + action_ack receipts
├── routing-driver.ts  split-database routing (config reads the main DB / sessions write missions.db; harness_config writes throw)
├── config-inherit.ts  config inheritance (min-merge + tighten-only resolver)
├── llm-source.ts      LLM three-level source (BYO > profile > env)
├── mission-store.ts   missions.db data layer
├── report.ts          EnvoyReport contract & serialization
└── exit-codes.ts      exit code mapping
```

Boundary statements:

* The orchestration surface (MissionSupervisor / orchestration tools / event queue / auto-turn notifications) lives in `@vuagent/server` — this package carries only the **dispatched subprocess side**;
* Runtime dependencies are `@sinclair/typebox` + `@vuagent/server` (kernel assembled in-process); the npm release switches entries from TS source to `dist` via `publishConfig`;
* Known limitations: per-name skill narrowing not yet supported (only `["*"]`); command redirections are not validated per segment (`commandPrefix` covers explicit pipe segments only); in BYO no-main-DB mode the provider is fixed to the OpenAI-compatible protocol.

---

## References

* Design docs: `docs/design/envoy-design.md` (P0 contract), `envoy-orchestration-p1-design.md` (P1 orchestration), `envoy-budget-softlanding-design.md` (budget soft landing), `envoy-event-queue-design.md` (event queue)
* Package README & schema single source of truth: `packages/envoy/README.md`, `packages/envoy/src/envelope.ts`
* Related pages: [Permission model & HITL suspension](/en/server/permissions-and-hitl), [Token budget & context governance](/en/server/context-management)
