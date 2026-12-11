<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import {
  VaAgentChat,
  VaMessageStream,
  VaAgentRun,
  VaAgentPlan,
  VaToolCallCard,
  VaContextWindow,
  VaButton,
  VaAppShell,
  VaOnboarding,
  VaSetupGuide,
  VaSettingsBilling,
  VaUsageMeter,
  VaTaskBoard,
  VaPricingPlans,
  VaAIWorkspace,
} from "@vuagent/ui";

/* ---------- 1. VaAgentChat: one-stop chat mount point (v2 inline runtime) ---------- */
const agentChatComp = ref<{
  chat: { playMockEvents: (events: unknown[], intervalMs?: number) => Promise<void> };
} | null>(null);

/* ---------- 2. VaMessageStream: message stream rendering surface ---------- */
const streamMessages = ref([
  {
    id: "msg-u1",
    role: "user",
    content: "The production /api/orders query endpoint started timing out at scale this afternoon. Help me find the cause.",
    createdAt: Date.now() - 9 * 60_000,
  },
  {
    id: "msg-a1",
    role: "assistant",
    createdAt: Date.now() - 8 * 60_000,
    blocks: [
      {
        id: "blk-t1",
        kind: "thought",
        content: "Pull the last hour of gateway metrics and slow query logs for this endpoint, and compare against the data before and after last night's v2.3.1 release for attribution.",
      },
      {
        id: "blk-x1",
        kind: "text",
        content:
          "**Attribution**: the release introduced a secondary index on `buyer_id` that causes table lookups, pushing the slow query share from 0.8% to 23%; the connection pool `maxOpen` was also changed to 40, so peak-hour queuing saturates and times out.\n\nRecommend rolling back the pool config first, then adding a covering index.",
      },
    ],
  },
  {
    id: "msg-u2",
    role: "user",
    content: "OK, draft the fix plan first.",
    createdAt: Date.now() - 2 * 60_000,
  },
]);

onMounted(async () => {
  await agentChatComp.value?.chat.playMockEvents(
    [
      { type: "turn_start", turnId: "docs-1", startedAt: Date.now() },
      { type: "thought_delta", delta: "Comparing gateway metrics and slow query logs before and after the release to locate the root cause of the /api/orders timeouts…" },
      {
        type: "text_delta",
        messageId: "m1",
        delta:
          "**Attribution**: the v2.3.1 secondary index on `buyer_id` causes table lookups (slow queries 0.8% → 23%), compounded by the connection pool `maxOpen` 80→40 change that saturates at peak.\n\nRecommend rolling back the pool config first, then adding a covering index. I can generate the fix PR directly.",
      },
      { type: "turn_end", stepCount: 2, durationMs: 1200 },
    ],
    40,
  );
});

/* ---------- 3. VaAgentRun: fault self-healing run view ---------- */
interface RunStep {
  id: string;
  title: string;
  detail?: string;
  status?: "pending" | "running" | "done" | "error";
  startedAt?: number;
  duration?: number;
}
interface CtxPart {
  id: string;
  label: string;
  tokens: number;
  kind: "system" | "file" | "history" | "tools";
}

const reconnectStartedAt = Date.now() - 21_000;

const runSteps = ref<RunStep[]>([
  { id: "s1", title: "Collect gateway and slow query monitoring data", detail: "Last 60 minutes · 12 metric panels", status: "done", duration: 9_400 },
  { id: "s2", title: "Diff configs before and after the v2.3.1 release", detail: "config.yaml + index DDL", status: "done", duration: 6_200 },
  { id: "s3", title: "Roll back the connection pool maxOpen 80 → 40 change", detail: "Generate a kubectl patch and roll out gradually", status: "running", startedAt: reconnectStartedAt },
  { id: "s4", title: "Add a covering index on order_items.buyer_id", detail: "Run off-peak, ~4 minutes", status: "pending" },
  { id: "s5", title: "Run regression load test and write the postmortem", status: "pending" },
]);

