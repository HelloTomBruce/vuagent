<script setup lang="ts">
import { computed, ref } from "vue";
import {
  VaApprovalCard,
  VaAgentPlan,
  VaToolCallCard,
  VaContextWindow,
  VaCodeDiff,
  VaTerminalLog,
  VaTrajectory,
  VaDecisionInbox,
  VaAgentInbox,
  VaInlineDiff,
  VaMemoryPanel,
  VaFileTree,
  VaCheckpointList,
  VaChangeSummary,
  VaForm,
  VaContextView,
  type ContextInventory,
  type ContextMeter,
  type ContextSelection,
} from "@vuagent/ui";
import type { ContextDetail, ContextGroup, ContextPart } from "@vuagent/ui";

// Approval card state
const approvalStatus = ref("pending");
const approvalReason = ref("");

function handleApprove() {
  approvalStatus.value = "approved";
  approvalReason.value = "The user manually confirmed execution";
}

function handleDeny(reason) {
  approvalStatus.value = "denied";
  approvalReason.value = reason === "timeout" ? "Auto-denied on approval timeout" : "The user rejected the operation";
}

// Plan steps data
const planSteps = ref([
  { id: "1", title: "Scan project dependencies for vulnerabilities", status: "done", duration: 820 },
  { id: "2", title: "Upgrade core dependency versions in package.json", status: "running", startedAt: Date.now() - 3400 },
  { id: "3", title: "Run the full automated test suite (pnpm test)", status: "pending" },
  { id: "4", title: "Generate the release changelog and PR description", status: "pending" },
]);

// Context parts data
const contextParts = [
  { id: "sys", label: "System prompt", tokens: 1200, kind: "system" },
  { id: "tools", label: "Tool definition schemas", tokens: 3400, kind: "tools" },
  { id: "hist", label: "Conversation history and context", tokens: 8600, kind: "history" },
];

// Code diff
const oldCode = `function calculateTotal(price, count) {
  return price * count;
}`;

const newCode = `function calculateTotal(price, count, discount = 1) {
  if (count <= 0) return 0;
  return Number((price * count * discount).toFixed(2));
}`;

// Terminal log
const terminalLines = [
  { text: "pnpm build", kind: "cmd" },
  { text: "vite v5.4.0 building for production...", kind: "stdout" },
  { text: "transforming (42) src/index.ts", kind: "stdout" },
  { text: "warning: chunk size exceeds 500 kB", kind: "warn" },
  { text: "✓ built in 1.24s", kind: "ok" },
];

// ---------- 7. Trajectory view ----------
const trajBase = Date.now() - 14 * 60 * 1000;
const trajEvents = ref([
  { id: "tj-1", at: trajBase, lane: "input", role: "user", title: "Order export always times out beyond 50k rows — help me investigate", turn: 1 },
  { id: "tj-2", at: trajBase + 1800, lane: "model", role: "assistant", title: "Let's start with the export service implementation and the slow-query log to locate the bottleneck.", turn: 1 },
  { id: "tj-3", at: trajBase + 4600, endAt: trajBase + 7100, lane: "tool", role: "tool", title: "read_file", detail: '{ "path": "apps/api/src/export/order-export.service.ts" }', result: "Read succeeded: row-by-row synchronous Excel writing, no batching.", turn: 1 },
  { id: "tj-4", at: trajBase + 9400, endAt: trajBase + 12100, lane: "tool", role: "tool", title: "grep_search", detail: '{ "pattern": "SELECT * FROM order_item WHERE ..." }', result: "3 hits; export.service.ts:187 does a full table scan.", turn: 1 },
  { id: "tj-5", at: trajBase + 58000, lane: "input", role: "user", title: "Confirmed — go with cursor-based batching plus streaming writes", turn: 2 },
  { id: "tj-6", at: trajBase + 59900, lane: "model", role: "assistant", title: "Plan: cursor pagination at 2000 rows per batch, streamed output to keep the whole table out of memory.", turn: 2 },
  { id: "tj-7", at: trajBase + 63200, endAt: trajBase + 68900, lane: "tool", role: "tool", title: "edit_file", detail: '{ "path": "order-export.service.ts", "mode": "rewrite" }', result: "Rewrote the main loop: added cursor pagination and batched writes.", turn: 2 },
  { id: "tj-8", at: trajBase + 71300, endAt: trajBase + 149800, lane: "tool", role: "tool", title: "run_tests", detail: '{ "cmd": "pnpm test export", "timeout": 120000 }', result: "All 18 cases passed (including the 50k-row large dataset).", turn: 2 },
]);
const trajSelected = ref(null);

function handleTrajSelect(id) {
  trajSelected.value = id;
}

// ---------- 8. Decision inbox ----------
const decisionItems = ref([
  { id: "dz-1", title: "Should order-export v2.3.0 go to production right now?", detail: "4 hours of canary in pre-prod, error rate 0.02%, below the 0.1% threshold.", primary: "Release now", secondary: "Watch for 2 more hours" },
  { id: "dz-2", title: "Should the export service double its capacity before the mega sale?", detail: "Traffic projected at 3x; current instances already peak at 82% of the capacity red line.", primary: "Scale 8 → 16 instances", secondary: "Keep as is", collapsed: true },
  { id: "dz-3", title: "Should the legacy synchronous export channel be retired?", detail: "The new channel already carries 97% of traffic; the legacy one had only 41 calls in the past 7 days.", primary: "Retire now", secondary: "Keep for one release cycle", collapsed: true },
]);
const decisionLog = ref("");

function handleDecide(decision, answer) {
  decisionLog.value = `${decision.title} → ${answer === "primary" ? decision.primary : decision.secondary}`;
}

