<script setup lang="ts">
/**
 * 「特使」tab（envoy-orchestration-p1-design.md §4）：
 * 主从布局——左列特使台账（六态徽标），右列详情（任务/询问卡/结果/完整回放/策略审计）。
 * 数据面跨库只读 missions.db；tab 激活时 3s 轮询（状态翻转靠轮询捕获，SSE 转推后置）。
 * 无代批按钮（设计拍板：审批完全由派发方承担）——询问卡纯展示。
 */
import { computed, ref, watch, onBeforeUnmount } from "vue";
import { vaConfirm, vaToaster } from "@vuagent/ui";
import { Pause, Play, Square, Trash2, ScrollText } from "@lucide/vue";
import EnvoyReplayDialog from "./EnvoyReplayDialog.vue";
import { useConsoleCopy } from "../locale";
import {
  listEnvoyMissions,
  getEnvoyMission,
  envoyMissionAction,
  deleteEnvoyMission,
  streamEnvoyMission,
  type EnvoyMissionItem,
  type EnvoyMissionDetail,
} from "../api/client";

const props = defineProps<{ sessionId: string; active: boolean }>();

const { t } = useConsoleCopy();

const missions = ref<EnvoyMissionItem[]>([]);
const selectedId = ref<string | null>(null);
const detail = ref<EnvoyMissionDetail | null>(null);
const error = ref<string | null>(null);
let timer: ReturnType<typeof setInterval> | undefined;

/** 排序：询问中 > 运行中 > 暂停 > 终态（终态按结束时间倒序） */
function sortScore(m: EnvoyMissionItem): number {
  if (m.pendingAnswer) return 3;
  if (m.status === "running") return 2;
  if (m.status === "paused") return 1;
  return 0;
}
const sorted = computed(() =>
  [...missions.value].sort((a, b) => {
    const d = sortScore(b) - sortScore(a);
    if (d !== 0) return d;
    return (b.finishedAt ?? b.startedAt ?? 0) - (a.finishedAt ?? a.startedAt ?? 0);
  })
);

async function refreshList(): Promise<void> {
  if (!props.sessionId) return;
  const res = await listEnvoyMissions(props.sessionId);
  if (res) {
    missions.value = res.missions;
    error.value = null;
    // 选中项被删（级联）时回落
    if (selectedId.value && !missions.value.some((m) => m.id === selectedId.value)) {
      selectedId.value = null;
      detail.value = null;
      liveUnsubscribe?.();
      liveUnsubscribe = undefined;
    }
    // 无选中（切页首进/选中项被删回落）→ 默认选中排序后的第一个（用户拍板）
    if (!selectedId.value && sorted.value.length > 0) {
      await select(sorted.value[0]!.id);
    }
  }
}

async function select(id: string): Promise<void> {
  selectedId.value = id;
  detail.value = null;
  promptExpanded.value = false;
  // 挂载实时事件流——只作状态变更触发器（轮结束/中止/终态报告 → 刷新详情与列表），
  // 事件本体不进消息区也不留前端缓冲（2026-12-25 拍板：通知渲染不需要，观测面走轮询+详情）。
  // 注意事件名是 harness stream 平面的 turn_end（turn_finish 是 ops/event-sink 遥测平面，
  // 子进程 stdout 里不存在——监听它等于刷新永不触发）。
  liveUnsubscribe?.();
  liveUnsubscribe = streamEnvoyMission(id, (event) => {
    const e = event as { type?: string; reportVersion?: string };
    if (e.type === "turn_end" || e.type === "aborted" || typeof e.reportVersion === "string") {
      void refreshDetail();
      void refreshList();
    }
  });
  await refreshDetail();
}

async function refreshDetail(): Promise<void> {
  if (!selectedId.value) return;
  const res = await getEnvoyMission(selectedId.value);
  if (res) detail.value = res;
}

