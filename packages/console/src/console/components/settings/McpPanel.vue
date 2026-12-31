<script setup lang="ts">
/**
 * 「MCP 服务管理」设置面板：
 * - 单一根滚动区（.va-settings__panel > .va-settings__section），与设置弹窗内其他面板滚动/边距一致
 * - 支持查看实时连接状态/错误信息/暴露工具清单、添加/编辑/导入 JSON/删除/启停/重连 MCP Server
 */
import { computed, reactive, ref } from "vue";
import { useConsoleCopy } from "../../locale";
import { ChevronDown, ChevronRight, FileCode2, Pencil, Plug, Plus, RefreshCw, ShieldAlert, Trash2 } from "@lucide/vue";
import { VaSelect } from "@vuagent/ui";
import { toolRiskMetaOf } from "./types";
import type { McpServerItem, McpServerPayload, ToolItem } from "../../api/client";

const props = defineProps<{
  supported: boolean;
  configPath: string;
  servers: McpServerItem[];
  loading: boolean;
  saving: boolean;
  loadError: string;
  busyMap: Record<string, boolean>;
  /** 全部工具清单（用于把 server 暴露的工具名映射为风险/审批/启停状态） */
  tools?: ToolItem[];
}>();

const emit = defineEmits<{
  (e: "refresh"): void;
  (e: "add", payload: McpServerPayload & { name: string }, done: (ok: boolean) => void): void;
  (e: "edit", name: string, patch: Partial<McpServerPayload>, done: (ok: boolean) => void): void;
  (e: "import", items: Array<McpServerPayload & { name: string }>, done: (count: number) => void): void;
  (e: "toggle", server: McpServerItem): void;
  (e: "reconnect", server: McpServerItem): void;
  (e: "remove", server: McpServerItem): void;
  /** 工具级启停（与 设置→工具 同一写路径，由宿主 onToggleTool 承接） */
  (e: "toggle-tool", tool: ToolItem): void;
}>();

const { t } = useConsoleCopy();

type PanelMode = "idle" | "create" | "edit" | "import";
const mode = ref<PanelMode>("idle");
const editingName = ref("");
const formError = ref("");
const importText = ref("");
const importError = ref("");
const expandedTools = reactive<Record<string, boolean>>({});

const form = reactive<{
  name: string;
  type: "stdio" | "http";
  command: string;
  url: string;
  headersText: string;
  argsText: string;
  envRows: Array<{ key: string; value: string }>;
  trust: "confirm" | "trusted";
  timeoutMs: string;
  enabled: boolean;
  defer: boolean;
}>({
  name: "",
  type: "stdio",
  command: "",
  url: "",
  headersText: "",
  argsText: "",
  envRows: [],
  trust: "confirm",
  timeoutMs: "",
  enabled: true,
  defer: true,
});

const TRUST_OPTIONS = computed(() => [
  { value: "confirm", label: t("console.mcpPanel.trustConfirm") },
  { value: "trusted", label: t("console.mcpPanel.trustTrusted") },
]);

const TYPE_OPTIONS = computed(() => [
  { value: "stdio", label: t("console.mcpPanel.typeStdio") },
  { value: "http", label: t("console.mcpPanel.typeHttp") },
]);

const connectedCount = computed(() => props.servers.filter((s) => s.state === "connected").length);
const totalToolsCount = computed(() =>
  props.servers.reduce((acc, s) => acc + (s.tools?.length ?? 0), 0)
);

/** 工具清单按 name 索引：server.tools 存的是命名空间工具名 */
const toolByName = computed(() => new Map((props.tools ?? []).map((tool) => [tool.name, tool])));

/** server 暴露的每个工具对应一行：清单未加载时退化为只读名称行（不丢信息） */
function serverToolRows(server: McpServerItem): Array<{ name: string; tool?: ToolItem }> {
  return (server.tools ?? []).map((name) => ({ name, tool: toolByName.value.get(name) }));
}

/** 列表可见 server：编辑态滤掉正在编辑的行——上方表单即其唯一呈现，
 *  列表再渲染一份会让人分不清「改的是哪份」（用户反馈交互问题）。
 *  其他 server 保持可见可操作（启停/重连/编辑/删除不与表单冲突）。 */
