<script setup lang="ts">
/**
 * 「MCP 服务管理」设置面板：
 * - 单一根滚动区（.va-settings__panel > .va-settings__section），与设置弹窗内其他面板滚动/边距一致
 * - 支持查看实时连接状态/错误信息/暴露工具清单、添加/编辑/导入 JSON/删除/启停/重连 MCP Server
 */
import { computed, reactive, ref } from "vue";
import { ChevronDown, ChevronRight, FileCode2, Pencil, Plug, Plus, RefreshCw, Trash2 } from "lucide-vue-next";
import { VaSelect } from "@vuagent/ui";
import type { McpServerItem, McpServerPayload } from "../../api/client";

const props = defineProps<{
  supported: boolean;
  configPath: string;
  servers: McpServerItem[];
  loading: boolean;
  saving: boolean;
  loadError: string;
  busyMap: Record<string, boolean>;
}>();

const emit = defineEmits<{
  (e: "refresh"): void;
  (e: "add", payload: McpServerPayload & { name: string }, done: (ok: boolean) => void): void;
  (e: "edit", name: string, patch: Partial<McpServerPayload>, done: (ok: boolean) => void): void;
  (e: "import", items: Array<McpServerPayload & { name: string }>, done: (count: number) => void): void;
  (e: "toggle", server: McpServerItem): void;
  (e: "reconnect", server: McpServerItem): void;
  (e: "remove", server: McpServerItem): void;
}>();

type PanelMode = "idle" | "create" | "edit" | "import";
const mode = ref<PanelMode>("idle");
const editingName = ref("");
const formError = ref("");
const importText = ref("");
const importError = ref("");
const expandedTools = reactive<Record<string, boolean>>({});

const form = reactive<{
  name: string;
  command: string;
  argsText: string;
  envRows: Array<{ key: string; value: string }>;
  trust: "confirm" | "trusted";
  timeoutMs: string;
  enabled: boolean;
  defer: boolean;
}>({
  name: "",
  command: "",
  argsText: "",
  envRows: [],
  trust: "confirm",
  timeoutMs: "",
  enabled: true,
  defer: true,
});

const TRUST_OPTIONS = [
  { value: "confirm", label: "confirm（每次调用人工审批）" },
  { value: "trusted", label: "trusted（自动信任免审批）" },
];

const connectedCount = computed(() => props.servers.filter((s) => s.state === "connected").length);
const totalToolsCount = computed(() =>
  props.servers.reduce((acc, s) => acc + (s.tools?.length ?? 0), 0)
);

