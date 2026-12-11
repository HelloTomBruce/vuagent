<script setup lang="ts">
import { computed, ref } from "vue";
import {
  VaStepperForm,
  VaDateRangePicker,
  VaPromptLibrary,
  VaSetupGuide,
  VaIntegrationPicker,
  VaIntegrationSettings,
} from "@vuagent/ui";

/* ========== 1. VaStepperForm: create a deployment project ========== */
const stepperSteps = [
  { id: "source", title: "Choose code source", description: "Bind a Git repository" },
  { id: "config", title: "Build configuration", description: "Branch and trigger mode" },
  { id: "confirm", title: "Confirm creation", description: "Review details and submit" },
];
const currentStep = ref(0);
const selectedRepoId = ref("");
const branch = ref("main");
const trigger = ref("push");
const submitting = ref(false);
const submitted = ref(false);
const stepperEvent = ref("Waiting for action");

const repos = [
  { id: "r1", name: "vuagent/web-console", desc: "Main console frontend · TypeScript" },
  { id: "r2", name: "vuagent/gateway", desc: "Gateway service · Go" },
  { id: "r3", name: "vuagent/docs-site", desc: "Docs and component examples · Markdown" },
];
const selectedRepo = computed(() => repos.find((r) => r.id === selectedRepoId.value));
const triggerText = computed(
  () => ({ push: "Auto-build on push", manual: "Manual trigger", cron: "Scheduled build (daily 02:00)" })[trigger.value] ?? ""
);

const stepperNextDisabled = computed(() => {
  if (currentStep.value === 0) return !selectedRepoId.value;
  if (currentStep.value === 1) return !branch.value.trim();
  return false;
});
const stepperTitle = computed(() => {
  if (submitted.value) return "✅ Demo status: project \"web-console production\" created (@submit fired)";
  if (submitting.value) return "⏳ Demo status: submitting the create request…";
  return `📍 Demo status: step ${currentStep.value + 1} · ${stepperSteps[currentStep.value].title} — ${stepperEvent.value}`;
});

function onStepperNext(prev: number) {
  stepperEvent.value = `Step ${prev + 1} validated, moving to the next step`;
}
function onStepperBack(prev: number) {
  stepperEvent.value = `Returned from step ${prev + 2} to the previous step`;
}
function onStepperSubmit() {
  submitting.value = true;
  submitted.value = false;
  // Simulate one create request (single delay, not polling)
  setTimeout(() => {
    submitting.value = false;
    submitted.value = true;
  }, 1200);
}

/* ========== 2. VaDateRangePicker: reporting period ========== */
const DAY = 86_400_000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const today = new Date();
const rangeStart = ref(startOfDay(new Date(today.getTime() - 6 * DAY)));
const rangeEnd = ref(startOfDay(today));
const rangePresets = [
  { id: "biweekly", label: "Biweekly report", from: -13, to: 0 },
  { id: "quarter", label: "Quarterly report", from: -89, to: 0 },
];
const rangeChanged = ref(false);

function fmtTs(ts: number) {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}
const rangeLabel = computed(
  () => `${fmtTs(rangeStart.value)} ~ ${fmtTs(rangeEnd.value)}, ${Math.round((rangeEnd.value - rangeStart.value) / DAY) + 1} days total`
);
const dateTitle = computed(() =>
  rangeChanged.value
    ? `📅 Demo status: new reporting period confirmed — ${rangeLabel.value} (@change fired)`
    : `📅 Demo status: current reporting period ${rangeLabel.value} — click twice on the calendar to pick a new range`
);
function onRangeChange(range: { start: number; end: number }) {
  rangeStart.value = range.start;
  rangeEnd.value = range.end;
  rangeChanged.value = true;
}

