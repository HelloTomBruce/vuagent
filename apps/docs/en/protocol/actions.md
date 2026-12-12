# HITL Actions & Approval Callback Protocol

> In real production systems, high-risk operations (transfers, refunds, database deletion, shell commands, etc.) must never be decided blindly and autonomously by the model. A **human-in-the-loop (HITL)** mechanism is mandatory.

This chapter details the action callback contract and state transitions defined by Vuagent.

---

## Interaction Sequence Diagrams

### L1 · Approval decision (approve / deny)

```text
Model                 Harness Server               Frontend VaAgentRenderer      Operator
  │                        │                               │                      │
  │── invoke high-risk ───▶│                               │                      │
  │    tool                │── policy check: needs human ──│                      │
  │                        │   approval                    │                      │
  │                        │── suspend coroutine           │                      │
  │                        │   (await a pending Promise)   │                      │
  │                        │── emit suspended event ──────▶│                      │
  │                        │                               │── render approval ──▶│
  │                        │                               │   card               │
  │                        │                               │◀── click [Approve] ──│
  │                        │◀── POST /api/action/:id ──────│                      │
  │                        │    (submit decision payload)  │                      │
  │                        │── wake suspended coroutine    │                      │
  │                        │── emit resumed event ────────▶│ (card flips to       │
  │◀── inject approval ────│                               │  handled)            │
  │    result summary      │  (deny/cancel go through a    │                      │
  │── continue reasoning ─▶│   non-error envelope summary, │                      │
  │                        │   isError=false — no retry    │                      │
  │                        │   inducement)                 │                      │
```

### L2 · Form value collection (ui_form: submit / cancel / 422 refill loop)

```text
Model                 Harness Server                  Frontend form card        User
  │                        │                               │                      │
  │── call ui_form ───────▶│                               │                      │
  │                        │── L2: suspend, no approval ───│                      │
  │                        │   gate (coroutine suspended,  │                      │
  │                        │   not the approval channel)   │                      │
  │                        │── emit suspended event ──────▶│                      │
  │                        │                               │── render VaForm ────▶│
  │                        │                               │  (submit disabled    │
  │                        │                               │   before executing)  │
  │                        │  ┌──────────────────────────────────────────────────┐│
  │                        │  │ Validation failure is new input for a refill     ││
  │                        │  │ (not a terminal state):                          ││
  │                        │◀─│ required missing / wrong type → intercepted      ││
  │                        │  │ locally, no request sent;                        ││
  │                        │422│ server-side re-check fails → 422 fieldErrors    ││
  │                        │  │ → form echoes errors in place; user fixes and    ││
  │                        │  │ resubmits                                        ││
  │                        │  └──────────────────────────────────────────────────┘│
  │                        │                               │                      │
  │                        │                               │◀── fill in and submit│
  │                        │                               │   {kind:"submit",    │
  │                        │◀── POST /api/action/:id ──────│    values, meta}     │
  │                        │    secret fields stripped     │                      │
  │                        │    first → {ref, masked}      │                      │
  │                        │    placeholder                │                      │
  │                        │── validate merged values      │                      │
  │                        │   (resultSchema)              │                      │
  │                        │── wake suspended coroutine ──▶│ (form card settles   │
  │                        │── emit resumed event ────────▶│  as submitted)       │
  │◀── two-layer result ───│  (semantic summary + JSON     │                      │
  │    message             │   appendix; enum maps back to │                      │
  │── read field values ──▶│   label, secret masked)       │                      │
  │    precisely           │                                                │
  │   User cancel: POST {kind:"cancel"} → wake with non-error semantics
  │   (giving up ≠ failure; the model should not retry-storm); timeout is
  │   adjudicated by the server (timeoutMeaning=cancel)
```

### L3 · Collaborative plan (collaborative ui_agent_plan: patch increments do not wake)