const visibleServers = computed(() =>
  mode.value === "edit" ? props.servers.filter((s) => s.name !== editingName.value) : props.servers
);

function resetForm() {
  form.name = "";
  form.type = "stdio";
  form.command = "";
  form.url = "";
  form.headersText = "";
  form.argsText = "";
  form.envRows = [];
  form.trust = "confirm";
  form.timeoutMs = "";
  form.enabled = true;
  form.defer = true;
  formError.value = "";
}

function openCreate() {
  resetForm();
  editingName.value = "";
  mode.value = "create";
}

function openEdit(server: McpServerItem) {
  editingName.value = server.name;
  form.type = server.type === "http" ? "http" : "stdio";
  form.name = server.name;
  form.command = server.command;
  form.url = server.url ?? "";
  form.headersText = Object.entries(server.headers ?? {})
    .map(([key, value]) => ({ key, value }))
    .map((r) => `${r.key}: ${r.value}`)
    .join("\n");
  form.argsText = server.args.join("\n");
  form.envRows = Object.entries(server.env ?? {}).map(([key, value]) => ({ key, value }));
  form.trust = server.trust;
  form.timeoutMs = server.timeoutMs !== undefined ? String(server.timeoutMs) : "";
  form.enabled = server.enabled;
  form.defer = server.defer;
  formError.value = "";
  mode.value = "edit";
}

function openImport() {
  importText.value = "";
  importError.value = "";
  mode.value = "import";
}

function closeEditor() {
  mode.value = "idle";
  editingName.value = "";
  formError.value = "";
  importError.value = "";
}

function addEnvRow() {
  form.envRows.push({ key: "", value: "" });
}

function removeEnvRow(index: number) {
  form.envRows.splice(index, 1);
}