/* ========== 3. VaPromptLibrary: team prompt library ========== */
const prompts = ref([
  {
    id: "p1",
    title: "API code review",
    body: "Review the following API definitions from a senior backend perspective: focus on parameter validation, error-code semantics, idempotency, and backward compatibility, and output a severity-sorted list of suggested changes.",
    category: "Code review",
    tags: ["API", "Backend"],
  },
  {
    id: "p2",
    title: "Production defect triage",
    body: "Given an error stack trace and the latest release record, list investigation directions from most to least likely, with a directly runnable verification command for each step.",
    category: "Debugging",
    tags: ["Troubleshooting", "Release"],
  },
  {
    id: "p3",
    title: "Iteration weekly report",
    body: "Generate a weekly report from this week's merged PRs and ZenTao tasks in three sections — progress / risks / next week's plan — with a restrained tone, accurate data, and no piled-up adjectives.",
    category: "Docs",
    tags: ["Weekly report", "Collaboration"],
  },
  {
    id: "p4",
    title: "Unit test gap-filling",
    body: "Fill in boundary-condition test cases for the given function: empty input, extremes, concurrency, and exception paths, matching the style of the repo's existing tests.",
    category: "Testing",
    tags: ["Unit tests", "Quality"],
  },
  {
    id: "p5",
    title: "Database migration review",
    body: "Review the following DDL change script: check table-lock risks, the rollback plan, and index soundness, flagging every change that needs a DBA re-review.",
    category: "Code review",
    tags: ["Database", "Risk"],
  },
]);
const promptQuery = ref("");
const usedPrompt = ref<{ id: string; title: string } | null>(null);
const promptTitle = computed(() => {
  const q = promptQuery.value.trim();
  const scope = q ? `Search term "${q}" is active` : `${prompts.value.length} team prompts in total`;
  return usedPrompt.value
    ? `📤 Demo status: inserted "${usedPrompt.value.title}" into the editor (@use fired) · ${scope}`
    : `📚 Demo status: ${scope} — click "Use" at a card's bottom-right to see the callback`;
});
function onUsePrompt(p: { id: string; title: string }) {
  usedPrompt.value = p;
}

/* ========== 4. VaSetupGuide: integration checklist ========== */
const setupSteps = ref([
  { id: "install", title: "Install the vuagent CLI", description: "Run npm i -g @vuagent/cli and sign in", actionLabel: "I've installed it" },
  { id: "apikey", title: "Create an API Key", description: "Create a project-level key under \"Key management\" in the console" },
  { id: "webhook", title: "Configure the Webhook callback", description: "Receives task status pushes; can be configured later", optional: true },
  { id: "invite", title: "Invite team members", description: "Invite collaborators to the current workspace", optional: true },
]);
const setupFinished = ref(false);
const setupDoneCount = computed(() => setupSteps.value.filter((s) => s.status === "done").length);
const setupSkippedCount = computed(() => setupSteps.value.filter((s) => s.status === "skipped").length);
const setupTitle = computed(() => {
  if (setupFinished.value) return "🎉 Demo status: all set — @allDone fired, ready to integrate the SDK";
  return `✅ Demo status: ${setupDoneCount.value} / ${setupSteps.value.length} done, ${setupSkippedCount.value} skipped — use the button on each row to advance`;
});
function onStepComplete(id: string) {
  const step = setupSteps.value.find((s) => s.id === id);
  if (step) step.status = "done";
}
function onStepSkip(id: string) {
  const step = setupSteps.value.find((s) => s.id === id);
  if (step) step.status = "skipped";
}
function onAllDone() {
  setupFinished.value = true;
}

/* ========== 5. Integration duo: workspace integration center ========== */
const services = ref([
  { id: "github", name: "GitHub repository", description: "Sync repository events and trigger tasks automatically", connected: true },
  { id: "feishu", name: "Feishu group notifications", description: "Push task completions and approval requests to a group bot", connected: false },
  { id: "sentry", name: "Sentry error monitoring", description: "Auto-file tickets for production errors", connected: false },
]);
const selectedId = ref("github");
const serviceState = ref<Record<string, { enabled: boolean; values: Record<string, string> }>>({
  github: { enabled: true, values: { token: "ghp_9f2Xc8 (redacted)", org: "acme-fe" } },
  feishu: { enabled: false, values: { webhook: "", secret: "" } },
  sentry: { enabled: false, values: { dsn: "", env: "production" } },
});
const fieldsByService: Record<string, Array<{ id: string; label: string; placeholder?: string; secret?: boolean; required?: boolean }>> = {
  github: [
    { id: "token", label: "Access token (Personal Access Token)", placeholder: "starts with ghp_", secret: true, required: true },
    { id: "org", label: "Default organization", placeholder: "e.g. acme-fe" },
  ],
  feishu: [
    { id: "webhook", label: "Group bot Webhook URL", placeholder: "https://open.feishu.cn/open-apis/bot/v2/hook/…", required: true },
    { id: "secret", label: "Signature verification secret", placeholder: "Leave empty to disable signature verification", secret: true },
  ],
  sentry: [
    { id: "dsn", label: "Project DSN", placeholder: "https://xxx@sentry.example.com/12", secret: true, required: true },
    { id: "env", label: "Environment tag", placeholder: "production / staging" },
  ],
};
const currentService = computed(() => services.value.find((s) => s.id === selectedId.value));
const settingsName = computed(() => currentService.value?.name ?? "");
const settingsDescription = computed(() => currentService.value?.description ?? "");
const settingsFields = computed(() => fieldsByService[selectedId.value]);
const settingsEnabled = computed({
  get: () => serviceState.value[selectedId.value].enabled,
  set: (v: boolean) => {
    serviceState.value[selectedId.value].enabled = v;
  },
});
const settingsValues = computed({
  get: () => serviceState.value[selectedId.value].values,
  set: (v: Record<string, string>) => {
    serviceState.value[selectedId.value].values = v;
  },
});
const saving = ref(false);
const savedLabel = ref("");
const lastMsg = ref("Click a card to toggle its connection and open its settings panel");
const connectedCount = computed(() => services.value.filter((s) => s.connected).length);
const integrationTitle = computed(() => {
  const base = `🔌 Demo status: ${connectedCount.value} / ${services.value.length} services connected · editing "${settingsName.value}"`;
  const tip = savedLabel.value ? savedLabel.value : lastMsg.value;
  return `${base} — ${tip}`;
});