/** 操作在途状态：按钮 loading + 同行动作互斥（2026-12-24 用户反馈） */
const acting = ref<{ id: string; action: string } | null>(null);
function isActing(id: string, action?: string): boolean {
  return acting.value?.id === id && (action === undefined || acting.value?.action === action);
}

async function runAction(
  id: string,
  action: "pause" | "resume" | "cancel"
): Promise<void> {
  if (acting.value) return; // 同一时刻仅一个在途操作（防重入/防连点）
  acting.value = { id, action };
  try {
    const result = await envoyMissionAction(id, action);
    if (!result.ok) {
      // 静默 false 是排障黑洞（2026-12-24 用户实测反馈）：失败必须可见
      vaToaster.add({
        title: t(`console.envoy.actionFailed.${action}`),
        description: result.message ?? result.code,
        kind: "warning",
      });
      return;
    }
    await refreshList();
    // 状态及时更新：选中的详情徽标即时翻转，不等 3s 轮询
    if (selectedId.value === id) await refreshDetail();
  } finally {
    acting.value = null;
  }
}

async function onDelete(m: EnvoyMissionItem): Promise<void> {
  // 删除不可逆（审计记录级联清理）——模态确认（VaConfirmHost 宿主已挂于 Console.vue）
  const ok = await vaConfirm({
    title: t("console.envoy.delete"),
    description: t("console.envoy.confirmDelete", { title: m.title || m.id }),
    confirmText: t("console.envoy.delete"),
    cancelText: t("console.envoy.cancel"),
    tone: "danger",
    icon: true,
  });
  if (!ok) return;
  if (acting.value) return;
  acting.value = { id: m.id, action: "delete" };
  try {
    const result = await deleteEnvoyMission(m.id);
    if (!result.ok) {
      vaToaster.add({
        title: t("console.envoy.actionFailed.delete"),
        description: result.message ?? result.code,
        kind: "warning",
      });
      return;
    }
    if (selectedId.value === m.id) {
      selectedId.value = null;
      detail.value = null;
    }
    await refreshList();
  } finally {
    acting.value = null;
  }
}

watch(
  () => [props.active, props.sessionId] as const,
  ([active]) => {
    if (timer) {
      clearInterval(timer);
      timer = undefined;
    }
    if (active && props.sessionId) {
      void refreshList();
      timer = setInterval(() => void refreshList(), 3_000);
    } else {
      missions.value = [];
      selectedId.value = null;
      detail.value = null;
    }
  },
  { immediate: true }
);
onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
  liveUnsubscribe?.();
});

const selectedLive = computed<EnvoyMissionItem | undefined>(
  () => missions.value.find((m) => m.id === selectedId.value) ?? undefined
);
const detailMission = computed(() => detail.value?.mission ?? selectedLive.value);
const showAsk = computed(
  () =>
    (detailMission.value?.pendingAnswer ?? false) ||
    (detailMission.value?.escalations ?? []).some((e) => !e.resolved)
);
const pendingEscalation = computed(() =>
  (detailMission.value?.escalations ?? []).find((e) => !e.resolved)
);



function stateKey(m: EnvoyMissionItem): string {
  if (m.pendingAnswer) return "pending";
  switch (m.status) {
    case "running":
      return "running";
    case "paused":
      return "paused";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "budget_exhausted":
      return "budget";
    case "cancelled":
      return "cancelled";
    default:
      return "running";
  }
}

function stateLabel(m: EnvoyMissionItem): string {
  return t(`console.envoy.state.${stateKey(m)}`);
}

function relTime(ts?: number): string {
  if (!ts) return "";
  const diff = Date.now() - ts;
  if (diff < 60_000) return t("console.envoy.justNow");
  if (diff < 3_600_000) return t("console.envoy.minutesAgo", { n: Math.floor(diff / 60_000) });
  return t("console.envoy.hoursAgo", { n: Math.floor(diff / 3_600_000) });
}

