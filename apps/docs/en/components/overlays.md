<script setup lang="ts">
import { ref } from "vue";
import {
  VaButton,
  VaPopover,
  VaTooltip,
  VaSelect,
  VaSegmentedControl,
  VaCombobox,
  VaDropdown,
  VaDialog,
  VaConfirmHost,
  vaConfirm,
  VaToaster,
  vaToaster,
  VaCommandMenu,
  VaFilterMenu,
  VaOtpInput,
  VaDropzone,
  VaProgressTracker,
  VaUsageMeter,
  VaNumberTicker,
  VaSkeleton,
  VaShimmerText,
  VaProfileMenu,
  VaScrollFollow,
} from "@vuagent/ui";

/* ---------- 20. VaScrollFollow ---------- */
const scrollPinned = ref(true);
const scrollLines = ref(
  Array.from({ length: 10 }, (_, i) => `Line ${i + 1}: pnpm test --filter @vuagent/ui`),
);

/* ---------- 4. VaSelect ---------- */
const selectValue = ref("vue");
const selectOptions = [
  { label: "Vue 3 (current)", value: "vue" },
  { label: "React 19", value: "react" },
  { label: "Svelte 5", value: "svelte" },
];

/* ---------- 5. VaSegmentedControl ---------- */
const segValue = ref("week");
const segOptions = [
  { value: "day", label: "Today" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "custom", label: "Custom", disabled: true },
];

/* ---------- 6. VaCombobox ---------- */
const comboValue = ref("gpt-4o");
const comboMsg = ref("Current model: GPT-4o");
const comboOptions = [
  { value: "gpt-4o", label: "GPT-4o", hint: "Best overall" },
  { value: "claude-sonnet", label: "Claude 3.5 Sonnet", hint: "Strong at codegen" },
  { value: "deepseek-v3", label: "DeepSeek-V3", hint: "Best value" },
  { value: "qwen-max", label: "Qwen-Max", disabled: true },
];
function onComboSelect(option: { label: string }) {
  comboMsg.value = `Switched model: ${option.label}`;
}
function onComboCreate(value: string) {
  comboMsg.value = `Created custom model: ${value}`;
}

/* ---------- 7. VaDropdown ---------- */
const dropdownMsg = ref("Menu action results echo here");
const docMenuItems = [
  { id: "rename", label: "Rename", icon: "✏️", shortcut: "F2" },
  { id: "duplicate", label: "Duplicate", icon: "📄" },
  { id: "d-1", divider: true },
  {
    id: "share",
    label: "Share",
    group: "Collaboration",
    children: [
      { id: "share-link", label: "Copy read-only link", shortcut: "⌘L" },
      { id: "share-invite", label: "Invite collaborators via email" },
    ],
  },
  { id: "readonly", label: "Read-only mode", group: "Collaboration", checked: true },
  { id: "d-2", divider: true },
  { id: "history", label: "Version history", shortcut: "⌘H", disabled: true },
  { id: "delete", label: "Delete document", danger: true },
];
const themeMenuItems = ref([
  { id: "light", label: "Light", checked: true },
  { id: "dark", label: "Dark" },
  { id: "system", label: "System" },
]);
function onDocMenuSelect(item: { label?: string }) {
  dropdownMsg.value = `Executed: ${item.label ?? ""}`;
}
function onThemeSelect(item: { id: string }) {
  themeMenuItems.value = themeMenuItems.value.map((i) => ({
    ...i,
    checked: i.id === item.id,
  }));
}

/* ---------- 8. VaDialog ---------- */
const dialogOpen = ref(false);
const dialogMsg = ref("Dialog not opened yet");

