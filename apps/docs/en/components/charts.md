<script setup lang="ts">
import { ref } from "vue";
import {
  VaAiAnswer,
  VaBreakdownChart,
  VaCapabilityCard,
  VaCompactBreakdown,
  VaExperimentCard,
  VaKpiChart,
  VaMetricChart,
  VaNotificationStack,
  VaReactionBar,
  VaSmartRecommendation,
  VaTipsPanel,
} from "@vuagent/ui";

const kpiSeries = [12, 18, 15, 24, 32, 28, 45, 52];

const metricSeries = [
  { label: "10:00", value: 420 },
  { label: "10:15", value: 680 },
  { label: "10:30", value: 950 },
  { label: "10:45", value: 720 },
  { label: "11:00", value: 1280 },
];

function handleAction(id: string) {
  alert(`Recommendation action triggered: ${id}`);
}

/* ---------- 4. VaBreakdownChart ---------- */
const breakdownItems = [
  { label: "read_file", value: 860 },
  { label: "web_search", value: 540 },
  { label: "edit_file", value: 420 },
  { label: "run_command", value: 310 },
  { label: "browser_use", value: 180 },
  { label: "sql_query", value: 90 },
];

const breakdownCostItems = [
  { label: "GPT-5 calls", value: 1860, color: "#6366f1" },
  { label: "Claude calls", value: 1240, color: "#f59e0b" },
  { label: "DeepSeek calls", value: 520, color: "#10b981" },
  { label: "Embedding", value: 140, color: "#94a3b8" },
];

const pickedBreakdown = ref("Click any row to try (@select)");

function handleBreakdownSelect(item: { label: string; value: number }) {
  pickedBreakdown.value = `Selected "${item.label}" · ${item.value} calls`;
}

/* ---------- 5. VaCompactBreakdown ---------- */
const compactSegments = [
  { label: "system", value: 1200, color: "#8b5cf6" },
  { label: "history", value: 6400, color: "#3b82f6" },
  { label: "files", value: 2800, color: "#10b981" },
  { label: "tools", value: 900, color: "#f59e0b" },
];

/* ---------- 6. VaCapabilityCard ---------- */
const capabilityDismissed = ref(false);

function handleCapabilityDismiss() {
  capabilityDismissed.value = true;
}

/* ---------- 7. VaNotificationStack ---------- */
const notifications = ref([
  { id: "n1", title: "Task finished", body: "\"Compile weekly report data\" finished: 12 steps in 3m 42s.", kind: "success", unread: true, createdAt: Date.now() - 5 * 60_000 },
  { id: "n2", title: "Waiting for human approval", body: "\"Delete expired log tables\" needs your approval; it will be rejected automatically on timeout.", kind: "danger", unread: true, createdAt: Date.now() - 18 * 60_000 },
  { id: "n3", title: "Agent asked a question", body: "The Q3 2024 sales table was not found. Continue the analysis with Q4 data instead?", kind: "agent", unread: true, createdAt: Date.now() - 42 * 60_000 },
  { id: "n4", title: "Token usage warning", body: "Usage this month has reached 82% of the quota. Consider enabling Prompt Cache.", kind: "warning", unread: false, createdAt: Date.now() - 3 * 3600_000 },
  { id: "n5", title: "Workspace synced", body: "agent-playground synced the latest commits with no conflicting changes.", kind: "info", unread: false, createdAt: Date.now() - 26 * 3600_000 },
]);

const notificationAction = ref("Click a notification row or \"Mark all read\" in the top right");

function handleNotificationOpen(item: { id: string; title: string; unread?: boolean }) {
  item.unread = false;
  notificationAction.value = `Opened: ${item.title}`;
}

function handleNotificationRead(id: string) {
  const target = notifications.value.find((n) => n.id === id);
  if (target) target.unread = false;
  notificationAction.value = `Marked as read: ${id}`;
}

function handleNotificationAllRead() {
  notifications.value.forEach((n) => {
    n.unread = false;
  });
  notificationAction.value = "All marked as read";
}

/* ---------- 8. VaTipsPanel ---------- */
const tips = ref([
  { id: "t1", title: "Describe tasks in natural language", body: "No need to break steps down manually — the agent generates an execution plan and proceeds step by step." },
  { id: "t2", title: "High-risk operations pass an approval gate", body: "Sensitive actions like deleting files or running commands pop up an approval card first." },
  { id: "t3", title: "Sessions can be rolled back anytime", body: "Select any checkpoint in the trace view to restore the session to that state." },
]);