function onPickerSelect(item: { id: string }) {
  selectedId.value = item.id;
}
function onPickerToggle(item: { id: string; name: string; connected?: boolean }) {
  const target = services.value.find((s) => s.id === item.id);
  if (target) target.connected = !target.connected;
  lastMsg.value = `${target?.connected ? "Connected" : "Disconnected"} "${item.name}"`;
}
function onSaveSettings(payload: { enabled: boolean; values: Record<string, string> }) {
  saving.value = true;
  savedLabel.value = "";
  const serviceId = selectedId.value;
  // Simulate one save request (single delay, not polling)
  setTimeout(() => {
    saving.value = false;
    savedLabel.value = payload.enabled ? "Settings saved; connection active" : "Settings saved (integration is disabled)";
    if (payload.enabled) {
      const target = services.value.find((s) => s.id === serviceId);
      if (target) target.connected = true;
    }
  }, 900);
}
function onDisconnectSettings() {
  const serviceId = selectedId.value;
  serviceState.value[serviceId].enabled = false;
  const target = services.value.find((s) => s.id === serviceId);
  if (target) target.connected = false;
  savedLabel.value = "";
  lastMsg.value = `Disconnected "${target?.name ?? ""}"`;
}
</script>

# Forms & integration components

> Forms and integrations cover two high-frequency scenarios in task creation and configuration: the stepper form hosts multi-stage wizard-style input; the date range picker, prompt library, and setup guide turn scattered input into structured data; and the integration duo folds third-party service connection and parameter configuration into a unified interaction pattern.

---

## 1. VaStepperForm — Stepper form

Flows like creating a deployment project collect information in stages. VaStepperForm provides the step-bar shell plus a named slot per step (`#step-{id}`); the host owns per-step validation via `nextDisabled`, the last step automatically becomes a submit button, and all flow events (`@next` / `@back` / `@submit`) are called back to the business side.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">{{ stepperTitle }}</div>
  <VaStepperForm
    :steps="stepperSteps"
    v-model:step="currentStep"
    :next-disabled="stepperNextDisabled"
    :submitting="submitting"
    finish-label="Create project"
    @next="onStepperNext"
    @back="onStepperBack"
    @submit="onStepperSubmit"
  >
    <template #step-source>
      <div style="display: grid; gap: 8px;">
        <button
          v-for="r in repos"
          :key="r.id"
          type="button"
          @click="selectedRepoId = r.id"
          :style="{
            textAlign: 'left',
            padding: '10px 14px',
            borderRadius: '8px',
            border: '1px solid',
            borderColor: selectedRepoId === r.id ? '#6366f1' : '#d4d4d8',
            background: selectedRepoId === r.id ? '#eef2ff' : '#fff',
            cursor: 'pointer',
          }"
        >
          <strong style="font-size: 13px;">{{ r.name }}</strong>
          <span style="display: block; font-size: 12px; color: #71717a; margin-top: 2px;">{{ r.desc }}</span>
        </button>
      </div>
      <p v-if="!selectedRepoId" style="font-size: 12px; color: #a1a1aa; margin-top: 8px;">Select a repository to continue ("Next" stays disabled until you do)</p>
    </template>
    <template #step-config>
      <label style="display: block; font-size: 13px; color: #52525b; margin: 4px 0;">Build branch</label>
      <input
        v-model="branch"
        placeholder="e.g. main or release/2.x"
        style="width: 100%; box-sizing: border-box; padding: 8px 12px; border: 1px solid #d4d4d8; border-radius: 8px; font-size: 13px;"
      />
      <label style="display: block; font-size: 13px; color: #52525b; margin: 12px 0 4px;">Trigger mode</label>
      <select v-model="trigger" style="width: 100%; padding: 8px 12px; border: 1px solid #d4d4d8; border-radius: 8px; font-size: 13px;">
        <option value="push">Auto-build on push</option>
        <option value="manual">Manual trigger</option>
        <option value="cron">Scheduled build (daily 02:00)</option>
      </select>
    </template>
    <template #step-confirm>
      <ul style="font-size: 13px; line-height: 2; color: #3f3f46; padding-left: 4px; margin: 4px 0;">
        <li>Repository: <strong>{{ selectedRepo?.name ?? "Not selected" }}</strong></li>
        <li>Build branch: <strong>{{ branch || "Empty" }}</strong></li>
        <li>Trigger mode: <strong>{{ triggerText }}</strong></li>
        <li>Target environment: production (prod-cluster-01)</li>
      </ul>
      <p style="font-size: 12px; color: #a1a1aa;">After clicking "Create project" the form enters the submitting state and the button shows "Submitting…".</p>
    </template>
  </VaStepperForm>
