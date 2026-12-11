# Full-stack walkthrough in 10 minutes (Server + HITL)

This guide wires `@vuagent/protocol`, `@vuagent/server`, and `@vuagent/ui` together on the shortest path: a Vue frontend + a real Node server + L1/L2 human-in-the-loop (HITL) + 422 server-side form validation.

> [!TIP]
> If you only want a frontend-only setup first, see [Quick start for existing Vue projects](/en/guide/getting-started); if you just want a local CLI run, see [CLI: one command and you're running](/en/guide/cli).

## 1. Architecture and package responsibilities

| Package | Runtime | Responsibility |
| --- | --- | --- |
| `@vuagent/protocol` | Shared by frontend and backend | `HarnessStreamEvent`, HITL interaction contracts, TypeScript type definitions |
| `@vuagent/server` | Node.js >= 20 | `createHarnessServer`, Hono HTTP/SSE routes, ReAct loop and HITL suspend/resume, storage drivers (`MemoryStorageDriver` / `SQLiteStorageDriver` / Redis) |
| `@vuagent/ui` | Vue 3.5+ | `<VaAgentChat>`, automatic rendering of L0–L3 components, styling system and Design Tokens |

## 2. Server integration (Node + `@vuagent/server`)

Install the server dependencies:

```bash
pnpm add @vuagent/server @vuagent/protocol @hono/node-server @sinclair/typebox
```

Use `createHarnessServer` to create a Hono instance `app`. For local development or pure in-memory testing, pass a `MemoryStorageDriver` directly (it only loads `node:sqlite` on demand, so in-memory/Redis drivers never trigger the SQLite experimental warning):

```ts
// server.mjs
import { serve } from "@hono/node-server";
import { Type } from "@sinclair/typebox";
import { createHarnessServer, MemoryStorageDriver } from "@vuagent/server";

const deployTool = {
  name: "ops_deploy_scale",
  description: "Performs a high-risk production scale-out (requiresApproval: true auto-suspends and sends an L1 approval card to the frontend)",
  parameters: Type.Object({
    service: Type.String(),
    targetReplicas: Type.Number(),
    note: Type.Optional(Type.String()),
  }),
  riskLevel: "high",
  requiresApproval: true,
  writesWorkspace: false,
  execute: async (ctx) => ({
    deployed: true,
    service: ctx.args?.service,
    targetReplicas: ctx.args?.targetReplicas,
  }),
};

const { app } = createHarnessServer({
  storageDriver: new MemoryStorageDriver(),
  // For real business traffic, either omit modelDriver (uses the configured
  // OpenAI/Anthropic provider) or pass a custom driver
  customTools: [deployTool],
  security: {
    allowByoProvider: true,
    extraOrigins: ["http://127.0.0.1:5173"],
  },
});

// Optional: intercept outside /api/action/:toolCallId for L2 ui_form 422 server-side business validation
async function fetchWithValidation(req: Request) {
  const url = new URL(req.url);
  if (req.method === "POST" && url.pathname.startsWith("/api/action/tc-form-")) {
    const body = await req.clone().json().catch(() => null);
    if (body?.kind === "submit" && !/CHG-\d+/i.test(String(body?.values?.note ?? ""))) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Server-side validation failed: change description is missing a ticket number",
          code: "ENVELOPE_VALUES_INVALID",
          fieldErrors: [{ path: "note", message: "Change description must include a ticket number (e.g. CHG-1001)" }],
        }),
        { status: 422, headers: { "Content-Type": "application/json; charset=utf-8" } },
      );
    }
  }
  return app.fetch(req);
}

serve({ fetch: fetchWithValidation, port: 6889, hostname: "127.0.0.1" });
```

### The 422 form server-validation loop

When `POST /api/action/:toolCallId` returns HTTP `422` with a body of `{ error, fieldErrors: [{ path, message }] }`:

- The `VaForm` in `@vuagent/ui` does not clear the filled-in data and does not end the current HITL wait;
- `fieldErrors` are automatically mapped to the matching form fields and highlighted in place;
- When the user edits and submits again, the same `toolCallId` resubmits and wakes the suspended ReAct coroutine on the server.

## 3. Frontend styles and components (`@vuagent/ui`)

In `main.ts`, import styles in the recommended order (`@vuagent/ui/base.css` before `@vuagent/ui/style.css`, so you don't override component defaults) and register the default L0–L3 component mappings:

```ts
import { createApp } from "vue";
import "@vuagent/ui/base.css";
import "@vuagent/ui/style.css";
import { setupDefaultAgentRegistry } from "@vuagent/ui";
import App from "./App.vue";

setupDefaultAgentRegistry();
createApp(App).mount("#app");
```

Mount `<VaAgentChat>` in your page, and use `@event` to sync `HarnessStreamEvent`s such as `suspended` / `resumed` / `tool_call_result` / `usage` to a task board or business dashboard on the side:

```vue
<script setup lang="ts">
import { ref } from "vue";
import {
  VaAgentChat,
  VaTaskBoard,
  type BoardColumn,
  type BoardTask,
} from "@vuagent/ui";
import type { HarnessStreamEvent } from "@vuagent/protocol";

const cols: BoardColumn[] = [
  { id: "todo", title: "To triage" },
  { id: "hitl", title: "Blocked on human" },
  { id: "done", title: "Resumed" },
];
const tasks = ref<BoardTask[]>([
  { id: "ops-1", title: "order-service scale-out approval", columnId: "todo", priority: "high" },
]);

function onChatEvent(ev: HarnessStreamEvent) {
  if (ev.type === "suspended") {
    tasks.value = [{ id: "ops-1", title: "order-service scale-out approval", columnId: "hitl", priority: "high", meta: ev.toolName }];
  } else if (ev.type === "tool_call_result" && ev.toolName === "ops_deploy_scale" && ev.status === "done") {
    tasks.value = [{ id: "ops-1", title: "order-service scale-out approval", columnId: "done", priority: "low", meta: "Ready" }];
  }
}
</script>

<template>
  <div class="layout">
    <main class="chat-pane">
      <VaAgentChat
        api-base-url="http://127.0.0.1:6889"
        session-id="s-ops-live-1"
        @event="onChatEvent"
      />
    </main>
    <aside class="side-pane">
      <VaTaskBoard :columns="cols" :tasks="tasks" />
    </aside>
  </div>
</template>
```

## 4. Fine-tuning board column width in narrow sidebars (L3 Token Hook)

`VaTaskBoard` uses a default minimum column width of `220px` (`grid-auto-columns: minmax(var(--va-board-col-min, 220px), 1fr)`). When the sidebar is narrow (e.g. `340px–420px`) and you want multiple columns side by side without horizontal overflow, override the L3 Token Hook directly:

```css
.side-pane .va-board {
  --va-board-col-min: 145px;
}
```

For more component-level and global Token usage, see [Theming & styling](/en/guide/theming).
