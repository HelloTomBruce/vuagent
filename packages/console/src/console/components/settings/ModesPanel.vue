<script setup lang="ts">
/**
 * 模式管理面板（mode-profile-design.md P0-b）：模式列表 + VaDialog 编辑弹窗。
 * 复用既有组件（VaButton/VaDialog/VaSelect/vaToaster/.va-console__input），
 * 不引入自有主题色。面板自足（不发 props/emit），文案全走 i18n。
 */
import { computed, onMounted, ref } from "vue";
import { VaButton, VaDialog, VaInput, VaRadioGroup, VaTextarea, VaTransfer, vaConfirm, vaToaster } from "@vuagent/ui";
import {
  createModeApi,
  deleteModeApi,
  listModes,
  listSkills,
  listTools,
  patchModeApi,
  type ModeItem,
  type ModeRefSet,
} from "../../api/client";
import { VuagentMemoryToolNames } from "@vuagent/protocol";
import type { SelectOption } from "@vuagent/ui";
import { useConsoleCopy } from "../../locale";

const { t } = useConsoleCopy();

const modes = ref<ModeItem[]>([]);
const loading = ref(false);
const saving = ref(false);

/** 编辑弹窗：null = 关闭；"new" = 新建；ModeItem = 编辑（builtin 不可达） */
const editorOpen = ref(false);
const editing = ref<"new" | ModeItem>("new");
const form = ref({
  name: "",
  description: "",
  systemContext: "",
  toolsMode: "none" as RefFaceMode,
  toolsSelected: [] as string[],
  skillsMode: "none" as RefFaceMode,
  skillsSelected: [] as string[],
  mcpMode: "none" as RefFaceMode,
  mcpSelected: [] as string[],
});

/** 全局注册表快照（穿梭框左栏全集；打开面板时拉取一次）
 *  - tools：非 MCP 工具（MCP 工具统一归 MCP 面，不再出现在工具面）
 *  - mcp：MCP 工具（mcp__<server>__<tool>，按 server 分组树形展示） */
const registry = ref<{ tools: SelectOption[]; skills: SelectOption[]; mcp: SelectOption[] }>({
  tools: [],
  skills: [],
  mcp: [],
});
/** 全局已禁用而未被列入模式可选列表的资源计数（模式只能收紧，不能放开全局禁用） */
const hiddenGloballyDisabled = ref<{ tools: number; skills: number; mcp: number }>({
  tools: 0,
  skills: 0,
  mcp: 0,
});
const registryOptions = (face: RefFace) => registry.value[face];
/** 分组选项：tools 按内置/特使/记忆/业务分组、skills 按来源分层、mcp 按 server 分组（树形） */
function faceGroupedOptions(face: RefFace) {
  return registryOptions(face).map((o) => ({ ...o, group: groupOfOption(face, o.value, (o as { source?: string }).source) }));
}
const ENVOY_TOOL_NAMES = new Set([
  "dispatch_mission", "check_missions", "get_missions", "answer_mission",
  "get_mission_report", "pause_mission", "resume_mission", "cancel_mission",
]);
const MEMORY_TOOL_NAMES = new Set<string>(VuagentMemoryToolNames);

/** MCP 工具命名空间：mcp__<server>__<tool>（server 名不含 __） */
function isMcpToolName(name: string): boolean {
  return name.startsWith("mcp__");
}
function mcpServerOf(toolName: string): string {
  const m = /^mcp__(.+?)__/.exec(toolName);
  return m ? m[1] : "mcp";
}

function groupOfOption(face: RefFace, value: string, source?: string): string | undefined {
  if (face === "mcp") return mcpServerOf(value);
  if (face === "skills") {
    if (source === "project") return t("console.settings.modes.srcProject");
    if (source === "user") return t("console.settings.modes.srcUser");
    if (source === "bundled") return t("console.settings.modes.srcBundled");
    return undefined;
  }
  if (ENVOY_TOOL_NAMES.has(value)) return t("console.settings.modes.grpEnvoy");
  if (MEMORY_TOOL_NAMES.has(value)) return t("console.settings.modes.grpMemory");
  if (source === "custom" || source === "ui_component") return t("console.settings.modes.grpCustom");
  return t("console.settings.modes.grpBuiltin");
}