/** 任务 prompt 折叠态（详情重排：超短行数默认收起，点展开） */
const promptExpanded = ref(false);
/** 实时事件流订阅句柄（只作状态变更触发器，不留事件缓冲——见 select() 注释） */
let liveUnsubscribe: (() => void) | undefined;
/** 完整执行过程查看器开关 */
const replayOpen = ref(false);
const missionPrompt = computed(() => {
  const raw = (detailMission.value as unknown as { envelope?: { mission?: { prompt?: string } } })
    .envelope?.mission?.prompt;
  return raw || "";
});
const promptLong = computed(() => missionPrompt.value.length > 240 || missionPrompt.value.split("\n").length > 5);

function isTerminalStatus(s: unknown): boolean {
  return ["completed", "failed", "cancelled", "budget_exhausted", "approval_denied"].includes(String(s));
}

/** 预算 → chips（信息条：可扫读的独立小徽章替代 · 连接长串） */
function budgetChipList(m: EnvoyMissionItem): string[] {
  const b = (m as unknown as { envelope?: { mission?: { budget?: Record<string, unknown> } } })
    .envelope?.mission?.budget;
  if (!b) return [];
  return [
    `≤${b.maxSteps ?? "—"} ${t("console.envoy.unitSteps")}`,
    `${b.maxRunTokens ?? "—"} tok`,
    `${Math.round(Number(b.timeoutMs ?? 0) / 60_000)} min`,
    `$${b.maxCostUsd ?? "—"}`,
  ];
}

/** metrics → chips */
function metricChipList(metrics: Record<string, unknown> | undefined): string[] {
  if (!metrics) return [];
  const wall = Number(metrics.wallMs ?? 0);
  return [
    `${metrics.steps ?? 0} ${t("console.envoy.unitSteps")}`,
    `tok ${metrics.tokensIn ?? 0}/${metrics.tokensOut ?? 0}`,
    wall > 0 ? `${Math.round(wall / 1000)}s` : "—",
    `$${metrics.costUsd ?? 0}`,
  ];
}

/** 审计裁决徽标：approve=绿 / deny=红 / 其他=灰（moot 等扩展值优雅降级） */
function decisionKind(d: unknown): "approve" | "deny" | "other" {
  if (d === "approve") return "approve";
  if (d === "deny") return "deny";
  return "other";
}
function decisionLabel(d: unknown): string {
  if (d === "approve") return t("console.envoy.approve");
  if (d === "deny") return t("console.envoy.deny");
  if (d === "moot") return t("console.envoy.moot");
  return String(d ?? "—");
}
</script>

