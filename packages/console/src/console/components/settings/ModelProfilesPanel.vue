<script setup lang="ts">
/**
 * 「模型与 API」设置面板（P0：Provider 1:N Model）
 *
 * 交互形态（用户反馈后调整）：
 *   左列 —— **扁平的供应商列表**，不展开子项，只显示名称与模型数量；
 *   右列 —— 全部配置集中在此：
 *            · 上：供应商凭证（名称/类型/端点/密钥）
 *            · 下：该供应商下的模型清单，点「添加」或某一行即内联展开编辑表单
 *
 * 凭证只在供应商层填写一次，其下所有模型共用——这是本次重构的核心
 * （旧版配第二个模型要复制整条含密钥的配置）。
 */
import { computed, ref, watch } from "vue";
import { useConsoleCopy } from "../../locale";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Globe,
  Image as ImageIcon,
  Key,
  Loader2,
  Plus,
  RefreshCw,
  Sliders,
  Sparkles,
  Trash2,
  Wrench,
  Zap,
} from "@lucide/vue";
import { VaSelect } from "@vuagent/ui";
import type { ModelProfileItem, ProviderItem } from "../../types";
import type { DetectedModelInfo } from "../../api/client";
import { capabilityBadges } from "../../utils/capability-badges";
import { PROVIDER_PRESETS, localizedProviderOptions } from "../../types";

const props = defineProps<{
  providers: ProviderItem[];
  selectedProviderId: string;
  isCreatingProvider: boolean;
  currentProvider?: ProviderItem;
  currentProviderModels: ModelProfileItem[];
  providerForm: { id?: string; name: string; provider: string; baseUrl?: string; apiKey?: string; maskedApiKey?: string; parameters?: Record<string, unknown> };
  modelDraft: ModelProfileItem | null;
  isCreatingModel: boolean;
  showApiKey: boolean;
  isTestingConnection: boolean;
  /** 列表行快捷探测进行中的档案 id（该行按钮转圈） */
  testingProfileId: string;
  /** 最近一次行内探测结果（profileId → 结果；进程内存态，面板重开清空） */
  probeResults?: Map<string, { ok: boolean; latencyMs?: number; error?: string; at: number }>;
  isDiscovering: boolean;
  testStatus: { ok: boolean; message: string } | null;
  discoveredModels: string[];
  discoveredItems: DetectedModelInfo[];
  isVerifyingCapabilities: boolean;
  capabilityVerdicts: Array<{ capability: string; ok: boolean | null; detail: string }>;
}>();

const emit = defineEmits<{  (e: "close"): void;
  (e: "select-provider", id: string): void;
  (e: "create-provider"): void;
  (e: "delete-provider", id: string): void;
  (e: "create-model"): void;
  (e: "edit-model", model: ModelProfileItem): void;
  (e: "delete-model", id: string): void;
  (e: "cancel-model-edit"): void;
  (e: "save-provider"): void;
  (e: "save-model"): void;
  (e: "test"): void;
  (e: "discover"): void;
  /** VaSelect 选择模型标识：回填标识 + 显示名称（始终覆盖）+ 能力 */
  (e: "select-model", id: string): void;
  /** 列表行快捷探测：不进编辑表单直接测试已保存模型 */
  (e: "test-model", m: ModelProfileItem): void;
  (e: "provider-kind-change", kind: string): void;
  (e: "update:showApiKey", value: boolean): void;
  (e: "toggle-modality", modality: string): void;
  (e: "toggle-reasoning"): void;
  (e: "toggle-tool-use"): void;
  (e: "verify-capabilities"): void;
}>();

const { t } = useConsoleCopy();

/** 供应商下拉：按分组 + 厂商家族聚簇，跟随界面语言切换组标题 */
const providerOptions = computed(() => localizedProviderOptions(t));
/** 当前选中供应商预设的特殊说明（如订阅 Key 与按量 Key 不通用、防额外扣费） */
const currentProviderNote = computed(() => PROVIDER_PRESETS[props.providerForm.provider]?.note);

