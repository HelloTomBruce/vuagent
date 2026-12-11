# Streaming consumption hooks (build your own data domain)

> For hosts that **build their own streaming data domain**: you don't want the batteries-included state machine (`useAgentChat`), only the two low-level capabilities "SSE consumption + frame-batched rendering". The three public utilities consume **the same implementation** as `useAgentChat` internals — zero divergence, zero extra dependencies (the only peer is vue, and the pure TS utilities don't even need vue).

## Choosing: state machine vs. public utilities

| Scenario | Use |
|---|---|
| Quick chat UI integration (MessageBlock mixed stream / card rendering / HITL) | [`useAgentChat`](/en/guide/getting-started#layout-b-flexible-low-level-composition-embedded-in-a-drawer-modal) + [`VaAgentRenderer`](/en/components/chat) |
| Custom message model / existing message bus; only need the "SSE → event objects" consumption loop | **`consumeSSEStream`** |
| Smooth streaming text rendering (throttle markdown re-renders per frame) | **`createDeltaBuffer`** |
| Custom SSE parsing (non-standard framing / routing before parsing) | **`parseSSEChunk`** |

## consumeSSEStream — the SSE consumption loop

Consumes a `fetch` Response into a typed event stream: half-packet stitching across chunks, CRLF compatibility, multi-line `data` merging, `[DONE]` and local-abort classification, and a parse-failure hook (one broken block doesn't take down the whole stream).

```ts
import { consumeSSEStream } from "@vuagent/ui";

const controller = new AbortController();
const { aborted } = await consumeSSEStream<HarnessStreamEvent>({
  // open is the only transport extension point: POST / GET reconnects /
  // auth headers / proxying all happen here
  open: () =>
    fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, prompt }),
      signal: controller.signal,
    }),
  onEvent: (event) => reduce(event),     // event is typed as generic T, no assertions needed
  onDone: () => finalize(),              // server-sent [DONE]
  signal: controller.signal,             // local abort → { aborted: true } (does not throw)
});
```

Behavior contract:

- Non-2xx / network errors / stream interruptions: **rethrown as-is** (the caller renders them);
- `signal` abort: returns `{ aborted: true }` (the server's `aborted` event usually arrives over the stream first);
- Parse failures: by default `console.warn` and skip the block; pass `onParseError(payload, err)` to hook in alerting / sampling / degraded rendering.

## createDeltaBuffer — rAF frame batching for streaming text

Writing every high-frequency `text_delta` straight through makes markdown re-parse many times per frame. The batching buffer accumulates deltas and commits once at the frame boundary — re-renders are throttled to the same frame.

```ts
import { createDeltaBuffer } from "@vuagent/ui";

const buffer = createDeltaBuffer({
  commit: (text) => (turn.content += text),   // the commit target is up to your state machine
});

// Event dispatch: text_delta goes into the buffer; every other event first
// flushes the text received so far (ordering preserved)
onEvent: (event) => {
  if (event.type === "text_delta") return buffer.push(event.delta);
  buffer.flush();
  reduce(event);
};

// Stream end / abort / error: flush preserves text integrity;
// use drop() to discard when wholesale replacing a message
```

Extension points:

| Option | Description |
|---|---|
| `commit(text)` | The commit target is up to your state machine (block addressing / reactive proxies are the caller's responsibility) |
| `scheduler` | The frame scheduler is injectable (worker / throttle / manual frames in tests); defaults to rAF, and falls back to synchronous flushing where rAF is unavailable (Node SSR) |

Discipline: `flush()` is idempotent (use it uniformly at stream end / error / block-boundary switches); `drop()` is for wholesale message replacement; stale frames (callbacks arriving after a flush) never commit twice.

## parseSSEChunk — custom parsing

Pure-function block parsing: an incremental `chunk` plus a residual `buffer` thread. Only needed when `consumeSSEStream`'s default loop doesn't fit (e.g. you need event routing at the parse layer / non-standard framing).

```ts
import { parseSSEChunk } from "@vuagent/ui";

let buffer = "";
for await (const chunk of stream) {
  const { payloads, buffer: rest } = parseSSEChunk(chunk, buffer);
  buffer = rest;
  for (const payload of payloads) route(payload);
}
```

## Composition: minimal DIY integration

```ts
import { consumeSSEStream, createDeltaBuffer } from "@vuagent/ui";

const buffer = createDeltaBuffer({ commit: (text) => (turn.content += text) });

await consumeSSEStream<HarnessStreamEvent>({
  open: () => fetch("/api/chat", { method: "POST", body }),
  onEvent: (event) => {
    if (event.type === "text_delta") return buffer.push(event.delta);
    buffer.flush();
    reduce(event);   // your event reducer
  },
  onDone: () => buffer.flush(),
});
```

Accessibility reminder: for any motion in streaming text rendering (cursor / entrance), follow the component library's convention — respect `prefers-reduced-motion` (built into the components; check it yourself in custom rendering).

## Next steps

- Batteries-included state machine (mixed stream / HITL / cards): [Quick start · Layout B](/en/guide/getting-started#layout-b-flexible-low-level-composition-embedded-in-a-drawer-modal)
- Server-side event contract (all 18 events) and consumption notes: [Streaming events reference](/en/protocol/events)
- Reconnect and seq dedup semantics: [Execution hub & reconnect](/en/server/execution-hub)
- Theming (dark mode / token overrides): [Theming & styling](/en/guide/theming)