```text
Model                 Harness Server                  Frontend plan card        User
  │── call ui_agent_plan─▶│                               │                      │
  │  (collaborative:      │── L3: suspend, no approval ───│                      │
  │   true)               │   gate                        │                      │
  │                       │── emit suspended event ──────▶│── render collab ────▶│
  │                       │                               │   plan card          │
  │                       │◀── POST {kind:"patch", ───────│◀── edit/add/remove/──│
  │                       │    values:{steps}} ───────────│   reorder steps      │
  │   (patches are only   │── stash in PatchStash ────────│   (per change)       │
  │    stashed server-side│   200 {accepted:true}         │                      │
  │    — no wake)         │                               │◀── click [Confirm ───│
  │                       │◀── POST {kind:"submit"} ──────│    Plan]             │
  │                       │── merge patch+submit values ──│                      │
  │                       │── validate → wake coroutine ──│                      │
  │                       │   → two-layer summary         │                      │
  │◀── merged plan ───────│                               │                      │
```

> General semantics: `cancel` is a first-class citizen, not an error (giving up ≠ failure — the model should not retry the same thing in disguise); timeouts are adjudicated by the server (L1 `timeoutMeaning` defaults to `deny`; L2/L3 default to `cancel`) and must not be forged by clients; retry-storm protection is covered in the response spec above.

---

## API Definition

### 1. Callback Endpoint
```http
POST /api/action/:actionId
Content-Type: application/json
```

* **`:actionId`**: path parameter corresponding to the unique action identifier delivered by the server in the `suspended` event (usually the `toolCallId`, or a dedicated `actionId`).

### 2. Request Payload

The payload is the **UIActionEnvelope** (a discriminated union defined in `interaction.ts` of `@vuagent/protocol`), with three shapes distinguished by the `kind` field; the legacy approval-card payload shape is also accepted for compatibility.

**Envelope shapes (recommended)**:

```json
// submit: the user submits structured values (shared by L1 decisions and L2 forms)
{
  "kind": "submit",
  "values": { "approved": true },
  "meta": { "editedFields": ["environment"], "clientValidated": true }
}

// submit + autonomy ladder: the L1 card's third option, "always allow this session" —
// approve this call and record the tool name in the session allowlist; the server
// re-checks the hard floor before writing, so a forged scope=session cannot get
// dangerous commands in
{
  "kind": "submit",
  "values": { "approved": true, "scope": "session" }
}

// cancel: the user actively cancels/backs out — a first-class citizen, not an error;
// the model perceives "the user gave up" instead of an error to retry
{
  "kind": "cancel",
  "reason": "暂时不需要了"
}

// patch: L3 incremental edits (only effective for collaborative components that
// declared L3 and whose suspension is still alive; the server stashes them in
// PatchStash and returns 200 {accepted:true} without waking the coroutine;
// anything else gets 422 PATCH_UNSUPPORTED)
{ "kind": "patch", "values": { "replicas": 4 } }
```

Field reference:

* **`values`**: the submitted key-value set, whose shape is constrained by the component's `interaction.resultSchema` (L2/L3 must pass server-side boundary validation);
* **`meta.editedFields`**: the field keys the user **personally modified** (prefilled defaults passed through untouched do not count) — this lets the model distinguish "user-confirmed" from "defaults copied verbatim";
* **`meta.clientValidated`**: a marker that frontend-side local pre-validation passed (the server must still re-verify);
* **`values.scope`** (L1 approval decisions only): `"once"` (default, approve this call only) or `"session"` (always allow this session). `session` writes this call's `toolName` into the session's `approvalAllowlist`, so later calls of the same tool skip approval until the session ends;
* **Timeouts never enter the envelope**: timeouts are adjudicated and generated by the server-side ActionHub; clients must not forge them.

For `scope: "session"` to actually reach the allowlist it must pass three gates (otherwise **the decision is still delivered, the allowlist is simply not written**, and an `ALLOWLIST_REJECTED` ops event is emitted):