/* ---- 模型标识选择（方案：自动拉取 + VaSelect 列表 + 手动输入兜底） ---- */
/** 拉取失败或候选为空时自动切手动输入（端点不支持 /models 列表的兜底），也可手动切换 */
const manualModelInput = ref(false);
/** 用户显式选择的手动/列表偏好：显式选择后自动翻转不再覆盖（评审 R-4 修复） */
const manualInputPreferred = ref<boolean | null>(null);
function onToggleManual() {
  manualModelInput.value = !manualModelInput.value;
  manualInputPreferred.value = manualModelInput.value;
}
const modelOptions = computed(() =>
  props.discoveredItems.map((d) => ({
    value: d.id,
    label: d.displayName ? `${d.displayName} · ${d.id}` : d.id,
  }))
);
watch(
  () => [props.discoveredModels.length, props.isDiscovering] as const,
  ([len, loading]) => {
    if (loading) return;
    // 候选为空（拉取失败或端点不支持）→ 自动兜底手动；有候选 → 回列表，
    // 但用户显式选择过手动模式则尊重，不再被任何刷新强制翻转
    if (len === 0) manualModelInput.value = true;
    else if (manualInputPreferred.value !== true) manualModelInput.value = false;
  },
);

/** 模型层输入模态候选（文本恒选中且不可取消） */
const MODALITY_OPTIONS = computed(() => [
  { id: "image", label: t("console.modelProfiles.modalityImage"), icon: ImageIcon },
  { id: "pdf", label: "PDF", icon: null },
  { id: "audio", label: t("console.modelProfiles.modalityAudio"), icon: null },
  { id: "video", label: t("console.modelProfiles.modalityVideo"), icon: null },
]);

/** 模型角标：委托给共享 helper，避免与 composable 各写一份 */
function badges(m: ModelProfileItem): string[] {
  return capabilityBadges({ capabilities: m.capabilities, contextWindow: m.contextWindow }, {}, t);
}

/** 行内探测错误摘要：一行放不下的完整错误悬浮 title 看（§模板 title 绑定） */
function clipProbeError(error?: string): string {
  const msg = (error || "").replace(/\s+/g, " ").trim();
  return msg.length > 42 ? `${msg.slice(0, 42)}…` : msg || t("console.modelProfiles.probeNoResponse");
}

function modalityActive(id: string): boolean {
  return (props.modelDraft?.capabilities?.inputModalities || ["text"]).includes(id as never);
}
function reasoningOn(): boolean {
  return !!props.modelDraft?.capabilities?.reasoning?.supported;
}
function toolsOn(): boolean {
  return !!props.modelDraft?.capabilities?.supportedParameters?.includes("tools");
}

/** 正在编辑的模型 id（用于高亮清单中对应行） */
const editingModelId = computed(() => props.modelDraft?.id || "");
</script>