// ---------- 9. Agent task inbox ----------
const inboxTasks = ref([
  { id: "ak-1", title: "Full regression suite (order domain, 328 cases)", agent: "qa-runner", status: "running", startedAt: Date.now() - 4 * 60 * 1000, steps: ["Spawned 3 parallel test containers", "Core path 214/328 cases passed"] },
  { id: "ak-2", title: "Upgrade pnpm dependencies and generate the changelog", agent: "deps-bot", status: "waiting", startedAt: Date.now() - 26 * 60 * 1000, steps: ["Lockfile updated", "2 breaking changes awaiting human confirmation"] },
  { id: "ak-3", title: "Draft the weekly engineering report", agent: "scribe", status: "done", startedAt: Date.now() - 3 * 60 * 60 * 1000, duration: 96000, steps: ["Aggregated this week's commits across 5 repos", "Draft written to the docs space"] },
  { id: "ak-4", title: "Sync the Notion requirement board", agent: "sync-bot", status: "error", error: "Notion API 429 rate-limited; 3 consecutive retries failed", steps: ["Retry 1", "Retry 2", "Retry 3"] },
  { id: "ak-5", title: "Clean up CI build caches", agent: "janitor", status: "queued" },
]);
const inboxLog = ref("");

function handleInboxOpen(task) {
  inboxLog.value = `Opened task details: ${task.title}`;
}

function handleInboxRetry(task) {
  inboxLog.value = `Retry requested: ${task.title}`;
}

function handleInboxCancel(task) {
  inboxLog.value = `Cancellation requested: ${task.title}`;
}

// ---------- 10. Inline diff ----------
const copyOriginal = "This feature supports one-click report export, real-time data updates, simple and convenient operation.";
const copyRevised = "This feature supports one-click Excel report export, data auto-refreshed every 5 minutes, export done in three steps.";
const appliedText = ref("");

function handleApply(result) {
  appliedText.value = result;
}

// ---------- 11. Memory panel ----------
const memoryEnabled = ref(true);
const memoryItems = ref([
  { id: "mm-1", text: "Always release via canary: watch 10% of traffic for 30 minutes first", category: "Workflow" },
  { id: "mm-2", text: "Use Chinese for commit messages and code comments", category: "Preference" },
  { id: "mm-3", text: "The main repo lives at ~/code/vuagent, a pnpm monorepo", category: "Project" },
  { id: "mm-4", text: "Lead replies with the conclusion; details go in the appendix", category: "Preference" },
  { id: "mm-5", text: "Weekly team meeting Thursdays 10:00 — never schedule a release window there", category: "Workflow", paused: true },
]);
const memoryLog = ref("");

function handleMemoryEdit(id, text) {
  memoryLog.value = `Edited memory ${id}: ${text}`;
}

function handleMemoryPause(id, paused) {
  memoryLog.value = `${paused ? "Paused" : "Resumed"} memory ${id}`;
}

function handleMemoryForget(id) {
  memoryLog.value = `Forgot memory ${id} (undo available from the tray)`;
}

function handleMemoryRestore(items) {
  memoryLog.value = `Undo forget: restored ${items.length} memories`;
}

// ---------- 12. File tree ----------
const repoTree = ref([
  {
    path: "apps/api",
    type: "dir",
    children: [
      { path: "apps/api/src/export/order-export.service.ts", status: "modified" },
      { path: "apps/api/src/export/export-cursor.ts", status: "added" },
      { path: "apps/api/src/export/legacy-sync-writer.ts", status: "deleted" },
    ],
  },
  {
    path: "apps/web",
    type: "dir",
    children: [
      { path: "apps/web/src/views/OrderExport.vue", status: "modified" },
      { path: "apps/web/src/composables/useExportPolling.ts", status: "added" },
    ],
  },
  { path: "docs/export-guide.md", status: "modified" },
  { path: "scripts/bench-export.mjs", status: "untracked" },
]);
const selectedPath = ref("apps/api/src/export/order-export.service.ts");

function handleTreeSelected(path) {
  if (path) selectedPath.value = path;
}

function handleTreeOpen(node) {
  if (node.type !== "dir") selectedPath.value = node.path;
}

// ---------- 13. Checkpoint list ----------
const cpBase = Date.now();
const checkpoints = ref([
  { id: "cp-4", label: "Refactor done: the export main loop now streams in batches", createdAt: cpBase - 6 * 60 * 1000, summary: "4 files · +186 −92", current: true },
  { id: "cp-3", label: "Add regression cases for the 50k-row large dataset", createdAt: cpBase - 18 * 60 * 1000, files: 2, additions: 64, deletions: 3 },
  { id: "cp-2", label: "First working cursor pagination", createdAt: cpBase - 32 * 60 * 1000, files: 3, additions: 52, deletions: 18 },
  { id: "cp-1", label: "Root cause found: full table scan on order_item", createdAt: cpBase - 51 * 60 * 1000, files: 1, additions: 12, deletions: 4 },
]);
const restoringId = ref("");
const previewedId = ref("");

function handleCheckpointRestore(id) {
  restoringId.value = id;
}

function handleCheckpointPreview(id) {
  previewedId.value = id;
}

// ---------- 14. Change summary ----------
const summaryFiles = ref([
  { path: "apps/api/src/export/order-export.service.ts", status: "modified", additions: 86, deletions: 72 },
  { path: "apps/api/src/export/export-cursor.ts", status: "added", additions: 64, deletions: 0 },
  { path: "apps/api/src/export/legacy-sync-writer.ts", status: "deleted", additions: 0, deletions: 58 },
  { path: "apps/web/src/views/OrderExport.vue", status: "modified", additions: 22, deletions: 9 },
  { path: "apps/web/src/composables/useExportPolling.ts", status: "added", additions: 41, deletions: 0 },
  { path: "docs/export-guide.md", status: "modified", additions: 15, deletions: 6 },
]);
const openedFile = ref("");
const summaryFinishedAt = Date.now() - 2 * 60 * 1000;

function handleOpenSummaryFile(file) {
  openedFile.value = file.path;
}

function handleSummaryToggleAll() {
  // Expand/collapse the long list; the collapsed state is maintained inside the component
}