</div>

---

## 2. VaDateRangePicker — Date range picker

Reporting and billing scenarios almost always need a reporting period. VaDateRangePicker implements two-click range selection with a zero-dependency dual-month calendar: reversed selection auto-swaps, hovering previews the range live, and presets apply in one click. Once a complete range is chosen it is delivered to the host via `@change`; values are local-timezone timestamps at 00:00 of the day.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">{{ dateTitle }}</div>
  <VaDateRangePicker
    v-model:start="rangeStart"
    v-model:end="rangeEnd"
    :presets="rangePresets"
    placeholder="Pick the reporting period for the conversion funnel"
  />
</div>

---

## 3. VaPromptLibrary — Prompt library

High-quality prompts curated by a team need to be searchable and reusable. VaPromptLibrary organizes prompt assets as category tabs plus a card grid, with full-text search across title / body / tags (`query` can be controlled); clicking "Use" hands the complete entry to the host via `@use` for insertion into the editor.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">{{ promptTitle }}</div>
  <VaPromptLibrary
    :prompts="prompts"
    v-model:query="promptQuery"
    placeholder="Search title, body or tags, e.g. &quot;review&quot; or &quot;weekly&quot;"
    empty-label="No matching prompts — try another keyword"
    @use="onUsePrompt"
  />
</div>

---

## 4. VaSetupGuide — Setup guide

New users usually have 3–5 preparation items before integrating an SDK. VaSetupGuide advances through a checklist item by item: completion state is host-maintained (`status: done | skipped`), optional items can be skipped, a progress counter and closing copy are built in, and `@allDone` fires once when everything is handled.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">{{ setupTitle }}</div>
  <VaSetupGuide
    :steps="setupSteps"
    title="Integration checklist"
    finish-label="🎉 All set — you can start integrating the SDK"
    @complete="onStepComplete"
    @skip="onStepSkip"
    @all-done="onAllDone"
  />
</div>

---

## 5. VaIntegrationPicker + VaIntegrationSettings — Third-party integrations

Integrating a third-party service is a two-stage flow — pick a service, then configure its parameters: VaIntegrationPicker shows the service list and connection state as a card grid, and clicking a card toggles the connection; VaIntegrationSettings hosts the selected service's settings panel, with the master switch and form values fully controlled by the host and save / disconnect events flowing back to the business side. Together they form a complete integration center.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">{{ integrationTitle }}</div>
  <div style="display: grid; gap: 16px;">
    <VaIntegrationPicker
      :items="services"
      :min-card-width="200"
      @select="onPickerSelect"
      @toggle="onPickerToggle"
    />
    <VaIntegrationSettings
      :name="settingsName"
      :description="settingsDescription"
      v-model:enabled="settingsEnabled"
      v-model:values="settingsValues"
      :fields="settingsFields"
      :saving="saving"
      :saved-label="savedLabel"
      @save="onSaveSettings"
      @disconnect="onDisconnectSettings"
    />
  </div>
</div>