type RefFace = "tools" | "skills" | "mcp";
type RefFaceMode = "none" | "restricted"; // restricted：已选=白名单（enabled），未选=黑名单（服务端解析器取补集）
const REF_FACES: Array<{ face: RefFace; label: string }> = [
  { face: "tools", label: "console.settings.modes.toolsLabel" },
  { face: "skills", label: "console.settings.modes.skillsLabel" },
  { face: "mcp", label: "console.settings.modes.mcpLabel" },
];
const FACE_MODE_OPTIONS = [
  { value: "none", labelKey: "console.settings.modes.faceNone" },
  { value: "restricted", labelKey: "console.settings.modes.faceRestricted" },
] as const;
function faceModeOptions(): Array<{ value: string; label: string }> {
  return FACE_MODE_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }));
}


/** 新建会话默认模式（localStorage 本地偏好；"" = 不指定） */
const DEFAULT_MODE_KEY = "va.defaultModeId";
const defaultModeId = ref(localStorage.getItem(DEFAULT_MODE_KEY) ?? "");
const defaultModeLabel = computed(() => {
  const m = modes.value.find((x) => x.id === defaultModeId.value);
  return m ? m.name : t("console.settings.modes.defaultNone");
});

function toast(kind: "success" | "danger", titleKey: string, description?: string): void {
  vaToaster.add({
    title: t(titleKey),
    ...(description ? { description } : {}),
    kind,
  });
}

async function fetchAll(): Promise<void> {
  loading.value = true;
  try {
    const [list, tools, skills] = await Promise.all([
      listModes(),
      listTools(),
      listSkills(),
    ]);
    if (list) modes.value = list;
    const allTools = tools ?? [];
    const allSkills = skills ?? [];
    const enabledTools = allTools.filter((tl) => tl.enabled !== false);
    const enabledSkills = allSkills.filter((sk) => sk.enabled !== false);
    registry.value = {
      tools: enabledTools
        .filter((tl) => tl.source !== "mcp" && !isMcpToolName(tl.name))
        .map((tl) => ({ value: tl.name, label: tl.name, source: tl.source })),
      skills: enabledSkills.map((sk) => ({ value: sk.name, label: sk.name, source: (sk as { source?: string }).source })),
      mcp: enabledTools
        .filter((tl) => tl.source === "mcp" || isMcpToolName(tl.name))
        .map((tl) => ({ value: tl.name, label: tl.name, source: "mcp" })),
    };
    // 全局禁用是硬边界：放进模式也不生效（globallyDisabled ∪ modeDisabled），
    // 所以不列入可选；计数给界面提示「请先去对应设置页启用」
    hiddenGloballyDisabled.value = {
      tools: allTools.filter((tl) => tl.enabled === false && tl.source !== "mcp" && !isMcpToolName(tl.name)).length,
      skills: allSkills.filter((sk) => sk.enabled === false).length,
      mcp: allTools.filter((tl) => tl.enabled === false && (tl.source === "mcp" || isMcpToolName(tl.name))).length,
    };
  } catch (e) {
    toast("danger", "console.settings.modes.loadErrorTitle", e instanceof Error ? e.message : String(e));
  } finally {
    loading.value = false;
  }
}

function refSetOf(mode: RefFaceMode, selected: string[]): ModeRefSet | undefined {
  // 限制语义：已选 = enabled 白名单；未选项由服务端解析器取补集禁用（mode-profile-design §4）
  if (mode === "none" || selected.length === 0) return undefined;
  return { enabled: selected };
}

/** 载入映射：enabled → restricted；存量 disabled-only → 注册表补集还原为白名单视图 */
function faceLoadMode(ref?: ModeRefSet): RefFaceMode {
  return ref?.enabled?.length || ref?.disabled?.length ? "restricted" : "none";
}
function faceLoadSelected(ref: ModeRefSet | undefined, face: RefFace): string[] {
  if (ref?.enabled?.length) return ref.enabled;
  const disabled = ref?.disabled ?? [];
  if (disabled.length === 0) return [];
  const known = registryOptions(face).map((o) => o.value);
  return known.filter((v) => !disabled.includes(v));
}

/** 旧版 mcp 引用（server 名）展开为当前已注册的 MCP 工具名；工具名与当前不可
 *  解析的 server 名原样保留（server 离线/未连接时不能在编辑保存中丢失引用） */
