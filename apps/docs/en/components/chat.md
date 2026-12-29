<script setup lang="ts">
import { ref } from "vue";
import {
  VaThinkingLoader,
  VaStreamAnswer,
  VaMessageActions,
  VaComposer,
  VaDock,
  VaQueueDock,
  VaConversationHeader,
  VaEmptyHero,
  VaModelPicker,
  VaSessionManager,
  VaSessionTree,
  VaCommentThread,
  VaUserBubble,
  VaThoughtBox,
  VaAssistantTurn,
  VaTurnList,
  VaTurnRail,
  VaMarkdown,
  VaToolCallCard,
} from "@vuagent/ui";
import type {
  TurnItem,
  TurnRailItem,
  UserAttachment,
  TurnBlockItem,
  ActionCardItem,
} from "@vuagent/ui";

const sampleAnswer = "Vue 3.5 ships a brand-new reactivity refactor that cuts memory usage by 56% and improves hydration speed by 10% in large SSR scenarios. It also introduces the stable useTemplateRef() and Reactive Props Destructure syntax.";

const composerText = ref("");

function handleComposerSend(content: string) {
  alert(`Send triggered: ${content}`);
  composerText.value = "";
}

/* ---------- 5. VaDock ---------- */
const dockPanes = ref([
  {
    tabs: [
      { id: "files", label: "File changes" },
      { id: "terminal", label: "Terminal" },
      { id: "preview", label: "Preview" },
    ],
    activeId: "files",
  },
]);
const dockRatio = ref(0.55);
const dockFullscreen = ref<number | null>(null);

function handleDockSelect(paneIndex: number, tabId: string) {
  const pane = dockPanes.value[paneIndex];
  if (pane) pane.activeId = tabId;
}
function handleDockClose(paneIndex: number, tabId: string) {
  const pane = dockPanes.value[paneIndex];
  if (!pane) return;
  const idx = pane.tabs.findIndex((tab) => tab.id === tabId);
  if (idx === -1) return;
  pane.tabs.splice(idx, 1);
  if (pane.activeId === tabId) {
    pane.activeId = pane.tabs[idx]?.id ?? pane.tabs[idx - 1]?.id ?? "";
  }
}
function handleDockSplit() {
  if (dockPanes.value.length > 1) return;
  dockPanes.value.push({
    tabs: [{ id: "checkpoint", label: "Checkpoints" }],
    activeId: "checkpoint",
  });
  dockRatio.value = 0.55;
}
function handleDockUnsplit() {
  dockPanes.value = dockPanes.value.slice(0, 1);
  dockFullscreen.value = null;
}
function handleDockFullscreen(paneIndex: number | null) {
  dockFullscreen.value = paneIndex;
}
function handleDockResize(ratio: number) {
  dockRatio.value = ratio;
}
function handleDockCollapse() {
  alert("Requested collapsing the whole right panel (the host can collapse the sidebar here)");
}

/* ---------- 6. VaQueueDock ---------- */
const queueItems = ref([
  { id: "q-1", text: "Add dark-mode regression cases for chat bubbles" },
  { id: "q-2", text: "Update the API docs' sample responses to the v2 protocol format" },
  { id: "q-3", text: "Investigate the Node 18 compatibility warnings in CI" },
]);

function handleQueueSendNow(index: number) {
  const item = queueItems.value[index];
  if (!item) return;
  queueItems.value.splice(index, 1);
  queueItems.value.unshift(item);
}
function handleQueueRemove(index: number) {
  queueItems.value.splice(index, 1);
}
function handleQueueEdit(index: number, text: string) {
  const item = queueItems.value[index];
  if (item) item.text = text;
}

/* ---------- 7. VaConversationHeader ---------- */
const headerTitle = ref("Refactor the order export service");
const headerActiveView = ref("chat");
const headerViews = [
  { id: "chat", label: "Chat" },
  { id: "trajectory", label: "Trajectory" },
];

function handleHeaderRename(title: string) {
  headerTitle.value = title;
}

/* ---------- 8. VaEmptyHero ---------- */
const heroWorkspaces = ref([
  { id: "ws-core", name: "vuagent-core", path: "~/code/vuagent-core" },
  { id: "ws-docs", name: "docs-site", path: "~/code/vuagent-docs" },
  { id: "ws-lab", name: "experiment-lab", path: "~/code/experiment-lab" },
]);

function handleHeroCreateSession(workspaceId: string) {
  const ws = heroWorkspaces.value.find((w) => w.id === workspaceId);
  alert(`Will create a new session under workspace "${ws?.name ?? workspaceId}"`);
}
function handleHeroCreateWorkspace() {
  alert("New workspace triggered (the host can show a native directory picker)");
}

/* ---------- 9. VaModelPicker ---------- */
const pickerModels = [
  { id: "deepseek-chat", name: "DeepSeek Chat", tag: "Recommended", provider: "DeepSeek", model: "deepseek-chat" },
  { id: "deepseek-reasoner", name: "DeepSeek Reasoner", tag: "Deep thinking", provider: "DeepSeek", model: "deepseek-reasoner" },
  { id: "gpt-4o", name: "GPT-4o", tag: "General", provider: "OpenAI", model: "gpt-4o" },
  { id: "claude-sonnet-4", name: "Claude Sonnet 4", provider: "Anthropic", model: "claude-sonnet-4" },
];
const pickerSelected = ref("deepseek-chat");