const runContextParts = ref<CtxPart[]>([
  { id: "sys", label: "Ops diagnosis system prompt", tokens: 1_800, kind: "system" },
  { id: "f1", label: "gateway/metrics-1830.json", tokens: 6_400, kind: "file" },
  { id: "f2", label: "db/slow-query-30m.log", tokens: 15_800, kind: "file" },
  { id: "f3", label: "release-notes-v2.3.1.md", tokens: 3_200, kind: "file" },
  { id: "hist", label: "Diagnosis conversation context", tokens: 21_400, kind: "history" },
  { id: "tools", label: "Monitoring and database tool results", tokens: 9_600, kind: "tools" },
]);

function removeContextPart(part: CtxPart) {
  runContextParts.value = runContextParts.value.filter((p) => p.id !== part.id);
}

function pauseRun() {
  runSteps.value = runSteps.value.map((s) =>
    s.status === "running" ? { ...s, status: "pending" as const, startedAt: undefined } : s,
  );
}

/* ---------- 3. VaAppShell: intelligent ops console shell ---------- */
interface ShellNavItem {
  id: string;
  label: string;
  badge?: number;
  disabled?: boolean;
}

const shellNav = ref<ShellNavItem[]>([
  { id: "workbench", label: "Workbench" },
  { id: "agents", label: "Agents", badge: 2 },
  { id: "tasks", label: "Task center", badge: 5 },
  { id: "data", label: "Dashboards" },
  { id: "knowledge", label: "Knowledge base" },
  { id: "release", label: "Gradual rollout", disabled: true },
]);
const shellActive = ref("workbench");
const shellCollapsed = ref(false);

const shellActiveLabel = computed(
  () => shellNav.value.find((n) => n.id === shellActive.value)?.label ?? shellActive.value,
);

/* ---------- 4. VaOnboarding: onboarding ---------- */
interface SetupStep {
  id: string;
  title: string;
  description?: string;
  status?: "done" | "skipped";
  optional?: boolean;
  actionLabel?: string;
}

const setupSteps = ref<SetupStep[]>([
  { id: "g1", title: "Connect a code repository", description: "Authorize GitHub / GitLab to auto-sync branches and issues.", status: "done" },
  { id: "g2", title: "Configure models and keys", description: "Enter your DeepSeek API Key and pick the default chat model.", status: "done" },
  { id: "g3", title: "Create your first agent", description: "Pick the \"Dev assistant\" template and bind a workspace directory.", actionLabel: "Create now" },
  { id: "g4", title: "Connect enterprise IM notifications", description: "No IM yet? Skip for now and enable it later in settings.", optional: true },
]);
const obAction = ref("No button clicked yet");

function onPrimaryCta() {
  obAction.value = "Clicked \"Create my first agent\" — this is where the creation wizard would open";
}
function onSecondaryCta() {
  obAction.value = "Clicked \"Browse the docs first\" — this is where the docs site would open";
}
function completeSetup(id: string) {
  const step = setupSteps.value.find((s) => s.id === id);
  if (!step) return;
  step.status = "done";
  obAction.value = `Completed step "${step.title}"`;
}
function skipSetup(id: string) {
  const step = setupSteps.value.find((s) => s.id === id);
  if (!step) return;
  step.status = "skipped";
  obAction.value = `Skipped step "${step.title}"`;
}
function allSetupDone() {
  obAction.value = "All steps handled — onboarding complete 🎉";
}

/* ---------- 5. VaSettingsBilling: settings & billing ---------- */
interface SettingsNavItem {
  id: string;
  label: string;
  badge?: number;
}
interface BillPlan {
  id: string;
  name: string;
  price: string;
  features: string[];
  current?: boolean;
  recommended?: boolean;
}

const settingsNav = ref<SettingsNavItem[]>([
  { id: "profile", label: "Profile" },
  { id: "members", label: "Members", badge: 2 },
  { id: "billing", label: "Usage & billing" },
  { id: "notify", label: "Notifications" },
  { id: "security", label: "Security & compliance" },
]);
const settingsActive = ref("billing");