function expandMcpRef(ref: ModeRefSet | undefined): ModeRefSet | undefined {
  if (!ref) return undefined;
  const expand = (values: string[] | undefined): string[] | undefined => {
    if (!values) return undefined;
    const out = new Set<string>();
    for (const v of values) {
      if (isMcpToolName(v)) {
        out.add(v);
        continue;
      }
      let matched = false;
      for (const o of registry.value.mcp) {
        if (mcpServerOf(o.value) === v) {
          out.add(o.value);
          matched = true;
        }
      }
      if (!matched) out.add(v);
    }
    return [...out];
  };
  const enabled = expand(ref.enabled);
  const disabled = expand(ref.disabled);
  return {
    ...(enabled ? { enabled } : {}),
    ...(disabled ? { disabled } : {}),
  };
}

/** 该模式的 MCP 面是否已是工具级新语义（显式标记，或 mcp 引用已含 MCP 工具名） */
function isMcpToolLevelMode(mode: ModeItem | null): boolean {
  if (!mode) return false;
  if (mode.mcpToolRefs === true) return true;
  const mcp = mode.mcp;
  if (!mcp) return false;
  return [...(mcp.enabled ?? []), ...(mcp.disabled ?? [])].some(isMcpToolName);
}

function openEditor(mode: ModeItem | null): void {
  editing.value = mode ?? "new";
  let nativeTools: ModeRefSet | undefined = mode?.tools;
  let mcpRef = expandMcpRef(mode?.mcp);
  if (mode && !isMcpToolLevelMode(mode)) {
    // 旧口径：MCP 工具混在工具面（mode.tools）→ 编辑时迁出到 MCP 面；mcp 引用里的
    // 旧 server 名展开为工具名（不可展开则原样保留）。保存时写入 mcpToolRefs 标记。
    const legacyTools = mode.tools;
    const legacyMcpEnabled = (legacyTools?.enabled ?? []).filter(isMcpToolName);
    const legacyMcpDisabled = (legacyTools?.disabled ?? []).filter(isMcpToolName);
    nativeTools = legacyTools
      ? {
          ...(legacyTools.enabled ? { enabled: legacyTools.enabled.filter((v) => !isMcpToolName(v)) } : {}),
          ...(legacyTools.disabled ? { disabled: legacyTools.disabled.filter((v) => !isMcpToolName(v)) } : {}),
        }
      : undefined;
    const legacyMcpFromTools: ModeRefSet | undefined =
      legacyMcpEnabled.length || legacyMcpDisabled.length
        ? {
            ...(legacyMcpEnabled.length ? { enabled: legacyMcpEnabled } : {}),
            ...(legacyMcpDisabled.length ? { disabled: legacyMcpDisabled } : {}),
          }
        : undefined;
    mcpRef = expandMcpRef(legacyMcpFromTools ?? mode.mcp);
  }
  form.value = {
    name: mode?.name ?? "",
    description: mode?.description ?? "",
    systemContext: mode?.systemContext ?? "",
    toolsMode: faceLoadMode(nativeTools),
    toolsSelected: faceLoadSelected(nativeTools, "tools"),
    skillsMode: faceLoadMode(mode?.skills),
    skillsSelected: faceLoadSelected(mode?.skills, "skills"),
    mcpMode: faceLoadMode(mcpRef),
    mcpSelected: faceLoadSelected(mcpRef, "mcp"),
  };
  editorOpen.value = true;
}

function closeEditor(): void {
  editorOpen.value = false;
}

function faceMode(face: RefFace): RefFaceMode {
  return form.value[`${face}Mode` as const];
}
function setFaceMode(face: RefFace, v: string): void {
  const val = v as RefFaceMode;
  form.value[`${face}Mode` as const] = val;
}
function faceSelected(face: RefFace): string[] {
  return form.value[`${face}Selected` as const];
}
function setFaceSelected(face: RefFace, v: string[]): void {
  form.value[`${face}Selected` as const] = v;
}