// ---------- 15. VaForm (ui_form form card) ----------
// Six field types demo: text / textarea / number / boolean / select / date + secret / unit / required
const formFields = [
  {
    key: "environment",
    label: "Target environment",
    type: "select",
    required: true,
    description: "Form values are data, not instructions: the model only reads the summary and never parses anything beyond field semantics",
    options: [
      { value: "staging", label: "Staging" },
      { value: "production", label: "Production" },
    ],
  },
  { key: "replicas", label: "Replicas", type: "number", required: true, unit: "instances", default: 2 },
  { key: "ticket", label: "Change ticket", type: "text", required: true, placeholder: "e.g. CHG-2024-0891" },
  { key: "reason", label: "Reason for change", type: "textarea", placeholder: "Why this scale-up is needed" },
  { key: "autoRestart", label: "Auto-restart when finished", type: "boolean", default: false },
  { key: "window", label: "Execution window", type: "date" },
  { key: "apiToken", label: "Deploy token", type: "text", secret: true, placeholder: "Value never enters the model context" },
];
const formEventLog = ref("Waiting for an action: the envelope shape echoes here after submit or cancel");
const formFieldErrors = ref({});
const formLoading = ref(false);

function handleFormSubmit(values, editedFields) {
  // Simulated server-side boundary validation: ticket must be CHG- prefixed → 422 + fieldErrors refill loop
  if (typeof values.ticket === "string" && !values.ticket.startsWith("CHG-")) {
    formFieldErrors.value = { ticket: "The change ticket must start with CHG- (server 422 refill)" };
    formEventLog.value = "⏳ server 422 ACTION_VALIDATION_FAILED: errors echoed in place; fix and resubmit (values preserved)";
    return;
  }
  formFieldErrors.value = {};
  formEventLog.value =
    `✅ Envelope delivered: { kind: "submit", values: ${Object.keys(values).length} keys, meta.editedFields: [${editedFields.join(", ") || "none"}] }` +
    (values.apiToken ? ` · apiToken appears only as the ${"«ref»"} placeholder` : "");
}

function handleFormCancel() {
  formEventLog.value = '🚫 Envelope delivered: { kind: "cancel" } — cancel is a first-class citizen, not an error; the model perceives that the user gave up rather than retrying on error';
}

// ---------- 16. Context inspection surface ----------
// Isomorphic to the playground context-view demo (same snapshot); variables prefixed ctxv to avoid clashing with the ones above
const ctxvParts: ContextPart[] = [
  { id: "ctxv-system", label: "System prompt", tokens: 3620, kind: "system" },
  { id: "ctxv-history", label: "Conversation history", tokens: 16000, kind: "history" },
  { id: "ctxv-tools", label: "Tool definitions", tokens: 1410, kind: "tools" },
];

// counted: false = pointer info (not dispatched / archived); occupies no window, tokens always 0 → renders "—" inline
const ctxvGroups: ContextGroup[] = [
  {
    id: "system",
    label: "System prompt",
    tokens: 3620,
    items: [
      { id: "system:identity", label: "Identity and mission", kind: "system", tokens: 1240, flags: ["builtin"], preview: "You are Vuagent's coding assistant: make changes in the user's workspace and report honestly." },
      { id: "system:runtime", label: "Runtime environment", kind: "system", tokens: 860, flags: ["workspace"], preview: "/Users/zhangbei/code/vuagent · macOS arm64 · pnpm 9.15.0" },
      { id: "system:discipline", label: "Operating discipline", kind: "system", tokens: 1520, flags: ["builtin"], preview: "Read before writing; never commit / push unprompted; ask before destructive commands." },
      // A turned-off block is not "small" but "not in context": counted:false + tokens:0 honestly renders "—"
      { id: "system:user-rules", label: "User-defined rules", kind: "system", tokens: 0, flags: ["user", "disabled"], counted: false, enabled: false, preview: "Answer in Chinese; code comments only explain why — not enabled in this session." },
    ],
  },
  {
    id: "tools",
    label: "Tool definitions",
    tokens: 1410,
    items: [
      { id: "tool:read_file", label: "read_file", kind: "tools", tokens: 420, flags: ["builtin"], preview: "Reads files in the workspace by line range (dispatched)" },
      { id: "tool:grep_search", label: "grep_search", kind: "tools", tokens: 380, flags: ["builtin"], preview: "ripgrep regex search, matches grouped by file (dispatched)" },
      { id: "tool:bash_run", label: "bash_run", kind: "tools", tokens: 610, flags: ["workspace"], preview: "Runs commands at the workspace root, with timeout and exit code (dispatched)" },
      // Tools in the deferred catalog only enter context by name; the schema expands on the first call
      { id: "tool:web_search", label: "web_search", kind: "tools", tokens: 0, flags: ["mcp", "deferred"], counted: false, preview: "Not dispatched: no web need this turn, only a name and a one-line description" },
    ],
  },
  {
    id: "history",
    label: "History turns",
    tokens: 16000,
    items: [
      // turnIndex is a 0-based index (-1 = unanchored); 0 maps to turn 1 in the trajectory
      { id: "history:1", label: "Turn 1", kind: "history", tokens: 1800, flags: ["compacted"], preview: "Compacted into a summary: located the validate-stage semantics; confirmed smoke can be split into its own workflow", turnIndex: 0 },
      { id: "history:2", label: "Turn 2", kind: "history", tokens: 14200, preview: "User confirmed plan A · assistant added smoke.yml and removed the serial smoke job from publish.yml", turnIndex: 1 },
    ],
  },
  {
    id: "extras",
    label: "Other",
    tokens: 0,
    items: [
      { id: "extras:runbook:1", label: "Release runbook 2023", kind: "file", tokens: 0, flags: ["archived"], counted: false, preview: "release-runbook-2023.md · archived; only a name in the index, takes no window" },
    ],
  },
];