function resetForm() {
  form.name = "";
  form.command = "";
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
  form.name = server.name;
  form.command = server.command;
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

function submitForm() {
  formError.value = "";
  const command = form.command.trim();
  if (!command) {
    formError.value = "请填写启动命令（command），例如 npx 或 node";
    return;
  }

  let timeoutMs: number | undefined;
  if (form.timeoutMs.trim() !== "") {
    const n = Number(form.timeoutMs.trim());
    if (!Number.isFinite(n) || n < 1_000 || n > 600_000) {
      formError.value = "超时时间须在 1000 ~ 600000 毫秒之间";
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

  if (mode.value === "create") {
    const name = form.name.trim();
    if (!/^[a-zA-Z0-9_-]{1,48}$/.test(name) || name.includes("__")) {
      formError.value = "名称仅支持 1–48 位字母、数字、-、_，且不能包含 __";
      return;
    }
    emit(
      "add",
      {
        name,
        command,
        args,
        env,
        trust: form.trust,
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        enabled: form.enabled,
        defer: form.defer,
      },
      (ok) => {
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
        command,
        args,
        env,
        trust: form.trust,
        timeoutMs: timeoutMs ?? null,
        enabled: form.enabled,
        defer: form.defer,
      },
      (ok) => {
        if (ok) closeEditor();
      }
    );
  }
}

function submitImport() {
  importError.value = "";
  const raw = importText.value.trim();
  if (!raw) {
    importError.value = "请粘贴 mcp.json 配置内容";
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    importError.value = `JSON 格式无效：${e instanceof Error ? e.message : String(e)}`;
    return;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    importError.value = "JSON 顶层必须是对象";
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
    importError.value = "未识别到包含 command 的 mcpServers 条目";
    return;
  }
  emit("import", items, (count) => {
    if (count > 0) closeEditor();
  });
}

function stateBadgeOf(server: McpServerItem): { label: string; className: string } {
  if (server.state === "connected") {
    return {
      label: `已连接 · ${server.tools.length} 个工具`,
      className: "va-settings__mcp-badge--ok",
    };
  }
  if (server.state === "error") {
    return { label: "连接失败", className: "va-settings__mcp-badge--err" };
  }
  if (server.state === "disabled") {
    return { label: "已停用", className: "va-settings__mcp-badge--muted" };
  }
  return { label: "未启动", className: "va-settings__mcp-badge--muted" };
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
            MCP 服务管理
          </div>
          <p class="va-console__modal-sub" style="margin-top: 2px">
            连接外部 stdio MCP Server 并把工具注册到模型工具箱；保存后立即热连接生效。
            <span v-if="configPath" class="va-settings__mcp-path" :title="configPath">
              配置文件：{{ configPath }}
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
            添加 MCP
          </button>
          <button
            type="button"
            class="va-settings__mcp-btn"
            :disabled="saving"
            @click="openImport"
          >
            <FileCode2 :size="13" />
            导入 JSON
          </button>
          <button
            type="button"
            class="va-settings__mcp-btn"
            :disabled="loading"
            title="刷新连接状态"
            @click="emit('refresh')"
          >
            <RefreshCw :size="13" :class="{ 'va-settings__mcp-spin': loading }" />
            刷新
          </button>
        </div>
      </div>

      <!-- 库形态未配置 mcpConfigPath -->
      <p v-if="!supported" class="va-settings__tools-loading">
        当前服务实例未传入 MCP 配置文件路径（<code>mcpConfigPath</code>），MCP 管理已禁用。
      </p>

      <template v-else>
        <!-- 添加 / 编辑表单 -->
        <div v-if="mode === 'create' || mode === 'edit'" class="va-settings__mcp-form">
          <div class="va-settings__mcp-form-head">
            <strong>{{ mode === "create" ? "添加 MCP Server" : `编辑 MCP Server：${editingName}` }}</strong>
            <button type="button" class="va-settings__mcp-link-btn" @click="closeEditor">取消</button>
          </div>

          <div class="va-settings__mcp-grid">
            <label class="va-settings__mcp-field">
              <span class="va-settings__mcp-label">名称（唯一标识）</span>
              <input
                v-model="form.name"
                class="va-console__input"
                type="text"
                placeholder="例如 filesystem / github"
                :disabled="mode === 'edit'"
              />
              <span class="va-settings__mcp-hint">1–48 位字母/数字/-/_（不能含 __），工具将暴露为 mcp__名称__工具</span>
            </label>

            <label class="va-settings__mcp-field">
              <span class="va-settings__mcp-label">启动命令（command）</span>
              <input
                v-model="form.command"
                class="va-console__input"
                type="text"
                placeholder="例如 npx / uvx / node"
              />
            </label>
          </div>

          <label class="va-settings__mcp-field">
            <span class="va-settings__mcp-label">命令参数（args，每行一个或填 JSON 数组）</span>
            <textarea
              v-model="form.argsText"
              class="va-console__input va-settings__mcp-textarea"
              rows="3"
              placeholder="-y&#10;@modelcontextprotocol/server-filesystem&#10;/path/to/dir"
            />
          </label>

          <div class="va-settings__mcp-field">
            <div class="va-settings__mcp-env-head">
              <span class="va-settings__mcp-label">环境变量（env）</span>
              <button type="button" class="va-settings__mcp-link-btn" @click="addEnvRow">
                + 添加变量
              </button>
            </div>
            <div v-if="form.envRows.length === 0" class="va-settings__mcp-hint">
              无额外环境变量（子进程默认继承宿主环境并追加此表）
            </div>
            <div v-else class="va-settings__mcp-env-list">
              <div v-for="(row, idx) in form.envRows" :key="idx" class="va-settings__mcp-env-row">
                <input
                  v-model="row.key"
                  class="va-console__input"
                  type="text"
                  placeholder="KEY（如 GITHUB_TOKEN）"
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
                  title="删除变量"
                  @click="removeEnvRow(idx)"
                >
                  <Trash2 :size="13" />
                </button>
              </div>
            </div>
          </div>

          <div class="va-settings__mcp-grid">
            <div class="va-settings__mcp-field">
              <span class="va-settings__mcp-label">信任策略（trust）</span>
              <VaSelect
                size="sm"
                :model-value="form.trust"
                :options="TRUST_OPTIONS"
                label="信任策略"
                @update:model-value="(v: unknown) => { form.trust = String(v) === 'trusted' ? 'trusted' : 'confirm'; }"
              />
            </div>

            <label class="va-settings__mcp-field">
              <span class="va-settings__mcp-label">调用超时（毫秒，可选）</span>
              <input
                v-model="form.timeoutMs"
                class="va-console__input"
                type="number"
                min="1000"
                max="600000"
                placeholder="默认 60000"
              />
            </label>
          </div>

          <div class="va-settings__mcp-checks">
            <label class="va-settings__mcp-check">
              <input v-model="form.enabled" type="checkbox" />
              <span>启用并立即连接</span>
            </label>
            <label class="va-settings__mcp-check">
              <input v-model="form.defer" type="checkbox" />
              <span>允许延迟加载（仅在开启工具延迟加载时按需激活）</span>
            </label>
          </div>

          <p v-if="formError" class="va-settings__tools-error" style="margin: 0">{{ formError }}</p>

          <div class="va-settings__mcp-form-actions">
            <button type="button" class="va-settings__mcp-btn" :disabled="saving" @click="closeEditor">
              取消
            </button>
            <button
              type="button"
              class="va-settings__mcp-btn va-settings__mcp-btn--primary"
              :disabled="saving"
              @click="submitForm"
            >
              {{ saving ? "保存并连接中…" : mode === "create" ? "保存并连接" : "保存并重连" }}
            </button>
          </div>
        </div>

        <!-- JSON 导入卡片 -->
        <div v-else-if="mode === 'import'" class="va-settings__mcp-form">
          <div class="va-settings__mcp-form-head">
            <strong>导入 mcp.json 片段</strong>
            <button type="button" class="va-settings__mcp-link-btn" @click="closeEditor">取消</button>
          </div>
          <p class="va-settings__mcp-hint" style="margin: 0">
            粘贴标准 <code>{"mcpServers": { "name": { "command": "...", "args": [...] } }}</code> 配置，同名条目将被覆盖更新。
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
              取消
            </button>
            <button
              type="button"
              class="va-settings__mcp-btn va-settings__mcp-btn--primary"
              :disabled="saving"
              @click="submitImport"
            >
              {{ saving ? "导入并连接中…" : "确认导入" }}
            </button>
          </div>
        </div>

        <!-- 拉取状态 -->
        <p v-if="loadError" class="va-settings__tools-error">{{ loadError }}</p>
        <p v-else-if="loading && servers.length === 0" class="va-settings__tools-loading">
          正在加载 MCP Server 列表…
        </p>
        <p v-else-if="servers.length === 0 && mode === 'idle'" class="va-settings__tools-loading">
          尚未配置任何 MCP Server。点击右上角「添加 MCP」或「导入 JSON」即可接入外部工具。
        </p>

        <!-- Server 列表 -->
        <div v-if="servers.length > 0" class="va-settings__toggle-list">
          <div v-for="server in servers" :key="server.name" class="va-settings__mcp-row">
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
                    {{ server.trust === "trusted" ? "已信任" : "需审批" }}
                  </span>
                  <span v-if="!server.defer" class="va-settings__mcp-badge va-settings__mcp-badge--muted">
                    常驻工具
                  </span>
                </div>
                <span
                  class="va-settings__toggle-desc va-settings__mcp-cmd"
                  :title="`${server.command} ${server.args.join(' ')}`"
                >
                  $ {{ server.command }} {{ server.args.join(" ") }}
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
                  :aria-label="`启用 ${server.name}`"
                  :disabled="!!busyMap[server.name]"
                  @click="emit('toggle', server)"
                >
                  <span class="va-settings__switch-knob" />
                </button>
                <button
                  type="button"
                  class="va-settings__mcp-icon-btn"
                  title="重新连接"
                  :aria-label="`重连 ${server.name}`"
                  :disabled="!server.enabled || !!busyMap[server.name]"
                  @click="emit('reconnect', server)"
                >
                  <RefreshCw :size="13" :class="{ 'va-settings__mcp-spin': !!busyMap[server.name] }" />
                </button>
                <button
                  type="button"
                  class="va-settings__mcp-icon-btn"
                  title="编辑配置"
                  :aria-label="`编辑 ${server.name}`"
                  :disabled="!!busyMap[server.name]"
                  @click="openEdit(server)"
                >
                  <Pencil :size="13" />
                </button>
                <button
                  type="button"
                  class="va-settings__mcp-icon-btn va-settings__mcp-icon-btn--danger"
                  title="删除"
                  :aria-label="`删除 ${server.name}`"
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
                <span>已注册工具（{{ server.tools.length }}）</span>
              </button>
              <div v-if="expandedTools[server.name]" class="va-settings__mcp-tool-chips">
                <span v-for="tName in server.tools" :key="tName" class="va-settings__mcp-tool-chip">
                  {{ tName }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <p v-if="servers.length > 0" class="va-settings__mcp-footer">
          共 {{ servers.length }} 个 MCP Server，已连接 {{ connectedCount }} 个，累计暴露 {{ totalToolsCount }} 个工具。
        </p>
      </template>
    </div>
  </div>
</template>