async function save(): Promise<void> {
  if (saving.value) return;
  saving.value = true;
  const toolsRef = refSetOf(form.value.toolsMode, form.value.toolsSelected);
  const originalTools = editing.value === "new" ? undefined : editing.value.tools;
  const body = {
    name: form.value.name.trim(),
    description: form.value.description.trim() || undefined,
    systemContext: form.value.systemContext.trim() || undefined,
    // stewardToolset 是模式固有语义（不随工具面穿梭框编辑）——保存时保留，避免丢字段
    tools: originalTools?.stewardToolset
      ? { ...(toolsRef ?? {}), stewardToolset: true as const }
      : toolsRef,
    skills: refSetOf(form.value.skillsMode, form.value.skillsSelected),
    mcp: refSetOf(form.value.mcpMode, form.value.mcpSelected),
    // 显式声明新面语义：工具面只门控非 MCP、MCP 面门控 MCP 工具
    //（兼容期靠它区分旧数据「工具面白名单同时门控 MCP」的旧口径）
    mcpToolRefs: true as const,
  };
  try {
    if (editing.value === "new") {
      await createModeApi(body);
    } else {
      await patchModeApi(editing.value.id, body);
    }
    toast("success", "console.settings.modes.savedNotice");
    closeEditor();
    await fetchAll();
  } catch (e) {
    toast("danger", "console.settings.modes.failedNotice", e instanceof Error ? e.message : String(e));
  } finally {
    saving.value = false;
  }
}

async function remove(mode: ModeItem): Promise<void> {
  const ok = await vaConfirm({
    title: t("console.settings.modes.deleteConfirmTitle", { name: mode.name }),
    description: t("console.settings.modes.deleteConfirmDesc"),
    confirmText: t("console.settings.modes.deleteBtn"),
    tone: "danger",
    icon: true,
  });
  if (!ok) return;
  try {
    await deleteModeApi(mode.id);
    if (defaultModeId.value === mode.id) {
      defaultModeId.value = "";
      localStorage.removeItem(DEFAULT_MODE_KEY);
    }
    toast("success", "console.settings.modes.deletedNotice");
    await fetchAll();
  } catch (e) {
    toast("danger", "console.settings.modes.failedNotice", e instanceof Error ? e.message : String(e));
  }
}

function setDefault(mode: ModeItem): void {
  defaultModeId.value = defaultModeId.value === mode.id ? "" : mode.id;
  if (defaultModeId.value) localStorage.setItem(DEFAULT_MODE_KEY, defaultModeId.value);
  else localStorage.removeItem(DEFAULT_MODE_KEY);
}

function staleCount(mode: ModeItem): number {
  const s = mode.staleRefs;
  return (s?.tools.length ?? 0) + (s?.skills.length ?? 0) + (s?.mcp.length ?? 0);
}

onMounted(() => void fetchAll());
</script>

