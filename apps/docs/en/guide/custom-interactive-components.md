# Custom interactive components (interaction contract)

> Prerequisites: [Wiring in project-specific tools and custom UI](/en/guide/custom-tools-and-ui) (card registration and `propAdapter` basics), [HITL actions & approval callbacks](/en/protocol/actions) (send-back channel and idempotency).
>
> This guide answers a further question: how to make a custom component not just **renderable**, but able to send the user's input and decisions back to the model as a **contracted envelope** — so the model receives a semantically self-describing result instead of a bare JSON dump.

---

## Why the interaction declaration matters

Components registered via `registerAgentComponent` default to **L0 display-only**: they render fine, but have no send-back channel — the `ctx.onSubmitAction` that `propAdapter` receives is a render-layer interception stub, and no matter how many buttons the user clicks, the model hears nothing.

Only components that declare `interaction` get a working send-back channel in the `executing` state. The contract surface is defined by `UIComponentInteraction` in `@vuagent/protocol` (validated at runtime by `assertValidInteraction`, which enforces it at **registration time** — declaration errors are caught at definition time, not on first interaction).

---

## Interaction capability levels

| Level | Semantics | Send-back form | Constraints | Reference |
|---|---|---|---|---|
| `L0` | Display-only (default level) | No send-back channel | - | `ui_metric_chart` |
| `L1` | Decision-type: finite decision set | submit envelope, enum-like values | Timeout defaults to `deny` | `ui_approval_card` |
| `L2` | Value-collection: structured form | submit/cancel envelopes | **Must declare `resultSchema` or `deriveResultSchema`**; timeout defaults to `cancel` | `ui_form` (VaForm) |
| `L3` | Collaborative: multiple incremental edits | patch envelopes + terminal submit/cancel | Same as L2; patch only applies to "declared L3 and suspension still alive" (otherwise 422) | [VaAgentPlan](/en/components/agent-ops) (`collaborative: true` collaboration mode) |

---

## Step 1: Declare interaction

```ts
import { registerAgentComponent } from "@vuagent/ui";
import DeploymentForm from "./components/agent/DeploymentForm.vue";

registerAgentComponent("ui_deployment_form", {
  component: DeploymentForm,
  progressive: true,
  interaction: {
    // 1) Level: decides whether the send-back channel is enabled, plus timeout semantics
    level: "L2",
    // 2) Return-value Schema (required for L2/L3, or use deriveResultSchema instead)
    //    On the ui side a plain JSON Schema object is fine (the vendored type accepts
    //    Record<string, unknown>; if the host already depends on TypeBox, its output
    //    is itself valid JSON Schema)
    resultSchema: {
      type: "object",
      properties: {
        environment: { type: "string", description: "Deployment target environment" },
        replicas: { type: "number", description: "Number of replicas", unit: "instances" },
      },
      required: ["environment", "replicas"],
    },
    // 3) Semantic verdict for a suspension timeout: deny (treated as rejection) /
    //    cancel (treated as abandoned). A timeout may never map to submit —
    //    half-finished values must not count as user intent
    timeoutMeaning: "cancel",
  },
  propAdapter: (rawArgs, ctx) => {
    /* see step 2 */
  },
});
```

### What the three declaration fields mean

**`resultSchema`** (required for L2/L3, or use `deriveResultSchema` instead) — wears three hats:

1. **Server-side boundary validation rule**: sent-back values are untrusted input; the server runs a TypeBox `Value.Check` against this Schema and, on failure, returns 422 + structured `fieldErrors` (without resuming the model);
2. **Model vocabulary**: field `description`s go into the system prompt, which the model uses to generate form fields and to understand send-back summaries;
3. **Summary generation template**: the server's summary generator produces model-visible text from keywords such as `description` / `unit` / enum `label` / `secret`.

**`deriveResultSchema(args)`** — use when the Schema is determined by the **model's input arguments** (the `ui_form` precedent: the model supplies `fields`, and the return Schema is derived from fields). The key security semantics: **the model is not allowed to declare resultSchema itself** (fields are input, resultSchema is a derived result), preventing the model from loosening server-side validation via a custom Schema. `deriveFormResultSchema` (provided by protocol) is a ready-made implementation of this derivation.