/* ---------- 9. VaConfirmHost ---------- */
const confirmMsg = ref("Click a button above to fire an imperative confirm");
async function confirmPublish() {
  const ok = await vaConfirm({
    title: "Publish the article \"Component Design Guidelines v2\"?",
    description: "All subscribers will receive a push notification after publishing; the article content can still be edited.",
    confirmText: "Publish",
    icon: true,
  });
  confirmMsg.value = ok ? "✅ Article published" : "Publishing canceled";
}
async function confirmDelete() {
  const ok = await vaConfirm({
    title: "Delete project vuagent-playground?",
    description: "Its 12 documents, deployment records, and member grants will be deleted along with it. This cannot be undone.",
    confirmText: "Delete",
    tone: "danger",
    icon: true,
  });
  confirmMsg.value = ok ? "🗑️ Project deleted" : "Deletion canceled";
}
async function confirmTransfer() {
  const ok = await vaConfirm({
    title: "Transfer space ownership to @moli?",
    description: "You will be demoted to admin after the transfer. Type the space name team-infra to confirm.",
    confirmText: "Transfer",
    tone: "warning",
    icon: true,
    requireText: "team-infra",
    checkboxLabel: "Also email all 8 members",
  });
  const checked = vaConfirm.details?.checked ?? false;
  confirmMsg.value = ok
    ? `Ownership transferred${checked ? ", all members notified by email" : " (members not notified)"}`
    : "Transfer canceled";
}

/* ---------- 10. VaToaster ---------- */
function pushToast(
  kind: "info" | "success" | "warning" | "danger",
  title: string,
  description: string
) {
  vaToaster.add({ title, description, kind, duration: 4200 });
}

/* ---------- 11. VaCommandMenu ---------- */
const commandOpen = ref(false);
const commandMsg = ref("Click the button or press ⌘K to open the command palette");
const commandItems = [
  { id: "new-doc", label: "New document", group: "Actions", hint: "⌘N", keywords: "create new document file" },
  { id: "new-project", label: "New project", group: "Actions", keywords: "project new create" },
  { id: "search-docs", label: "Search documents", group: "Navigation", hint: "⌘F", keywords: "search find docs" },
  { id: "open-settings", label: "Open preferences", group: "Navigation", keywords: "settings preferences" },
  { id: "switch-theme", label: "Toggle light/dark theme", group: "Preferences", keywords: "theme dark light" },
  { id: "delete-project", label: "Delete current project", group: "Danger zone", danger: true, keywords: "delete remove" },
];
function onCommandSelect(item: { label: string }) {
  commandMsg.value = `Executed command: ${item.label}`;
  commandOpen.value = false;
}

/* ---------- 12. VaFilterMenu ---------- */
const filterGroups = [
  {
    id: "status",
    label: "Run status",
    type: "checkbox",
    options: [
      { value: "running", label: "Running" },
      { value: "done", label: "Done" },
      { value: "failed", label: "Failed" },
    ],
  },
  {
    id: "model",
    label: "Model",
    type: "radio",
    options: [
      { value: "gpt-4o", label: "GPT-4o" },
      { value: "claude", label: "Claude 3.5" },
      { value: "deepseek", label: "DeepSeek-V3" },
    ],
  },
];
function formatFilter(value: Record<string, string[] | string>): string {
  const parts: string[] = [];
  for (const [groupId, val] of Object.entries(value)) {
    const group = filterGroups.find((g) => g.id === groupId);
    if (!group) continue;
    const text = Array.isArray(val)
      ? val.map((v) => group.options.find((o) => o.value === v)?.label ?? v).join(", ")
      : (group.options.find((o) => o.value === val)?.label ?? String(val));
    if (text) parts.push(`${group.label}: ${text}`);
  }
  return parts.length ? parts.join("; ") : "No filters selected";
}
const filterValue = ref<Record<string, string[] | string>>({ status: ["running"] });
const filterMsg = ref(formatFilter(filterValue.value));
function onFilterChange(value: Record<string, string[] | string>) {
  filterMsg.value = formatFilter(value);
}
function onFilterClear() {
  filterMsg.value = "All filters cleared";
}

/* ---------- 13. VaOtpInput ---------- */
const otpValue = ref("");
const otpMsg = ref("Enter the 6-digit code; pasting the whole string auto-distributes it");
function onOtpComplete(v: string) {
  otpMsg.value = `✅ Code ${v} verified`;
}