// Bodies are backfilled by the parent: the component never holds the full text; first paint only fetches the inventory
const ctxvDetails: Record<string, ContextDetail> = {
  "system:identity": {
    id: "system:identity",
    tokens: 1240,
    enabled: true,
    text: `You are Vuagent's coding assistant, making changes in the user's workspace.

- Read before write: look at what a file currently is before changing it
- Minimal changes: only touch code related to the task; no drive-by refactoring
- Report honestly: paste the exit code for every command run; say failed when it failed`,
  },
  "system:runtime": {
    id: "system:runtime",
    tokens: 860,
    enabled: true,
    text: `<env>
  Workspace: /Users/zhangbei/code/vuagent
  Platform: darwin 24.6.0 (arm64)
  Package manager: pnpm 9.15.0 (monorepo, workspace protocol)
  Current branch: feat/context-inspector
</env>

Tool availability: 3 tools mounted this session; the web tools sit in the deferred catalog, not dispatched.`,
  },
  "system:discipline": {
    id: "system:discipline",
    tokens: 1520,
    enabled: true,
    text: `## Operating discipline
1. Never git commit / push unprompted; stop at "uncommitted" and wait for instructions
2. Ask before destructive commands (rm -rf, drop table)
3. Read fragments of large files; do not sweep the whole repo
4. Grep the usages before changing a shared component`,
  },
  "system:user-rules": {
    id: "system:user-rules",
    tokens: 0,
    enabled: false,
    text: `## User-defined rules (disabled this session)
- Answer in Chinese; code comments only explain why
- Give the conclusion first, details after`,
  },
  "tool:read_file": {
    id: "tool:read_file",
    tokens: 420,
    sent: true,
    description: "Reads files in the workspace by line range; reads the whole file by default (capped at 2000 lines)",
    text: `{
  "name": "read_file",
  "description": "Reads files in the workspace by line range",
  "parameters": {
    "type": "object",
    "properties": {
      "path": { "type": "string", "description": "Path relative to the workspace root" },
      "offset": { "type": "number", "description": "Starting line (1-based)" },
      "limit": { "type": "number", "description": "Max lines to read; default 2000" }
    },
    "required": ["path"]
  }
}`,
  },
  "tool:grep_search": {
    id: "tool:grep_search",
    tokens: 380,
    sent: true,
    description: "ripgrep regex search; matches grouped by file",
    text: `{
  "name": "grep_search",
  "description": "Regex search across the workspace",
  "parameters": {
    "type": "object",
    "properties": {
      "pattern": { "type": "string", "description": "ripgrep-syntax regex" },
      "include": { "type": "string", "description": "File glob, e.g. *.ts" },
      "maxMatches": { "type": "number", "description": "Match cap; default 250" }
    },
    "required": ["pattern"]
  }
}`,
  },
  "tool:bash_run": {
    id: "tool:bash_run",
    tokens: 610,
    sent: true,
    description: "Runs commands at the workspace root, returning stdout / stderr and the exit code",
    text: `{
  "name": "bash_run",
  "description": "Runs commands at the workspace root",
  "parameters": {
    "type": "object",
    "properties": {
      "cmd": { "type": "string", "description": "Command to run" },
      "timeout": { "type": "number", "description": "Timeout in ms; default 120000" },
      "cwd": { "type": "string", "description": "Subdirectory relative to the workspace root" }
    },
    "required": ["cmd"]
  },
  "annotations": { "destructiveHint": true, "requiresApproval": "high-risk" }
}`,
  },
  "tool:web_search": {
    id: "tool:web_search",
    tokens: 0,
    // sent:false makes the detail pane add a Deferred badge automatically — no hand-written copy needed
    sent: false,
    description: "External search; a deferrable tool that takes no window while not dispatched",
    text: `(Not dispatched)

The deferred catalog only enters context as name + a one-line description; the full schema expands the first time the model calls the tool.
This session has no web need, so there is no schema body here.`,
  },
  "history:1": {
    id: "history:1",
    tokens: 1800,
    roles: "user → assistant",
    text: `User: What is the validate stage of pnpm publish actually waiting for? Can the publish smoke be split out?

Assistant: validate waits on the npm registry reachability window, which can stretch to hours; split smoke into its own workflow and trigger it via workflow_run once validate ends.

Tool read_file(.github/workflows/publish.yml): read 243 lines; the validate job runs serially before publish.
Tool grep_search("workflow_run"): 2 hits; smoke.yml already declares a workflow_run listener.

(The raw messages of this turn were compacted into the summary above; the summary still counts toward the window)`,
  },
  "history:2": {
    id: "history:2",
    tokens: 14200,
    roles: "user → assistant",
    truncated: true,
    text: `User: Confirmed — land plan A: smoke standalone, validate gate-only.

Assistant: Three steps: add .github/workflows/smoke.yml; remove the smoke job from publish.yml; append a workflow_run trigger at the end of validate.

Tool edit_file(.github/workflows/smoke.yml): added 68 lines.
Tool edit_file(.github/workflows/publish.yml): removed the 41-line smoke job.
Tool bash_run("node scripts/cli-local-smoke.mjs"): ✅ 12 checks passed.

... (body exceeds the 8k-character cap, truncated here; full tool output in the trajectory)`,
  },
  "extras:runbook:1": {
    id: "extras:runbook:1",
    tokens: 0,
    text: `release-runbook-2023.md (archived)

Legacy release flow: hand-tag → npm dist-tag rollback → notify the on-call.
Once archived it no longer enters context; only an index entry remains under Other, re-fetchable by id when needed.`,
  },
};

const ctxvSelectedId = ref<string | null>(null);
const ctxvDetail = ref<ContextDetail | null>(null);

// View contract trio: water level (meter) / inventory / selection
const ctxvMeter = computed<ContextMeter>(() => ({
  parts: ctxvParts,
  capacity: 128000,
  used: 21030,
  budget: 96000,
  usedSource: "reported",
}));
const ctxvInventory = computed<ContextInventory>(() => ({
  groups: ctxvGroups,
  systemDrift: { snapshotTokens: 3480, assembledTokens: 3620, diverged: false },
}));
const ctxvSelection = computed<ContextSelection>(() => ({
  selectedId: ctxvSelectedId.value,
  detail: ctxvDetail.value,
  detailLoading: false,
}));
const ctxvNotice = ref("Click any row on the left to show its full body on the right; group headers can collapse");

function handleCtxvSelect(id: string | null) {
  ctxvSelectedId.value = id;
  ctxvDetail.value = id ? (ctxvDetails[id] ?? null) : null;
  ctxvNotice.value = id ? `Selected ${id}; body backfilled from the map (a real host fetches on demand)` : "Selection cleared";
}

function handleCtxvCompact() {
  ctxvNotice.value = "Compaction queued: the meter band and the history group refresh together once it completes";
}

function handleCtxvCopyItem(id: string) {
  ctxvNotice.value = `Copied the body of ${id}`;
}