/** 解析 args 文本：支持 JSON 数组或每行一个参数 */
function parseArgsInput(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.map((x) => String(x)).filter((x) => x.length > 0);
      }
    } catch {
      // 回退按行分割
    }
  }
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** 解析 headers 文本：每行「Key: Value」 */
function parseHeadersInput(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

function submitForm() {
  formError.value = "";
  const isHttp = form.type === "http";
  const command = isHttp ? "" : form.command.trim();
  if (isHttp && !/^https?:\/\/.+/.test(form.url.trim())) {
    formError.value = t("console.mcpPanel.errUrlRequired");
    return;
  }
  if (!isHttp && !command) {
    formError.value = t("console.mcpPanel.errCommandRequired");
    return;
  }

  let timeoutMs: number | undefined;
  if (form.timeoutMs.trim() !== "") {
    const n = Number(form.timeoutMs.trim());
    if (!Number.isFinite(n) || n < 1_000 || n > 600_000) {
      formError.value = t("console.mcpPanel.errTimeoutRange");
      return;
    }
    timeoutMs = Math.round(n);
  }

  const env: Record<string, string> = {};
  for (const row of form.envRows) {
    const k = row.key.trim();
    if (!k) continue;
    env[k] = row.value;
  }

  const args = parseArgsInput(form.argsText);
  const headers = isHttp ? parseHeadersInput(form.headersText) : {};

  if (mode.value === "create") {
    const name = form.name.trim();
    if (!/^[a-zA-Z0-9_-]{1,48}$/.test(name) || name.includes("__")) {
      formError.value = t("console.mcpPanel.errNameInvalid");
      return;
    }
    emit(
      "add",
      {
        name,
        // http 时 command 置空串（服务端 http 分支不校验 command）
        command: isHttp ? "" : command,
        ...(isHttp ? { type: "http" as const, url: form.url.trim(), ...(Object.keys(headers).length > 0 ? { headers } : {}) } : { args }),
        env,
        trust: form.trust,
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        enabled: form.enabled,
        defer: form.defer,
      },
      (ok: boolean) => {
        if (ok) closeEditor();
      }
    );
    return;
  }

  if (mode.value === "edit" && editingName.value) {
    emit(
      "edit",
      editingName.value,
      {
        command: isHttp ? "" : command,
        ...(isHttp ? { type: "http" as const, url: form.url.trim(), ...(Object.keys(headers).length > 0 ? { headers } : {}) } : { args }),
        env,
        trust: form.trust,
        timeoutMs: timeoutMs ?? null,
        enabled: form.enabled,
        defer: form.defer,
      },
      (ok: boolean) => {
        if (ok) closeEditor();
      }
    );
  }
}

function submitImport() {
  importError.value = "";
  const raw = importText.value.trim();
  if (!raw) {
    importError.value = t("console.mcpPanel.errImportEmpty");
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    importError.value = t("console.mcpPanel.errInvalidJson", { message: e instanceof Error ? e.message : String(e) });
    return;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    importError.value = t("console.mcpPanel.errImportNotObject");
    return;
  }
  const obj = parsed as Record<string, unknown>;
  const serversMap =
    obj.mcpServers && typeof obj.mcpServers === "object" && !Array.isArray(obj.mcpServers)
      ? (obj.mcpServers as Record<string, unknown>)
      : obj;
  const items: Array<McpServerPayload & { name: string }> = [];
  for (const [name, cfg] of Object.entries(serversMap)) {
    if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) continue;
    const rec = cfg as Record<string, unknown>;
    const isHttp = rec.type === "http";
    if (isHttp) {
      if (typeof rec.url !== "string" || !/^https?:\/\/.+/.test(rec.url.trim())) continue;
      const headers =
        rec.headers && typeof rec.headers === "object" && !Array.isArray(rec.headers)
          ? Object.fromEntries(Object.entries(rec.headers).map(([k, v]) => [k, String(v ?? "")]))
          : undefined;
      items.push({
        name: name.trim(),
        type: "http",
        command: "",
        url: rec.url.trim(),
        ...(headers ? { headers } : {}),
        trust: rec.trust === "trusted" ? "trusted" : "confirm",
        ...(typeof rec.timeoutMs === "number" ? { timeoutMs: rec.timeoutMs } : {}),
        enabled: rec.enabled !== false,
        defer: rec.defer !== false,
      });
      continue;
    }
    if (typeof rec.command !== "string" || !rec.command.trim()) continue;
    const args = Array.isArray(rec.args) ? rec.args.map(String).filter(Boolean) : [];
    const env =
      rec.env && typeof rec.env === "object" && !Array.isArray(rec.env)
        ? Object.fromEntries(Object.entries(rec.env).map(([k, v]) => [k, String(v ?? "")]))
        : undefined;
    items.push({
      name: name.trim(),
      command: rec.command.trim(),
      args,
      ...(env ? { env } : {}),
      trust: rec.trust === "trusted" ? "trusted" : "confirm",
      ...(typeof rec.timeoutMs === "number" ? { timeoutMs: rec.timeoutMs } : {}),
      enabled: rec.enabled !== false,
      defer: rec.defer !== false,
    });
  }
  if (items.length === 0) {
    importError.value = t("console.mcpPanel.errImportNoEntries");
    return;
  }
  emit("import", items, (count) => {
    if (count > 0) closeEditor();
  });
}

function stateBadgeOf(server: McpServerItem): { label: string; className: string } {
  if (server.state === "connected") {
    return {
      label: t("console.mcpPanel.badgeConnected", { count: server.tools.length }),
      className: "va-settings__mcp-badge--ok",
    };
  }
  if (server.state === "error") {
    return { label: t("console.mcpPanel.badgeError"), className: "va-settings__mcp-badge--err" };
  }
  if (server.state === "disabled") {
    return { label: t("console.mcpPanel.badgeDisabled"), className: "va-settings__mcp-badge--muted" };
  }
  return { label: t("console.mcpPanel.badgeNotStarted"), className: "va-settings__mcp-badge--muted" };
}

function toggleToolsExpand(name: string) {
  expandedTools[name] = !expandedTools[name];
}
</script>

