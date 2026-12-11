# Quick start for existing Vue projects

> This guide shows how to quickly add an intelligent agent chat and interaction surface to an existing Vue 3 business system (admin consoles, SaaS platforms, business portals, and the like).

The Vuagent UI layer is designed to be **lightweight, non-intrusive, and strongly typed**, with `vue ^3.5` as the only peer dependency. It does not pollute your existing global styles and coexists seamlessly with Element Plus, Ant Design Vue, Tailwind CSS, and the rest of the mainstream frontend ecosystem.

---

## 1. Install and import global styles

Two installation and distribution options are available; pick according to your team's engineering standards:

::: code-group

```bash [Option A: npm (recommended)]
# Install the UI layer core package
npm i @vuagent/ui
# or with pnpm
pnpm add @vuagent/ui
```

```bash [Option B: shadcn-vue single-file source copy]
# Register the @vuagent registry in the project's components.json
# Files are generated directly into components/ui/<name>/ — you can freely modify the source
npx shadcn-vue add @vuagent/agent-chat
```

:::

### Import design tokens and component styles

Import the styles in the entry file of the existing project (for example `main.ts`):

```ts
// main.ts
import { createApp } from "vue";
import App from "./App.vue";

// 1. Import design tokens (includes light and dark theme variables)
import "@vuagent/ui/tokens.css";
// 2. Import global component styles (not needed with the shadcn source-copy option)
import "@vuagent/ui/styles.css";

const app = createApp(App);
app.mount("#app");
```

> [!NOTE] Styling has exactly two entry points; behavior is settled
> - **Full package install**: `tokens.css` (design tokens) + `styles.css` (full component styles, including the `.va-act` button base class, the `.va-enter-*` / `.va-spotlight` motion classes, and the `.va-glass` surface class). Import these two lines explicitly as shown above and no styles will be missing.
> - **Registry single-file copy** (`npx shadcn-vue add @vuagent/<name>`): the component's own CSS and all of the shared base classes listed above are **inlined automatically** into the copied files, so there is no need to import `styles.css`.
>
> Do not rely on "import only the component JS and let the entry file register styles along the way" — that is an internal library implementation; tree-shaking and the `sideEffects` declaration in your bundler can change the outcome (this exact failure was fixed once in 0.12.1).

> [!TIP] Theme switching
> Design tokens follow `:root` by default. If the existing project supports dark mode, just add `class="dark"` or `data-theme="dark"` to the `<html>` or container node, and all Vuagent components re-skin smoothly and automatically.

---

## 2. Embed the Agent UI (two layouts)

Depending on your business layout, choose **full-page embedding** or **side drawer / modal embedding**.

### Layout A: the ready-made `VaAgentChat` (page-level)

If you need a standalone agent page inside the existing system (for example `/agent-workbench`):

```vue
<!-- views/AgentView.vue -->
<script setup lang="ts">
import { ref } from "vue";
import { VaAgentChat } from "@vuagent/ui";
import type { HarnessStreamEvent } from "@vuagent/ui";

// Backend harness service address to connect to (official server or custom backend)
const apiBaseUrl = "http://localhost:6880";
const currentSessionId = ref("session_demo_01");

// Runtime event passthrough (the single hook for host integration / telemetry: turn_start/usage/suspended/…)
function onAgentEvent(event: HarnessStreamEvent) {
  if (event.type === "usage") console.log("token usage:", event.totalTokens);
}
</script>

<template>
  <div class="agent-page-container">
    <!-- v2: the composer (send/stop/attachments) is built in; zero wiring needed for rendering.
         Telemetry flows through @event; domain actions get dedicated @suspension / @turn-end / @error -->
    <VaAgentChat
      :api-base-url="apiBaseUrl"
      :session-id="currentSessionId"
      title="Business assistant"
      placeholder="Enter a request, e.g. list today's refund orders pending review..."
      @event="onAgentEvent"
    />
  </div>
</template>

<style scoped>
.agent-page-container {
  height: calc(100vh - 64px); /* match the existing system's top bar height */
  display: flex;
  flex-direction: column;
}
</style>
```