function handleCtxvCopySystemPrompt() {
  ctxvNotice.value = "Copy the full system prompt: a real host fetches the whole text via /context/system-prompt";
}

function handleCtxvExport() {
  ctxvNotice.value = "Context snapshot JSON exported";
}

function handleCtxvLocateTurn(turnIndex: number) {
  ctxvNotice.value = `Located turn ${turnIndex + 1} in the trajectory (turnIndex is 0-based)`;
}
</script>

# Agent-Ops flagship components

> Agent Ops components are the soul of Vuagent. They give the autonomous run of a large model a clear, visual handle on control: plan tracking, risk approval gates, tool call chains, code diffs, and the context water level.

---

## 1. VaApprovalCard — HITL approval gate

When an agent triggers a high-risk tool (running a shell command, writing files, an online refund), the server suspends the coroutine and pushes an approval card down to the frontend. Supports countdown auto-deny (circuit breaking), risk-level badges, shortcut hints, and a decision receipt; final states include `approved / denied / cancelled / error` (a user-initiated give-up is a first-class final state — rendered as Cancelled rather than conflated with Denied; `error` means "approved, but the tool then failed" and is not a user decision). When the suspension comes from a tool approval gate and no hard floor was hit, a third option, "Always allow this session", can be offered.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Live interactive preview (click Approve or Deny to see the effect)</div>
  <VaApprovalCard
    title="The agent requests a system-level shell command"
    detail="Potentially high-risk operation detected: about to clear /tmp caches and restart the daemon."
    preview="rm -rf /tmp/cache/* && systemctl restart app-worker"
    risk="high"
    :countdown="120"
    shortcuts
    :status="approvalStatus"
    :reason="approvalReason"
    @approve="handleApprove"
    @deny="handleDeny"
  />
</div>

### Code example

```vue
<script setup lang="ts">
import { ref } from "vue";
import { VaApprovalCard } from "@vuagent/ui";

const status = ref<"pending" | "approved" | "denied">("pending");

function onApprove() {
  status.value = "approved";
  // POST /api/action/:id to resume the server side
}

function onDeny(reason?: string) {
  status.value = "denied";
}
</script>

<template>
  <VaApprovalCard
    title="The agent requests a system-level shell command"
    detail="Potentially high-risk operation detected: about to clear /tmp caches and restart the daemon."
    preview="rm -rf /tmp/cache/* && systemctl restart app-worker"
    risk="high"
    :countdown="120"
    :status="status"
    @approve="onApprove"
    @deny="onDeny"
  />
</template>
```

### Props

| Prop | Type | Default | Description |
|---|---|---|---|
| `title` | `string` | `-` | Request copy; derived from `toolName` when omitted |
| `toolName` | `string` | `-` | Name of the suspended tool (source of the default title) |
| `detail` | `string` | `-` | Extra explanation (renders the raw args JSON when the gate suspends without one) |
| `risk` | `'low' \| 'medium' \| 'high'` | `'medium'` | Risk level, drives the card's coloring |
| `preview` | `string` | `-` | Command / code preview (monospace block) |
| `confirmLabel` / `denyLabel` | `string` | locale | Override the button labels |
| `countdown` | `number` | `-` | Countdown seconds; auto-denies at 0. `0` or omitted = no limit |
| `shortcuts` | `boolean` | `true` | Show the shortcut hints |
| `approveShortcut` | `boolean` | `false` | Safe by default: Enter maps to approve only when explicitly `true` |
| `status` | `'pending' \| ApprovalResult` | `-` | External status rehydration (restore the final state after reconnect / refresh) |
| `reason` | `string` | `-` | External decision reason (e.g. `timeout`) |
| `collapsible` | `boolean` | `true` | Whether the card can collapse |
| `defaultCollapsed` | `boolean` | `true` once decided | Initial collapsed state |
| `allowSessionApprove` | `boolean` | `false` | Render the third "Always allow this session" button; **always `false` on hard-floor cards** |
| `sessionApproveLabel` | `string` | locale | Override the third button's label |

### Events

| Event | Payload | Description |
|---|---|---|
| `approve` | `[]` | Approve this call only → `POST /api/action/:id` with `values` carrying no `scope` |
| `deny` | `[reason?: 'manual' \| 'timeout']` | Denied / auto-denied on timeout |
| `approveSession` | `[]` | "Always allow this session" → post `values: { approved: true, scope: 'session' }`; the server re-checks the hard floor, then writes the session allowlist. The final state reads "Approved and added to this session's allowlist" |

::: tip Why `approve` and `approveSession` are two events
Only one of them may fire: an earlier implementation emitted `approve` and then `approveSession`, the server's in-flight dedup dropped the second, and the result was "the allowlist never gets written + the user sees an error". The component now routes by scope internally — the host just handles each separately.
:::

---

## 2. VaAgentPlan — Execution plan card

Renders the decomposed execution state of a multi-step task; each step supports `pending` (waiting), `running` (live clock while in progress), `done` (finished, with elapsed time), and `error` (failed).

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Live preview while running</div>
  <VaAgentPlan
    title="Dependency upgrade and automated release pipeline"
    :steps="planSteps"
  />
</div>

### Code example

```vue
<script setup lang="ts">
import { ref } from "vue";
import { VaAgentPlan } from "@vuagent/ui";

const steps = ref([
  { id: "1", title: "Scan project dependencies for vulnerabilities", status: "done", duration: 820 },
  { id: "2", title: "Upgrade core dependency versions in package.json", status: "running", startedAt: Date.now() - 3400 },
  { id: "3", title: "Run the full automated test suite (pnpm test)", status: "pending" },
]);
</script>

<template>
  <VaAgentPlan title="Release plan" :steps="steps" />
</template>
```

---

## 3. VaToolCallCard — Tool call card

Renders a tool call's arguments and result; supports the success, error, and running states, with built-in collapse/expand and a stopwatch.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">A successful tool call card</div>
  <VaToolCallCard
    name="search_web"
    summary="Look up the Vue 3.5 reactivity system changelog"
    status="success"
    :args="{ query: 'Vue 3.5 changelog reactive memory optimization', maxResults: 5 }"
    :result="{ matched: 12, topUrl: 'https://blog.vuejs.org/posts/vue-3-5' }"
    :duration="760"
    default-open
  />