const billPlans = ref<BillPlan[]>([
  {
    id: "free",
    name: "Free",
    price: "¥0",
    features: ["500 Agent calls per month", "Up to 3 agents", "Basic tool integrations", "Community support"],
    current: true,
  },
  {
    id: "pro",
    name: "Pro",
    price: "¥299 / mo",
    features: ["20,000 calls per month", "Unlimited agents", "Private knowledge base with vector search", "Approval flows and audit log", "Priority ticket response"],
    recommended: true,
  },
  {
    id: "team",
    name: "Enterprise",
    price: "Contact sales",
    features: ["Private deployment", "99.9% SLA", "SSO / LDAP unified login", "Dedicated customer success manager"],
  },
]);
const chosenPlan = ref("");

function choosePlan(plan: BillPlan) {
  chosenPlan.value = `Selected "${plan.name}" (${plan.price}) — this is where the upgrade confirmation would start`;
}
function manageUsage() {
  chosenPlan.value = "Clicked the \"Manage usage\" entry — this can route to the plan upgrade page";
}

const usageSegments = [
  { label: "Chat generation", used: 168_000, color: "#6366f1" },
  { label: "Tool calls", used: 64_000, color: "#22c55e" },
  { label: "Knowledge indexing", used: 38_000, color: "#f59e0b" },
];

/* ---------- 6. VaTaskBoard: support-system iteration board ---------- */
interface BoardCol {
  id: string;
  title: string;
  hint?: string;
}
interface BoardTaskItem {
  id: string;
  columnId: string;
  title: string;
  assignee?: string;
  priority?: "low" | "medium" | "high";
  meta?: string;
}

const boardColumns = ref<BoardCol[]>([
  { id: "backlog", title: "Backlog" },
  { id: "doing", title: "In progress" },
  { id: "review", title: "In review" },
  { id: "done", title: "Done" },
]);

const boardTasks = ref<BoardTaskItem[]>([
  { id: "t-3001", columnId: "backlog", title: "Integrate WeCom channel callbacks", assignee: "Wang Xiaofeng", priority: "medium", meta: "Due 11-28" },
  { id: "t-3002", columnId: "backlog", title: "FAQ knowledge base pinyin search", assignee: "Chen Lu", priority: "low" },
  { id: "t-3003", columnId: "backlog", title: "Refactor load-test report template generation", assignee: "Lin Yuan", priority: "high", meta: "Blocking release" },
  { id: "t-2041", columnId: "doing", title: "Fix context loss in multi-turn conversations", assignee: "Zhou Yu'an", priority: "high", meta: "Est. 2 days" },
  { id: "t-2042", columnId: "doing", title: "Switch webhook retries to exponential backoff", assignee: "Wang Xiaofeng", priority: "medium", meta: "60% done" },
  { id: "t-1055", columnId: "review", title: "Dark theme adaptation for the agent workbench", assignee: "Chen Lu", priority: "medium", meta: "Awaiting 2 reviewers" },
  { id: "t-1056", columnId: "review", title: "Gradual traffic shift for the intent model", assignee: "Lin Yuan", priority: "high", meta: "20% rollout" },
  { id: "t-0901", columnId: "done", title: "Ship the human handoff rules engine", assignee: "Zhou Yu'an", priority: "high", meta: "Took 3 days" },
  { id: "t-0902", columnId: "done", title: "Automate the weekly CSAT report", assignee: "Chen Lu", priority: "low", meta: "Published" },
]);

const boardSelected = ref("t-2041");
const boardOpened = ref("");

function openTask(task: BoardTaskItem) {
  boardOpened.value = task.title;
}

/* ---------- 7. VaPricingPlans + VaAIWorkspace: pricing plans and AI workspace ---------- */
interface PriceTier {
  id: string;
  name: string;
  price: string;
  period?: string;
  description?: string;
  features: string[];
  current?: boolean;
  recommended?: boolean;
  ctaLabel?: string;
}
interface WsFile {
  id: string;
  name: string;
  status?: "modified" | "added" | "deleted" | "untracked";
}