/* ---------- 10. VaSessionManager ---------- */
const smNow = Date.now();
const smSessions = ref([
  { id: "s-101", title: "Refactor the order export service", createdAt: smNow - 86_400_000 * 2, updatedAt: smNow - 300_000, archived: false },
  { id: "s-102", title: "Investigate SSR hydration warnings", createdAt: smNow - 86_400_000, updatedAt: smNow - 7_200_000, archived: false },
  { id: "s-103", title: "", createdAt: smNow - 3_600_000, updatedAt: smNow - 1_800_000, archived: false },
  { id: "s-104", title: "Legacy homepage performance tuning", createdAt: smNow - 86_400_000 * 9, updatedAt: smNow - 86_400_000 * 8, archived: true },
]);
const smActiveId = ref("s-101");

function handleSmSelect(id: string) {
  smActiveId.value = id;
}
function handleSmCreate() {
  const id = `s-${Date.now()}`;
  smSessions.value.unshift({ id, title: "", createdAt: Date.now(), updatedAt: Date.now(), archived: false });
  smActiveId.value = id;
}
function handleSmRename(id: string, title: string) {
  const target = smSessions.value.find((item) => item.id === id);
  if (target) {
    target.title = title;
    target.updatedAt = Date.now();
  }
}
function handleSmArchive(id: string, archived: boolean) {
  const target = smSessions.value.find((item) => item.id === id);
  if (target) {
    target.archived = archived;
    target.updatedAt = Date.now();
  }
}
function handleSmRemove(id: string) {
  smSessions.value = smSessions.value.filter((item) => item.id !== id);
}

/* ---------- 11. VaSessionTree ---------- */
const treeNow = Date.now();
const treeWorkspaces = ref([
  { id: "ws-core", name: "vuagent-core", description: "Core runtime" },
  { id: "ws-docs", name: "docs-site", description: "Docs and website" },
]);
const treeSessions = ref([
  { id: "st-1", title: "Refactor the order export service", workspaceId: "ws-core", createdAt: treeNow - 3_600_000, updatedAt: treeNow - 300_000, archived: false, running: true, waitingApproval: false, pinned: true },
  { id: "st-2", title: "Wire the approval flow into vaConfirm", workspaceId: "ws-core", createdAt: treeNow - 7_200_000, updatedAt: treeNow - 1_800_000, archived: false, running: false, waitingApproval: true, pinned: false },
  { id: "st-3", title: "Dark theme regression testing", workspaceId: "ws-core", createdAt: treeNow - 86_400_000, updatedAt: treeNow - 3_600_000, archived: false, running: false, waitingApproval: false, pinned: false },
  { id: "st-4", title: "Migrate component docs to VitePress", workspaceId: "ws-docs", createdAt: treeNow - 86_400_000 * 2, updatedAt: treeNow - 86_400_000, archived: false, running: false, waitingApproval: false, pinned: false },
]);
const treeArchived = ref([
  { id: "st-9", title: "Legacy homepage performance tuning", workspaceId: "ws-core", createdAt: treeNow - 86_400_000 * 9, updatedAt: treeNow - 86_400_000 * 8, archived: true, running: false, waitingApproval: false, pinned: false },
]);
const treeCurrentWorkspaceId = ref("ws-core");
const treeCurrentSessionId = ref("st-1");

function handleTreeSelectSession(id: string) {
  treeCurrentSessionId.value = id;
}
function handleTreeCreateSession(workspaceId: string) {
  const id = `st-${Date.now()}`;
  treeSessions.value.push({
    id,
    title: "",
    workspaceId,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    archived: false,
    running: false,
    waitingApproval: false,
    pinned: false,
  });
  treeCurrentSessionId.value = id;
  treeCurrentWorkspaceId.value = workspaceId;
}
function handleTreeCreateWorkspace(name: string) {
  const id = `ws-${Date.now()}`;
  treeWorkspaces.value.push({ id, name });
}
function handleTreeRemoveWorkspace(id: string) {
  treeWorkspaces.value = treeWorkspaces.value.filter((ws) => ws.id !== id);
}
function handleTreeTogglePin(id: string) {
  const target = treeSessions.value.find((item) => item.id === id);
  if (target) target.pinned = !target.pinned;
}
function handleTreeRename(id: string, title: string) {
  const target =
    treeSessions.value.find((item) => item.id === id) ??
    treeArchived.value.find((item) => item.id === id);
  if (target) {
    target.title = title;
    target.updatedAt = Date.now();
  }
}
function handleTreeArchive(id: string, archived: boolean) {
  if (archived) {
    const idx = treeSessions.value.findIndex((item) => item.id === id);
    if (idx !== -1) {
      const [moved] = treeSessions.value.splice(idx, 1);
      if (moved) {
        moved.archived = true;
        treeArchived.value.push(moved);
      }
    }
  } else {
    const idx = treeArchived.value.findIndex((item) => item.id === id);
    if (idx !== -1) {
      const [moved] = treeArchived.value.splice(idx, 1);
      if (moved) {
        moved.archived = false;
        treeSessions.value.push(moved);
      }
    }
  }
}
function handleTreeRemove(id: string) {
  treeSessions.value = treeSessions.value.filter((item) => item.id !== id);
  treeArchived.value = treeArchived.value.filter((item) => item.id !== id);
}