1. **Tool kind**: only execution tools that declare no `interaction` are eligible — contract suspensions such as `ui_approval_card` / `ui_form` are display/collection semantics, where an allowlist entry is meaningless (this also stops a model from pushing its own forged card into the allowlist);
2. **Hard-floor re-check**: the server runs `evaluateHardFloor` again right before writing and refuses on a hit (a forged `scope=session` is ignored) — hiding the entry in the UI is only the second line of defense;
3. **UI side**: `VaApprovalCard` renders that button only when `allowSessionApprove` is passed explicitly; hard-floor cards never render it.

**Legacy shape compatibility** (historic approval-card payloads without `kind`; the parser maps them to an L1 submit envelope automatically):

```json
{
  "approved": true,
  "reason": "manual",
  "note": "运营确认金额无误，同意退款"
}
```

### 3. Response Spec

| Status | code / marker | Scenario & semantics |
|---|---|---|
| `200` | `{ success: true }` | Decision delivered to the suspended coroutine; normal wake-up |
| `200` | `{ success: true, delivered: false, prior }` | **Idempotent hit**: a duplicate submission with the same actionId and an identical body hash; returns the recorded decision without waking again |
| `200` | `{ success: true, delivered: false, note }` | **Orphaned record**: the owning execution was interrupted by a process restart; the decision is recorded and written back to the approval card, but no execution is woken (honest semantics) |
| `400` | `ACTION_PAYLOAD_INVALID` | The payload is neither a valid envelope nor the legacy approval shape (`parseUIActionPayload` failed) |
| `404` | `{ success: false }` | No pending suspension and no recorded decision for this actionId (nonexistent / expired and cleaned up) |
| `409` | `PENDING_OWNED_BY_OTHER_INSTANCE` | In a multi-replica deployment the suspended turn is owned by another replica; this replica cannot judge it interrupted — retry against the owning replica |
| `422` | `ENVELOPE_VALUES_INVALID` + `fieldErrors` | submit values failed the component's `resultSchema` validation — **no wake, no record**; the frontend echoes the errors in place for a refill |
| `422` | `ACTION_PAYLOAD_MISMATCH` | A replay with the same actionId but a **different body** (body hash inconsistent with the recorded decision); rejected to avoid overwriting |
| `422` | `PATCH_UNSUPPORTED` | `kind: "patch"` sent to a non-L3 component, or the suspension has already terminated (for the patch semantics of L3 collaborative components see the sequence diagram above: while alive, it returns `200 {accepted:true, patchKeys}`) |
| `426` | `PROTOCOL_VERSION_MISMATCH` | The request explicitly carries `x-vuagent-protocol-version` and the major version is incompatible (legacy clients without the header are let through) |

