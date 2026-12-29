<script setup lang="ts">
/**
 * 特使完整执行过程查看器（envoy-orchestration-p1-design.md §4 增强）：
 * 数据源 = GET /api/envoy/missions/:id/replay（missions.db 子会话全量装配，
 * 与 GET /api/sessions/:id 同形状）——逐轮渲染 prompt/thought/content/卡片数/元信息。
 * 只读转录形态：不走消息流组件（卡片交互无意义），保真文本完整不截断。
 */
import { ref, watch } from "vue";
import { VaDialog, VaSkeleton } from "@vuagent/ui";
import { getEnvoyMissionReplay } from "../api/client";
import { useConsoleCopy } from "../locale";

const props = defineProps<{
  open: boolean;
  missionId: string;
  title: string;
}>();

const emit = defineEmits<{ (e: "update:open", v: boolean): void }>();

const { t } = useConsoleCopy();

const loading = ref(false);
const turns = ref<Array<Record<string, unknown>>>([]);
const loadError = ref<string | null>(null);

interface ReplayTurn {
  index: number;
  prompt: string;
  content: string;
  thought: string;
  status: string;
  finishReason: string;
  stepCount: number;
  durationSec: string;
  cardCount: number;
}

const parsed = ref<ReplayTurn[]>([]);

function turnField(t: Record<string, unknown>, key: string): string {
  return String(t[key] ?? "");
}

function parse(): void {
  parsed.value = turns.value.map((turn, i) => {
    const telemetry = turn.telemetry as { durationMs?: number } | undefined;
    const wallMs = Number(telemetry?.durationMs ?? 0);
    const cards = Array.isArray(turn.cards) ? turn.cards.length : 0;
    return {
      index: i + 1,
      prompt: turnField(turn, "prompt"),
      content: turnField(turn, "content"),
      thought: turnField(turn, "thought"),
      status: turnField(turn, "status"),
      finishReason: turnField(turn, "finishReason"),
      stepCount: typeof turn.stepCount === "number" ? turn.stepCount : 0,
      durationSec: wallMs > 0 ? `${Math.round(wallMs / 1000)}s` : "—",
      cardCount: cards,
    };
  });
}

watch(
  () => [props.open, props.missionId] as const,
  async ([open, id]) => {
    if (!open || !id) return;
    loading.value = true;
    loadError.value = null;
    turns.value = [];
    parsed.value = [];
    try {
      const session = await getEnvoyMissionReplay(id);
      turns.value = (session?.turns as Array<Record<string, unknown>> | undefined) ?? [];
      parse();
    } catch (err) {
      loadError.value = err instanceof Error ? err.message : String(err);
    } finally {
      loading.value = false;
    }
  },
  { immediate: true }
);

function close(): void {
  emit("update:open", false);
}
</script>

<template>
  <VaDialog
    :open="open"
    size="lg"
    :title="t('console.envoy.replayDialogTitle')"
    :aria-label="t('console.envoy.replayDialogTitle')"
    @update:open="(v: boolean) => (!v ? close() : undefined)"
  >
    <div class="va-envoy-replay__body">
      <p class="va-envoy-replay__mission">{{ title }}</p>

      <div v-if="loading" class="va-envoy-replay__loading">
        <VaSkeleton />
      </div>
      <p v-else-if="loadError" class="va-envoy__error">{{ loadError }}</p>

      <template v-else>
        <div v-for="turn in parsed" :key="turn.index" class="va-envoy-replay__turn">
          <div class="va-envoy-replay__turn-meta">
            {{ t('console.envoy.turnN', { n: turn.index }) }} ·
            {{ turn.status }}{{ turn.finishReason ? ` · ${turn.finishReason}` : '' }} ·
            {{ turn.stepCount }} {{ t('console.envoy.unitSteps') }} ·
            {{ turn.durationSec }}
          </div>

          <div v-if="turn.prompt" class="va-envoy-replay__prompt">{{ turn.prompt }}</div>

          <details v-if="turn.thought" class="va-envoy-replay__thought">
            <summary>{{ t('console.envoy.thoughtToggle') }}</summary>
            <pre class="va-envoy-replay__thought-body">{{ turn.thought }}</pre>
          </details>

          <div v-if="turn.content" class="va-envoy-replay__content">{{ turn.content }}</div>

          <div v-if="turn.cardCount > 0" class="va-envoy-replay__cards">
            {{ t('console.envoy.replayCards', { n: turn.cardCount }) }}
          </div>
        </div>

        <p v-if="parsed.length === 0" class="va-envoy__muted">
          {{ t('console.envoy.replayEmpty') }}
        </p>
      </template>
    </div>
  </VaDialog>
</template>

<style scoped>
.va-envoy-replay__body { max-height: 70vh; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; }
.va-envoy-replay__mission { font-size: 12px; opacity: .6; margin: 0; }
.va-envoy-replay__loading { padding: 12px 0; }
.va-envoy-replay__turn {
  border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  border-radius: var(--va-radius-s, 8px);
  padding: 10px 12px;
  background: var(--va-card, #ffffff);
}
.va-envoy-replay__turn-meta { font-size: 11px; opacity: .6; margin-bottom: 6px; }
.va-envoy-replay__prompt {
  font-size: 12.5px; font-weight: 600; white-space: pre-wrap;
  padding: 6px 10px; border-radius: var(--va-radius-xs, 4px);
  background: var(--va-bg-subtle, #efede7); margin-bottom: 6px;
}
.va-envoy-replay__thought summary {
  cursor: pointer; font-size: 11.5px; opacity: .6; margin-bottom: 4px;
}
.va-envoy-replay__thought-body {
  font-size: 12px; white-space: pre-wrap; opacity: .7;
  margin: 4px 0 6px; padding: 6px 10px;
  background: var(--va-bg-subtle, #efede7); border-radius: var(--va-radius-xs, 4px);
  max-height: 200px; overflow-y: auto;
}
.va-envoy-replay__content { font-size: 13px; white-space: pre-wrap; line-height: 1.6; }
.va-envoy-replay__cards { font-size: 11.5px; opacity: .6; margin-top: 6px; }
</style>