/* ---------- 12. VaCommentThread ---------- */
const threadBase = Date.now();
const threadComments = ref([
  { id: "cm-1", author: "Vuagent", role: "Agent", initials: "V", text: "I drafted a release note focusing on queued messages and the dock split-screen experience — please review.", createdAt: threadBase - 26 * 60_000, pending: true },
  { id: "cm-2", author: "Zhang Bei", role: "Engineer", initials: "Z", text: "The jump-to-top animation for queued messages is silky. Add a line to the release note: \"messages can keep queueing while running\".", createdAt: threadBase - 12 * 60_000, pending: false },
  { id: "cm-3", author: "Li Qing", role: "Reviewer", initials: "Q", text: "Remember to state clearly that the split ratio drags between 20% and 80%.", createdAt: threadBase - 5 * 60_000, pending: false },
]);

function handleThreadSubmit(text: string) {
  threadComments.value.push({
    id: `cm-${Date.now()}`,
    author: "Zhang Bei",
    role: "Engineer",
    initials: "Z",
    text,
    createdAt: Date.now(),
    pending: false,
  });
}
function handleThreadAdopt(id: string) {
  const target = threadComments.value.find((item) => item.id === id);
  if (target) {
    target.pending = false;
    target.role = "Adopted";
  }
}
function handleThreadRewrite(id: string) {
  alert(`Requested the agent to rewrite draft: ${id}`);
}
function handleThreadDiscard(id: string) {
  threadComments.value = threadComments.value.filter((item) => item.id !== id);
}

/* ---------- 13. VaUserBubble ---------- */
const ubTrendSvg =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='320' height='180'%3E%3Crect width='100%25' height='100%25' fill='%23eef2ff'/%3E%3Crect x='36' y='96' width='40' height='56' rx='6' fill='%23a5b4fc'/%3E%3Crect x='96' y='64' width='40' height='88' rx='6' fill='%23818cf8'/%3E%3Crect x='156' y='84' width='40' height='68' rx='6' fill='%236366f1'/%3E%3Crect x='216' y='40' width='40' height='112' rx='6' fill='%234f46e5'/%3E%3C/svg%3E";
const ubAttachments = ref<UserAttachment[]>([
  { kind: "image", name: "last-week-order-trend.png", size: 86_400, dataUrl: ubTrendSvg },
  { kind: "file", name: "order-export-api-v1.pdf", size: 1_862_415 },
]);

/* ---------- 14. VaThoughtBox ---------- */
const tbThoughtText =
  "The user wants to optimize the peak memory of order export: first confirm the current implementation concatenates the full CSV string in one go (~400MB for 500k rows), then check whether the dependencies already offer streaming write capability, and finally decide to rebuild the export pipeline around \"batched flushing + backpressure listening\".";
const tbLiveExpanded = ref(true);
const tbDoneExpanded = ref(false);
const tbSummaryOn = ref(true);

/* ---------- 15. VaAssistantTurn ---------- */
const atThoughtExpanded = ref(true);
const atProcessCollapsed = ref(false);
const atContent =
  "Conclusion: switch the export endpoint to a streaming response, flush the buffer every 5,000 rows, and peak memory should drop from ~400MB to under 30MB.";
const atCards: ActionCardItem[] = [
  {
    id: "tc-search",
    type: "tool_call",
    data: {
      name: "search_web",
      summary: "Search for proven streaming CSV export patterns",
      status: "success",
      args: { query: "nodejs http chunked csv export", limit: 5 },
      result: { pattern: "res.write(chunk) + backpressure", refs: 5 },
      duration: 842,
    },
  },
];
const atBlocks: TurnBlockItem[] = [
  { kind: "text", content: "I've reviewed the current implementation: the endpoint builds the whole CSV as one big string before returning it — exactly the source of the memory peak. Here are the community patterns I found and the rework steps:" },
  { kind: "card", cardId: "tc-search" },
  { kind: "text", content: "## Rework plan\n\n- Switch the export endpoint to a **chunked streaming response**, pushing rows as they are generated\n- Flush the buffer every `5,000` rows, cutting peak memory from ~400MB to under 30MB\n- The frontend receives chunks via ReadableStream, saving as it downloads and triggering the browser save" },
];
const atLastAction = ref("(No action yet — try copy / regenerate / thumbs up/down)");

function handleAtRegenerate() {
  atLastAction.value = "Regeneration of this turn requested";
}
function handleAtCopy(text: string) {
  atLastAction.value = `Body copied (${text.length} chars)`;
}
function handleAtFeedback(kind: "up" | "down" | null, reason?: string) {
  atLastAction.value =
    kind === "up"
      ? "Thumbed up this answer"
      : kind === "down"
        ? `Thumbed down${reason ? ` (reason: ${reason})` : ""}`
        : "Feedback cleared";
}

