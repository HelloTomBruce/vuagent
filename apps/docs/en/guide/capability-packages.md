# Capability packages: stream-domain & workbench-ui

> Deliverables of the console capability extraction (see the Chinese page for the full narrative): console-grade "build-your-own-data-domain" capabilities are now installable sub-packages. Both are **private** (console consumes them in reverse during the validation period); publication follows external host demand.

## Two legitimate integration paths (continuum)

| Path | Composition | Fits |
|---|---|---|
| **Batteries-included** (ui package) | `VaAgentChat` / `VaMessageStream` + inline runtime | Quick integration, standard shape |
| **Build-your-own data domain** (this page) | `@vuagent/stream-domain` (data domain) + `@vuagent/workbench-ui` (composed components) + ui primitives | Multi-session workbench, custom layouts, full data-layer control |

Both paths share the same stream event contract (`HarnessStreamEvent`) and reduction test corpus; `sse` / `delta-buffer` pure functions are single-sourced (implementation lives in stream-domain, ui re-exports with an unchanged public surface).

## Install & import (private period)

```bash
# workspace members — declare the dependency directly
pnpm add @vuagent/stream-domain @vuagent/workbench-ui
```

```ts
//构件-level imports (recommended: free composition)
import { applyStreamEvent, parseSSEChunk, useSessions, TurnView } from "@vuagent/stream-domain";
import { CardRenderer, UsagePanel } from "@vuagent/workbench-ui";

// Injection points (stream-domain is host-agnostic)
import { setClientCopy, setAcceptLanguageProvider } from "@vuagent/stream-domain";

setClientCopy(defaultConsoleCopy);
setAcceptLanguageProvider(() => localeStore.preference.value);
```

## Core concept: TurnView

The incremental reduction target — text and cards interleaved in output order (`blocks`), full card lifecycle (`cards`), thought stream, trajectory events, seq cursor. Your render layer consumes `TurnView` without touching the wire protocol.

## Injection points

| Injection | Purpose | Default |
|---|---|---|
| `copy` / `setClientCopy` | copy lookup | `identityCopy` (key echo, visible in dev) |
| `setAcceptLanguageProvider` | `Accept-Language` header | header omitted |
| `interactionLevelOf` (reducer deps) | form-card dispatch by declared interaction level | not detected |
| `confirm` / `toaster` / `inputText` | destructive confirm / notification / text input | no-op (fail-closed) |
| `fetch` (client internals) | transport | `globalThis.fetch` (same-origin `/api`) |

## Minimal integration

```ts
import {
  applyStreamEvent, recordSeq, rebuildBlocksFromHistory,
  consumeSSEStream,
} from "@vuagent/stream-domain";

await consumeSSEStream({
  open: () => fetch("/api/chat", { method: "POST", body }),
  onEvent: (event) => {
    recordSeq(turn, event);
    applyStreamEvent(turn, event, { isActiveSession: true }, sink, t, {
      interactionLevelOf: (toolName) => registry.interaction?.level,
    });
  },
  onDone: () => finalize(turn),
});
```

History rebuild uses `rebuildBlocksFromHistory(content, cards)`. Multi-session state (`useSessionRunRegistry`), session CRUD (`useSessions`), abort orchestration (`useTurnAbort`), and the context gauge (`useContextGauge`) are documented in each composable's JSDoc.

## workbench-ui components

All **props-driven over `TurnView`**, zero fetch (actions raised via callback props):

| Component | Props | Emits |
|---|---|---|
| `CardRenderer` | `card` · `turnStreaming?` · `onSubmitAction?` · `settings?` · `copy?` | `approve` · `deny(reason?)` |
| `UsagePanel` | `usage: WbUsageState` | — |
| `DockedPlanBar` | `steps` · `completed` · `running?` · `expanded` | `toggle` |

## Dependency red lines (CI-enforced)

- stream-domain **must not** carry runtime dependencies on `@vuagent/ui` (type-only exempt);
- workbench-ui depends only on ui + stream-domain + protocol;
- ui must not depend on stream-domain's Vue/composables layer (`sse`/`delta-buffer` zero-dependency pure functions are allowed for single-sourcing).

## vs the ui batteries-included path

| | ui one-stop | stream-domain build-your-own |
|---|---|---|
| Data domain | inline runtime (opaque) | explicit TurnView + reducer (composable, unit-testable) |
| Multi-session | single-session stream | session run registry + background streams |
| Rendering | mount `VaAgentChat` | workbench-ui components + your layout |
| Customization depth | tokens/slots/registry overrides | everything (the data layer is your code) |

## Reference

- Design: `docs/design/console-capability-packages-p1-design.md` in the repository (umbrella + detailed design)
- Lightweight scenario: [streaming hooks](./streaming-hooks)