const tipAction = ref("Click the × on a tip to dismiss it (@dismiss)");

function handleTipDismiss(id: string) {
  tips.value = tips.value.filter((t) => t.id !== id);
  tipAction.value = `Dismissed ${id}, ${tips.value.length} remaining`;
}

const fixTips = [
  { id: "f1", title: "Type check failed", body: "Run pnpm typecheck for the full error output — most cases are missed type narrowing." },
  { id: "f2", title: "Dependency version drift", body: "Diff recent pnpm-lock.yaml changes, pin the suspicious dependency and reinstall." },
];

/* ---------- 9. VaReactionBar ---------- */
const reactions = ref([
  { id: "like", emoji: "👍", label: "Helpful", count: 24, active: false },
  { id: "insight", emoji: "💡", label: "Insightful", count: 8, active: true },
  { id: "meh", emoji: "🤔", label: "Not sure", count: 3, active: false },
]);

const singleReactions = ref([
  { id: "up", emoji: "👍", label: "Accurate", count: 46, active: true },
  { id: "down", emoji: "👎", label: "Has errors", count: 2, active: false },
]);

const reactionAction = ref("Click an emoji to toggle (@toggle carries the target state)");

function handleReactionToggle(item: { id: string; label?: string }, nextActive: boolean) {
  const target = reactions.value.find((r) => r.id === item.id);
  if (target) {
    target.active = nextActive;
    target.count = Math.max(0, (target.count ?? 0) + (nextActive ? 1 : -1));
  }
  reactionAction.value = `"${item.label ?? item.id}" ${nextActive ? "selected" : "deselected"}`;
}

function handleSingleToggle(item: { id: string; label?: string }, nextActive: boolean) {
  singleReactions.value.forEach((r) => {
    r.active = r.id === item.id && nextActive;
  });
  reactionAction.value = `Single-choice feedback "${item.label ?? item.id}" ${nextActive ? "selected" : "deselected"}`;
}

/* ---------- 10. VaExperimentCard ---------- */
const expStatus = ref<"running" | "success" | "error">("running");
const expStartedAt = ref(Date.now() - 26 * 3600_000);

const expVariants = [
  { id: "baseline", name: "Control (original prompt)", value: 0.642, format: { style: "percent" as const, maximumFractionDigits: 1 } },
  { id: "rewrite", name: "Variant (rewritten prompt)", value: 0.731, format: { style: "percent" as const, maximumFractionDigits: 1 }, delta: 0.139, winner: true },
];

function handleExpStop() {
  expStatus.value = "success";
}

function handleExpReopen() {
  expStatus.value = "running";
  expStartedAt.value = Date.now();
}

const cacheVariants = [
  { id: "off", name: "Cache off", value: 0.312, format: { style: "percent" as const, maximumFractionDigits: 1 } },
  { id: "on", name: "Prompt Cache on", value: 0.407, format: { style: "percent" as const, maximumFractionDigits: 1 }, delta: 0.304, winner: true },
];

/* ---------- 11. VaAiAnswer ---------- */
const answerQuestion = "What is the default keyboard shortcut behavior of the Vuagent approval gate?";

const answerText =
  "By default, both Enter and Esc on an approval card trigger \"reject\", so an accidental Enter never approves a high-risk operation [1]. Enter only becomes \"approve\" when approveShortcut is explicitly enabled [2].";

const answerSources = [
  { id: "s1", title: "Approval card: safe shortcut defaults", origin: "docs.vuagent.dev", url: "https://docs.vuagent.dev/components/approval-card" },
  { id: "s2", title: "Approval Card props reference", origin: "github.com/vuagent", url: "https://github.com/vuagent/vuagent/tree/main/packages/ui/src/components/approval-card" },
];

const pickedSource = ref("Click an inline marker or a source row at the bottom (@source)");

function handleSourcePick(source: { title: string; origin?: string }) {
  pickedSource.value = `Opened source: ${source.title} (${source.origin ?? "local knowledge base"})`;
}

const streamingAnswer =
  "Summarizing the causes of this week's 47 build failures: type checks account for 58%, dependency version drift for 24%, and the rest are missing environment variables…";

const streamingSources = [{ id: "ss1", title: "CI weekly · build failure attribution", origin: "internal-ci" }];
</script>

# Feedback & chart components

> High-performance display components for AI Agent business metrics analysis and recommendation feedback, with zero heavy chart library dependencies (hand-written lightweight SVG only).