/* ---------- 16. VaTurnList ---------- */
const tlTurns = ref<TurnItem[]>([
  {
    id: "turn-1",
    role: "user",
    content: "Convert order export to streaming download for me — it has to hold 500k rows in one go; the API doc is attached below.",
    attachments: [{ kind: "file", name: "order-export-api-v1.pdf", size: 1_862_415 }],
    avatar: "Z",
  },
  {
    id: "turn-2",
    role: "assistant",
    thought: "First confirm the response structure from the API doc, then research proven Node streaming write patterns, and finally evaluate frontend chunked-download compatibility.",
    thoughtDuration: 2.4,
    thoughtExpanded: true,
    processCollapsed: false,
    toolCount: 2,
    avatar: "bot",
    blocks: [
      { kind: "thought", content: "Read the doc first to understand the endpoint design" },
      { kind: "text", content: "I've read the doc: the current endpoint builds the whole CSV as one big string before returning it — exactly the source of the memory peak. Rework direction:" },
      { kind: "card", cardId: "tc-stream" },
      { kind: "thought", content: "With streaming responses, the frontend saves as it receives via fetch's ReadableStream" },
      { kind: "text", content: "Switch the endpoint to a `Transfer-Encoding: chunked` streaming response; the frontend uses fetch's ReadableStream to save as it receives, cutting peak memory by over 90%." },
    ],
    cards: [
      {
        id: "tc-stream",
        type: "tool_call",
        data: {
          name: "search_web",
          summary: "Search Node streaming CSV export patterns",
          status: "success",
          args: { query: "nodejs http chunked csv export", limit: 5 },
          result: { pattern: "res.write(chunk) + backpressure", refs: 5 },
          duration: 690,
        },
      },
    ],
  },
  {
    id: "turn-3",
    role: "user",
    content: "Can the progress bar update while downloading? Users should ideally see the exported row count in real time.",
    avatar: "Z",
  },
  {
    id: "turn-4",
    role: "assistant",
    content: "Yes. A streaming response can't know the total row count, so we refresh the exported row count per batch via a custom `X-Exported-Rows` response header; the frontend listens and updates the progress bar, then triggers the browser save when done.",
    thought: "The key to the progress bar is the display strategy when the total is unknown: show \"N rows exported\" instead of a percentage, avoiding a full-table pre-scan on the server.",
    thoughtDuration: 1.6,
    thoughtExpanded: false,
    processCollapsed: true,
    toolCount: 4,
    avatar: "bot",
  },
]);
const tlStatus = ref("(Try the action bar, thought details or summary bar on an answer)");

function handleTlRegenerate(turnId: string) {
  tlStatus.value = `Regeneration triggered for turn ${turnId}`;
}
function handleTlCopy(text: string, turnId: string) {
  tlStatus.value = `Copied the body of turn ${turnId} (${text.length} chars)`;
}
function handleTlFeedback(turnId: string, kind: "up" | "down" | null, reason?: string) {
  const label =
    kind === "up"
      ? "thumb up"
      : kind === "down"
        ? `thumb down${reason ? ` (reason: ${reason})` : ""}`
        : "feedback cleared";
  tlStatus.value = `Turn ${turnId} received feedback: ${label}`;
}
function handleTlThoughtExpanded(turnId: string, expanded: boolean) {
  const target = tlTurns.value.find((item) => item.id === turnId);
  if (target) target.thoughtExpanded = expanded;
  tlStatus.value = `Turn ${turnId} thought details ${expanded ? "expanded" : "collapsed"}`;
}
function handleTlProcessCollapsed(turnId: string, collapsed: boolean) {
  const target = tlTurns.value.find((item) => item.id === turnId);
  if (target) target.processCollapsed = collapsed;
  tlStatus.value = `Turn ${turnId} process ${collapsed ? "collapsed into the summary bar" : "expanded to the full process"}`;
}

/* ---------- 17. VaMarkdown ---------- */
const mdRichContent = [
  "## Order export rework — review conclusion",
  "",
  "The overall plan is feasible. Focus on these three points before landing:",
  "",
  "- **Streaming writes**: the server calls `write()` batch by batch, avoiding one big concatenated string",
  "- **Backpressure handling**: listen for the `drain` event so the memory buffer doesn't bounce back",
  "- **Resumable transfer**: support `Range` requests so weak-network retries don't start over",
  "",
  "> Review reminder: during the gray release, roll out to 5% of traffic first and watch P99 latency; switch fully once it's stable.",
  "",
  "```ts",
  "export function createExportStream(rows: OrderRow[]) {",
  "  const stream = new TransformStream<OrderRow, Uint8Array>();",
  "  // Flush every 5,000 rows to cap peak memory",
  "  return stream.readable.pipeThrough(batch(rows, 5000));",
  "}",
  "```",
  "",
  "| Metric | Before | After |",
  "| --- | --- | --- |",
  "| Peak memory | ~400 MB | < 30 MB |",
  "| Time to first byte | 8.2s | 0.4s |",
  "| Single-run limit | 50k rows | 500k rows |",
  "",
  "Full protocol details at https://vuagent.example.com/docs/export-stream",
].join("\n");
const mdStreamingContent = "Generating the review conclusion: the core rework points are confirmed; computing the before/after metrics…";
/* ---------- 18. VaTurnRail ---------- */
const railScrollRef = ref<HTMLElement | null>(null);
const railActive = ref("");
const railTurns = [
  { id: "rail-1", role: "user", content: "Extract the console's SSE consumption loop into a shared module — why should frame coalescing key by turn? List the differences and risks of the two implementations first, then give the migration order." },
  { id: "rail-2", role: "assistant", content: "Extracted runtime/sse and runtime/useDeltaBuffer: SSE parsing covers cross-chunk half packets, CRLF, and multi-line data merging; frame coalescing keys by turn so parallel sessions don't interleave characters. Migration order: parsing layer → coalescing layer → console wiring." },
  { id: "rail-3", role: "user", content: "How do I quickly jump back to a specific question in a long session? Right now I can only scroll to find it — after dozens of turns it's impossible to locate." },
  { id: "rail-4", role: "assistant", content: "Introducing VaTurnRail: a column of turn markers on the right — click or press ↑/↓/Home/End to jump straight to a turn; the current turn auto-highlights while scrolling, and hovering shows a \"#N + text\" preview card." },
  { id: "rail-5", role: "user", content: "Will the rail overflow when there are many turns? And will it clash with the \"back to bottom\" button on narrow screens?" },
  { id: "rail-6", role: "assistant", content: "The rail caps at 52vh and scrolls internally beyond that; when turns ≤ minItems the whole rail hides itself, so a single-turn conversation shows no noise. Narrow screens are the host's call — this demo hides it at ≤720px." },
  { id: "rail-7", role: "user", content: "Does jumping conflict with stick-to-bottom following? If I click an old turn during streaming output, will I get dragged back to the bottom?" },
  { id: "rail-8", role: "assistant", content: "No conflict: jumping only writes scrollTop; the scroll container releases bottom-pinning as soon as it detects you're off the bottom, so streaming content keeps appending without stealing the viewport. Following only resumes when you click \"back to bottom\"." },
];
const railItems: TurnRailItem[] = railTurns
  .filter((turn) => turn.role === "user")
  .map((turn) => ({ id: turn.id, label: turn.content, role: "user" as const }));