/* ---------- 14. VaDropzone ---------- */
type DzFile = {
  id: string;
  name: string;
  size: number;
  progress?: number;
  status?: "uploading" | "done" | "error";
  error?: string;
};
const dzFiles = ref<DzFile[]>([
  { id: "dz-1", name: "training-set-2024Q4.csv", size: 812340, progress: 100, status: "done" },
  { id: "dz-2", name: "eval-report-v3.md", size: 20480, progress: 100, status: "done" },
]);
const dzMsg = ref("Drop files or click to upload (max 2MB per file)");
function handleDzAdd(files: File[]) {
  for (const file of files) {
    const id = `dz-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    dzFiles.value.push({ id, name: file.name, size: file.size, progress: 0, status: "uploading" });
    setTimeout(() => updateDzProgress(id, 55), 500);
    setTimeout(() => updateDzProgress(id, 100), 1200);
  }
  dzMsg.value = `Received ${files.length} file(s), simulating upload…`;
}
function updateDzProgress(id: string, progress: number) {
  const target = dzFiles.value.find((f) => f.id === id);
  if (!target) return;
  target.progress = progress;
  target.status = progress >= 100 ? "done" : "uploading";
  if (progress >= 100) dzMsg.value = `"${target.name}" uploaded`;
}
function handleDzRemove(id: string) {
  dzFiles.value = dzFiles.value.filter((f) => f.id !== id);
  dzMsg.value = "File removed from the list";
}
function handleDzReject(files: File[]) {
  dzMsg.value = `⛔ ${files.map((f) => f.name).join(", ")} exceeded the 2MB limit and was rejected`;
}

/* ---------- 15. VaProgressTracker ---------- */
const trackerCurrent = ref(1);
const trackerSteps = [
  { label: "Pull code" },
  { label: "Install dependencies" },
  { label: "Run tests" },
  { label: "Build & release" },
];
function onTrackerSelect(index: number) {
  trackerCurrent.value = index;
}

/* ---------- 16. VaUsageMeter ---------- */
const usageSegments = [
  { label: "Fast tokens", used: 268000 },
  { label: "Slow tokens", used: 352000 },
];
const usageWarnSegments = [
  { label: "Fast tokens", used: 512000 },
  { label: "Slow tokens", used: 358000 },
];
const usageMsg = ref("Top: 62% used; bottom: 87% used — above the 80% warning threshold");
function onUsageManage() {
  usageMsg.value = "\"Manage quota\" clicked — this could navigate to the billing page";
}

/* ---------- 17. VaNumberTicker ---------- */
const tickerValue = ref(128640);
const revenueValue = ref(86420);
function bumpTicker() {
  tickerValue.value += 1357;
}

/* ---------- 18. VaSkeleton + VaShimmerText ---------- */
/* Display only, no local state */

/* ---------- 19. VaProfileMenu ---------- */
const profileMsg = ref("Click the avatar to open the account menu");
const profileItems = [
  { id: "settings", label: "Profile settings" },
  { id: "notifications", label: "Notifications" },
  { id: "api-keys", label: "API keys" },
  { id: "logout", label: "Sign out", danger: true },
];
function onProfileSelect(item: { label: string }) {
  profileMsg.value = `Selected: ${item.label}`;
}
</script>

# Base & overlay components

> Ready-to-use, accessibility-friendly interaction primitives with silky motion. Both light and dark themes are supported, following the `--va-*` design token system.

---

## 1. VaButton — Button primitive

Supports `primary`, `secondary`, `outline`, `ghost`, `danger` and other variants across three size tiers.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Button variants (clickable)</div>
  <div class="demo-row">
    <VaButton variant="primary">Primary action</VaButton>
    <VaButton variant="secondary">Secondary action</VaButton>
    <VaButton variant="outline">Outline button</VaButton>
    <VaButton variant="ghost">Ghost button</VaButton>
    <VaButton variant="danger">Danger action</VaButton>
    <VaButton variant="primary" disabled>Disabled state</VaButton>
  </div>

  <div class="demo-title" style="margin-top: 20px;">Size tiers</div>
  <div class="demo-row">
    <VaButton variant="primary" size="sm">Small (sm)</VaButton>
    <VaButton variant="primary" size="md">Medium (md, default)</VaButton>
    <VaButton variant="primary" size="lg">Large (lg)</VaButton>
  </div>
</div>

### Code example

```vue
<template>
  <VaButton variant="primary">Primary action</VaButton>
  <VaButton variant="secondary">Secondary action</VaButton>
  <VaButton variant="danger">Danger action</VaButton>
</template>
```

---

## 2. VaPopover — Popover primitive

Built on the `useFloating` positioning engine, with auto-flip when space runs out, viewport edge protection, and auto-close on outside click.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Popover preview (click the button to open)</div>
  <VaPopover placement="bottom-start">
    <template #trigger="{ open }">
      <VaButton variant="secondary">{{ open ? "Collapse panel" : "Open popover" }}</VaButton>
    </template>
    <div style="padding: 16px; width: 240px; background: var(--va-color-surface, #fff); border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,0.12);">
      <h4 style="margin: 0 0 8px 0; font-size: 14px;">Popover title</h4>
      <p style="margin: 0; font-size: 13px; color: var(--vp-c-text-2);">This can host any custom Vue component, such as a filter panel or a quick menu.</p>
    </div>
  </VaPopover>
</div>

---

## 3. VaTooltip — Tooltip

A lightweight, accessible floating hint that fades in smoothly on hover or keyboard focus.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Tooltip preview (hover to see it)</div>
  <div class="demo-row">
    <VaTooltip content="Stage the code changes" placement="top">
      <VaButton variant="outline">Hover me (Top)</VaButton>
    </VaTooltip>
    <VaTooltip content="Currently using the GPT-4o-mini model" placement="bottom">
      <VaButton variant="outline">Hover me (Bottom)</VaButton>
    </VaTooltip>
  </div>
</div>

---

## 4. VaSelect — Select

Full keyboard-accessible navigation (↑↓ to move, Enter to confirm, Esc to close), with search and clear support.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Select preview</div>
  <div style="width: 260px;">
    <VaSelect
      v-model="selectValue"
      :options="selectOptions"
      label="Tech stack"
      searchable
    />
  </div>
</div>

---

## 5. VaSegmentedControl — Segmented control

Single-choice segments: the slider indicator glides smoothly to the selected segment, with ←→ keyboard switching and disabled items.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Stats range switching (watch the slider glide)</div>
  <VaSegmentedControl v-model="segValue" :options="segOptions" ariaLabel="Stats time range" />
  <div class="demo-title" style="margin-top: 20px;">Full-width equal segments + small size (linked with the one above)</div>
  <VaSegmentedControl v-model="segValue" :options="segOptions" size="sm" fullWidth ariaLabel="Stats time range (small)" />
  <p style="margin: 12px 0 0; font-size: 13px; color: var(--vp-c-text-2);">Current filter: {{ segOptions.find((o) => o.value === segValue)?.label ?? segValue }}</p>
</div>

---

## 6. VaCombobox — Searchable combobox

Type to filter, ↑↓ cycles the highlight, Enter selects; with `creatable` on, typed input can be created as a new value.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Model picker (type to filter; type a new name and press Enter to create it)</div>
  <div style="width: 320px;">
    <VaCombobox
      v-model="comboValue"
      :options="comboOptions"
      creatable
      label="Select a model"
      placeholder="Search models or type a new name…"
      emptyLabel="No matching model — press Enter to create it"
      @select="onComboSelect"
      @create="onComboCreate"
    />
  </div>
  <p style="margin: 12px 0 0; font-size: 13px; color: var(--vp-c-text-2);">{{ comboMsg }}</p>
</div>

---

## 7. VaDropdown — Dropdown menu

Action dropdown menu: group labels, dividers, shortcut hints, danger items in red and one level of submenu, full keyboard navigation, and `keepOpenOnSelect` for continuous toggling scenarios.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Document action menu (groups / dividers / submenu / danger item)</div>
  <div class="demo-row">
    <VaDropdown :items="docMenuItems" triggerLabel="Document actions" @select="onDocMenuSelect" />
    <VaDropdown :items="themeMenuItems" keepOpenOnSelect placement="bottom-start" ariaLabel="Theme switch" @select="onThemeSelect" />
  </div>
  <p style="margin: 12px 0 0; font-size: 13px; color: var(--vp-c-text-2);">{{ dropdownMsg }} (the menu on the right stays open after selection so you can toggle the checkmark)</p>
</div>

---

## 8. VaDialog — Modal dialog

Modal dialog primitive: focus trap, Esc / overlay close, stacked-dialog management. Controlled usage: trigger button + a local `open` state.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Preferences dialog (Tab cycles focus inside; Esc / overlay closes it)</div>
  <div class="demo-row">
    <VaButton variant="primary" @click="dialogOpen = true">Open preferences</VaButton>
    <span style="font-size: 13px; color: var(--vp-c-text-2);">{{ dialogMsg }}</span>
  </div>
  <VaDialog v-model:open="dialogOpen" title="Preferences" description="Adjust editor and notification behavior; takes effect immediately after saving." size="sm">
    <div style="display: flex; flex-direction: column; gap: 12px; font-size: 14px;">
      <label style="display: flex; align-items: center; gap: 8px;"><input type="checkbox" checked /> Auto-save drafts</label>
      <label style="display: flex; align-items: center; gap: 8px;"><input type="checkbox" /> Email me when the build finishes</label>
      <label style="display: flex; align-items: center; gap: 8px;"><input type="checkbox" checked /> Collapse completed plan steps</label>
    </div>
    <template #footer="{ close }">
      <div style="display: flex; justify-content: flex-end; gap: 8px;">
        <VaButton variant="ghost" @click="close()">Cancel</VaButton>
        <VaButton variant="primary" @click="dialogMsg = 'Preferences saved'; close()">Save settings</VaButton>
      </div>
    </template>
  </VaDialog>
</div>

---

## 9. VaConfirmHost — Confirm dialog host

Mount `VaConfirmHost` once on the page, then `await vaConfirm(options)` anywhere to pop a confirm dialog (the Promise resolves to a boolean); the `danger` tone focuses the cancel button initially, and `requireText` demands verbatim typed input before confirming.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Three confirm tones (normal / danger / typed confirmation)</div>
  <div class="demo-row">
    <VaButton variant="secondary" @click="confirmPublish">Publish article</VaButton>
    <VaButton variant="danger" @click="confirmDelete">Delete project (danger confirm)</VaButton>
    <VaButton variant="outline" @click="confirmTransfer">Transfer ownership (typed confirm)</VaButton>
  </div>
  <p style="margin: 12px 0 0; font-size: 13px; color: var(--vp-c-text-2);">{{ confirmMsg }}</p>
  <VaConfirmHost />
</div>

---

## 10. VaToaster — Toast notification stack

Render the host once, then call `vaToaster.add({...})` anywhere to post a notification: auto-dismiss, manual close, stacked in the bottom-right corner.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Four toast tones (click a button to pop one in the bottom-right)</div>
  <div class="demo-row">
    <VaButton variant="secondary" @click="pushToast('success', 'Deploy succeeded', 'vuagent-docs has been published to production')">Success toast</VaButton>
    <VaButton variant="secondary" @click="pushToast('info', 'New comment', 'Zhang San commented on &quot;Component Design Guidelines&quot;')">Info toast</VaButton>
    <VaButton variant="secondary" @click="pushToast('warning', 'Quota warning', '87% of this month\'s tokens consumed — watch your usage')">Warning toast</VaButton>
    <VaButton variant="danger" @click="pushToast('danger', 'Build failed', 'pnpm test has 2 failing cases')">Error toast</VaButton>
  </div>
  <VaToaster position="bottom-right" />
</div>

---

## 11. VaCommandMenu — Command palette

⌘K command palette: substring filtering, grouped rendering, ↑↓ cycling highlight, Enter to select; `v-model:open` gives controlled toggling, and it can also be opened from external state.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Workspace command palette (type to filter, select by keyboard or click)</div>
  <div class="demo-row">
    <VaCommandMenu
      v-model:open="commandOpen"
      :commands="commandItems"
      triggerLabel="Open command palette"
      hotkey="⌘K"
      placeholder="Search commands…"
      @select="onCommandSelect"
    />
    <VaButton variant="outline" @click="commandOpen = true">Open palette externally</VaButton>
  </div>
  <p style="margin: 12px 0 0; font-size: 13px; color: var(--vp-c-text-2);">{{ commandMsg }}</p>
</div>

---

## 12. VaFilterMenu — Filter menu

Checkbox multi-select groups + radio single-select groups; the trigger button carries an active-count badge, and the panel offers one-click clear-all.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Run history filter ("Running" is preselected; the badge count follows your checks)</div>
  <div class="demo-row">
    <VaFilterMenu
      v-model="filterValue"
      :groups="filterGroups"
      triggerLabel="Filter"
      @update:modelValue="onFilterChange"
      @clear="onFilterClear"
    />
  </div>
  <p style="margin: 12px 0 0; font-size: 13px; color: var(--vp-c-text-2);">{{ filterMsg }}</p>
</div>

---

## 13. VaOtpInput — OTP input

Segmented input: auto-advance and select, backspace to go back, arrow-key movement, whole-string paste auto-distribution; emits `complete` when filled.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Two-factor login (try pasting 6 digits directly)</div>
  <VaOtpInput v-model="otpValue" :length="6" label="Enter the 6-digit code" @complete="onOtpComplete" />
  <p style="margin: 12px 0 0; font-size: 13px; color: var(--vp-c-text-2);">{{ otpMsg }}</p>
</div>

---

## 14. VaDropzone — Drag-and-drop upload

The controlled file list is host-driven: drop highlight, click/keyboard selection, size-limit rejection, and list items with progress bars and remove buttons. In this demo the host simulates upload progress.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Dataset upload (drop or click to choose; files over 2MB are rejected)</div>
  <VaDropzone
    :files="dzFiles"
    accept=".csv,.json,.md"
    multiple
    :maxSizeMb="2"
    label="Drop files here, or click to choose (.csv / .json / .md supported)"
    @add="handleDzAdd"
    @remove="handleDzRemove"
    @reject="handleDzReject"
  />
  <p style="margin: 12px 0 0; font-size: 13px; color: var(--vp-c-text-2);">{{ dzMsg }}</p>
</div>

---

## 15. VaProgressTracker — Progress tracker

Four node states — done / current / pending / error — plus filled connectors between completed segments; clicking a node jumps to it (the `select` event carries the index).

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Release pipeline (click any node to jump to that stage)</div>
  <VaProgressTracker :steps="trackerSteps" :current="trackerCurrent" @select="onTrackerSelect" />
  <p style="margin: 12px 0 0; font-size: 13px; color: var(--vp-c-text-2);">
    Current stage: {{ trackerSteps[trackerCurrent]?.label }} (step {{ trackerCurrent + 1 }} / {{ trackerSteps.length }})
  </p>
</div>

---

## 16. VaUsageMeter — Usage meter

Multi-segment stacked usage bar + legend + limit; when the share exceeds `warnAt` (default 80%) it enters the warning state and shows a "Manage quota" entry.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">This month's API usage (top: 62%, normal; bottom: 87%, warning)</div>
  <VaUsageMeter :segments="usageSegments" :limit="1000000" unit="tokens" period="This month · resets Aug 1" />
  <div style="margin-top: 20px;">
    <VaUsageMeter :segments="usageWarnSegments" :limit="1000000" unit="tokens" period="This month · resets Aug 1" @manage="onUsageManage" />
  </div>
  <p style="margin: 12px 0 0; font-size: 13px; color: var(--vp-c-text-2);">{{ usageMsg }}</p>
</div>

---

## 17. VaNumberTicker — Number ticker

Odometer-style number rolling: counts up from zero when entering the viewport, and each digit rolls independently when the value changes; `format` passes through `Intl.NumberFormatOptions`.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Operations dashboard (click the button to watch each digit roll independently)</div>
  <div class="demo-row" style="align-items: flex-end;">
    <div>
      <div style="font-size: 12px; color: var(--vp-c-text-2); margin-bottom: 4px;">Requests today</div>
      <VaNumberTicker :value="tickerValue" :format="{ useGrouping: true }" style="font-size: 32px; font-weight: 700; line-height: 1.2;" />
    </div>
    <div>
      <div style="font-size: 12px; color: var(--vp-c-text-2); margin-bottom: 4px;">Revenue this month (CNY)</div>
      <VaNumberTicker :value="revenueValue" :format="{ style: 'currency', currency: 'CNY' }" style="font-size: 32px; font-weight: 700; line-height: 1.2;" />
    </div>
    <VaButton variant="secondary" @click="bumpTicker">Simulate 1,357 new requests</VaButton>
  </div>
</div>

---

## 18. VaSkeleton + VaShimmerText — Skeleton & shimmer text

Both share the same soft sweeping shine: `VaSkeleton` protects the content layout with block placeholders (`circle` draws an avatar), while `VaShimmerText` gives waiting copy its own shimmer.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Loading placeholders while an answer is being generated</div>
  <div style="display: flex; gap: 16px; align-items: flex-start;">
    <VaSkeleton :height="44" circle />
    <div style="flex: 1; display: flex; flex-direction: column; gap: 10px;">
      <VaSkeleton width="35%" :height="14" />
      <VaSkeleton width="92%" />
      <VaSkeleton width="78%" />
      <VaSkeleton width="60%" />
    </div>
  </div>
  <div style="margin-top: 20px; font-size: 14px;">
    <VaShimmerText :duration="2.4">Generating an answer from 12 documents…</VaShimmerText>
  </div>
</div>

---

## 19. VaProfileMenu — Profile menu

Initial-letter color-block avatar + unread badge; expands into a user info header and menu list, danger items in red, Esc / outside click to close.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Account menu (3 unread in the top-right; try the red Sign out)</div>
  <div class="demo-row">
    <VaProfileMenu
      name="Zhang Bei"
      email="zhangbei@vuagent.dev"
      :badge="3"
      :items="profileItems"
      @select="onProfileSelect"
    />
    <span style="font-size: 13px; color: var(--vp-c-text-2);">{{ profileMsg }}</span>
  </div>
</div>

---

## 20. VaScrollFollow — Scroll-follow container

A scroll container with stick-to-bottom following / pause on scroll-up / converge back to bottom: `VaMessageStream` (message stream) and `VaTerminalLog` (terminal log) share this exact implementation. **It only handles scrolling** — product controls like a "back to bottom" button are rendered by the host via the slot scope.

Three behavioral contracts:

- **User intent wins**: `wheel` / `touchmove` / `keydown` are the authoritative signals for "scrolled up". During streaming, `content-visibility` row materialization and the browser's scroll anchoring can rewrite `scrollTop`; looking at geometry alone would misjudge the position you're reading as "still at the bottom" and drag you back frame by frame;
- **Converging back to bottom is only enabled by `force`**: "must reach the bottom" requests like sending a message / switching sessions / history backfill correct frame by frame until the content height stabilizes (DOM patches, row materialization, fonts and images can all land after the call); ordinary streaming follow is still one frame per call;
- **Visually neutral**: only `overflow` and `min-height: 0` are set — padding and spacing are owned by the consumer; `class` / `role` / `tabindex` / `aria-*` all pass through to the scroll container itself.

| Prop / event / slot | Type | Default | Description |
|---|---|---|---|
| `threshold` | `number` | `64` | Distance from bottom in px that counts as pinned (pass `32` for dense content like terminals) |
| `maxHeight` | `number` | `-` | Max height of the content area; constrained by outer flex when unset |
| `autoFollow` | `boolean` | `true` | Follow when content height grows; `false` = plain container (e.g. a terminal with autoScroll off) |
| `behavior` | `"auto" \| "smooth"` | `"auto"` | Scroll-back-to-bottom behavior; `smooth` is one-shot and does not join the frame-by-frame convergence |
| `@update:pinned` | `(pinned: boolean)` | `-` | Pinned-state changes (drives "back to bottom" button visibility) |
| `#default` scope | `{ isPinned, scrollToBottom }` | `-` | Scroll capabilities without a template ref |
| expose | `scrollToBottom / isPinned / el` | `-` | Programmatic scroll-to-bottom, pinned state, and the scroll container element (e.g. for turn-rail positioning) |

> When you need a custom DOM structure (virtual lists, etc.), use the headless engine `useStickToBottom` — this component is its DOM adapter, sharing the same state machine.

### Interactive preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Stick-to-bottom: "Append a line" auto-scrolls to the bottom; scrolling up manually stops the pull-back (the status on the right follows isPinned)</div>
  <div style="display: flex; gap: 12px; align-items: flex-start;">
    <VaScrollFollow
      :max-height="200"
      :threshold="32"
      style="flex: 1; border: 1px solid var(--vp-c-divider); border-radius: 8px; padding: 10px;"
      @update:pinned="scrollPinned = $event"
    >
      <p
        v-for="line in scrollLines"
        :key="line"
        style="margin: 0 0 6px; font: 12px/1.6 var(--va-font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace); color: var(--vp-c-text-2);"
      >{{ line }}</p>
    </VaScrollFollow>
    <div style="display: flex; flex-direction: column; gap: 8px; min-width: 120px;">
      <VaButton size="sm" @click="scrollLines.push(`Line ${scrollLines.length + 1}: appended content`)">Append a line</VaButton>
      <span style="font-size: 12px; color: var(--vp-c-text-3);">{{ scrollPinned ? "Pinned (auto-following)" : "Scrolled up (following paused)" }}</span>
    </div>
  </div>
</div>