Idempotency key = `actionId`, combined with a **key-order-independent canonical body hash** to detect same-body vs. different-body: same-body replays go straight to the recorded decision (idempotent), different-body replays get a 422 rejection (preventing an accidental retry from overwriting someone else's decision).

::: tip secret fields
In L2 forms, values of fields marked `secret: true` are stripped at the **server-side route boundary** after validation passes and before wake/recording: the real value goes into the secret store (a host injection point) and the original position is replaced by a `{ ref, masked }` placeholder. The model context, trajectory ledger, session persistence, and summaries only ever see the placeholder — never the plaintext. `ref` is derived deterministically from `actionId + field`, so stripping the same key on replay yields byte-identical results, and the idempotency hash is unaffected by stripping.
:::

---

## Timeout & Circuit-Breaker Protection

To prevent backend coroutines from hanging in a suspended dead-wait indefinitely, the protocol mandates:

1. **Deliver a timeout**: the `suspended` event must carry `timeoutMs` (e.g. `60000` milliseconds);
2. **Server watchdog**: if no user callback arrives before the timeout, the server coroutine automatically rejects (`reason: "timeout"`), wakes the follow-up logic, and broadcasts an `aborted` or error event to the frontend;
3. **Frontend countdown visual**: the frontend `VaApprovalCard` can consume `timeoutMs` to render a countdown progress bar, and automatically locks the buttons into a disabled, greyed-out state after expiry.

---

## Cross-Session Approval Inbox Support

In enterprise admin consoles, approvals are not necessarily clicked in real time by the user who started the chat — they may need to be pushed to a dedicated supervisor's **unified to-do inbox**.

Because `actionId` and `toolCallId` are globally unique, a supervisor can open the approval card on a completely different page or device and call `POST /api/action/:actionId` directly — the server can still precisely locate and wake the original execution session!

---

## The Envelope Contract (interaction.ts)

`interaction.ts` in `@vuagent/protocol` is the **single source of truth** for return payloads in the "UI → LLM" direction (design doc: `docs/design/ui-llm-interaction-contract.md`; Phase 1/2 landed). It has three facets:

### UIActionEnvelope — the return envelope

A `submit / cancel / patch` discriminated union (shapes shown in the request payload section above). Design principles:

* **cancel is a first-class citizen, not an error** — folding it into error induces the model to retry-storm the user's decision in disguise; L1 deny / timeout / cancel all go through the non-error channel (a semantic summary with `isError=false`), and the model-visible text explicitly states "this is the user's deliberate decision, not a system error";
* **timeout never enters the envelope** — the authoritative adjudication of timeouts lives in the server-side ActionHub (per the component's `timeoutMeaning`); actions triggered by the client-side countdown only carry `note: "timeout"` as a display marker.

### UIComponentInteraction — the component interaction capability declaration

Attached to a tool/component definition (`HarnessTool.interaction` / the `interaction` of `registerAgentComponent`); both declaration and validation (`assertValidInteraction`) happen at **definition time**:

| Field | Type | Constraints |
|---|---|---|
| `level` | `"L0" \| "L1" \| "L2" \| "L3"` | L0 display-only (default); L1 decision; L2 value collection; L3 collaborative |
| `resultSchema` | TSchema | Required for L2/L3 (or choose `deriveResultSchema` instead): boundary validation rules + model vocabulary + summary template — one schema, three jobs |
| `deriveResultSchema` | `(args) => TSchema` | Used when the schema depends on the model's arguments (the `ui_form` precedent); **the model is not allowed to declare its own resultSchema**, preventing validation from being loosened |
| `timeoutMeaning` | `"deny" \| "cancel"` | Suspension timeout semantics: deny (L1 default) / cancel (L2 default); **a timeout must never be mapped to submit** (half-finished values must not be treated as user intent) |

For the leveling semantics and how to declare them, see the guide [Custom Interactive Components](/en/guide/custom-interactive-components).

### parseUIActionPayload — the normalizing parser

The **single parsing entry point** at the server route boundary: valid envelopes pass straight through (TypeBox shape validation); legacy approval payloads without `kind` are compatibly mapped to an L1 submit envelope (addition over modification — existing approval cards keep working); everything else throws `UIActionParseError` (mapped by the route layer to 400 `ACTION_PAYLOAD_INVALID`).

The parser exists as a runtime value only in `@vuagent/protocol` (the server's sole consumer); due to npm self-containment constraints, `@vuagent/ui` only vendors the types and constructs envelopes as object literals — the two sides' texts are mechanically locked in sync by the `pnpm protocol:sync-check` gate.

### Model-visible text (behavior change notice)

If your integration relies on the old approval result text format in your own prompts, note that the following model-visible behaviors have changed (see the corresponding entries in the repo's `.changeset/` for the full list):

* L1 approval **deny**: migrated from the `Error: 操作被用户驳回...` error channel to a non-error envelope summary (including the denial reason and "do not retry" guidance);
* L1 approval **approve**: the tool result changed from a bare JSON dump to a two-layer content of "semantic summary + ```json appendix";
* L2 form **submit/timeout/cancel**: the tool result is a generic summary (field vocabulary echo, enum label echo, unit suffixes, unfilled-field markers, secret masking, 4KB-truncated appendix).