</script>

# Chat components

> Interaction components purpose-built for modern AI conversation interfaces: from thinking-chain motion during reasoning and progressive streaming typewriter rendering, to the message action bar and a full-featured composer.

---

## 1. VaThinkingLoader — Thinking-phase carousel loader

Shows staged status rotation and micro-motion while the model is in its reasoning (thinking) phase, easing the user's waiting anxiety.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Thinking state preview</div>
  <VaThinkingLoader
    :phases="['Analyzing user intent...', 'Searching knowledge bases and schemas...', 'Planning the tool execution chain...']"
    :interval="2000"
    loop
  />
</div>

### Code example

```vue
<template>
  <VaThinkingLoader
    :phases="['Analyzing intent...', 'Searching related docs...', 'Generating the final plan...']"
    :interval="2000"
    loop
  />
</template>
```

---

## 2. VaStreamAnswer — Streaming typewriter

Streams long text out character by character at a given pace, with a smooth typewriter cursor.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Streaming text rendering preview</div>
  <VaStreamAnswer
    :source="sampleAnswer"
    :interval="40"
    auto-play
  />
</div>

### Code example

```vue
<template>
  <VaStreamAnswer
    :source="fullText"
    :interval="40"
    auto-play
  />
</template>
```

---

## 3. VaMessageActions — Message action bar

Provides copy-body, regenerate, multi-version switching, and thumbs up/down quality feedback.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Message feedback action bar</div>
  <div style="padding: 12px; background: var(--va-color-surface-soft, #f8fafc); border-radius: 8px;">
    <p style="margin: 0 0 12px 0;">This is a sample assistant reply...</p>
    <VaMessageActions
      text="This is a sample assistant reply..."
      :versions="2"
      @copy="() => alert('Copied to clipboard')"
      @regenerate="() => alert('Regeneration triggered')"
    />
  </div>
</div>

---

## 4. VaComposer — Rich interactive composer

A conversation input component integrating typing, quick commands, a send button, and state linkage.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Composer preview</div>
  <VaComposer
    v-model="composerText"
    placeholder="Type your business request, press Enter to send..."
    @send="handleComposerSend"
  />
</div>

---

## 5. VaDock — Dock panel

Right-side dock container: capsule tab bar + up to two split panes (divider drags between 20%–80%) + fullscreen and collapse; pane content is injected by the host through the `#pane` scoped slot.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Right dock panel: tab switching, split and fullscreen</div>
  <div style="height: 320px; border: 1px solid var(--va-color-border, #e5e7eb); border-radius: 10px; overflow: hidden;">
    <VaDock
      :panes="dockPanes"
      :ratio="dockRatio"
      :fullscreen-pane="dockFullscreen"
      @select="handleDockSelect"
      @close="handleDockClose"
      @split="handleDockSplit"
      @unsplit="handleDockUnsplit"
      @fullscreen="handleDockFullscreen"
      @resize="handleDockResize"
      @collapse="handleDockCollapse"
    >
      <template #pane="{ paneIndex, tabId }">
        <div style="padding: 14px 16px; font-size: 13px; line-height: 1.9;">
          <template v-if="tabId === 'files'">
            <p style="margin: 0;">apps/chat/src/QueueDock.vue <span style="color: #16a34a;">+36</span> <span style="color: #dc2626;">−4</span></p>
            <p style="margin: 0;">packages/ui/src/components/dock/VaDock.vue <span style="color: #16a34a;">+12</span> <span style="color: #dc2626;">−9</span></p>
          </template>
          <p v-else-if="tabId === 'terminal'" style="margin: 0;">$ pnpm test --filter chat<br />✓ 42 passed (3.1s)</p>
          <p v-else-if="tabId === 'preview'" style="margin: 0;">Preview server started: http://localhost:4173/chat</p>
          <p v-else-if="tabId === 'checkpoint'" style="margin: 0;">cp-07 · Split the approval state machine (3 minutes ago)</p>
          <p v-else style="margin: 0;">Pane {{ paneIndex + 1 }} · {{ tabId ? `Tab "${tabId}"` : "Empty pane (click \"＋\" to add)" }}</p>
        </div>
      </template>
    </VaDock>
  </div>