<template>
  <div class="va-settings__panel va-settings__panel--modes">
    <div class="va-settings__section">
      <div class="va-modes__toolbar">
        <VaButton variant="accent" size="sm" type="button" @click="openEditor(null)">
          {{ t("console.settings.modes.newBtn") }}
        </VaButton>
        <span v-if="defaultModeId" class="va-modes__default-hint">
          {{ t("console.settings.modes.defaultHint", { name: defaultModeLabel }) }}
        </span>
      </div>

      <p v-if="loading" class="va-modes__notice">{{ t("console.settings.modes.loading") }}</p>

      <ul class="va-modes__list">
        <li v-for="m in modes" :key="m.id" class="va-modes__item">
          <div class="va-modes__item-main">
            <span class="va-modes__name">{{ m.name }}</span>
            <span v-if="m.builtin" class="va-modes__tag">{{ t("console.settings.modes.builtinTag") }}</span>
            <span v-if="m.selectable === false" class="va-modes__tag va-modes__tag--sys">{{ t("console.settings.modes.systemTag") }}</span>
            <span v-if="staleCount(m) > 0" class="va-modes__tag va-modes__tag--stale">
              {{ t("console.settings.modes.staleTag", { count: String(staleCount(m)) }) }}
            </span>
            <span v-if="m.permission" class="va-modes__perm">{{ m.permission }}</span>
            <span v-if="m.description" class="va-modes__desc">{{ m.description }}</span>
          </div>
          <div class="va-modes__item-ops">
            <VaButton size="sm" :class="{ 'va-modes__btn--on': defaultModeId === m.id }" type="button" :disabled="m.selectable === false" @click="setDefault(m)">
              {{ t("console.settings.modes.defaultBtn") }}
            </VaButton>
            <VaButton variant="ghost" size="sm" v-if="!m.builtin" type="button" @click="openEditor(m)">
              {{ t("console.settings.modes.editBtn") }}
            </VaButton>
            <VaButton variant="destructive" size="sm" v-if="!m.builtin" type="button" @click="remove(m)">
              {{ t("console.settings.modes.deleteBtn") }}
            </VaButton>
          </div>
        </li>
      </ul>
    </div>

    <!-- 编辑弹窗（复用 VaDialog；Esc/遮罩 = 取消） -->
    <VaDialog :open="editorOpen" size="lg" :aria-label="t('console.settings.modes.editorAria')" @update:open="(v: boolean) => { if (!v) closeEditor(); }">
      <div class="va-modes__editor">
        <div class="va-settings__section-title">
          {{ editing === "new" ? t("console.settings.modes.createTitle") : t("console.settings.modes.editTitle") }}
        </div>

        <label class="va-modes__field">
          <span>{{ t("console.settings.modes.nameLabel") }}</span>
          <VaInput v-model="form.name" />
        </label>
        <label class="va-modes__field">
          <span>{{ t("console.settings.modes.descLabel") }}</span>
          <VaInput v-model="form.description" />
        </label>
        <div v-for="f in REF_FACES" :key="f.face" class="va-modes__field">
          <span>{{ t(f.label) }}</span>
          <VaRadioGroup
            :model-value="faceMode(f.face)"
            :options="faceModeOptions()"
            direction="horizontal"
            @update:model-value="(v: string) => setFaceMode(f.face, v)"
          />
          <p v-if="faceMode(f.face) === 'restricted'" class="va-modes__face-hint">{{ t("console.settings.modes.faceHint") }}</p>
          <VaTransfer
            v-if="faceMode(f.face) === 'restricted'"
            :options="faceGroupedOptions(f.face)"
            :model-value="faceSelected(f.face)"
            :disabled="saving"
            @update:model-value="(v: string[]) => setFaceSelected(f.face, v)"
          />
          <p
            v-if="faceMode(f.face) === 'restricted' && hiddenGloballyDisabled[f.face] > 0"
            class="va-modes__face-hint"
          >
            {{ t(`console.settings.modes.hiddenDisabled.${f.face}`, { count: hiddenGloballyDisabled[f.face] }) }}
          </p>
        </div>

        <label class="va-modes__field">
          <span>{{ t("console.settings.modes.contextLabel") }}</span>
          <VaTextarea v-model="form.systemContext" :rows="3" />
        </label>

        <div class="va-modes__actions">
          <VaButton variant="accent" size="sm" type="button" :disabled="saving" @click="save">
            {{ saving ? t("console.settings.modes.saving") : t("console.settings.modes.saveBtn") }}
          </VaButton>
          <VaButton size="sm" type="button" @click="closeEditor">
            {{ t("console.settings.modes.cancelBtn") }}
          </VaButton>
        </div>
      </div>
    </VaDialog>
  </div>
</template>

<style scoped>
.va-settings__panel--modes { display: flex; flex-direction: column; gap: 12px; }
.va-modes__toolbar { display: flex; align-items: center; gap: 10px; }
.va-modes__default-hint { font-size: 12px; opacity: 0.7; }
.va-modes__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.va-modes__item { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; border: 1px solid var(--va-edge-strong, rgba(26,25,23,0.22)); border-radius: var(--va-radius-m, 10px); }
.va-modes__item-main { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.va-modes__name { font-weight: 600; font-size: 13px; }
.va-modes__tag { font-size: 11px; padding: 1px 6px; border-radius: var(--va-radius-pill, 999px); background: var(--va-bg-subtle, #efede7); color: var(--va-ink, #1a1917); }
.va-modes__tag--sys { color: var(--va-accent, #c2410c); }
.va-modes__tag--stale { color: #c47f17; }
.va-modes__perm { font-size: 11px; opacity: 0.65; }
.va-modes__desc { font-size: 12px; opacity: 0.6; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.va-modes__item-ops { display: flex; gap: 6px; flex-shrink: 0; }
.va-modes__btn--on { color: var(--va-accent, #c2410c); border-color: var(--va-accent, #c2410c); }
.va-modes__btn--danger { color: var(--va-danger, #d5453c); }
.va-modes__editor { display: flex; flex-direction: column; gap: 12px; width: 100%; max-height: min(76vh, 860px); overflow-y: auto; padding-right: 4px; }
.va-modes__field { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; }
.va-modes__radio-row { display: flex; gap: 14px; font-size: 12px; }
.va-modes__radio-row label { display: flex; align-items: center; gap: 4px; }
.va-modes__radio-row input[type="radio"] { margin: 0; accent-color: var(--va-accent, #c2410c); }
.va-modes__textarea { resize: vertical; }
.va-modes__actions { display: flex; justify-content: flex-end; gap: 10px; }
.va-modes__notice { margin: 0; font-size: 12.5px; }
</style>