const pricingTiers = ref<PriceTier[]>([
  {
    id: "starter",
    name: "Starter",
    price: "¥0",
    period: "per month",
    description: "For individual developers and evaluation",
    features: ["1 workspace", "200 AI generations per month", "Public project collaboration", "Community support"],
    ctaLabel: "Start for free",
  },
  {
    id: "pro",
    name: "Team",
    price: "¥99",
    period: "per month / seat",
    description: "The go-to plan for small team collaboration",
    features: ["10 workspaces", "5,000 AI generations per month", "Private knowledge base", "Member roles and permissions", "Feishu / DingTalk notification integrations"],
    recommended: true,
    ctaLabel: "Upgrade to Team",
  },
  {
    id: "ent",
    name: "Enterprise",
    price: "¥899",
    period: "per month / seat",
    description: "For organizations at scale and compliance scenarios",
    features: ["Unlimited workspaces", "50,000 AI generations per month", "SSO and audit logs", "Private deployment option", "Dedicated technical support"],
    ctaLabel: "Contact sales",
  },
]);
const pickedTier = ref("");

function chooseTier(tier: PriceTier) {
  pickedTier.value = `Selected "${tier.name}" · ${tier.price} — this is where the purchase flow would start`;
}

const wsFiles = ref<WsFile[]>([
  { id: "f1", name: "src/agent/scheduler.ts", status: "modified" },
  { id: "f2", name: "src/agent/tools/webhook.ts", status: "added" },
  { id: "f3", name: "src/pages/dashboard.vue", status: "modified" },
  { id: "f4", name: "src/legacy/order-sync.ts", status: "deleted" },
]);
const wsSelected = ref("f1");

const WS_STATUS_TEXT: Record<string, string> = {
  modified: "Modified",
  added: "Added",
  deleted: "Deleted",
  untracked: "Untracked",
};

const wsCurrent = computed(() => wsFiles.value.find((f) => f.id === wsSelected.value));

const wsPreviews: Record<string, string> = {
  f1: `// Scheduler: task queuing and retry limit adjustment
- const maxRetry = 3;
+ const maxRetry = 5;
  if (attempt > maxRetry) {
    return fail(task, { reason: "retry_exhausted" });
  }`,
  f2: `// Added: webhook notification tool
+ export async function notifyWebhook(url: string, payload: Record<string, unknown>) {
+   const res = await fetch(url, { method: "POST", body: JSON.stringify(payload) });
+   if (!res.ok) throw new Error("webhook_failed: " + res.status);
+ }`,
  f3: `<!-- Dashboard page: new "Sessions this week" KPI card -->
+ <VaKpiChart label="Sessions this week" :value="1284" :delta="0.18" :series="sessionSeries" />`,
  f4: `// Deleted: legacy order-sync polling implementation (replaced by event subscription)`,
};
</script>

# Screens & workspace blocks

> Out-of-the-box full-screen interfaces and workspace blocks: chat page, run page, app shell, onboarding, settings & billing, plus pricing cards and an AI workspace that embed directly into business systems. Assembled like a real product — wire up data and ship.

---

## 1. VaAgentChat — One-stop chat mount point

**v2 (inline runtime)**: once the host registers its components/tools, just mount this component — streaming body, thought chain, tool cards and the HITL approval form (registry lookup + envelope reply), session switching (reactive `session-id` changes) and pinned-bottom following are all built in, with **zero rendering work** on your side. `composerless` switches to a display-only mode (demo below); the only three legitimate "special adjustment" entries left are: registry overrides / tokens + slots / `components` + `features` policies.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Thought chain + streaming body rendered automatically (driven by playMockEvents, zero host wiring)</div>
  <VaAgentChat
    ref="agentChatComp"
    title="Ops diagnosis assistant · order-service prod cluster"
    greeting="Hi, send me the alert or symptom and I'll track it down."
    :max-height="420"
    composerless
  />
</div>

## 2. VaMessageStream — Message stream rendering surface (slot-based extension)