</div>

---

## 6. VaQueueDock — Task queue dock

A queued-message dock that keeps accepting new tasks while the Agent is running: supports jumping the queue to the top, inline editing, and removal — making "what's next" obvious at a glance.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Queued messages: jump to top, inline edit and remove</div>
  <div style="padding: 12px; background: var(--va-color-surface-soft, #f8fafc); border-radius: 8px;">
    <VaQueueDock
      :items="queueItems"
      @send-now="handleQueueSendNow"
      @edit="handleQueueEdit"
      @remove="handleQueueRemove"
    />
    <p v-if="queueItems.length === 0" style="margin: 10px 0 0; font-size: 13px;">The queue is empty — no pending messages after this run finishes.</p>
  </div>
</div>

---

## 7. VaConversationHeader — Conversation header

The header of the central conversation area: inline-renamable title, view tabs switching between chat/trajectory, plus a running-timer badge and a pending-approval red dot.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Conversation header: running badge, pending approval and view switching</div>
  <div style="padding: 10px 12px; border: 1px solid var(--va-color-border, #e5e7eb); border-radius: 10px;">
    <VaConversationHeader
      v-model:activeView="headerActiveView"
      :title="headerTitle"
      :views="headerViews"
      :running="true"
      elapsed-label="01:24"
      :waiting-approval="true"
      @rename="handleHeaderRename"
    />
    <p style="margin: 10px 4px 2px; font-size: 12px;">Current view: {{ headerActiveView }} · click the title to rename it</p>
  </div>
</div>

---

## 8. VaEmptyHero — Empty-state hero

The onboarding hero for empty sessions: clicking a workspace card creates a new session under it, and the dashed card triggers workspace creation.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Empty-state hero: pick a workspace to start a session</div>
  <VaEmptyHero
    :workspaces="heroWorkspaces"
    @create-session="handleHeroCreateSession"
    @create-workspace="handleHeroCreateWorkspace"
  />
</div>

---

## 9. VaModelPicker — Model picker

A model selection menu: trigger button + keyboard-navigable dropdown list; pass providers and models group automatically by vendor.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Model selection menu: grouped by provider</div>
  <div style="display: flex; align-items: center; gap: 16px; flex-wrap: wrap;">
    <VaModelPicker
      v-model:selected="pickerSelected"
      :models="pickerModels"
      align="left"
    />
    <span style="font-size: 13px;">Selected: <strong>{{ pickerSelected }}</strong></span>
  </div>
</div>

---

## 10. VaSessionManager — Session manager

A session management dropdown: active/archived groups, with create, inline rename, archive/restore, and delete with double confirmation.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Session management dropdown: active/archived groups</div>
  <div style="padding: 12px; background: var(--va-color-surface-soft, #f8fafc); border-radius: 8px;">
    <VaSessionManager
      :sessions="smSessions"
      :active-id="smActiveId"
      @select="handleSmSelect"
      @create="handleSmCreate"
      @rename="handleSmRename"
      @archive="handleSmArchive"
      @remove="handleSmRemove"
    />
  </div>
</div>

---

## 11. VaSessionTree — Session tree

The session sidebar: workspaces as flat group headers with sessions listed in one column; row status dots (running pulse / pending-approval red dot) and pin icons are obvious at a glance, with search, creation, and an archive section. With `collapsible`, workspace groups can fold — groups with sessions start expanded, empty groups (no sessions) start collapsed, and an empty group auto-expands when it gains its first session.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Session sidebar: workspace groups and status markers</div>
  <div style="min-height: 400px; border: 1px solid var(--va-color-border, #e5e7eb); border-radius: 10px;">
    <VaSessionTree
      :workspaces="treeWorkspaces"
      :sessions="treeSessions"
      :archived="treeArchived"
      :current-workspace-id="treeCurrentWorkspaceId"
      :current-session-id="treeCurrentSessionId"
      new-session
      searchable
      @select-session="handleTreeSelectSession"
      @create-session="handleTreeCreateSession"
      @create-workspace="handleTreeCreateWorkspace"
      @remove-workspace="handleTreeRemoveWorkspace"
      @toggle-pin="handleTreeTogglePin"
      @rename="handleTreeRename"
      @archive="handleTreeArchive"
      @remove="handleTreeRemove"
    />
  </div>
</div>

---

## 12. VaCommentThread — Comment / annotation thread

A review annotation thread: agent-drafted pending items come with adopt / rewrite / discard actions, and human comments publish quickly with ⌘/Ctrl+Enter.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Comment thread: agent drafts awaiting review</div>
  <div style="padding: 12px; background: var(--va-color-surface-soft, #f8fafc); border-radius: 8px;">
    <VaCommentThread
      :comments="threadComments"
      :max-height="320"
      placeholder="Add your thoughts on this round of changes, ⌘/Ctrl+Enter to publish..."
      @submit="handleThreadSubmit"
      @adopt="handleThreadAdopt"
      @rewrite="handleThreadRewrite"
      @discard="handleThreadDiscard"
    />
  </div>
</div>

---

## 13. VaUserBubble — User message bubble

