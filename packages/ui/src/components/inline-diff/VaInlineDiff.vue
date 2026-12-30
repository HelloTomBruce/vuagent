<script setup lang="ts">
import { VaButton } from "../button";
import type { InlineDiffProps } from "./types";
import { useInlineDiff } from "./useInlineDiff";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = defineProps<InlineDiffProps>();

const emit = defineEmits<{ apply: [result: string] }>();

const {
  units,
  decisions,
  undoStack,
  changeIdx,
  pendingCount,
  toggle,
  acceptAll,
  rejectAll,
  undo,
  reset,
  apply,
} = useInlineDiff(props, { apply: (result) => emit("apply", result) });
</script>

<template>
  <div class="va-dif">
    <header v-if="props.title || changeIdx.length" class="va-dif__head">
      <h4 v-if="props.title" class="va-dif__title">{{ props.title }}</h4>
      <span v-if="changeIdx.length" class="va-dif__meta" role="status">
        {{ t('inlineDiff.decided', { decided: changeIdx.length - pendingCount, total: changeIdx.length }) }}
      </span>
    </header>

    <p class="va-dif__text">
      <template v-for="(u, i) in units" :key="i">
        <span v-if="u.same !== undefined" class="va-dif__same">{{ u.same }}</span>
        <button
          v-else
          class="va-dif__unit"
          type="button"
          :aria-pressed="decisions[i] ?? undefined"
          :data-state="decisions[i] === undefined ? 'pending' : decisions[i] ? 'accepted' : 'rejected'"
          :title="decisions[i] === undefined ? t('inlineDiff.hintPending') : decisions[i] ? t('inlineDiff.hintAccepted') : t('inlineDiff.hintRejected')"
          @click="toggle(i)"
        >
          <del v-if="u.del" class="va-dif__del">{{ u.del }}</del
          ><ins v-if="u.add" class="va-dif__add">{{ u.add }}</ins>
        </button>
      </template>
    </p>

    <footer v-if="changeIdx.length" class="va-dif__foot">
      <VaButton size="sm" class="va-dif__btn" type="button" :disabled="!undoStack.length" @click="undo">{{ t('inlineDiff.undo') }}</VaButton>
      <VaButton size="sm" class="va-dif__btn" type="button" :disabled="!pendingCount" @click="acceptAll">{{ t('inlineDiff.acceptAll') }}</VaButton>
      <VaButton size="sm" class="va-dif__btn" type="button" :disabled="!pendingCount" @click="rejectAll">{{ t('inlineDiff.rejectAll') }}</VaButton>
      <span class="va-dif__spacer" />
      <VaButton variant="ghost" size="sm" class="va-dif__btn" type="button" @click="reset">{{ t('inlineDiff.reset') }}</VaButton>
      <VaButton variant="primary" size="sm" class="va-dif__btn" type="button" :disabled="pendingCount > 0" @click="apply">
        {{ t('inlineDiff.apply') }}
      </VaButton>
    </footer>
    <p v-else class="va-dif__none">{{ t('inlineDiff.empty') }}</p>
  </div>
</template>

<style src="./VaInlineDiff.css"></style>