---

### Layout B: flexible low-level composition (embedded in a drawer / modal)

If you want the agent as a **side-panel copilot (drawer)** inside the existing business UI, use the core streaming state machine composable `useAgentChat` for custom rendering:

> Just want your own message model, or to reuse the low-level consumers (SSE consumption loop, frame batching) without the state machine? See [Streaming hooks](/en/guide/streaming-hooks).

```vue
<!-- components/CopilotDrawer.vue -->
<script setup lang="ts">
import { ref } from "vue";
import { useAgentChat, VaAgentRenderer, VaComposer } from "@vuagent/ui";

const props = defineProps<{
  visible: boolean;
}>();

const emit = defineEmits(["update:visible"]);

const inputPrompt = ref("");

// Initialize the streaming state machine (consumes the HarnessStreamEvent vocabulary sent directly by the server:
// text / thought chain / card lifecycle are all built in; HITL suspensions materialize automatically as component blocks rendered via the registry)
const { messages, isStreaming, sendMessage, submitAction, abort } = useAgentChat({
  apiBaseUrl: "http://localhost:6880",
  sessionId: "copilot_drawer_session",
  onError: (err) => {
    console.error("Agent interaction error:", err);
  },
});

// Send a user instruction (permission: "review" gates high-risk operations behind approval)
// Empty-value guard / Enter-to-send / clear-after-send are all built into VaComposer;
// duplicate sends while streaming are silently rejected by the state machine (isStreaming guard); the busy-state stop button calls abort
async function handleSend(prompt: string) {
  await sendMessage(prompt, {
    mode: "ask",
    permission: "review",
  });
}

</script>

<template>
  <div v-if="visible" class="copilot-drawer">
    <div class="drawer-header">
      <h3>AI business copilot</h3>
      <button @click="emit('update:visible', false)">Close</button>
    </div>

    <!-- Message list -->
    <div class="drawer-body">
      <div v-for="msg in messages" :key="msg.id" :class="['message-row', msg.role]">
        <div class="avatar">{{ msg.role === 'user' ? '👤' : '🤖' }}</div>
        
        <div class="message-content">
          <!-- 0. User message: the runtime carries the raw text on content (no blocks) -->
          <div v-if="msg.role === 'user' && msg.content" class="text-bubble">{{ msg.content }}</div>

          <!-- 1. Assistant message: thought chain (dedicated thought block) and body text (text block) render in block order -->
          <template v-if="msg.role !== 'user'" v-for="block in msg.blocks ?? []" :key="block.id">
            <details v-if="block.kind === 'thought'" class="thought">{{ block.content }}</details>
            <div v-else-if="block.kind === 'text'" class="text-bubble">{{ block.content }}</div>

            <!-- 2. Structured mixed blocks (plans, approval gates, business cards) -->
            <VaAgentRenderer
              v-else-if="block.kind === 'component'"
              :component-name="block.componentName"
              :tool-call-id="block.toolCallId"
              :args="block.args"
              :status="block.status"
              :result="block.result"
              :on-submit-action="(payload) => submitAction(block.toolCallId, payload)"
            />
          </template>
        </div>
      </div>
    </div>

    <!-- Bottom input area: the VaComposer component has Enter-to-send and clear-after-send built in;
         when busy the send button automatically becomes a stop button (ends the in-flight turn) — no dual-state button needed in the host -->
    <div class="drawer-footer">
      <VaComposer
        v-model:text="inputPrompt"
        :busy="isStreaming"
        placeholder="Ask the copilot or assign a task..."
        @send="handleSend"
        @stop="abort"
      />
    </div>
  </div>
</template>

<style scoped>
.copilot-drawer {
  position: fixed;
  right: 0;
  top: 0;
  bottom: 0;
  width: 480px;
  background: var(--va-color-surface, #ffffff);
  box-shadow: -4px 0 24px rgba(0, 0, 0, 0.1);
  display: flex;
  flex-direction: column;
  z-index: 1000;
}
.drawer-header {
  padding: 16px;
  border-bottom: 1px solid var(--va-color-border, #e5e7eb);
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.drawer-footer {
  padding: 16px;
  border-top: 1px solid var(--va-color-border, #e5e7eb);
}
</style>
```