The user question bubble: right-aligned question body, with avatar (text / `icon` / image URL) and multimodal attachments — images preview instantly as thumbnails via `dataUrl`/`url`, generic files list as capsule tags; `attachments` accepts `UserAttachment[]`.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">User message bubble: multimodal attachment previews and avatar variants</div>
  <div style="display: flex; flex-direction: column; gap: 18px;">
    <VaUserBubble
      content="Convert order export to streaming download for me — it has to hold 500k rows in one go; the trend chart and API doc are attached."
      :attachments="ubAttachments"
      avatar="Z"
    />
    <VaUserBubble
      content="Compare these two datasets and draft a gray-rollout plan first."
      avatar="icon"
    />
  </div>
</div>

---

## 14. VaThoughtBox — Collapsible thought box

A collapsible thought-chain box: while thinking it shows a pulse motion with a "deep thinking" state; once done it shows "Thought process · Ns" as expandable details; in `summaryMode` it collapses into a single-line summary bar (done · duration · tool call count) — click the summary bar to restore the full process.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Thought box: streaming thinking / completed details / summary bar — three states</div>
  <div style="display: flex; flex-direction: column; gap: 14px;">
    <VaThoughtBox
      v-model:expanded="tbLiveExpanded"
      :thought="tbThoughtText"
      streaming
    />
    <VaThoughtBox
      v-model:expanded="tbDoneExpanded"
      :thought="tbThoughtText"
      :duration="2.4"
      :tool-count="3"
    />
    <VaThoughtBox
      v-model:summary-mode="tbSummaryOn"
      :thought="tbThoughtText"
      :duration="2.4"
      :tool-count="3"
    />
    <p style="margin: 0; font-size: 12px;">
      Summary-bar form: {{ tbSummaryOn ? "collapsed (click the summary bar to expand the full process)" : "full thought process expanded" }} · completed details {{ tbDoneExpanded ? "expanded" : "collapsed" }}
    </p>
  </div>
</div>

---

## 15. VaAssistantTurn — Assistant single-turn reply

A composite component for one assistant turn: avatar + thought box (collapsible into a summary bar, hosting the **leading** thought segments of `blocks`) + Markdown body + thought segments / tool cards / body interleaved in true output order (`blocks` + `cards`, forwarded to VaToolCallCard via the `#card` scoped slot) + a bottom action bar (copy / regenerate / thumbs up-down).

**Thought segment interleaving**: `blocks` supports `{ kind: "thought", content }` segments — thought segments that follow tool calls render as inline collapsible boxes at their actual position (collapsed by default; the streaming-active segment expands), instead of piling up at the turn start. `ChatMessage.streaming` (optional, per-message) drives the "thinking" state of segments and the top thought box — multi-turn hosts should carry it per turn; when absent it falls back to the global `isStreaming` (only the last message is affected).

**Host process collapse**: when the `hideInlineThoughtBlocks` callback returns true, inline thought segments hide together with the host's summary bar — tool cards and thought segments share one collapse semantic (console's "completed" summary bar uses this pattern).

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Assistant turn: thought box + card-interleaved body + action bar</div>
  <div style="padding: 12px; background: var(--va-color-surface-soft, #f8fafc); border-radius: 10px;">
    <VaAssistantTurn
      v-model:thought-expanded="atThoughtExpanded"
      v-model:process-collapsed="atProcessCollapsed"
      :content="atContent"
      thought="First confirm the current export implementation concatenates the full CSV in one go, then search for proven streaming write patterns, and finally recommend batched flushing with frontend chunked receiving."
      :thought-duration="2.4"
      :tool-count="2"
      can-collapse-process
      avatar="bot"
      :blocks="atBlocks"
      :cards="atCards"
      @regenerate="handleAtRegenerate"
      @copy="handleAtCopy"
      @feedback="handleAtFeedback"
    >
      <template #card="{ card }">
        <VaToolCallCard
          v-if="card"
          :name="card.data.name"
          :summary="card.data.summary"
          :status="card.data.status"
          :args="card.data.args"
          :result="card.data.result"
          :duration="card.data.duration"
          default-open
        />
      </template>
    </VaAssistantTurn>
    <p style="margin: 10px 2px 0; font-size: 12px;">Last action: {{ atLastAction }}</p>
  </div>
</div>

---

## 16. VaTurnList — Turn list

A waterfall of conversation turns: routes automatically to VaUserBubble and VaAssistantTurn by `role`, with events carrying the turn `id` (camelCase emits, kebab listeners in templates); the `#card` slot penetrates into every turn's card slot — here rendering tool calls with VaToolCallCard.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Turn list: user bubbles + thought box/summary bar + card-interleaved body</div>
  <div style="padding: 14px; background: var(--va-color-surface-soft, #f8fafc); border-radius: 10px;">
    <VaTurnList
      :turns="tlTurns"
      @regenerate="handleTlRegenerate"
      @copy="handleTlCopy"
      @feedback="handleTlFeedback"
      @update-thought-expanded="handleTlThoughtExpanded"
      @update-process-collapsed="handleTlProcessCollapsed"
    >
      <template #card="{ card }">
        <VaToolCallCard
          v-if="card"
          :name="card.data.name"
          :summary="card.data.summary"
          :status="card.data.status"
          :args="card.data.args"
          :result="card.data.result"
          :duration="card.data.duration"
        />
      </template>
    </VaTurnList>
    <p style="margin: 10px 2px 0; font-size: 12px;">Last interaction: {{ tlStatus }}</p>
  </div>
</div>

---

## 17. VaMarkdown — Markdown renderer