---

## 1. VaKpiChart — Mini trend KPI card

Zero external chart dependencies: a smooth sparkline drawn with pure SVG, with automatic period-over-period delta calculation.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Core KPI metric cards</div>
  <div class="demo-row">
    <div style="width: 280px;">
      <VaKpiChart
        label="Agent tasks today"
        :value="1428"
        :delta="0.24"
        delta-label="vs. same time yesterday"
        :series="kpiSeries"
      />
    </div>
    <div style="width: 280px;">
      <VaKpiChart
        label="Avg. tokens per task"
        :value="3200"
        :delta="-0.12"
        delta-label="vs. last week"
        :series="[4500, 4200, 3900, 3600, 3200]"
        invert-delta
      />
    </div>
  </div>
</div>

---

## 2. VaMetricChart — Time-series line/bar chart

For when the model proactively calls the `ui_metric_chart` tool, or when the business side needs performance and business trends across multiple time dimensions.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Time-series line chart</div>
  <VaMetricChart
    title="Agent token throughput per minute (TPM)"
    unit="TPM"
    chart-type="line"
    :series="metricSeries"
  />
</div>

---

## 3. VaSmartRecommendation — Smart recommendation card

Presents optimization suggestions based on the Agent's analysis, with expected impact and one-click adoption actions.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">AI smart recommendation card</div>
  <VaSmartRecommendation
    title="A large amount of redundant tool output detected in history sessions"
    description="Enabling sliding context folding and Prompt Cache can significantly shorten the next response time."
    impact="Estimated 35% token cost reduction"
    :actions="[
      { id: 'compress', label: 'Compress session now', primary: true },
      { id: 'ignore', label: 'Not now' }
    ]"
    @action="handleAction"
  />
</div>

---

## 4. VaBreakdownChart — Proportion breakdown chart

Shows category distribution as bar lengths, sorted descending by value; `barScale` aligns bar lengths to either the largest item or the total, categories beyond `maxRows` are aggregated into "Other", and rows are selectable.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Agent tool call distribution (maxRows folds into "Other"; rows are clickable)</div>
  <VaBreakdownChart
    :items="breakdownItems"
    unit="calls"
    :max-rows="4"
    @select="handleBreakdownSelect"
  />
  <p style="margin: 10px 0 0; font-size: 12px; color: #94a3b8;">{{ pickedBreakdown }}</p>
</div>

<div class="demo-preview vp-raw">
  <div class="demo-title">Monthly model cost distribution (barScale="total" aligns bars to the total)</div>
  <VaBreakdownChart
    :items="breakdownCostItems"
    :total="3760"
    unit="CNY"
    bar-scale="total"
  />
</div>

---

## 5. VaCompactBreakdown — Compact breakdown bar

A single-line stacked proportion bar with an inline legend — a mini distribution in one row, ideal for card headers or table rows.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Context window token composition (with inline legend)</div>
  <VaCompactBreakdown :segments="compactSegments" :height="10" />
</div>

<div class="demo-preview vp-raw">
  <div class="demo-title">Mini distribution embedded in a card header (legend off, 6px tall)</div>
  <div style="border: 1px solid rgba(128, 128, 128, 0.25); border-radius: 8px; padding: 12px 16px;">
    <div style="font-size: 13px; font-weight: 600; margin-bottom: 8px;">Context window · 11,300 tokens / 128K</div>
    <VaCompactBreakdown :segments="compactSegments" :height="6" :legend="false" />
  </div>
</div>

---

## 6. VaCapabilityCard — Capability card

A capability-level concept card: an `L{n}` badge + level name + a two-column list of protocol events / involved components, for explaining progressive agent building; dismissible when `dismissible` is set.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">L1 / L2 capability cards side by side; L2 is dismissible</div>
  <div class="demo-row">
    <div style="width: 380px;">
      <VaCapabilityCard
        :level="1"
        name="Basic conversation"
        description="The agent understands the task and answers step by step with streaming text."
        :events="['message.start', 'message.delta', 'message.end']"
        :components="['VaThinkingLoader', 'VaStreamAnswer']"
        hint="Try: ask the agent to explain what a piece of code does."
      />
    </div>
    <div style="width: 380px;">
      <VaCapabilityCard
        :level="2"
        name="Tool calling"
        title="L2 capability enabled · Tool calling"
        description="The agent can call registered tools mid-answer and fold the results into the reply."
        :events="['tool.start', 'tool.end', 'tool.error']"
        :components="['VaToolCallCard', 'VaToolCallGroup']"
        hint="Try: ask the agent to read a local file and summarize it."
        dismissible
        @dismiss="handleCapabilityDismiss"
      />
      <p v-if="capabilityDismissed" style="margin: 8px 0 0; font-size: 12px; color: #94a3b8;">
        @dismiss fired (in production this can hide the whole card)
      </p>
    </div>
  </div>