<template>
  <div class="va-settings__panel va-settings__panel--mcp">
    <div class="va-settings__section">
      <div class="va-settings__mcp-header">
        <div>
          <div class="va-settings__section-title">
            <Plug :size="14" style="vertical-align: -2px; margin-right: 4px" />
            {{ t('console.mcpPanel.title') }}
          </div>
          <p class="va-console__modal-sub" style="margin-top: 2px">
            {{ t('console.mcpPanel.desc') }}
            <span v-if="configPath" class="va-settings__mcp-path" :title="configPath">
              {{ t('console.mcpPanel.configPath', { path: configPath }) }}
            </span>
          </p>
        </div>

        <div v-if="supported" class="va-settings__mcp-toolbar">
          <button
            type="button"
            class="va-settings__mcp-btn va-settings__mcp-btn--primary"
            :disabled="saving"
            @click="openCreate"
          >
            <Plus :size="13" />
            {{ t('console.mcpPanel.add') }}
          </button>
          <button
            type="button"
            class="va-settings__mcp-btn"
            :disabled="saving"
            @click="openImport"
          >
            <FileCode2 :size="13" />
            {{ t('console.mcpPanel.importJson') }}
          </button>
          <button
            type="button"
            class="va-settings__mcp-btn"
            :disabled="loading"
            :title="t('console.mcpPanel.refreshTitle')"
            @click="emit('refresh')"
          >
            <RefreshCw :size="13" :class="{ 'va-settings__mcp-spin': loading }" />
            {{ t('console.mcpPanel.refresh') }}
          </button>
        </div>
      </div>

      <!-- 库形态未配置 mcpConfigPath -->
      <p v-if="!supported" class="va-settings__tools-loading">
        {{ t('console.mcpPanel.unsupportedPrefix') }}<code>mcpConfigPath</code>{{ t('console.mcpPanel.unsupportedSuffix') }}
      </p>

      <template v-else>
        <!-- 添加 / 编辑表单 -->
        <div v-if="mode === 'create' || mode === 'edit'" class="va-settings__mcp-form">
          <div class="va-settings__mcp-form-head">
            <strong>{{ mode === "create" ? t('console.mcpPanel.formCreate') : t('console.mcpPanel.formEdit', { name: editingName }) }}</strong>
            <button type="button" class="va-settings__mcp-link-btn" @click="closeEditor">{{ t('console.mcpPanel.cancel') }}</button>
          </div>

          <div class="va-settings__mcp-grid">
            <label class="va-settings__mcp-field">
              <span class="va-settings__mcp-label">{{ t('console.mcpPanel.fieldName') }}</span>
              <input
                v-model="form.name"
                class="va-console__input"
                type="text"
                :placeholder="t('console.mcpPanel.fieldNamePlaceholder')"
                :disabled="mode === 'edit'"
              />
              <span class="va-settings__mcp-hint">{{ t('console.mcpPanel.fieldNameHint') }}</span>
            </label>

            <div class="va-settings__mcp-field">
              <span class="va-settings__mcp-label">{{ t('console.mcpPanel.fieldType') }}</span>
              <VaSelect
                size="sm"
                :model-value="form.type"
                :options="TYPE_OPTIONS"
                :label="t('console.mcpPanel.fieldType')"
                @update:model-value="(v: unknown) => { form.type = String(v) === 'http' ? 'http' : 'stdio'; }"
              />
            </div>
          </div>

          <!-- http：url + headers -->
          <template v-if="form.type === 'http'">
            <label class="va-settings__mcp-field">
              <span class="va-settings__mcp-label">{{ t('console.mcpPanel.fieldUrl') }}</span>
              <input
                v-model="form.url"
                class="va-console__input"
                type="text"
                placeholder="https://mcp.example.com/mcp"
              />
            </label>
            <label class="va-settings__mcp-field">
              <span class="va-settings__mcp-label">{{ t('console.mcpPanel.fieldHeaders') }}</span>
              <textarea
                v-model="form.headersText"
                class="va-console__input va-settings__mcp-textarea"
                rows="2"
                :placeholder="t('console.mcpPanel.fieldHeadersPlaceholder')"
              />
            </label>
          </template>

          <!-- stdio：command + args -->
          <template v-else>
            <label class="va-settings__mcp-field">
              <span class="va-settings__mcp-label">{{ t('console.mcpPanel.fieldCommand') }}</span>
              <input
                v-model="form.command"
                class="va-console__input"
                type="text"
                :placeholder="t('console.mcpPanel.fieldCommandPlaceholder')"
              />
            </label>

            <label class="va-settings__mcp-field">
              <span class="va-settings__mcp-label">{{ t('console.mcpPanel.fieldArgs') }}</span>
              <textarea
                v-model="form.argsText"
                class="va-console__input va-settings__mcp-textarea"
                rows="3"
                placeholder="-y&#10;@modelcontextprotocol/server-filesystem&#10;/path/to/dir"
              />
            </label>
          </template>

          <div class="va-settings__mcp-field">
            <div class="va-settings__mcp-env-head">
              <span class="va-settings__mcp-label">{{ t('console.mcpPanel.fieldEnv') }}</span>
              <button type="button" class="va-settings__mcp-link-btn" @click="addEnvRow">
                {{ t('console.mcpPanel.addEnvRow') }}
              </button>
            </div>
            <div v-if="form.envRows.length === 0" class="va-settings__mcp-hint">
              {{ t('console.mcpPanel.envEmptyHint') }}
            </div>
            <div v-else class="va-settings__mcp-env-list">
              <div v-for="(row, idx) in form.envRows" :key="idx" class="va-settings__mcp-env-row">
                <input
                  v-model="row.key"
                  class="va-console__input"
                  type="text"
                  :placeholder="t('console.mcpPanel.envKeyPlaceholder')"
                />
                <input
                  v-model="row.value"
                  class="va-console__input"
                  type="text"
                  placeholder="VALUE"
                />
                <button
                  type="button"
                  class="va-settings__mcp-icon-btn va-settings__mcp-icon-btn--danger"
                  :title="t('console.mcpPanel.removeEnvRow')"
                  @click="removeEnvRow(idx)"
                >
                  <Trash2 :size="13" />
                </button>
              </div>
            </div>
          </div>

          <div class="va-settings__mcp-grid">
            <div class="va-settings__mcp-field">
              <span class="va-settings__mcp-label">{{ t('console.mcpPanel.fieldTrust') }}</span>
              <VaSelect
                size="sm"
                :model-value="form.trust"
                :options="TRUST_OPTIONS"
                :label="t('console.mcpPanel.fieldTrust')"
                @update:model-value="(v: unknown) => { form.trust = String(v) === 'trusted' ? 'trusted' : 'confirm'; }"
              />
            </div>

            <label class="va-settings__mcp-field">
              <span class="va-settings__mcp-label">{{ t('console.mcpPanel.fieldTimeout') }}</span>
              <input
                v-model="form.timeoutMs"
                class="va-console__input"
                type="number"
                min="1000"
                max="600000"
                :placeholder="t('console.mcpPanel.fieldTimeoutPlaceholder')"
              />
            </label>
          </div>

          <div class="va-settings__mcp-checks">
            <label class="va-settings__mcp-check">
              <input v-model="form.enabled" type="checkbox" />
              <span>{{ t('console.mcpPanel.checkEnabled') }}</span>
            </label>
            <label class="va-settings__mcp-check">
              <input v-model="form.defer" type="checkbox" />
              <span>{{ t('console.mcpPanel.checkDefer') }}</span>
            </label>
          </div>

          <p v-if="formError" class="va-settings__tools-error" style="margin: 0">{{ formError }}</p>

          <div class="va-settings__mcp-form-actions">
            <button type="button" class="va-settings__mcp-btn" :disabled="saving" @click="closeEditor">
              {{ t('console.mcpPanel.cancel') }}
            </button>
            <button
              type="button"
              class="va-settings__mcp-btn va-settings__mcp-btn--primary"
              :disabled="saving"
              @click="submitForm"
            >
              {{ saving ? t('console.mcpPanel.saving') : mode === "create" ? t('console.mcpPanel.saveConnect') : t('console.mcpPanel.saveReconnect') }}
            </button>
          </div>
        </div>

        <!-- JSON 导入卡片 -->
        <div v-else-if="mode === 'import'" class="va-settings__mcp-form">
          <div class="va-settings__mcp-form-head">
            <strong>{{ t('console.mcpPanel.importTitle') }}</strong>
            <button type="button" class="va-settings__mcp-link-btn" @click="closeEditor">{{ t('console.mcpPanel.cancel') }}</button>
          </div>
          <p class="va-settings__mcp-hint" style="margin: 0">
            {{ t('console.mcpPanel.importHintPrefix') }} <code>{"mcpServers": { "name": { "command": "...", "args": [...] } }}</code> {{ t('console.mcpPanel.importHintSuffix') }}
          </p>
          <textarea
            v-model="importText"
            class="va-console__input va-settings__mcp-textarea"
            rows="7"
            placeholder='{"mcpServers":{"filesystem":{"command":"npx","args":["-y","@modelcontextprotocol/server-filesystem","/tmp"]}}}'
          />
          <p v-if="importError" class="va-settings__tools-error" style="margin: 0">{{ importError }}</p>
          <div class="va-settings__mcp-form-actions">
            <button type="button" class="va-settings__mcp-btn" :disabled="saving" @click="closeEditor">
              {{ t('console.mcpPanel.cancel') }}
            </button>
            <button
              type="button"
              class="va-settings__mcp-btn va-settings__mcp-btn--primary"
              :disabled="saving"
              @click="submitImport"
            >
              {{ saving ? t('console.mcpPanel.importing') : t('console.mcpPanel.confirmImport') }}
            </button>
          </div>
        </div>

        <!-- 拉取状态 -->
        <p v-if="loadError" class="va-settings__tools-error">{{ loadError }}</p>
        <p v-else-if="loading && servers.length === 0" class="va-settings__tools-loading">
          {{ t('console.mcpPanel.loading') }}
        </p>
        <p v-else-if="servers.length === 0 && mode === 'idle'" class="va-settings__tools-loading">
          {{ t('console.mcpPanel.empty') }}
        </p>

        <!-- Server 列表（编辑态滤掉正在编辑的行） -->
        <div v-if="visibleServers.length > 0" class="va-settings__toggle-list">
          <div v-for="server in visibleServers" :key="server.name" class="va-settings__mcp-row">
            <div class="va-settings__mcp-row-top">
              <div class="va-settings__toggle-text" style="flex: 1">
                <div class="va-settings__tool-headline">
                  <span class="va-settings__toggle-title" style="font-family: var(--va-font-mono, monospace)">
                    {{ server.name }}
                  </span>
                  <span class="va-settings__mcp-badge" :class="stateBadgeOf(server).className">
                    {{ stateBadgeOf(server).label }}
                  </span>
                  <span
                    class="va-settings__mcp-badge"
                    :class="server.trust === 'trusted' ? 'va-settings__mcp-badge--trust' : 'va-settings__mcp-badge--warn'"
                  >
                    {{ server.trust === "trusted" ? t('console.mcpPanel.trusted') : t('console.mcpPanel.needsApproval') }}
                  </span>
                  <span v-if="!server.defer" class="va-settings__mcp-badge va-settings__mcp-badge--muted">
                    {{ t('console.mcpPanel.alwaysOnTools') }}
                  </span>
                </div>
                <span
                  class="va-settings__toggle-desc va-settings__mcp-cmd"
                  :title="server.type === 'http' ? server.url : `${server.command} ${server.args.join(' ')}`"
                >
                  {{ server.type === "http" ? server.url : `$ ${server.command} ${server.args.join(" ")}` }}
                </span>
                <div v-if="Object.keys(server.env).length > 0" class="va-settings__mcp-env-chips">
                  <span v-for="k in Object.keys(server.env)" :key="k" class="va-settings__mcp-env-chip">
                    {{ k }}
                  </span>
                </div>
                <p v-if="server.state === 'error' && server.error" class="va-settings__mcp-err">
                  {{ server.error }}
                </p>
              </div>

              <div class="va-settings__mcp-actions">
                <button
                  class="va-settings__switch"
                  :class="{ 'va-settings__switch--on': server.enabled }"
                  type="button"
                  role="switch"
                  :aria-checked="server.enabled"
                  :aria-label="t('console.mcpPanel.enableAria', { name: server.name })"
                  :disabled="!!busyMap[server.name]"
                  @click="emit('toggle', server)"
                >
                  <span class="va-settings__switch-knob" />
                </button>
                <button
                  type="button"
                  class="va-settings__mcp-icon-btn"
                  :title="t('console.mcpPanel.reconnectTitle')"
                  :aria-label="t('console.mcpPanel.reconnectAria', { name: server.name })"
                  :disabled="!server.enabled || !!busyMap[server.name]"
                  @click="emit('reconnect', server)"
                >
                  <RefreshCw :size="13" :class="{ 'va-settings__mcp-spin': !!busyMap[server.name] }" />
                </button>
                <button
                  type="button"
                  class="va-settings__mcp-icon-btn"
                  :title="t('console.mcpPanel.editTitle')"
                  :aria-label="t('console.mcpPanel.editAria', { name: server.name })"
                  :disabled="!!busyMap[server.name]"
                  @click="openEdit(server)"
                >
                  <Pencil :size="13" />
                </button>
                <button
                  type="button"
                  class="va-settings__mcp-icon-btn va-settings__mcp-icon-btn--danger"
                  :title="t('console.mcpPanel.deleteTitle')"
                  :aria-label="t('console.mcpPanel.deleteAria', { name: server.name })"
                  :disabled="!!busyMap[server.name]"
                  @click="emit('remove', server)"
                >
                  <Trash2 :size="13" />
                </button>
              </div>
            </div>

            <div v-if="server.tools.length > 0" class="va-settings__mcp-tools-box">
              <button
                type="button"
                class="va-settings__mcp-tools-toggle"
                @click="toggleToolsExpand(server.name)"
              >
                <ChevronDown v-if="expandedTools[server.name]" :size="13" />
                <ChevronRight v-else :size="13" />
                <span>{{ t('console.mcpPanel.registeredTools', { count: server.tools.length }) }}</span>
              </button>
              <div v-if="expandedTools[server.name]" class="va-settings__toggle-list">
                <div
                  v-for="row in serverToolRows(server)"
                  :key="row.name"
                  class="va-settings__toggle-row"
                >
                  <div class="va-settings__toggle-text">
                    <div class="va-settings__tool-headline">
                      <span
                        class="va-settings__toggle-title"
                        style="font-family: var(--va-font-mono, monospace)"
                      >
                        {{ row.name }}
                      </span>
                      <template v-if="row.tool">
                        <span
                          class="va-settings__tool-badge"
                          :class="toolRiskMetaOf(row.tool.riskLevel).className"
                        >
                          {{ t(toolRiskMetaOf(row.tool.riskLevel).label) }}
                        </span>
                        <span
                          v-if="row.tool.requiresApproval"
                          class="va-settings__approval-badge"
                          :title="t('console.toolsPanel.approvalBadgeTitle')"
                        >
                          <ShieldAlert :size="10" style="vertical-align: -1px; margin-right: 2px" />
                          {{ t('console.toolsPanel.approvalBadge') }}
                        </span>
                      </template>
                    </div>
                    <span
                      v-if="row.tool?.description"
                      class="va-settings__toggle-desc"
                      :title="row.tool.description"
                    >
                      {{ row.tool.description }}
                    </span>
                  </div>
                  <button
                    v-if="row.tool"
                    class="va-settings__switch"
                    :class="{ 'va-settings__switch--on': row.tool.enabled }"
                    type="button"
                    role="switch"
                    :aria-checked="row.tool.enabled"
                    :aria-label="t('console.mcpPanel.enableAria', { name: row.name })"
                    @click="emit('toggle-tool', row.tool)"
                  >
                    <span class="va-settings__switch-knob" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <p v-if="servers.length > 0" class="va-settings__mcp-footer">
          {{ t('console.mcpPanel.footer', { total: servers.length, connected: connectedCount, tools: totalToolsCount }) }}
        </p>
      </template>
    </div>
  </div>
</template>