A lightweight, high-quality Markdown renderer (built on markdown-it): full typography for headings / lists / code blocks / tables / quotes, with `linkify` (URLs auto-linked) and `breaks` (soft line breaks become `<br>`) on by default; a breathing cursor shows at the end of the text while `streaming`.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Markdown rich-text rendering + streaming cursor</div>
  <VaMarkdown :content="mdRichContent" />
  <div style="margin-top: 14px; padding-top: 12px; border-top: 1px dashed var(--va-color-border, #e5e7eb);">
    <VaMarkdown :content="mdStreamingContent" streaming />
  </div>
</div>

---

## 18. VaTurnRail — Multi-turn quick-jump rail

In a long session, "going back to that question in turn 3" is expensive. `VaTurnRail` renders a column of turn markers on the right of the message stream: click or press ↑/↓/Home/End to smooth-scroll straight to that turn's anchor; as your reading position changes, the "current turn" auto-highlights by anchor geometry and fills the progress track; hover/focus shows a preview card; when the turn count is ≤ `minItems` (default 1) the whole rail hides itself.

Contract: jumping relies on an **anchor attribute**, not internal component structure — put `data-turn-id="<turn.id>"` on each turn row (rename it with `anchorAttr`), with `items[].id` matching one-to-one; turns whose anchor can't be found render only a marker and clicks skip silently. The rail itself is not a scroll container: pass your message stream element as `container`, and jump geometry (`offset` breathing room), scroll listening, and scroll-spy are all handled by the component; it cooperates naturally with stick-to-bottom following — jumping writes `scrollTop`, and the container ([`VaScrollFollow`](/en/components/overlays#_20-vascrollfollow-—-scroll-follow-container) or the headless engine `useStickToBottom` directly) releases bottom-pinning as soon as it detects you're off the bottom.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Turn rail on the right: click/keyboard jumping, scroll-following highlight, hover preview (scroll the stream to see the highlight track you)</div>
  <div style="position: relative; border: 1px solid var(--va-color-border, #e5e7eb); border-radius: 10px; overflow: hidden;">
    <div ref="railScrollRef" style="height: 210px; overflow-y: auto; padding: 16px 44px 16px 18px; display: flex; flex-direction: column; gap: 14px;">
      <div v-for="turn in railTurns" :key="turn.id" :data-turn-id="turn.id" style="display: flex; gap: 10px; flex: 0 0 auto;">
        <span style="flex: none; width: 34px; padding-top: 2px; font-size: 11px; color: var(--va-color-text-muted, #6b7280);">{{ turn.role === "user" ? "User" : "Agent" }}</span>
        <p style="margin: 0; font-size: 13px; line-height: 1.7;">{{ turn.content }}</p>
      </div>
    </div>
    <VaTurnRail
      :items="railItems"
      :container="railScrollRef"
      :offset="14"
      @update:active-id="railActive = $event"
    />
  </div>
  <p style="margin: 10px 2px 0; font-size: 12px;">Current turn: {{ railActive || "(scroll or click a marker on the right)" }}</p>
</div>

### Code example

```vue
<script setup lang="ts">
import { computed, useTemplateRef } from "vue";
import { VaTurnRail } from "@vuagent/ui";
import type { TurnRailItem } from "@vuagent/ui";

const streamRef = useTemplateRef<HTMLElement>("streamRef");
const turns = ref([{ id: "t1", role: "user", content: "First question" }, { id: "t2", role: "assistant", content: "Reply" }, { id: "t3", role: "user", content: "Second question" }]);

// One marker per question turn (replies don't get their own, halving marker density)
const railItems = computed<TurnRailItem[]>(() =>
  turns.value.filter((t) => t.role === "user").map((t) => ({ id: t.id, label: t.content, role: "user" })),
);
</script>

<template>
  <div style="position: relative">
    <!-- Anchor: put data-turn-id on each turn row, matching items[].id -->
    <div ref="streamRef" style="height: 60vh; overflow-y: auto">
      <div v-for="turn in turns" :key="turn.id" :data-turn-id="turn.id">…</div>
    </div>

    <VaTurnRail :items="railItems" :container="streamRef" :offset="16" />
  </div>
</template>
```

Key points:

- **Height cap and in-rail scrolling**: with many turns the list caps at `maxHeight` (default `min(52vh, 320px)`) and scrolls inside the rail; fade-out masks at the top and bottom edges hint that "there are more turns", and when the current turn scrolls out of view the rail follows it back (after you scroll the rail manually, it won't grab control back for 1.2s).
- **Controlled current turn**: pass `v-model:active-id` to hand the highlight to external state (e.g. linked with the trajectory view); omit it and the highlight is derived from scroll position.
- **Keyboard accessible**: ↑/↓/Home/End inside the rail moves and jumps, `:focus-visible` shows a focus ring, and `aria-current` marks the current turn.
- **State expression**: `items[].status` supports `streaming` (pulsing) / `error` (danger color); `role: "assistant"` renders a hollow dot, so the question/reply rhythm is obvious at a glance.
- **Adaptation**: `floating` (on by default) uses `position: absolute` anchored to the right center, so the parent needs `position: relative`; turn it off and the rail participates in layout as a normal in-flow element (custom sidebars, narrow-screen drawers, etc.).
- **Degradation**: when `container` is not provided (SSR / not yet mounted), only static markers are rendered — clicking doesn't scroll and doesn't error.
