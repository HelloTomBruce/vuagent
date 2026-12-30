<script setup lang="ts">
/**
 * VaRadioGroup 单选组（原生 radio + 库内主题 token；对齐修复原生默认 margin
 * 导致的圈圈与文案错位——组内统一 margin:0 + flex 居中）。
 */
import { computed } from "vue";
import type { RadioGroupEvents, RadioGroupProps } from "./types";

const props = withDefaults(defineProps<RadioGroupProps>(), {
  modelValue: "",
  disabled: false,
  direction: "vertical",
  ariaLabel: undefined,
});
const emit = defineEmits<RadioGroupEvents>();

const rootClass = computed(() => [
  "va-rg",
  `va-rg--${props.direction}`,
  { "va-rg--disabled": props.disabled },
]);

function pick(value: string): void {
  if (props.disabled || value === props.modelValue) return;
  emit("update:modelValue", value);
  emit("change", value);
}
</script>

<template>
  <div :class="rootClass" role="radiogroup" :aria-label="ariaLabel">
    <label
      v-for="opt in options"
      :key="opt.value"
      class="va-rg__item"
    >
      <input
        type="radio"
        class="va-rg__radio"
        :value="opt.value"
        :checked="modelValue === opt.value"
        :disabled="disabled"
        :aria-label="opt.label"
        @change="pick(opt.value)"
      />
      <span class="va-rg__label">{{ opt.label }}</span>
    </label>
  </div>
</template>

<style src="./VaRadioGroup.css"></style>