</div>

### Code example

```vue
<template>
  <VaToolCallCard
    name="search_web"
    summary="Look up Vue 3.5 reactivity updates"
    status="success"
    :args="{ query: 'Vue 3.5' }"
    :duration="760"
    default-open
  />
</template>
```

---

## 4. VaContextWindow — Context window

Shows the agent's token context water level in real time, with a colored breakdown across the system prompt, conversation history, and tool definitions.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Token water-level gauge</div>
  <VaContextWindow
    :prompt-tokens="13200"
    :completion-tokens="1800"
    :context-window="32768"
    :parts="contextParts"
  />
</div>

---

## 5. VaCodeDiff — Code diff

When the model proposes code changes, it renders the before/after diff in intuitive red and green.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Code diff highlighting</div>
  <VaCodeDiff
    file-name="src/utils/calculator.ts"
    :old-text="oldCode"
    :new-text="newCode"
  />
</div>

---

## 6. VaTerminalLog — Terminal console log

Renders the standard output stream of an agent running shell commands or a build; command highlighting, error coloring, and success marks are built in.

Scrolling behavior is shared with the message flow (implemented internally with [`VaScrollFollow`](/en/components/overlays#_20-vascrollfollow-—-scroll-follow-container)): with `autoScroll` on, new lines stick to the bottom automatically; scrolling up pauses, and scrolling back to the bottom resumes; once `maxHeight` is set the content area scrolls, and terminal output uses smooth scrolling (respecting `prefers-reduced-motion`).

**Collapse mode** (`collapsible`): when enabled, the title bar toggles collapse/expand on click (Enter/Space work too, with `aria-expanded`) — `status` flipping to `done` auto-collapses, `error` stays expanded for diagnostics; `defaultExpanded` explicitly sets the initial state (defaults derived from status). Without collapse mode, content is always visible.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Terminal command-line log</div>
  <VaTerminalLog
    title="pnpm build run log"
    :lines="terminalLines"
  />
</div>

---

## 7. VaTrajectory — Trajectory view

A trajectory view aligned with the dsh flavor: an input / model / tools three-lane timeline plus a flat event ledger. `splitDetail` enables master-detail mode — click a ledger row to inspect its full arguments and result in the right-hand detail pane.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">A two-turn investigate-and-fix session: click a ledger row to see full details on the right</div>
  <VaTrajectory
    :events="trajEvents"
    :ledger-max-height="300"
    split-detail
    @select="handleTrajSelect"
  />
</div>

---

## 8. VaDecisionInbox — Decision inbox

A list of business decisions awaiting a human call: each item offers a primary / secondary pair of answers; choosing one confirms and collapses the item out of the list, and the `@decide` callback carries the decision object and the chosen answer.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Three decisions awaiting a call: click Release now or Watch longer to see the chosen feedback</div>
  <VaDecisionInbox
    :decisions="decisionItems"
    @decide="handleDecide"
  />
</div>

---

## 9. VaAgentInbox — Agent task inbox

An inbox for background agent tasks: filter tabs with counts, a live clock on running tasks, row expansion showing recent steps, direct retry for failed tasks, and cancellation for queued ones.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">A task list with all five states side by side: expand a row for its steps; failed tasks can be retried</div>
  <VaAgentInbox
    :tasks="inboxTasks"
    @open="handleInboxOpen"
    @retry="handleInboxRetry"
    @cancel="handleInboxCancel"
  />
</div>

---

## 10. VaInlineDiff — Inline diff

Word-by-word accept / reject view of AI copy edits: a zero-dependency diff with CJK per-character tokenization, an undo stack, and — once every word is decided — an `@apply` callback carrying the composed final text.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">AI polishing marketing copy: accept or reject word by word, then apply once all are decided</div>
  <VaInlineDiff
    title="Polishing suggestions for the marketing landing page copy"
    :original="copyOriginal"
    :revised="copyRevised"
    @apply="handleApply"
  />
</div>

---

## 11. VaMemoryPanel — Memory panel

A management panel for the assistant's long-term memory: category filter, in-place editing, pause / forget (a forget goes to an undo tray), with `undoMs` controlling the length of the undo window.

> The Console wires this to real data: the Settings → Memory tab feeds it from the `GET /api/memory` surface, and the panel switch is the `memory.use` injection switch (opt-in). The component itself holds no data source — hosts integrate via `MemoryPanelEvents` (see `useConsoleMemory` in `Console.vue`).

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Five long-term memories: edit, pause or forget; a forget can be undone within 6 seconds</div>
  <VaMemoryPanel
    v-model:enabled="memoryEnabled"
    :memories="memoryItems"
    :undo-ms="6000"
    @edit="handleMemoryEdit"
    @pause="handleMemoryPause"
    @forget="handleMemoryForget"
    @restore="handleMemoryRestore"
  />
</div>

---

## 12. VaFileTree — File tree

A file tree with change markers: M / A / D / U badges, directory folding with change counts, and arrow-key navigation. A controlled `selected` combined with `@update:selected` gives you `v-model:selected`.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">The 6 changes of this export refactor: click a file row to see the selection feedback</div>
  <VaFileTree
    :tree="repoTree"
    :selected="selectedPath"
    :max-height="300"
    title="This round: 6 files"
    @update:selected="handleTreeSelected"
    @open="handleTreeOpen"
  />
</div>

---

## 13. VaCheckpointList — Checkpoint list

A checkpoint / rollback timeline: per-snapshot change summary and relative time, a current-position marker, a diff-preview entry point, a restore button with double confirmation, and an in-progress state on the item whose `restoring` id matches.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Four rollback checkpoints: click Preview for the diff entry; restoring asks for double confirmation</div>
  <VaCheckpointList
    :checkpoints="checkpoints"
    :restoring="restoringId"
    :max-height="300"
    confirm-label="Restore this checkpoint?"
    @restore="handleCheckpointRestore"
    @preview="handleCheckpointPreview"
  />
</div>

---

## 14. VaChangeSummary — Change summary

A change-summary card for one round of agent work: file count plus added/removed lines, elapsed time and tool-call count, per-file rows (status badge + add/remove counts), with long lists auto-collapsed beyond `maxFiles`.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Wrap-up summary of the export refactor: click a file row for a linked preview; long lists can expand</div>
  <VaChangeSummary
    title="Streaming refactor of the order export API"
    :files="summaryFiles"
    :duration="214000"
    :tool-calls="23"
    :finished-at="summaryFinishedAt"
    :max-files="4"
    @open-file="handleOpenSummaryFile"
    @toggle-all="handleSummaryToggleAll"
  />
</div>

---

## 15. VaForm — Agent form card (ui_form)

An L2 value-collection form card: when the agent needs structured input from the user (parameters, configuration, credentials), the server invokes the `ui_form` tool to render the form and **suspends, waiting for it to be filled in** (no approval flow — `L2 suspension ≠ approval`). Submit/cancel travel back to the server as a **UIActionEnvelope**; what the model receives is a semantic summary, not bare JSON.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">A seven-field form: deliberately submit a ticket that does not start with CHG- to experience the server 422 fieldErrors refill loop; secret field values never enter the model context</div>
  <VaForm
    title="Production scale-up confirmation form"
    description="Please fill in the target environment and the change ticket for this scale-up; sensitive tokens go through the secret channel."
    :fields="formFields"
    :field-errors="formFieldErrors"
    :loading="formLoading"
    submit-label="Confirm and submit"
    @submit="handleFormSubmit"
    @cancel="handleFormCancel"
  />
  <p style="margin-top:12px;font-size:13px;color:var(--vp-c-text-2)">{{ formEventLog }}</p>
</div>

### Code example

```vue
<script setup lang="ts">
import { ref } from "vue";
import { VaForm } from "@vuagent/ui";
import type { FormFieldItem } from "@vuagent/ui";

// Field definitions share one source with the server ui_form tool input (FormToolSchema)
const fields: FormFieldItem[] = [
  { key: "environment", label: "Target environment", type: "select", required: true,
    options: [{ value: "staging", label: "Staging" }, { value: "production", label: "Production" }] },
  { key: "replicas", label: "Replicas", type: "number", required: true, unit: "instances", default: 2 },
  { key: "ticket", label: "Change ticket", type: "text", required: true },
  { key: "apiToken", label: "Deploy token", type: "text", secret: true },
];

// The host bridges events into envelope submissions (automatic via propAdapter in useAgentChat scenarios; see the custom interactive components guide)
const toolCallId = "call_abc123";
const serverFieldErrors = ref<Record<string, string>>({});

async function onSubmit(values: Record<string, unknown>, editedFields: string[]) {
  const res = await fetch(`/api/action/${toolCallId}`, {
    method: "POST",
    body: JSON.stringify({ kind: "submit", values, meta: { editedFields } }),
  });
  // 422: invalid values do not resume the model — fieldErrors are backfilled so the user can refill in place
  if (res.status === 422) {
    const { fieldErrors } = await res.json();
    serverFieldErrors.value = fieldErrors;
  }
}

function onCancel() {
  void fetch(`/api/action/${toolCallId}`, {
    method: "POST",
    body: JSON.stringify({ kind: "cancel" }),
  });
}
</script>

<template>
  <VaForm
    title="Production scale-up confirmation form"
    description="Please fill in the target environment and the change ticket."
    :fields="fields"
    :field-errors="serverFieldErrors"
    @submit="onSubmit"
    @cancel="onCancel"
  />
</template>
```

### Props

| Prop | Type | Default | Description |
|---|---|---|---|
| `title` | `string` | `-` | Form title (the header is not rendered when omitted) |
| `description` | `string` | `-` | Why this information is needed (the model's explanation to the user) |
| `fields` | `FormFieldItem[]` | `-` | Field definition list (six types, see the table below; shares one source with the `ui_form` tool input `FormToolSchema`) |
| `submitLabel` | `string` | `"提交"` | Submit button label |
| `cancelLabel` | `string` | `"取消"` | Cancel button label |
| `disabled` | `boolean` | `false` | Disables the whole form outside the `executing` state (a belt-and-braces visual guard on the render layer) |
| `loading` | `boolean` | `false` | Submission in progress (disables the submit button) |
| `fieldErrors` | `Record<string, string>` | `-` | Per-field errors backfilled from server 422 / local pre-validation (via the `form-errors` reactive channel) |

### Events

| Event | Payload | Envelope |
|---|---|---|
| `submit` | `(values: Record<string, unknown>, editedFields: string[])` | `{ kind: "submit", values, meta: { editedFields } }` |
| `cancel` | - | `{ kind: "cancel" }` |

`editedFields` holds the keys of fields the user **personally changed** (pre-filled defaults passed through do not count) — they enter the envelope's `meta.editedFields`, letting the model tell user-confirmed values apart from defaults copied over.

### Six field types (FormFieldItem)

| `type` | Control | Sent-back type | Field-specific props |
|---|---|---|---|
| `text` | Single-line input | `string` | `placeholder` |
| `textarea` | Multi-line input | `string` | `placeholder` |
| `number` | Number input | `number` | `unit` (unit suffix) |
| `boolean` | Switch | `boolean` | - |
| `select` | Dropdown select | `string` (machine enum value) | `options: [{ value, label }]` |
| `date` | Date picker | `string` (ISO) | - |

Props shared by all field types: `key` (the key in the sent-back values), `label`, `description` (also feeds the summary vocabulary), `required` (required star + the top-level `required` constraint), `default` (pre-filled default value), `secret` (sensitive field), `placeholder`.

`resultSchema` is **derived from `fields`** (`deriveFormResultSchema`); the model is not allowed to declare it itself — fields are the input, the validation rule is a derived result, preventing the model from loosening server-side validation through a custom Schema.

### The fieldErrors refill loop (§4.2)

When server-side boundary validation (TypeBox `Value.Check`) fails, the server returns **422 + structured `fieldErrors`** (the model is not resumed, nothing is committed); the errors flow back into the `fieldErrors` prop through the `form-errors` reactive channel, the offending fields show errors in place, and **already-filled values are preserved**. The user fixes the values and resubmits: fields the user has changed have their old errors auto-invalidated and hidden (`editedSinceSubmit`), and only when validation passes is the suspended coroutine resumed. Failing local pre-validation (required / type coercion) sends no request and goes through the same error channel directly.

### The secret channel (§5 sensitive-value channel)

A `secret: true` field renders as a password input with a Sensitive badge and a show/hide toggle; on submit the value is **stripped at the server route boundary and stored in the secret store**, so the model context / tool trajectory ledger / session persistence only ever see the `{ ref, masked }` placeholder — the model only knows that the user supplied a credential (referenced by ref) and can never obtain the plaintext. Masking is likewise built into the summary and the JSON appendix.

### Protocol notes

- The `ui_form` server declaration is `interaction: { level: "L2", timeoutMeaning: "cancel" }`: no approval suspension (`requiresApproval=false`); any permission mode waits for the form to be filled directly; **timeout = the user gave up** (cancel semantics, never mapped to submit — half-finished values must not be treated as user intent).
- `kind: "patch"` (L3 incremental edits): applies only to collaborative components that declared L3 and whose suspension is still alive (e.g. `ui_agent_plan collaborative`) — incremental values are written to the server-side PatchStash and answered with `200 {accepted:true}` (no coroutine resume); if the suspension has already ended it returns 422 `PATCH_UNSUPPORTED`, honestly reporting that the incremental values did not take effect.
- To build your own interactive components (L1/L2/L3 declarations, the `onSubmitAction` envelope channel), see the guide [Custom interactive components](/en/guide/custom-interactive-components).

---

## 16. VaContextView — Context inspection surface

Context inspection surface: a water-level band + four inventory groups (system prompt / tool definitions / history turns / other) + a master-detail view, answering "what exactly is in the window". Rows come in two accounting classes — `counted: true` rows are blocks that genuinely occupy the window (colored + real tokens), while `counted: false` rows are pointer information (undispatched deferred tools, archived turns), rendered gray inline with tokens shown as `—`; prompt blocks with `enabled: false` get a strikethrough; group headers can collapse; the selected row shows the `detail.text` full body backfilled by the parent on the right.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Two accounting views of one snapshot: the meter band above is an estimate, the four inventory groups below tell you who occupies the window; click any row for its full body on the right</div>
  <div style="height: 560px">
    <VaContextView
      :meter="ctxvMeter"
      :inventory="ctxvInventory"
      :selection="ctxvSelection"
      running
      :sampling-step="3"
      @select="handleCtxvSelect"
      @compact="handleCtxvCompact"
      @copy-system-prompt="handleCtxvCopySystemPrompt"
      @copy-item="handleCtxvCopyItem"
      @export="handleCtxvExport"
      @locate-turn="handleCtxvLocateTurn"
    />
  </div>
  <p style="margin-top:12px;font-size:13px;color:var(--vp-c-text-2)">{{ ctxvNotice }}</p>
</div>

### Code example

```vue
<script setup lang="ts">
import { ref } from "vue";
import { VaContextView } from "@vuagent/ui";
import type { ContextDetail, ContextGroup, ContextPart } from "@vuagent/ui";

// The meter band breakdown and the inventory share one source: the server-reported usage.parts
const parts: ContextPart[] = [
  { id: "sys", label: "System prompt", tokens: 3620, kind: "system" },
  { id: "hist", label: "Conversation history", tokens: 16000, kind: "history" },
  { id: "tools", label: "Tool definitions", tokens: 1410, kind: "tools" },
];

const groups: ContextGroup[] = [
  {
    id: "system",
    label: "System prompt",
    tokens: 3620,
    items: [
      { id: "system:identity", label: "Identity and mission", kind: "system", tokens: 1240, flags: ["builtin"] },
      // A turned-off block never enters context: counted:false + tokens:0 → renders "—" inline
      { id: "system:user-rules", label: "User-defined rules", kind: "system", tokens: 0, flags: ["user", "disabled"], counted: false, enabled: false },
    ],
  },
  // the tools / history / extras groups are isomorphic
];

const selectedId = ref<string | null>(null);
const detail = ref<ContextDetail | null>(null);

// The component makes no requests: on selection the host fetches the body by id and backfills it via detail
async function onSelect(id: string | null) {
  selectedId.value = id;
  detail.value = id ? await fetchDetail(id) : null;
}

// fetchDetail / onCompact / onCopyItem / onCopySystemPrompt / onExport / onLocateTurn are host-implemented; omitted here
</script>

<template>
  <div style="height: 560px">
    <VaContextView
      :meter="meter"
      :inventory="inventory"
      :selection="selection"
      @select="onSelect"
      @compact="onCompact"
      @copy-item="onCopyItem"
      @copy-system-prompt="onCopySystemPrompt"
      @export="onExport"
      @locate-turn="onLocateTurn"
    />
  </div>
</template>
```

### Props

| Prop | Type | Default | Description |
|---|---|---|---|
| `meter` | `ContextMeter` | `-` | Meter group: `parts` / `capacity` / `used?` / `budget?` / `remaining?` / `usedSource?` |
| `inventory` | `ContextInventory` | `-` | Inventory group: `groups` (four groups) / `truncated?` / `systemDrift?` |
| `selection` | `ContextSelection` | `{}` | Selection group: `selectedId` / `detail` / `detailLoading` (the body is fetched on demand and backfilled by the parent) |
| `loading` | `boolean` | `false` | Loading placeholder |
| `error` | `string \| null` | `null` | Failure reason; **takes precedence over the empty state** (never renders 404/500 as no history) |
| `emptyReason` | `"no_history" \| "no_session"` | `-` | Cause of the empty state (no history snapshot / no session selected), worded separately |
| `running` | `boolean` | `false` | Running: the header meter pulses |
| `samplingStep` | `number \| null` | `null` | The step the sample was taken at; when a running snapshot lags behind in-flight work, honestly labeled sampled at step N |
| `compacting` | `boolean` | `false` | Compacting: forwarded to the meter band's history-cell shrink animation |

`meter.usedSource` is where the headline number comes from: `reported` (the server's latest reported round) / `estimate` (estimated from the snapshot).
In long sessions the two accounting views can differ by a few percentage points; the header labels which one is shown, so nobody suspects either side of lying.


---