<template>
  <div class="va-settings__panel va-settings__panel--models">
    <div class="va-console__modal-body">
      <!-- ============ 左列：扁平供应商列表 ============ -->
      <div class="va-console__modal-left">
        <div class="va-console__modal-list-head">
          <span>{{ t('console.modelProfiles.providerCount', { count: providers.length }) }}</span>
          <button class="va-console__btn-add-profile" type="button" @click="emit('create-provider')">
            <Plus :size="13" /> {{ t('console.modelProfiles.add') }}
          </button>
        </div>

        <div class="va-console__modal-profile-list">
          <!-- 新建中的占位项 -->
          <div
            v-if="isCreatingProvider"
            class="va-console__profile-card va-console__profile-card--active"
          >
            <div class="va-console__profile-card-top">
              <span class="va-console__profile-name">{{ providerForm.name || t('console.modelProfiles.newProviderFallback') }}</span>
              <span class="va-console__new-chip">{{ t('console.modelProfiles.creatingChip') }}</span>
            </div>
            <div class="va-console__profile-card-sub">
              <span class="va-console__provider-pill">{{ providerForm.provider }}</span>
            </div>
          </div>

          <div
            v-for="p in providers"
            :key="p.id"
            class="va-console__profile-card"
            :class="{ 'va-console__profile-card--active': p.id === selectedProviderId && !isCreatingProvider }"
            @click="emit('select-provider', p.id)"
          >
            <div class="va-console__profile-card-top">
              <span class="va-console__profile-name">{{ p.name }}</span>
              <span v-if="(p.models || []).length" class="va-prov-count-chip">
                {{ (p.models || []).length }}
              </span>
            </div>
            <div class="va-console__profile-card-sub">
              <span class="va-console__provider-pill">{{ p.provider }}</span>
              <span v-if="p.maskedApiKey" class="va-console__model-id">{{ p.maskedApiKey }}</span>
            </div>
          </div>

          <p v-if="providers.length === 0 && !isCreatingProvider" class="va-console__empty-tip">
            {{ t('console.modelProfiles.noProviders') }}
          </p>
        </div>
      </div>

      <!-- ============ 右列：全部配置 ============ -->
      <div class="va-console__modal-right">
        <!-- ---------- 供应商凭证 ---------- -->
        <div class="va-settings__panel-heading">
          <p class="va-console__modal-sub">
            {{ t('console.modelProfiles.credentialDesc') }}
          </p>
        </div>

        <div class="va-console__form-row">
          <div class="va-console__form-group flex-1">
            <label class="va-console__label">{{ t('console.modelProfiles.providerName') }}</label>
            <input v-model="providerForm.name" class="va-console__input" type="text" :placeholder="t('console.modelProfiles.providerNamePlaceholder')" />
          </div>
          <div class="va-console__form-group flex-1">
            <label class="va-console__label">{{ t('console.modelProfiles.kind') }}</label>
            <VaSelect
              :model-value="providerForm.provider"
              :options="providerOptions"
              :label="t('console.modelProfiles.providerKindLabel')"
              @update:model-value="(v: unknown) => emit('provider-kind-change', Array.isArray(v) ? String(v[0] ?? '') : String(v))"
            />
          </div>
        </div>

        <div class="va-console__form-group">
          <label class="va-console__label"><Globe :size="12" /> {{ t('console.modelProfiles.baseUrl') }}</label>
          <input
            v-model="providerForm.baseUrl"
            class="va-console__input font-mono"
            type="text"
            :placeholder="t('console.modelProfiles.baseUrlPlaceholder')"
          />
        </div>

        <div class="va-console__form-group">
          <label class="va-console__label">
            <Key :size="12" /> {{ t('console.modelProfiles.apiKey') }}
            <span v-if="providerForm.maskedApiKey" class="va-console__profile-card-sub" style="margin-left: 6px">
              {{ t('console.modelProfiles.apiKeyConfigured', { key: providerForm.maskedApiKey }) }}
            </span>
          </label>
          <div class="va-console__input-with-action">
            <input
              v-model="providerForm.apiKey"
              class="va-console__input font-mono"
              :type="showApiKey ? 'text' : 'password'"
              :placeholder="providerForm.maskedApiKey ? t('console.modelProfiles.keepKeyPlaceholder') : 'sk-...'"
            />
            <button class="va-console__input-addon-btn" type="button" @click="emit('update:showApiKey', !showApiKey)">
              <EyeOff v-if="showApiKey" :size="14" />
              <Eye v-else :size="14" />
            </button>
          </div>
        </div>

        <div class="va-prov-actions">
          <button class="va-console__btn-ghost" type="button" @click="emit('save-provider')">
            {{ isCreatingProvider ? t('console.modelProfiles.createProvider') : t('console.modelProfiles.saveProvider') }}
          </button>
        </div>
        <p v-if="currentProviderNote" class="va-console__modal-sub" style="margin-top: 6px">
          {{ currentProviderNote }}
        </p>

        <!-- ---------- 该供应商下的模型 ---------- -->
        <div class="va-model-section">
          <div class="va-model-section__head">
            <span class="va-model-section__title">
              {{ t('console.modelProfiles.modelsOfProvider') }}
              <span class="va-model-section__count">{{ currentProviderModels.length }}</span>
            </span>
            <button
              class="va-console__btn-add-profile"
              type="button"
              @click="emit('create-model')"
            >
              <Plus :size="12" /> {{ t('console.modelProfiles.addModel') }}
            </button>
          </div>

          <!-- 模型清单 -->
          <div v-if="currentProviderModels.length" class="va-model-list">
            <div
              v-for="m in currentProviderModels"
              :key="m.id"
              class="va-model-row"
              :class="{ 'va-model-row--editing': m.id === editingModelId }"
            >
              <div class="va-model-row__main" @click="emit('edit-model', m)">
                <div class="va-model-row__info">
                  <span class="va-model-row__name">
                    {{ m.name }}
                    <span v-if="m.isDefault" class="va-console__default-chip">{{ t('console.modelProfiles.defaultChip') }}</span>
                  </span>
                  <span class="va-model-row__id">{{ m.model }}</span>
                  <!-- 最近一次探测结果内联（0.9：toast 易逝且常被遮挡，行内是稳定呈现） -->
                  <span
                    v-if="probeResults?.get(m.id)"
                    class="va-model-row__probe"
                    :class="probeResults.get(m.id)!.ok ? 'va-model-row__probe--ok' : 'va-model-row__probe--fail'"
                    :title="probeResults.get(m.id)!.error || t('console.modelProfiles.probeOkTitle', { ms: String(probeResults.get(m.id)!.latencyMs) })"
                  >
                    {{ probeResults.get(m.id)!.ok
                      ? t('console.modelProfiles.probeOk', { ms: String(probeResults.get(m.id)!.latencyMs) })
                      : t('console.modelProfiles.probeFail', { message: clipProbeError(probeResults.get(m.id)!.error) }) }}
                  </span>
                </div>
                <div class="va-model-row__badges">
                  <span v-for="b in badges(m)" :key="b" class="va-prov-badge">{{ b }}</span>
                </div>
                <button
                  class="va-model-row__edit"
                  type="button"
                  :title="testingProfileId === m.id ? t('console.modelProfiles.probing') : testingProfileId ? t('console.modelProfiles.otherProbing') : t('console.modelProfiles.quickTestTitle')"
                  :disabled="!!testingProfileId"
                  @click.stop="emit('test-model', m)"
                >
                  <Loader2 v-if="testingProfileId === m.id" :size="13" class="va-console__spin" />
                  <Zap v-else :size="13" />
                </button>
                <button class="va-model-row__edit" type="button">
                  <ChevronUp v-if="m.id === editingModelId" :size="13" />
                  <ChevronDown v-else :size="13" />
                </button>
                <button
                  class="va-model-row__del"
                  type="button"
                  :title="t('console.modelProfiles.deleteModelTitle')"
                  @click.stop="emit('delete-model', m.id)"
                >
                  <Trash2 :size="12" />
                </button>
              </div>
            </div>
          </div>

          <p v-else-if="!modelDraft" class="va-console__empty-tip">
            {{ isCreatingProvider ? t('console.modelProfiles.emptyCreating') : t('console.modelProfiles.emptyNoModels') }}
          </p>

          <!-- ---------- 内联编辑表单 ---------- -->
          <div v-if="modelDraft" class="va-model-editor">
            <div class="va-model-editor__head">
              <span class="va-model-editor__title">
                {{ isCreatingModel ? t('console.modelProfiles.addModel') : t('console.modelProfiles.editModel', { name: modelDraft.name || t('console.modelProfiles.unnamed') }) }}
              </span>
              <button class="va-model-editor__cancel" type="button" @click="emit('cancel-model-edit')">
                {{ t('console.modelProfiles.collapse') }}
              </button>
            </div>

            <div class="va-console__form-row">
              <div class="va-console__form-group flex-1">
                <label class="va-console__label">{{ t('console.modelProfiles.displayName') }}</label>
                <input v-model="modelDraft.name" class="va-console__input" type="text" :placeholder="t('console.modelProfiles.displayNamePlaceholder')" />
              </div>
              <div class="va-console__form-group flex-1">
                <label class="va-console__label">{{ t('console.modelProfiles.modelId') }}</label>
                <div class="va-console__model-input-row">
                  <!-- 打开供应商后自动拉取可用模型 → 列表选择（可搜索）；拉取失败/为空自动切手动输入兜底 -->
                  <VaSelect
                    v-if="!manualModelInput"
                    class="va-console__model-select"
                    :model-value="modelDraft.model || ''"
                    :options="modelOptions"
                    searchable
                    :disabled="isDiscovering"
                    :placeholder="isDiscovering ? t('console.modelProfiles.discoveringPlaceholder') : modelOptions.length ? t('console.modelProfiles.pickModelPlaceholder') : t('console.modelProfiles.noCandidatesPlaceholder')"
                    :label="t('console.modelProfiles.modelId')"
                    :invalid="!modelDraft.model?.trim()"
                    @update:model-value="(v: unknown) => v && emit('select-model', String(v))"
                  />
                  <input
                    v-else
                    v-model="modelDraft.model"
                    class="va-console__input font-mono"
                    type="text"
                    :placeholder="t('console.modelProfiles.modelIdPlaceholder')"
                    list="va-discovered-models"
                  />
                  <button
                    class="va-console__model-refresh-btn"
                    type="button"
                    :disabled="isDiscovering"
                    :title="t('console.modelProfiles.discoverTitle')"
                    @click="emit('discover')"
                  >
                    <Loader2 v-if="isDiscovering" :size="14" class="va-console__spin" />
                    <RefreshCw v-else :size="14" />
                  </button>
                </div>
                <button
                  type="button"
                  class="va-console__model-manual-toggle"
                  @click="onToggleManual"
                >
                  {{ manualModelInput ? t('console.modelProfiles.switchToList') : t('console.modelProfiles.switchToManual') }}
                </button>
                <datalist id="va-discovered-models">
                  <option v-for="d in discoveredModels" :key="d" :value="d" />
                </datalist>
              </div>
            </div>

            <!-- 能力元数据 -->
            <div class="va-cap-block">
              <div class="va-cap-block__title">
                <Sparkles :size="12" /> {{ t('console.modelProfiles.capabilitiesTitle') }}
                <span class="va-cap-block__hint">{{ t('console.modelProfiles.capabilitiesHint') }}</span>
                <button
                  v-if="modelDraft.id"
                  class="va-console__btn-ghost va-cap-block__verify"
                  type="button"
                  :disabled="isVerifyingCapabilities"
                  :title="t('console.modelProfiles.verifyTitle')"
                  @click="emit('verify-capabilities')"
                >
                  <Loader2 v-if="isVerifyingCapabilities" :size="12" class="va-console__spin" />
                  <CheckCircle2 v-else :size="12" />
                  {{ t('console.modelProfiles.verifyCapabilities') }}
                </button>
              </div>

              <!-- 验证结果三态（TASK-058） -->
              <ul v-if="capabilityVerdicts.length" class="va-cap-verdicts">
                <li
                  v-for="v in capabilityVerdicts"
                  :key="v.capability"
                  class="va-cap-verdict"
                  :data-ok="v.ok === true || undefined"
                  :data-fail="v.ok === false || undefined"
                  :title="v.detail"
                >
                  <span class="va-cap-verdict__mark">{{ v.ok === true ? "✓" : v.ok === false ? "✗" : "?" }}</span>
                  <span class="va-cap-verdict__name">{{ v.capability === "image" ? t('console.modelProfiles.capImage') : v.capability === "reasoning" ? t('console.modelProfiles.capReasoning') : v.capability }}</span>
                  <span class="va-cap-verdict__detail">{{ v.ok === false ? t('console.modelProfiles.verdictRejected') : v.ok === null ? t('console.modelProfiles.verdictUnknown') : t('console.modelProfiles.verdictPassed') }}</span>
                </li>
              </ul>

              <div class="va-console__form-row">
                <div class="va-console__form-group flex-1">
                  <label class="va-console__label">{{ t('console.modelProfiles.contextWindow') }}</label>
                  <input
                    v-model.number="modelDraft.contextWindow"
                    class="va-console__input font-mono"
                    type="number"
                    step="1000"
                    placeholder="128000"
                  />
                </div>
                <div class="va-console__form-group flex-1">
                  <label class="va-console__label">{{ t('console.modelProfiles.maxOutput') }}</label>
                  <input
                    v-model.number="modelDraft.capabilities!.maxOutputTokens"
                    class="va-console__input font-mono"
                    type="number"
                    step="1000"
                    :placeholder="t('console.modelProfiles.optionalPlaceholder')"
                  />
                </div>
              </div>

              <div class="va-console__form-group">
                <label class="va-console__label">{{ t('console.modelProfiles.inputModalities') }}</label>
                <div class="va-cap-chips">
                  <span class="va-cap-chip va-cap-chip--locked">{{ t('console.modelProfiles.modalityText') }}</span>
                  <button
                    v-for="opt in MODALITY_OPTIONS"
                    :key="opt.id"
                    class="va-cap-chip"
                    :class="{ 'va-cap-chip--on': modalityActive(opt.id) }"
                    type="button"
                    @click="emit('toggle-modality', opt.id)"
                  >
                    <ImageIcon v-if="opt.id === 'image'" :size="11" />
                    {{ opt.label }}
                  </button>
                </div>
              </div>

              <div class="va-cap-toggles">
                <button
                  class="va-cap-toggle"
                  :class="{ 'va-cap-toggle--on': reasoningOn() }"
                  type="button"
                  @click="emit('toggle-reasoning')"
                >
                  <Sparkles :size="12" />
                  <span>{{ t('console.modelProfiles.supportReasoning') }}</span>
                  <Check v-if="reasoningOn()" :size="12" class="va-cap-toggle__check" />
                </button>
                <button
                  class="va-cap-toggle"
                  :class="{ 'va-cap-toggle--on': toolsOn() }"
                  type="button"
                  @click="emit('toggle-tool-use')"
                >
                  <Wrench :size="12" />
                  <span>{{ t('console.modelProfiles.supportTools') }}</span>
                  <Check v-if="toolsOn()" :size="12" class="va-cap-toggle__check" />
                </button>
              </div>
            </div>

            <div class="va-console__form-row">
              <div class="va-console__form-group flex-1">
                <label class="va-console__label">
                  <Sliders :size="12" /> {{ t('console.modelProfiles.defaultTemp', { value: modelDraft.temperature ?? "" }) }}
                </label>
                <input
                  v-model.number="modelDraft.temperature"
                  class="va-console__range"
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                />
              </div>
              <div class="va-console__form-group flex-1">
                <div class="va-console__checkbox-row" style="margin-top: 22px">
                  <label class="va-console__checkbox-label">
                    <input v-model="modelDraft.isDefault" type="checkbox" />
                    <span>{{ t('console.modelProfiles.setGlobalDefault') }}</span>
                  </label>
                </div>
              </div>
            </div>

            <div class="va-model-editor__foot">
              <button class="va-console__btn-ghost" type="button" @click="emit('cancel-model-edit')">
                {{ t('console.modelProfiles.cancel') }}
              </button>
              <button class="va-console__btn-primary" type="button" @click="emit('save-model')">
                {{ isCreatingModel ? t('console.modelProfiles.add') : t('console.modelProfiles.save') }}
              </button>
            </div>
          </div>
        </div>

        <!-- 测试状态 -->
        <div
          v-if="testStatus"
          class="va-console__test-status-box"
          :class="{
            'va-console__test-status-box--ok': testStatus.ok,
            'va-console__test-status-box--err': !testStatus.ok,
          }"
        >
          <CheckCircle2 v-if="testStatus.ok" :size="14" />
          <AlertCircle v-else :size="14" />
          <span>{{ testStatus.message }}</span>
        </div>
      </div>
    </div>

    <!-- ============ 底栏 ============ -->
    <div class="va-console__modal-foot">
      <div class="va-console__foot-left">
        <button
          v-if="!isCreatingProvider && currentProvider"
          class="va-console__btn-delete-profile"
          type="button"
          @click="emit('delete-provider', currentProvider.id)"
        >
          <Trash2 :size="13" /> {{ t('console.modelProfiles.deleteProvider') }}
        </button>
      </div>

      <div class="va-console__foot-right">
        <button
          class="va-console__btn-ghost"
          :disabled="isTestingConnection || !modelDraft?.model?.trim()"
          :title="modelDraft?.model?.trim() ? t('console.modelProfiles.testTitle') : t('console.modelProfiles.testNeedModelTitle')"
          type="button"
          @click="emit('test')"
        >
          <Loader2 v-if="isTestingConnection" :size="13" class="va-console__spin" />
          <Zap v-else :size="13" />
          <span>{{ t('console.modelProfiles.testConnectivity') }}</span>
        </button>
        <button class="va-console__btn-ghost" type="button" @click="emit('close')">{{ t('console.modelProfiles.close') }}</button>
      </div>
    </div>
  </div>
</template>