<template>
  <div class="va-envoy">
    <template v-if="missions.length > 0">
      <ul class="va-envoy__list">
        <li
          v-for="m in sorted"
          :key="m.id"
          class="va-envoy__row"
          :class="[`va-envoy__row--${stateKey(m)}`, { 'is-selected': m.id === selectedId }]"
          @click="select(m.id)"
        >
          <span class="va-envoy__badge" :class="`va-envoy__badge--${stateKey(m)}`">
            {{ stateLabel(m) }}
          </span>
          <span class="va-envoy__row-title">{{ m.title || m.id }}</span>
          <!-- hover-ops（对齐会话列表交互）：图标操作浮现，时间让位 -->
          <span class="va-envoy__ops" @click.stop>
            <button
              v-if="m.status === 'running' && !m.pendingAnswer"
              class="va-envoy__op"
              type="button"
              :title="t('console.envoy.pause')"
              :disabled="isActing(m.id)"
              @click="runAction(m.id, 'pause')"
            >
              <span v-if="isActing(m.id, 'pause')" class="va-envoy__spin" />
              <Pause v-else :size="13" />
            </button>
            <button
              v-if="m.status === 'paused'"
              class="va-envoy__op"
              type="button"
              :title="t('console.envoy.resume')"
              :disabled="isActing(m.id)"
              @click="runAction(m.id, 'resume')"
            >
              <span v-if="isActing(m.id, 'resume')" class="va-envoy__spin" />
              <Play v-else :size="13" />
            </button>
            <button
              v-if="!isTerminalStatus(m.status)"
              class="va-envoy__op va-envoy__op--danger"
              type="button"
              :title="t('console.envoy.cancel')"
              :disabled="isActing(m.id)"
              @click="runAction(m.id, 'cancel')"
            >
              <span v-if="isActing(m.id, 'cancel')" class="va-envoy__spin" />
              <Square v-else :size="13" />
            </button>
            <button
              v-if="isTerminalStatus(m.status)"
              class="va-envoy__op va-envoy__op--danger"
              type="button"
              :title="t('console.envoy.delete')"
              :disabled="isActing(m.id)"
              @click="onDelete(m)"
            >
              <span v-if="isActing(m.id, 'delete')" class="va-envoy__spin" />
              <Trash2 v-else :size="13" />
            </button>
          </span>
          <span class="va-envoy__row-meta">{{ relTime(m.finishedAt ?? m.startedAt) }}</span>
        </li>
      </ul>

      <div v-if="detailMission" class="va-envoy__detail">
        <!-- 头部：状态 + 标题 + 工作区（操作已移至列表行 hover 图标） -->
        <header class="va-envoy__head">
          <span class="va-envoy__badge" :class="`va-envoy__badge--${stateKey(detailMission)}`">
            {{ stateLabel(detailMission) }}
          </span>
          <strong class="va-envoy__head-title">{{ detailMission.title || detailMission.id }}</strong>
          <button
            class="va-envoy__replay-btn"
            type="button"
            :title="t('console.envoy.replayOpen')"
            @click="replayOpen = true"
          >
            <ScrollText :size="13" />
            {{ t('console.envoy.replayOpen') }}
          </button>
          <span class="va-envoy__head-time">{{ relTime(detailMission.finishedAt ?? detailMission.startedAt) }}</span>
          <code class="va-envoy__head-ws" :title="detailMission.workspacePath">
            {{ detailMission.workspacePath }}
          </code>
        </header>

        <!-- 结果摘要（终态置顶——用户最关心干了什么）+ 产物清单（结论契约） -->
        <section v-if="detailMission.report" class="va-envoy__result">
          <p class="va-envoy__summary">{{ detailMission.report.summary || t('console.envoy.noResultYet') }}</p>
          <div
            v-if="(detailMission.report.artifacts ?? []).length > 0"
            class="va-envoy__artifacts"
          >
            <div
              v-for="a in detailMission.report.artifacts"
              :key="a.path"
              class="va-envoy__artifact"
              :title="a.path"
            >
              <span class="va-envoy__artifact-kind">{{ a.kind || 'file' }}</span>
              <code class="va-envoy__artifact-path">{{ a.path }}</code>
            </div>
          </div>
          <p v-if="detailMission.report.error" class="va-envoy__error">
            {{ detailMission.report.error.code }}: {{ detailMission.report.error.message }}
          </p>
        </section>

        <!-- 任务（折叠：超过 5 行收起，点展开） -->
        <section class="va-envoy__task">
          <h4 class="va-envoy__sec-title">{{ t('console.envoy.task') }}</h4>
          <p class="va-envoy__prompt" :class="{ 'va-envoy__prompt--clamped': promptLong && !promptExpanded }">
            {{ missionPrompt || '—' }}
          </p>
          <button
            v-if="promptLong"
            class="va-envoy__fold-link"
            type="button"
            @click="promptExpanded = !promptExpanded"
          >
            {{ promptExpanded ? t('console.envoy.collapse') : t('console.envoy.expand') }}
          </button>
        </section>

        <!-- 元信息 chips：预算 + 实测，一行扫读 -->
        <div
          v-if="budgetChipList(detailMission).length > 0 || metricChipList(detailMission.report?.metrics).length > 0"
          class="va-envoy__chips"
        >
          <span v-for="(c, i) in budgetChipList(detailMission)" :key="`b${i}`" class="va-envoy__chip">{{ c }}</span>
          <span
            v-for="(c, i) in metricChipList(detailMission.report?.metrics)"
            :key="`m${i}`"
            class="va-envoy__chip va-envoy__chip--metric"
          >
            {{ c }}
          </span>
        </div>

        <!-- 未决询问卡（唯一高亮块） -->
        <section v-if="showAsk && pendingEscalation" class="va-envoy__ask">
          <p class="va-envoy__ask-tool">
            {{ pendingEscalation.tool }}
            <code class="va-envoy__ask-args">{{ JSON.stringify(pendingEscalation.args).slice(0, 200) }}</code>
          </p>
          <small>{{ t('console.envoy.askForwarded') }}</small>
        </section>

        <!-- 策略审计（紧凑行列表：裁决徽标 + 工具 + 理由，替代原 table 与重复的已裁决询问区） -->
        <section v-if="(detailMission.escalations ?? []).length > 0" class="va-envoy__audit">
          <h4 class="va-envoy__sec-title">{{ t('console.envoy.audit') }}</h4>
          <div v-for="e in detailMission.escalations" :key="e.actionId" class="va-envoy__audit-row">
            <span class="va-envoy__decision" :class="`va-envoy__decision--${decisionKind(e.decision)}`">
              {{ decisionLabel(e.decision) }}
            </span>
            <span class="va-envoy__audit-tool">{{ e.tool }}</span>
            <span class="va-envoy__audit-reason" :title="(e as unknown as { reason?: string }).reason ?? e.note ?? ''">
              {{ (e as unknown as { reason?: string }).reason ?? e.note ?? '—' }}
            </span>
          </div>
        </section>

      </div>

      <div v-else class="va-envoy__detail va-envoy__muted">{{ t('console.envoy.selectHint') }}</div>
    </template>
    <div v-else class="va-envoy__muted va-envoy__empty">{{ t('console.envoy.empty') }}</div>

    <EnvoyReplayDialog
      :open="replayOpen"
      :mission-id="selectedId ?? ''"
      :title="detailMission?.title || detailMission?.id || ''"
      @update:open="(v: boolean) => (replayOpen = v)"
    />
  </div>
