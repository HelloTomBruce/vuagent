<script setup lang="ts">
import { VaButton } from "../button";
import { computed, ref, useTemplateRef } from "vue";
import type { StepperFormEvents, StepperFormProps } from "./types";
import { VaProgressTracker } from "../progress-tracker";
import { useShake } from "../../composables/useShake";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = defineProps<StepperFormProps>();

const emit = defineEmits<StepperFormEvents>();

/* 受控优先，touched 哨兵回落 defaultStep */
const touched = ref(false);
const innerStep = ref(props.defaultStep ?? 0);
const step = computed(() =>
  props.step !== undefined || touched.value ? props.step ?? 0 : innerStep.value,
);

const isLast = computed(() => step.value === props.steps.length - 1);

/* 校验失败反馈：宿主在 @next/@submit 里发现校验未过时调用，步骤体横向微振一次
   （motion.css .va-shake 标准；reduced-motion 自动不播，错误语义仍需宿主以文案披露） */
const stepEl = useTemplateRef<HTMLElement>("sfStepEl");
const { shake } = useShake(stepEl);

function setStep(v: number) {
  touched.value = true;
  innerStep.value = v;
  emit("update:step", v);
}

function goNext() {
  if (props.nextDisabled || props.submitting) return;
  const prev = step.value;
  if (isLast.value) {
    emit("submit", prev);
    return;
  }
  emit("next", prev);
  setStep(prev + 1);
}

function goBack() {
  if (step.value <= 0) return;
  const prev = step.value;
  emit("back", prev);
  setStep(prev - 1);
}

defineExpose({ shake });
</script>

<template>
  <form class="va-sf" @submit.prevent="goNext">
    <VaProgressTracker
      class="va-sf__tracker"
      :steps="steps.map((s) => ({ label: s.title }))"
      :current="step"
      @select="(i) => i < step && setStep(i)"
    />

    <p v-if="steps[step]?.description" class="va-sf__desc">{{ steps[step]!.description }}</p>

    <!-- 每步内容：宿主用 <template #step-{id}> 提供对应内容。
         步进切换 out-in 过渡（TASK-107）：走 motion.css 统一协议
         （.va-exit-up 离场 → .va-enter-up 上浮入场），reduced-motion 由
         motion.css 媒体块降级为纯 fade。 -->
    <div class="va-sf__body">
      <Transition
        mode="out-in"
        enter-active-class="va-enter-up"
        leave-active-class="va-exit-up"
      >
        <div ref="sfStepEl" :key="steps[step]?.id ?? step" class="va-sf__step">
          <slot :name="`step-${steps[step]?.id}`" :step="step" />
        </div>
      </Transition>
    </div>

    <footer class="va-sf__foot">
      <VaButton class="va-sf__btn"
       
        type="button"
        :disabled="step <= 0"
        @click="goBack"
      >{{ props.backLabel ?? t('stepperForm.back') }}</VaButton>
      <span class="va-sf__spacer" />
      <span class="va-sf__pos">{{ step + 1 }} / {{ steps.length }}</span>
      <VaButton variant="accent" class="va-sf__btn"
       
        type="submit"
        :disabled="props.nextDisabled || props.submitting"
      >
        {{ isLast ? (props.submitting ? t('stepperForm.submitting') : (props.finishLabel ?? t('stepperForm.submit'))) : (props.nextLabel ?? t('stepperForm.next')) }}
      </VaButton>
    </footer>
  </form>
</template>

<style src="./VaStepperForm.css"></style>