**`timeoutMeaning`** — the semantic verdict for a suspension timeout: `deny` (L1 default, treated as rejection) / `cancel` (L2 default, treated as abandoned). The authoritative ruling on timeouts lives on the server; an action triggered by a client-side countdown is only marked with `note: "timeout"` for display and does not constitute a verdict.

---

## Step 2: propAdapter binds onSubmitAction to produce envelopes

The send-back payload is a **UIActionEnvelope discriminated union** (`kind: "submit" | "cancel" | "patch"`):

```ts
propAdapter: (rawArgs, ctx) => {
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  return {
    title: typeof args.title === "string" ? args.title : "Deployment form",
    fields: Array.isArray(args.fields) ? args.fields : [],
    disabled: ctx.status !== "executing", // Disable the whole form outside executing (belt-and-braces visual state)
    onSubmit: async (values: Record<string, unknown>, editedFields: string[]) => {
      if (ctx.status !== "executing" || !ctx.onSubmitAction) return;
      await ctx.onSubmitAction({
        kind: "submit",
        values,
        meta: { editedFields }, // Keys of fields the user edited by hand (passed-through defaults don't count)
      });
    },
    onCancel: () => {
      if (ctx.status !== "executing" || !ctx.onSubmitAction) return;
      void ctx.onSubmitAction({ kind: "cancel" }); // Cancel is a first-class citizen, not an error
    },
  };
},
```

### Guards and validation semantics (what the framework already does for you)

- **Render-layer guard**: in `streaming` (partial args) / `done` / `error` states, `ctx.onSubmitAction` is a no-op interception stub (`console.warn` in DEV) — the component should still self-check `ctx.status`, but never null-check it (the stub is always a function).
- **Local pre-validation**: when the component declares `resultSchema` / `deriveResultSchema`, `useAgentChat.submitAction` validates against a minimal JSON Schema subset before submitting; on failure it throws `UIActionLocalValidationError` and **sends no request and applies no optimistic update**; on success it automatically records `meta.clientValidated: true`. **The authoritative validation always lives at the server boundary**.
- **422 refill loop**: when server validation fails it returns 422 + `fieldErrors`, which flow back into the component's props through the `form-errors` reactive channel; the user fixes the values and resubmits (filled-in values are preserved). See the [VaForm component docs](/en/components/agent-ops).

### Driving the next turn from an L0 card: `ctx.ask`

Even an L0 display-only card can become an entry point for the conversation — `ctx.ask(prompt)` in `propAdapter` starts the next turn as the host (equivalent to the user sending from the input box). This is the zero-wiring way to do "click a chart segment → let the agent dig deeper":

```ts
registerAgentComponent("ui_funnel_chart", {
  component: FunnelChart,
  propAdapter: (rawArgs, ctx) => ({
    ...sanitizeProps(rawArgs),
    // Click a segment → let the model keep analyzing (the host need not hold a runtime itself)
    onSegmentClick: (segment: string) =>
      ctx.ask?.(`Analyze why the "${segment}" stage of the funnel loses conversions, and suggest improvements`),
  }),
});
```

Semantics and constraints:

- `ask` shares its gate with `onSubmitAction`: it is not intercepted outside the `executing` state (it starts a new request rather than submitting the current suspension), but **cards blocked by the instance policy gate don't get `ask` at all** (`undefined`);
- **Calls during streaming are not lost**: the intent enters a single-slot queue (latest wins), is dispatched automatically at the end of the turn, and emits `ask-queued` to the host (so you can hint "will send shortly");
- Host-side escape hatches: `VaAgentChat`'s `expose.ask` / `useAgentChat().sendMessage`, and the `@event` stream.

---

## Server side: wiring interaction into the tool definition

`HarnessTool` in `@vuagent/server` adds an optional `interaction` extension field (isomorphic with the ui-side `UIComponentInteraction`); `ui-registry` passes it through at registration time and validates it at definition time with `assertValidInteraction`:

```ts
import type { HarnessTool } from "@vuagent/server";
import { deriveFormResultSchema, liftFormResultSchema, coerceFormFields } from "@vuagent/protocol";

export const MyFormTool: HarnessTool = {
  name: "ui_my_form",
  description: "Call when the user needs to fill in deployment parameters",
  parameters: MyFormSchema,
  riskLevel: "low",
  requiresApproval: false, // No approval suspension for L2: suspension is driven by interaction.level, decoupled from the HITL approval gate
  interaction: {
    level: "L2",
    timeoutMeaning: "cancel",
    deriveResultSchema: (args) =>
      liftFormResultSchema(deriveFormResultSchema(coerceFormFields(args?.fields))),
  },
  execute: async (ctx) => ({ rendered: true, component: "ui_my_form", props: ctx.args }),
};
// Built-in reference implementations: UIFormTool / UIApprovalTool in
// packages/server/src/tools/ui/protocol-tools.ts
```

Model-visible behavior semantics (implemented uniformly by the server, no host intervention needed):

- **L1 decisions**: approval uses the two-layer content of "semantic summary + JSON appendix"; rejection/timeout/cancel is a **non-error envelope summary** with `isError=false` (cancel is not an error — treating it as one would bait the model into a retry storm);
- **L2 value collection**: no approval suspension; the tool result is the semantic summary of what the user submitted; secret field values are stripped at the route boundary — the model only sees a `{ ref, masked }` placeholder;
- **patch (L3)**: only applies to components that "declared L3 and whose suspension is still alive" — incremental values are validated against resultSchema, written to the server-side PatchStash, and answered with `200 {accepted:true, patchKeys}` (no coroutine resume, no commit); if the suspension has already ended it returns 422 `PATCH_UNSUPPORTED`, and a multi-replica ownership mismatch returns 409. On a terminal submit, the server merges `{...patchBase, ...submit.values}` before validation and commit.

### Callback endpoint error-code cheatsheet

| Status / marker | Scenario | Semantics |
|---|---|---|
| `400` | Body is neither a valid envelope nor the legacy approval shape | Parse failure (`parseUIActionPayload` throws `UIActionParseError`) |
| `422` + `fieldErrors` | Envelope values failed resultSchema validation | Invalid values — the coroutine is **not resumed**, nothing committed; the frontend refills in place |
| `422` `ACTION_PAYLOAD_MISMATCH` | Same actionId, different body replay (different body hash) | Same key, different body — rejected; prevents binding someone else's decision |
| `200` + `delivered: false` | Same actionId, same body replay (idempotency-key hit) | Idempotent passthrough: returns the existing decision without resuming again |
| `409` | actionId belongs to another session | Ownership check rejected |

---

## protocol-types vendored constraints and the sync gate

**`@vuagent/ui` is distributed on npm and self-contained** (its only peer is `vue`, zero workspace dependencies) — therefore:

1. **The ui side does not import the `@vuagent/protocol` runtime**. Envelope and interaction declaration types are **vendored** into `ui/src/runtime/protocol-types.ts`; envelopes are constructed on the component side as typed object literals (only types are missing, not parsing — parsing only happens at the server route boundary).
2. **Derived functions are verbatim, single-sourced**. Pure functions used on both sides, like `deriveFormResultSchema`, are maintained as a vendored copy on the ui side (`ui/src/runtime/form-result-schema.ts`), mechanically locked to the protocol original by the sync gate.
3. **`scripts/check-protocol-sync.mjs` is a CI gate**:
   - Frozen types (events.ts) and interaction types (interaction.ts) undergo a **name-set comparison** (computed declarations like `Static<typeof Schema>` can't be textually isomorphic — shape fidelity is backstopped by tests on both sides);
   - Vendored functions go through a **FUNCTION_CORPUS function-level comparison** (brace-depth slicing, comment-stripped normalization, then verbatim diff).

If a custom interactive component needs to sync the protocol surface (new types / new derived functions), you must run after the change:

```bash
pnpm protocol:sync-check   # Protocol surface sync gate
pnpm registry:check        # Registry material changes
```

---

## Complete reference implementations

- **L1 decision-type**: `ui_approval_card` ([approval card docs](/en/components/agent-ops) / `packages/ui/src/runtime/registry.ts`)
- **L2 value-collection**: `ui_form` + `VaForm` ([component docs](/en/components/agent-ops) / `packages/protocol/src/form.ts`)
- Full contract spec: `docs/design/ui-llm-interaction-contract.md` (Phase 1/2 landed)
