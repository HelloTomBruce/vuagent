<script setup lang="ts">
import { computed, ref, useTemplateRef } from "vue";
import { Check, ChevronDown, FileText, Loader2, Paperclip, Shield, X, Zap } from "@lucide/vue";
import type { ComposerEvents, ComposerProps } from "./types";
import { useComposer } from "./useComposer";
import { VaModelPicker } from "../model-picker";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = withDefaults(defineProps<ComposerProps>(), {
  text: undefined,
  placeholder: undefined,
  disabled: false,
  busy: false,
  maxHeight: 160,
  allowEmpty: false,
  models: () => [],
  model: "",
  permissions: () => [],
  permission: "",
  attachable: false,
  uploading: false,
  attachments: () => [],
  mentionPaths: () => [],
});

const text = defineModel<string>("text", { default: "" });

const emit = defineEmits<ComposerEvents>();

const area = useTemplateRef<HTMLTextAreaElement>("area");
const { composing, onInput, submit, onKeydown } = useComposer(props, text, area, {
  send: (t) => emit("send", t),
});

/* ---------- 模型 / 权限 seat（G21/G22） ---------- */
const currentModel = computed(() => props.model || props.models[0]?.id || "");
const currentPermission = computed(() => props.permission || props.permissions[0]?.id || "");
const permOpen = ref(false);
function togglePerm() {
  permOpen.value = !permOpen.value;
}
function pickPermission(id: string) {
  if (id !== currentPermission.value) emit("update:permission", id);
  permOpen.value = false;
}
/** ComposerModelOption → ModelItem（VaModelPicker 承载模型 seat，键盘可导航） */
const mpModels = computed(() =>
  props.models.map((m) => ({
    id: m.id,
    name: m.label,
    tag: m.meta,
    provider: m.provider,
    model: m.model,
  }))
);
function onModelPicked(id: string) {
  if (id !== currentModel.value) emit("update:model", id);
}
const modelLabel = computed(() => props.models.find((m) => m.id === currentModel.value)?.label ?? currentModel.value);
const permLabel = computed(() => props.permissions.find((p) => p.id === currentPermission.value)?.label ?? currentPermission.value);

/* ---------- @引用 高亮（G23 增强）：明文 textarea 无法给子串上色，
   用同排版背板铺底色、文本框透明叠在上层实现 ---------- */
const backdrop = useTemplateRef<HTMLElement>("backdrop");

/** 可高亮的引用路径集合（宿主传入工作区文件路径；@path 命中即铺底色） */
const mentionSet = computed(() => new Set(props.mentionPaths ?? []));

function escapeHtml(input: string): string {
  return input.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const highlightedHtml = computed(() => {
  const value = text.value;
  if (!value) return "";
  const set = mentionSet.value;
  // 无引用路径时退化为纯转义（背板仍需存在以保持行高一致）
  if (set.size === 0) return escapeHtml(value);

  let out = "";
  let cursor = 0;
  const tokenRe = /@[^\s@]+/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(value)) !== null) {
    if (!set.has(m[0].slice(1))) continue;
    out += escapeHtml(value.slice(cursor, m.index));
    out += `<mark class="va-cmp__hl">${escapeHtml(m[0])}</mark>`;
    cursor = m.index + m[0].length;
  }
  out += escapeHtml(value.slice(cursor));
  return out;
});

/** 文本框内部滚动时，背板跟随（内容封顶 maxHeight 后必然出现滚动错位） */
function onAreaScroll() {
  const el = area.value;
  const bd = backdrop.value;
  if (!el || !bd) return;
  bd.scrollTop = el.scrollTop;
  bd.scrollLeft = el.scrollLeft;
}

/* ---------- 附件（G23）：回形针 / 拖拽 / 粘贴 ---------- */
const fileInput = useTemplateRef<HTMLInputElement>("file");
const dragging = ref(false);
function onPickFiles() {
  if (props.disabled || props.uploading) return;
  fileInput.value?.click();
}
function onFileChange(e: Event) {
  const files = (e.target as HTMLInputElement).files;
  if (files?.length) emit("filesSelected", Array.from(files));
  (e.target as HTMLInputElement).value = "";
}
function onDrop(e: DragEvent) {
  dragging.value = false;
  if (!props.attachable || props.disabled) return;
  const files = e.dataTransfer?.files;
  if (files?.length) emit("filesSelected", Array.from(files));
}
function onPaste(e: ClipboardEvent) {
  if (!props.attachable || props.disabled) return;
  const files = e.clipboardData?.files;
  if (files?.length) {
    e.preventDefault();
    emit("filesSelected", Array.from(files));
  }
}