---

## 3. Capability visibility and troubleshooting: who decides what the agent can use and what the frontend renders

Tool and component visibility is governed by **four orthogonal, layer-by-layer mechanisms** (① decides existence → ② decides availability → ③ decides per-turn availability → ④ decides rendering and interactivity). When troubleshooting, work through the layers in order:

| Layer | Mechanism | Semantics | Troubleshooting signal |
|---|---|---|---|
| ① bootstrap trimming | `createHarnessServer({ builtInTools: { include / exclude } })` | Deployment shape decides existence: trimmed built-in tools never enter the registry, the system-prompt tool catalog, or `/api/tools` — absent from the model's vocabulary | Startup logs print the trimmed list; at runtime, `PATCH /api/tools/:name` returns **404** for them (changing the shape requires a restart) |
| ② runtime enable/disable | `PATCH /api/tools/:name` + the console tools page | Registered but disabled (visible, restorable at any time) | Visible in `/api/tools` with `enabled=false` |
| ③ request-level constraint | `AgentTurnRequest.allowedTools / disabledTools` | Intersection / union that applies to this turn only | No matching `tool_call` in that turn's event stream |
| ④ frontend render policy | `VaAgentChat`'s `components.allow / deny` + `features.*` | Decides rendering and interactivity (history-restored blocks pass through the same gate) | The block renders as a fallback card (fallback) or not at all (hidden) |

### Built-in component gating (per instance)

`VaAgentChat` / `VaMessageStream` support instance-level render gates — policy is configuration, not global registry mutation, so multiple instances on one page can each carry their own policy:

```vue
<VaAgentChat
  :components="{ deny: ['ui_code_diff', 'ui_task_board'], onBlocked: 'fallback' }"
  :features="{ thought: true }"
/>
```

- Use `allow` / `deny` — pick one (if both are set, `deny` wins); by default everything is allowed;
- Rendering and interactivity of excluded components are blocked together (fixed in v0.14 so `deny` takes real effect: previously only submission was locked while the card still rendered in full);
- `onBlocked` has two modes: `"fallback"` (default — the fallback card stays visible and diagnosable) / `"hidden"` (the block is not rendered at all);
- **HITL exit exemption**: L1/L2 built-in interactive cards such as `ui_approval_card` / `ui_form` are not affected by allow/deny — they are the only human exit for a suspension, and hiding them leaves the suspension dangling until the server times out;
- `ui_terminal_log` is a direct-card **event** (rendered by the console data domain), **not** a registry component name, and does not participate in `components.deny`; listing it there causes no error, but it has no effect either.

> If you want extra user awareness of suspensions (notifications / analytics), just listen to `@suspension` — rendering is already built in:
>
> ```vue
> <VaAgentChat @suspension="(s) => notify(`Suspended: ${s.toolName}`)" />
> ```

---

## 4. Connect the backend harness

Both `VaAgentChat` and `useAgentChat` require an `apiBaseUrl`. You have two options:
1. **Use the official, production-ready `@vuagent/server`**: see the [official harness server guide](/en/server/overview) — start it locally with one command or deploy with Docker;
2. **Connect your company's existing Python / Go / Java backend**: see the [custom backend guide](/en/protocol/custom-backend) — the backend only needs to emit a standard SSE event stream conforming to `@vuagent/protocol`.

---

## 5. Next steps: wire in business-specific capabilities

Plain conversation is only the starting point. The real productivity of an AI agent comes from **combining the business system's own tools and pages**.
Keep reading:
👉 [Wire in project-specific tools and custom UI](/en/guide/custom-tools-and-ui)
