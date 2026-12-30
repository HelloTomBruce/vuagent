<script setup lang="ts">
/**
 * VaInput 单行文本输入（主题 token 化；与 VaSelect 同族的表单原子件）。
 * 纯受控：值由 modelValue 持有，输入经 update:modelValue 回传。
 */
import { computed } from "vue";
import { useVaCopy } from "../../locale";
import type { InputEvents, InputProps } from "./types";

const props = withDefaults(defineProps<InputProps>(), {
  modelValue: "",
  type: "text",
  placeholder: undefined,
  disabled: false,
  readonly: false,
  invalid: false,
  size: "md",
  maxlength: undefined,
  clearable: false,
  ariaLabel: undefined,
});
const emit = defineEmits<InputEvents>();

const { t } = useVaCopy();

const rootClass = computed(() => [
  "va-input",
  `va-input--${props.size}`,
  {
    "va-input--disabled": props.disabled,
    "va-input--invalid": props.invalid,
  },
]);

function onInput(e: Event): void {
  const v = (e.target as HTMLInputElement).value;
  emit("update:modelValue", v);
  emit("input", v);
}
function onChange(e: Event): void {
  emit("change", (e.target as HTMLInputElement).value);
}
function clear(): void {
  emit("update:modelValue", "");
  emit("input", "");
  emit("change", "");
}
</script>

<template>
  <span :class="rootClass">
    <input
      class="va-input__field"
      :type="type"
      :value="modelValue"
      :placeholder="placeholder"
      :disabled="disabled"
      :readonly="readonly"
      :maxlength="maxlength"
      :aria-label="ariaLabel"
      :aria-invalid="invalid || undefined"
      @input="onInput"
      @change="onChange"
    />
    <button
      v-if="clearable && !disabled && !readonly && modelValue"
      class="va-input__clear"
      type="button"
      :aria-label="t('input.clear')"
      @click="clear"
    >
      ✕
    </button>
  </span>
</template>

<style src="./VaInput.css"></style>