function fmtSize(n?: number): string {
  if (!n && n !== 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** 宿主聚焦输入区（如新建会话后自动聚焦） */
defineExpose({
  focus: () => area.value?.focus(),
});
</script>

<template>
  <div
    class="va-cmp"
    :class="{ 'va-cmp--busy': props.busy, 'va-cmp--drag': dragging }"
    @dragover.prevent="dragging = props.attachable"
    @dragleave="dragging = false"
    @drop="onDrop"
  >
    <!-- 附件 rail（G23） -->
    <div v-if="props.attachments.length" class="va-cmp__atts">
      <span v-for="a in props.attachments" :key="a.id" class="va-cmp__att">
        <img v-if="a.kind === 'image' && a.previewUrl" class="va-cmp__att-thumb" :src="a.previewUrl" alt="" />
        <FileText v-else :size="13" aria-hidden="true" />
        <span class="va-cmp__att-name" :title="a.name">{{ a.name }}</span>
        <span v-if="a.size !== undefined" class="va-cmp__att-size">{{ fmtSize(a.size) }}</span>
        <button class="va-cmp__att-x" type="button" :aria-label="t('composer.removeAttachment', { name: a.name })" @click="emit('removeAttachment', a.id)">
          <X :size="11" aria-hidden="true" />
        </button>
      </span>
    </div>

    <div v-if="$slots.prefix" class="va-cmp__prefix"><slot name="prefix" /></div>
    <div class="va-cmp__input-wrap">
      <!-- 高亮背板：与 textarea 同字同排版，仅给 @引用 令牌铺底色（文字透明，不重影） -->
      <div ref="backdrop" class="va-cmp__backdrop" aria-hidden="true" v-html="highlightedHtml" />
      <textarea
        ref="area"
        class="va-cmp__area"
        :value="text"
        :placeholder="props.placeholder ?? t('composer.placeholder')"
        :disabled="props.disabled"
        rows="1"
        @input="onInput"
        @keydown="onKeydown"
        @compositionstart="composing = true"
        @compositionend="composing = false"
        @paste="onPaste"
        @scroll="onAreaScroll"
      />
    </div>
    <div class="va-cmp__foot">
      <div class="va-cmp__actions">
        <slot name="actions" />

        <!-- 模型 seat（G21）：VaModelPicker 承载（键盘可导航；trigger 插槽保座位样式） -->
        <VaModelPicker
          v-if="props.models.length"
          class="va-cmp__seat-wrap"
          :models="mpModels"
          :selected="currentModel"
          align="left"
          :aria-label="t('composer.switchModel', { model: modelLabel })"
          @update:selected="onModelPicked"
        >
          <template #trigger="{ open, toggle }">
            <button class="va-cmp__seat" type="button" :aria-expanded="open" :aria-label="t('composer.switchModel', { model: modelLabel })" :disabled="props.disabled" @click.stop="toggle">
              <Zap :size="12" aria-hidden="true" />
              <span class="va-cmp__seat-label">{{ modelLabel }}</span>
              <ChevronDown :size="11" aria-hidden="true" />
            </button>
          </template>
        </VaModelPicker>

        <!-- 权限 seat（G22） -->
        <span v-if="props.permissions.length" class="va-cmp__seat-wrap">
          <button class="va-cmp__seat" type="button" :aria-label="t('composer.permissionPreset', { preset: permLabel })" :disabled="props.disabled" @click.stop="togglePerm">
            <Shield :size="12" aria-hidden="true" />
            <span class="va-cmp__seat-label">{{ permLabel }}</span>
            <ChevronDown :size="11" aria-hidden="true" />
          </button>
          <div v-if="permOpen" class="va-cmp__menu" role="menu" :aria-label="t('composer.permissionMenu')">
            <button
              v-for="p in props.permissions"
              :key="p.id"
              class="va-cmp__menu-row"
              type="button"
              role="menuitem"
              :data-active="p.id === currentPermission || undefined"
              @click.stop="pickPermission(p.id)"
            >
              <Check v-if="p.id === currentPermission" :size="13" aria-hidden="true" />
              <span v-else class="va-cmp__menu-gap" aria-hidden="true" />
              <span class="va-cmp__menu-col">
                <span class="va-cmp__menu-name">{{ p.label }}</span>
                <span v-if="p.desc" class="va-cmp__menu-desc">{{ p.desc }}</span>
              </span>
            </button>
          </div>
        </span>

        <!-- 附件入口（G23） -->
        <button v-if="props.attachable" class="va-cmp__seat va-cmp__seat--icon" type="button" :aria-label="t('composer.uploadAttachment')" :title="t('composer.uploadAttachmentHint')" :disabled="props.disabled || props.uploading" @click="onPickFiles">
          <Loader2 v-if="props.uploading" :size="12" class="va-cmp__spin" aria-hidden="true" />
          <Paperclip v-else :size="12" aria-hidden="true" />
        </button>
        <input ref="file" class="va-cmp__file" type="file" multiple hidden @change="onFileChange" />

        <!-- 尾部操作区（宿主注入；靠右贴发送钮，如三点更多菜单） -->
        <div v-if="$slots.trailing" class="va-cmp__trailing">
          <slot name="trailing" />
        </div>
      </div>
      <!-- busy：发送钮变为停止钮（运行中断）；空闲：正常发送 -->
      <button v-if="props.busy" class="va-cmp__send va-cmp__send--stop" type="button" :aria-label="t('composer.stop')" :title="t('composer.stopHint')" @click="emit('stop')">
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <rect x="7" y="7" width="10" height="10" rx="1.5" />
        </svg>
      </button>
      <button v-else class="va-cmp__send" type="button" :disabled="props.disabled || (!props.allowEmpty && !text.trim())" :aria-label="t('composer.send')" @click="submit">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style src="./VaComposer.css"></style>