</div>

---

## 7. VaNotificationStack — Notification stack

A notification center list: unread badges and dots, five semantic icons (info/success/warning/danger/agent), relative time, and per-item or mark-all-as-read.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Agent run notification center (3 unread; click a row or "Mark all read")</div>
  <VaNotificationStack
    title="Notification center"
    :notifications="notifications"
    relative-time
    :max-height="320"
    @open="handleNotificationOpen"
    @read="handleNotificationRead"
    @all-read="handleNotificationAllRead"
  />
  <p style="margin: 10px 0 0; font-size: 12px; color: #94a3b8;">{{ notificationAction }}</p>
</div>

---

## 8. VaTipsPanel — Tips panel

A highlighted card carrying 1–N usage tips; with `dismissible`, each tip can be closed, and once all are closed an empty-state message is shown (leave it empty to hide the whole card).

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Onboarding tips (dismissible one by one)</div>
  <VaTipsPanel
    title="Onboarding tips"
    :tips="tips"
    dismissible
    empty-label="All tips read. Refresh the page to see them again."
    @dismiss="handleTipDismiss"
  />
  <p style="margin: 10px 0 0; font-size: 12px; color: #94a3b8;">{{ tipAction }}</p>
</div>

<div class="demo-preview vp-raw">
  <div class="demo-title">Static troubleshooting suggestions (not dismissible)</div>
  <VaTipsPanel title="Build failure troubleshooting" :tips="fixTips" />
</div>

---

## 9. VaReactionBar — Reaction / emoji bar

A quick emoji feedback bar: aria-pressed toggle states, count badges and a pressed micro-motion; multi-select by default, single-choice with `single` (click again to deselect).

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Multi-select feedback on this AI answer (counts update live)</div>
  <VaReactionBar :reactions="reactions" @toggle="handleReactionToggle" />
  <p style="margin: 10px 0 0; font-size: 12px; color: #94a3b8;">{{ reactionAction }}</p>
</div>

<div class="demo-preview vp-raw">
  <div class="demo-title">Single-choice mode (single, 👍 / 👎 pick one)</div>
  <VaReactionBar :reactions="singleReactions" single @toggle="handleSingleToggle" />
</div>

---

## 10. VaExperimentCard — Experiment card

An A/B experiment comparison card: variants side by side (winner outlined + ✓), confidence bar and conclusion (shows "keep observing" before significance); the running state shows live elapsed time and supports stop / reopen.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Running prompt experiment (click "Stop experiment" to switch to the conclusion state)</div>
  <VaExperimentCard
    title="Experiment #17 · System prompt rewrite"
    metric="Task completion rate"
    :status="expStatus"
    :started-at="expStartedAt"
    :variants="expVariants"
    :confidence="0.96"
    @stop="handleExpStop"
    @reopen="handleExpReopen"
  />
</div>

<div class="demo-preview vp-raw">
  <div class="demo-title">Concluded cache experiment (confidence 98% ≥ 95% threshold)</div>
  <VaExperimentCard
    title="Experiment #15 · Prompt Cache rollout"
    metric="Token hit rate"
    status="success"
    :variants="cacheVariants"
    :confidence="0.98"
  />
</div>

---

## 11. VaAiAnswer — AI answer with citations

An answer card with source citations: `[n]` markers in the body render as clickable superscripts (kept as-is when no matching source exists), and numbered sources are listed at the bottom; a streaming cursor is appended while `streaming`.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Answer grounded in doc retrieval (markers and source rows are clickable)</div>
  <VaAiAnswer
    :question="answerQuestion"
    :answer="answerText"
    :sources="answerSources"
    @source="handleSourcePick"
  />
  <p style="margin: 10px 0 0; font-size: 12px; color: #94a3b8;">{{ pickedSource }}</p>
</div>

<div class="demo-preview vp-raw">
  <div class="demo-title">Streaming answer (cursor animation at the end)</div>
  <VaAiAnswer
    question="Why do this week's builds keep failing?"
    :answer="streamingAnswer"
    :sources="streamingSources"
    streaming
  />
</div>
