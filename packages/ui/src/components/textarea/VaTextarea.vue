<script setup lang="ts">
/** VaTextarea 多行文本输入（主题 token 化；与 VaInput 同族） */
import type { TextareaEvents, TextareaProps } from "./types";

const props = withDefaults(defineProps<TextareaProps>(), {
  modelValue: "",
  placeholder: undefined,
  disabled: false,
  readonly: false,
  invalid: false,
  rows: 3,
  maxlength: undefined,
  resize: "vertical",
  ariaLabel: undefined,
});
const emit = defineEmits<TextareaEvents>();

function onInput(e: Event): void {
  const v = (e.target as HTMLTextAreaElement).value;
  emit("update:modelValue", v);
  emit("input", v);
}
function onChange(e: Event): void {
  emit("change", (e.target as HTMLTextAreaElement).value);
}
</script>

<template>
  <textarea
    class="va-textarea"
    :class="{ 'va-textarea--disabled': disabled, 'va-textarea--invalid': invalid }"
    :value="modelValue"
    :placeholder="placeholder"
    :disabled="disabled"
    :readonly="readonly"
    :rows="rows"
    :maxlength="maxlength"
    :style="{ resize }"
    :aria-label="ariaLabel"
    :aria-invalid="invalid || undefined"
    @input="onInput"
    @change="onChange"
  />
</template>

<style src="./VaTextarea.css"></style>