Block model in → full message stream out: user bubbles / collapsible thought frames / markdown body / component blocks / streaming indicator / abort badge / pinned-bottom following. **No runtime and no composer** — use `VaAgentChat` for one-stop scenarios; hosts with their own data layer (e.g. console) feed `messages` with the same-shaped view model and inject domain chrome through the **slot-based extension surface** (the console uses it throughout):

| Slot / API | Purpose |
|---|---|
| `#user-bubble="{ message }"` | Override the user bubble (attachment echo, avatar) |
| `#thought="{ message, thought, expanded, streaming, updateExpanded }"` | Override the thought frame (rich mode: summary bar / duration / tool count; full control over whether it appears) |
| `#component="{ block, isStreaming }"` | Override component block rendering (**the host takes over entirely**: bypasses registry lookup and policy gates) |
| `#actions="{ message, text, isStreaming }"` | Message footer action area (copy / resend / feedback, etc.) |
| `#abort-badge` / `#streaming-indicator` | Override the abort badge / streaming indicator |
| `messageAttrs` / `data-turn-id` | Row-level dynamic attributes (e.g. render budgets) / natively rendered turn anchors |
| expose `scrollToBottom / streamEl / isPinned` | Pinned-bottom following / container ref (for jump positioning) / pinned state |

The scroll container is handled by the internal [`VaScrollFollow`](/en/components/overlays#_20-vascrollfollow-—-scroll-follow-container): stick-to-bottom following, pausing when the user scrolls up (with `wheel/touchmove/keydown` as the authoritative intent), and settling back at the bottom all live inside the container — the component only delegates `scrollToBottom / isPinned / streamEl` out, so the host never wires scrolling itself.

The default (zero slots) = baseline behavior, with zero impact on the `VaAgentChat` path.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Block-model messages fed directly (thought / text; slots in the table above)</div>
  <VaMessageStream :messages="streamMessages" :max-height="380" />
</div>

---

## 3. VaAgentRun — Agent run view

Run page skeleton: a header (status badge + duration + action slot) + a three-column layout (plan | execution stream | context) that degrades gracefully on narrow screens. All three columns are slot-injected, so you can freely combine Agent-Ops components into a real run console.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Three-column run view: plan · execution stream · context (tool cards expand, file tiles are removable)</div>
  <VaAgentRun
    title="Order timeout self-healing"
    status="running"
    status-label="Running step 3/5 · Rolling back pool config"
    :duration="186_000"
  >
    <template #actions>
      <VaButton variant="secondary" size="sm" @click="pauseRun">Pause</VaButton>
      <VaButton variant="ghost" size="sm">View full log</VaButton>
    </template>
    <template #plan>
      <VaAgentPlan title="Self-healing plan" :steps="runSteps" />
    </template>
    <VaToolCallCard
      name="db.slow_query"
      summary="Pull the top 20 slow queries of the last 30 minutes from the orders DB"
      status="success"
      :args="{ db: 'orders', window: '30m', top: 20 }"
      :result="{ matched: 20, worst: 'SELECT * FROM order_items WHERE buyer_id = ? table lookup scan', avgMs: 1840 }"
      :duration="940"
      default-open
    />
    <VaToolCallCard
      name="k8s.patch_deployment"
      summary="Roll back connection pool maxOpen 40 → 80 and rolling-restart"
      status="running"
      :args="{ namespace: 'prod', deployment: 'order-service', patch: { maxOpen: 80 } }"
      :started-at="reconnectStartedAt"
    />
    <template #aside>
      <VaContextWindow
        :parts="runContextParts"
        :capacity="128_000"
        removable
        @remove="removeContextPart"
      />
    </template>
  </VaAgentRun>
</div>

---

## 4. VaAppShell — App shell layout

App shell: brand sidebar + navigation (badges / disabled items) + topbar and main-area slots, sentinel-controlled nav items, a sidebar that collapses into a 64px icon rail, and automatic drawer mode on narrow screens (scrim + hamburger button). Suitable as the outermost container of an entire business system.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Current nav: {{ shellActiveLabel }}{{ shellCollapsed ? " · sidebar collapsed" : "" }} (click the left nav or the collapse button to see the linkage)</div>
  <VaAppShell
    brand="Yunshu · Intelligent Ops Console"
    :nav="shellNav"
    v-model:active="shellActive"
    v-model:collapsed="shellCollapsed"
    collapsible
  >
    <template #topbar>
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; font-size: 13px;">
        <span style="color: var(--vp-c-text-2);">Ops console / {{ shellActiveLabel }}</span>
        <span style="display: flex; align-items: center; gap: 10px;">
          <input disabled placeholder="Search agents, tasks, docs…  ⌘K" style="width: 220px; padding: 5px 10px; font-size: 12px; border: 1px solid var(--va-color-border, #d4d4d8); border-radius: 8px; background: transparent; color: inherit;" />
          <span style="width: 26px; height: 26px; border-radius: 50%; background: #4f46e5; color: #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 12px;">Z</span>
        </span>
      </div>
    </template>
    <template #sidebar-foot>
      <div style="font-size: 12px; color: var(--vp-c-text-2); display: flex; align-items: center; gap: 8px;">
        <span style="width: 24px; height: 24px; border-radius: 50%; background: #0ea5e9; color: #fff; display: inline-flex; align-items: center; justify-content: center;">Z</span>
        <span>Zeng Yuwei · Ops admin</span>
      </div>
    </template>
    <div style="padding: 4px 2px;">
      <h3 style="margin: 0 0 4px;">{{ shellActiveLabel }}</h3>
      <p style="margin: 0 0 16px; font-size: 13px; color: var(--vp-c-text-2);">The main area follows the navigation; the stat cards here use sample data.</p>
      <div style="display: flex; flex-wrap: wrap; gap: 12px;">
        <div style="flex: 1; min-width: 150px; border: 1px solid var(--va-color-border, #e4e4e7); border-radius: 10px; padding: 12px 14px;">
          <p style="margin: 0 0 4px; font-size: 12px; color: var(--vp-c-text-2);">Tasks run today</p>
          <strong style="font-size: 22px;">1,284</strong>
        </div>
        <div style="flex: 1; min-width: 150px; border: 1px solid var(--va-color-border, #e4e4e7); border-radius: 10px; padding: 12px 14px;">
          <p style="margin: 0 0 4px; font-size: 12px; color: var(--vp-c-text-2);">Task success rate</p>
          <strong style="font-size: 22px;">96.4%</strong>
        </div>
        <div style="flex: 1; min-width: 150px; border: 1px solid var(--va-color-border, #e4e4e7); border-radius: 10px; padding: 12px 14px;">
          <p style="margin: 0 0 4px; font-size: 12px; color: var(--vp-c-text-2);">Avg. run duration</p>
          <strong style="font-size: 22px;">42s</strong>
        </div>
      </div>
    </div>
  </VaAppShell>
</div>

---

## 5. VaOnboarding — Onboarding

An onboarding page: a centered hero (brand badge + headline + primary / secondary CTA) + a steps slot. Drop a `VaSetupGuide` checklist into the steps area and the user's progress through the setup flow is clear at a glance alongside the CTA.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Current state: {{ obAction }} (click the primary / secondary CTA, or complete the steps below one by one)</div>
  <VaOnboarding
    brand="Vuagent"
    title="Welcome to the Vuagent intelligent workbench"
    subtitle="Get connected in 3 minutes and let the AI assistant take over your team's daily dev workflow."
    cta-label="Create my first agent"
    secondary-cta-label="Browse the docs first"
    @cta="onPrimaryCta"
    @secondary-cta="onSecondaryCta"
  >
    <template #hero-foot>
      <p style="margin: 0; font-size: 12px; color: var(--vp-c-text-2);">2,300+ dev teams are already shipping agent applications on Vuagent</p>
    </template>
    <VaSetupGuide
      title="Setup checklist"
      finish-label="All set — enjoy 🎉"
      :steps="setupSteps"
      @complete="completeSetup"
      @skip="skipSetup"
      @all-done="allSetupDone"
    />
  </VaOnboarding>
</div>

---

## 6. VaSettingsBilling — Settings & billing

Settings / billing page: a left settings nav (sentinel-controlled) + usage slot + plan card grid. Plan cards ship with "current / recommended" badges and feature lists, and clicking one fires the `choosePlan` callback — upgrade and downgrade flows in one piece.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Plan actions: {{ chosenPlan || "Click \"Switch to this plan\" or the \"Manage\" entry on the usage meter" }}</div>
  <VaSettingsBilling
    title="Organization settings"
    :nav="settingsNav"
    v-model:active="settingsActive"
    :plans="billPlans"
    @choose-plan="choosePlan"
  >
    <template #usage>
      <div style="border: 1px solid var(--va-color-border, #e4e4e7); border-radius: 10px; padding: 14px 16px; margin-bottom: 18px;">
        <div style="display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 10px;">
          <strong style="font-size: 14px;">Agent usage this month</strong>
          <span style="font-size: 12px; color: var(--vp-c-text-2);">Current plan: Free</span>
        </div>
        <VaUsageMeter
          :segments="usageSegments"
          :limit="500_000"
          unit="tokens"
          period="This month · resets Dec 1"
          @manage="manageUsage"
        />
      </div>
    </template>
  </VaSettingsBilling>
</div>

---

## 7. VaTaskBoard — Task board

A task board: a column × card matrix where cards carry priority dots, assignee initials and corner meta, column counts update automatically, and clicking a card selects it and fires the `open` callback — a solid core block for project management or task dispatch scenarios.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Board interactions: {{ boardOpened ? `Opened "${boardOpened}"` : "Click any card (automatic column counts, priority dots, assignee initials)" }}</div>
  <VaTaskBoard
    :columns="boardColumns"
    :tasks="boardTasks"
    v-model:selected="boardSelected"
    @open="openTask"
  />
</div>

---

## 8. VaPricingPlans + VaAIWorkspace — Pricing plans & AI workspace

A blocks two-piece set: `VaPricingPlans` is a pricing card group (recommended / current states + feature lists + CTA) for marketing pages and upgrade dialogs; `VaAIWorkspace` is a two-column workspace block with a file rail and a preview area (M / A / D badges, selection linkage, scoped slot receiving the current file) for code review and change preview scenarios.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Pricing plans: {{ pickedTier || "Click the button at the bottom of a card (recommended tier highlighted)" }}</div>
  <VaPricingPlans title="Choose the right plan for your team" :tiers="pricingTiers" @choose="chooseTier" />
</div>

<div class="demo-preview vp-raw">
  <div class="demo-title">AI workspace: previewing {{ wsCurrent ? `"${wsCurrent.name}" (${WS_STATUS_TEXT[wsCurrent.status ?? "modified"]})` : "(click a file on the left)" }}</div>
  <VaAIWorkspace
    files-label="This change · 4 files"
    :files="wsFiles"
    v-model:selected="wsSelected"
  >
    <template #default="{ file }">
      <div v-if="file">
        <p style="margin: 0 0 10px; font-size: 12px; color: var(--vp-c-text-2);">
          <span style="display: inline-block; padding: 1px 8px; border-radius: 999px; background: var(--va-color-surface-soft, #f4f4f5); border: 1px solid var(--va-color-border, #e4e4e7); margin-right: 8px;">{{ WS_STATUS_TEXT[file.status ?? "modified"] }}</span>
          {{ file.name }}
        </p>
        <pre style="margin: 0; font-size: 12px; line-height: 1.7; background: var(--va-color-surface-soft, #f8fafc); border: 1px solid var(--va-color-border, #e4e4e7); border-radius: 8px; padding: 12px 14px; overflow: auto; color: inherit; white-space: pre-wrap;">{{ wsPreviews[file.id] ?? "" }}</pre>
      </div>
    </template>
  </VaAIWorkspace>
</div>