</template>

<style scoped>
/* ── 布局：主从两栏（无中缝边框——留白 + 行背景即可分界） ── */
.va-envoy { flex: 1; min-width: 0; min-height: 0; display: flex; gap: 16px; }

/* ── 左列：有内边距的行列表，行 hover 出图标操作 ── */
.va-envoy__list { width: 272px; min-width: 208px; list-style: none; margin: 0; padding: 10px 8px; overflow-y: auto; }
.va-envoy__row {
  display: flex; align-items: center; gap: 8px;
  height: 32px; padding: 0 10px; /* 固定高度：hover ops(20px) 不撑行 */
  cursor: pointer; border-radius: var(--va-radius-s, 8px);
}
.va-envoy__row + .va-envoy__row { margin-top: 2px; }
.va-envoy__row:hover { background: var(--va-bg-subtle, #efede7); }
.va-envoy__row.is-selected { background: var(--va-accent-soft, rgba(194,65,12,.1)); }
.va-envoy__row-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
.va-envoy__row-meta { font-size: 11px; opacity: .6; white-space: nowrap; }

/* hover-ops（对齐会话列表）：默认隐藏，行 hover/focus 浮现图标操作，时间让位 */
.va-envoy__ops { display: none; align-items: center; gap: 2px; }
.va-envoy__row:hover .va-envoy__ops,
.va-envoy__row:focus-within .va-envoy__ops { display: inline-flex; }
.va-envoy__row:hover .va-envoy__row-meta,
.va-envoy__row:focus-within .va-envoy__row-meta { display: none; }
.va-envoy__op {
  display: inline-flex; align-items: center; justify-content: center;
  width: 20px; height: 20px; border: none; border-radius: var(--va-radius-xs, 4px);
  background: transparent; color: inherit; opacity: .65; cursor: pointer; padding: 0;
}
.va-envoy__op:hover:not(:disabled) { opacity: 1; background: var(--va-bg-subtle, #efede7); }
.va-envoy__op--danger { color: var(--va-danger, #d5453c); }
.va-envoy__op:disabled { opacity: .4; cursor: default; }

/* ── 状态徽标 ── */
.va-envoy__badge { font-size: 11px; padding: 1px 8px; border-radius: var(--va-radius-pill, 999px); white-space: nowrap; }
.va-envoy__badge--running { color: var(--va-text, #57534e); background: var(--va-bg-subtle, #efede7); }
/* 运行中语义对齐全局（VaSessionTree dot--run）：琥珀呼吸点，非蓝 */
.va-envoy__badge--running::before {
  content: ""; display: inline-block; width: 6px; height: 6px; border-radius: 50%;
  background: var(--va-warning, #b45309); margin-inline-end: 5px; vertical-align: 1px;
  animation: va-envoy-pulse calc(var(--va-dur-loop, 1.8s) * 2 / 3) ease-in-out infinite; /* 1.2s = 底速 × 2/3（tokens:check 令牌派生口径） */
}
.va-envoy__badge--pending { color: #b45309; background: rgba(245,158,11,.18); animation: va-envoy-pulse calc(var(--va-dur-loop, 1.8s) * 2 / 3) ease-in-out infinite; /* 1.2s = 底速 × 2/3（tokens:check 令牌派生口径） */ }
.va-envoy__badge--paused { color: #64748b; background: rgba(100,116,139,.15); }
.va-envoy__badge--completed { color: #15803d; background: rgba(21,128,61,.12); }
.va-envoy__badge--failed { color: var(--va-danger, #d5453c); background: rgba(213,69,60,.12); }
.va-envoy__badge--budget { color: #b45309; background: rgba(180,83,9,.12); }
.va-envoy__badge--cancelled { color: #6b7280; background: rgba(107,114,128,.15); }
@keyframes va-envoy-pulse { 50% { opacity: .5; } }

/* ── 右列：信息优先级自上而下（结果 > 任务 > chips > 询问 > 审计 > 轨迹） ── */
.va-envoy__detail { flex: 1; min-width: 0; overflow-y: auto; padding: 10px 12px; }
.va-envoy__head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.va-envoy__head-title { font-size: 14px; }
.va-envoy__head-time { font-size: 11px; opacity: .55; }
.va-envoy__replay-btn {
  display: inline-flex; align-items: center; gap: 4px;
  font-size: 12px; padding: 2px 8px; border-radius: var(--va-radius-xs, 4px);
  border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  background: transparent; color: inherit; cursor: pointer;
  opacity: .75;
}
.va-envoy__replay-btn:hover { opacity: 1; background: var(--va-bg-subtle, #efede7); }
.va-envoy__head-ws { font-size: 11px; opacity: .6; overflow: hidden; text-overflow: ellipsis; max-width: 100%; flex-basis: 100%; }

/* 结果摘要（终态置顶主块） */
.va-envoy__result { margin-bottom: 10px; }
.va-envoy__summary {
  white-space: pre-wrap; font-size: 13px; line-height: 1.55; margin: 0;
  padding: 10px 12px; border-radius: var(--va-radius-s, 8px);
  background: var(--va-bg-subtle, #efede7);
}
.va-envoy__artifacts { margin-top: 8px; display: flex; flex-direction: column; gap: 2px; }
.va-envoy__artifact {
  display: flex; align-items: center; gap: 8px;
  padding: 3px 8px; border-radius: var(--va-radius-xs, 4px); background: var(--va-card, #ffffff);
  min-width: 0;
}
.va-envoy__artifact-kind {
  flex: none; font-size: 10px; padding: 0 6px; border-radius: var(--va-radius-pill, 999px);
  background: var(--va-bg-subtle, #efede7); opacity: .7;
}
.va-envoy__artifact-path {
  font-size: 12px; opacity: .8; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.va-envoy__error { color: var(--va-danger, #d5453c); font-size: 12px; margin: 6px 0 0; }

/* 任务 prompt（长文折叠） */
.va-envoy__task { margin-bottom: 10px; }
.va-envoy__prompt { white-space: pre-wrap; font-size: 13px; line-height: 1.5; margin: 0; opacity: .9; }
.va-envoy__prompt--clamped {
  display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden;
}
.va-envoy__fold-link {
  background: transparent; border: none; cursor: pointer; padding: 0; margin-top: 4px;
  font-size: 12px; color: var(--va-accent, #c2410c); opacity: .8;
}
.va-envoy__fold-link:hover { opacity: 1; }

/* 元信息 chips：预算（中性）+ 实测（强调），一行扫读 */
.va-envoy__chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.va-envoy__chip {
  font-size: 11px; padding: 2px 8px; border-radius: var(--va-radius-pill, 999px); white-space: nowrap;
  background: var(--va-bg-subtle, #efede7); opacity: .8;
}


/* 未决询问卡（唯一高亮块） */
.va-envoy__ask {
  border: 1px solid rgba(245,158,11,.5); border-radius: var(--va-radius-s, 8px); padding: 10px 12px;
  background: rgba(245,158,11,.08); margin-bottom: 12px;
}
.va-envoy__ask-tool { margin: 0 0 4px; font-size: 13px; font-weight: 600; }
.va-envoy__ask-args { font-weight: 400; font-size: 12px; opacity: .75; word-break: break-all; }
.va-envoy__ask small { opacity: .7; }

/* 审计：紧凑行列表（裁决徽标 + 工具 + 理由），替代原 table 与重复询问区 */
.va-envoy__audit { margin-bottom: 12px; display: flex; flex-direction: column; gap: 2px; }
.va-envoy__audit .va-envoy__sec-title { margin-bottom: 6px; }
.va-envoy__audit-row {
  display: flex; align-items: baseline; gap: 8px; font-size: 12px;
  padding: 3px 6px; border-radius: var(--va-radius-xs, 4px); min-width: 0;
}
.va-envoy__audit-row:hover { background: var(--va-bg-subtle, #efede7); }
.va-envoy__decision { font-size: 11px; padding: 0 7px; border-radius: var(--va-radius-pill, 999px); white-space: nowrap; }
.va-envoy__decision--approve { color: #15803d; background: rgba(21,128,61,.12); }
.va-envoy__decision--deny { color: var(--va-danger, #d5453c); background: rgba(213,69,60,.12); }
.va-envoy__decision--other { color: #6b7280; background: rgba(107,114,128,.14); }
.va-envoy__audit-tool { opacity: .7; white-space: nowrap; }
.va-envoy__audit-reason {
  flex: 1; min-width: 0; opacity: .6;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}

.va-envoy__sec-title { margin: 0 0 4px; font-size: 12px; opacity: .6; }


.va-envoy__spin {
  display: inline-block; width: 10px; height: 10px;
  border: 2px solid currentColor; border-top-color: transparent;
  border-radius: 50%; animation: va-envoy-spin calc(var(--va-dur-loop, 1.8s) * 0.4) linear infinite; /* ≈0.72s（令牌派生） */
}
@keyframes va-envoy-spin { to { transform: rotate(360deg); } }
.va-envoy__muted { opacity: .6; font-size: 12px; }
.va-envoy__empty { padding: 24px; }
</style>
