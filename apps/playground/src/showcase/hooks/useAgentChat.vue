<script setup lang="ts">
import { computed, ref } from "vue";
import {
  CardSkeleton,
  VaAgentRenderer,
  VaButton,
  registerAgentComponent,
  useAgentChat,
  type HarnessStreamEvent,
} from "@vuagent/ui";
import { previewProbeCards } from "@vuagent/workbench-ui";

// ==========================================
// view-only 探针家族注册（组件本体在 @vuagent/workbench-ui/PreviewProbes——
// playground 与 console 共用同一份视觉，注册轨道各自接线）。
// L0 + local:"view-only"：交互只改本地视图态，零信封、零网络、零 token。
// 见 docs/design/local-first-interactions.md §3/§6。
// ==========================================
const identityAdapter = (raw: Record<string, unknown>) => raw;
for (const [name, component] of Object.entries(previewProbeCards)) {
  registerAgentComponent(name, {
    component,
    skeleton: CardSkeleton,
    progressive: true,
    propAdapter: identityAdapter,
    interaction: { level: "L0", local: "view-only" },
  });
}

// ==========================================
// runtime 接线：actionTransport 注入记录信封日志（零后端演示）
// ==========================================
const envelopeLog = ref<string[]>([]);

const chat = useAgentChat({
  // 传输缝注入（useAgentChat options.actionTransport）：提交通道整体替换 fetch，
  // 本地预校验/在途去重/乐观更新照常。日志即「网络请求台账」——
  // 编辑步骤时它应保持不动，确认/放弃时各 +1 行。
  actionTransport: async (toolCallId, envelope) => {
    const body =
      envelope.kind === "cancel"
        ? JSON.stringify(envelope.reason ?? {})
        : JSON.stringify(envelope.values);
    envelopeLog.value.push(
      `${envelopeLog.value.length + 1}. [${new Date().toLocaleTimeString()}] ${toolCallId} · ${envelope.kind} · ${body}`,
    );
    return { success: true };
  },
});

const running = ref(false);

async function play(events: HarnessStreamEvent[]) {
  running.value = true;
  try {
    chat.clearMessages();
    // 信封日志随回放重置（台账对齐当次演示），封顶防长会话无限增长
    envelopeLog.value = [];
    await chat.playMockEvents(events, 140);
  } finally {
    running.value = false;
  }
}

// 场景 1：纯文本流（既有演示，保留对照）
const textStream: HarnessStreamEvent[] = [
  { type: "text_delta", messageId: "m1", delta: "发布成功后版本会进入 " },
  { type: "text_delta", messageId: "m1", delta: "registry 的 validate 阶段，" },
  { type: "text_delta", messageId: "m1", delta: "期间 npm view 与安装都解析不到。" },
  { type: "turn_end", stepCount: 1, durationMs: 420 },
] as HarnessStreamEvent[];

// 场景 2：view-only 预览卡（L0，渲染到 done；拖滑块 = 纯本地视图态）
const PLAN_ARGS = {
  title: "发布计划",
  editable: true,
  collaborative: true,
  steps: [
    { id: "s1", title: "构建镜像", status: "done" },
    { id: "s2", title: "推送仓库", status: "pending" },
  ],
};

const sliderStream: HarnessStreamEvent[] = [
  { type: "tool_call_start", messageId: "m1", toolCallId: "call-slider", toolName: "ui_preview_slider" },
  {
    type: "tool_call_args_delta",
    toolCallId: "call-slider",
    partialArgs: { title: "容量费用预估", unitPrice: 380, maxReplicas: 12, defaultReplicas: 3, currency: "¥" },
  },
  {
    type: "tool_call_executing",
    toolCallId: "call-slider",
    toolName: "ui_preview_slider",
    args: { title: "容量费用预估", unitPrice: 380, maxReplicas: 12, defaultReplicas: 3, currency: "¥" },
  },
  { type: "tool_call_result", toolCallId: "call-slider", toolName: "ui_preview_slider", status: "done" },
] as HarnessStreamEvent[];

// 场景 3：协作计划挂起（L3 + edits-until-submit）——编辑零回传，确认一次全量
const planStream: HarnessStreamEvent[] = [
  { type: "tool_call_start", messageId: "m1", toolCallId: "call-demo-plan", toolName: "ui_agent_plan" },
  { type: "tool_call_args_delta", toolCallId: "call-demo-plan", partialArgs: PLAN_ARGS },
  { type: "tool_call_executing", toolCallId: "call-demo-plan", toolName: "ui_agent_plan", args: PLAN_ARGS },
  // 挂起面登记（L3 组件流已渲染卡片，物化策略 skip——suspension-materialization.ts）
  { type: "suspended", actionId: "call-demo-plan", toolName: "ui_agent_plan", args: PLAN_ARGS, timeoutMs: 300_000 },
] as HarnessStreamEvent[];

// view-only 探针三连（分段/开关/排序）：一条流渲三张卡，本地交互全程零回传
function probeStream(id: string, toolName: string, args: Record<string, unknown>): HarnessStreamEvent[] {
  return [
    { type: "tool_call_start", messageId: "m1", toolCallId: id, toolName },
    { type: "tool_call_args_delta", toolCallId: id, partialArgs: args },
    { type: "tool_call_executing", toolCallId: id, toolName, args },
    { type: "tool_call_result", toolCallId: id, toolName, status: "done" },
  ] as HarnessStreamEvent[];
}

const probeAllStream: HarnessStreamEvent[] = [
  ...probeStream("call-probe-seg", "ui_preview_segment", {
    title: "指标视图切换",
    variants: [
      { label: "QPS", detail: "峰值 1.2k · P99 82ms" },
      { label: "错误率", detail: "0.3% · 近 1h 无突刺" },
      { label: "成本", detail: "¥12.4/千次 · 环比 -8%" },
    ],
  }),
  ...probeStream("call-probe-toggle", "ui_preview_toggle", {
    title: "效果预览开关",
    feature: "紧凑模式",
    defaultOn: true,
  }),
  ...probeStream("call-probe-sort", "ui_preview_sort", {
    title: "发布顺序预览",
    items: [
      { id: "p1", label: "构建镜像" },
      { id: "p2", label: "推送仓库" },
      { id: "p3", label: "部署上线" },
    ],
  }),
];

// 组件块提取（演示页极简渲染；一站式宿主用 VaAgentChat / VaMessageStream）
const blocks = computed(() =>
  chat.messages.value.flatMap((m) => (m as any).blocks ?? []),
);

function onSubmitAction(toolCallId: string, payload: unknown) {
  void chat.submitAction(toolCallId, payload as never);
}
</script>

<template>
  <div class="col">
    <div class="log">
      <p v-for="m in chat.messages.value" :key="m.id" class="line">
        <strong>{{ m.role }}：</strong>{{ m.content }}
      </p>
      <p v-if="!chat.messages.value.length" class="line muted">
        （尚无消息，点下方任一场景回放 mock 流）
      </p>
      <VaAgentRenderer
        v-for="b in blocks"
        :key="b.toolCallId"
        :tool-call-id="b.toolCallId"
        :component-name="b.componentName"
        :args="b.args ?? {}"
        :status="b.status"
        :result="b.result"
        :on-submit-action="(p: unknown) => onSubmitAction(b.toolCallId, p)"
      />
    </div>

    <div class="buttons">
      <VaButton size="sm" :loading="running" @click="play(textStream)">回放文本流</VaButton>
      <VaButton size="sm" :loading="running" @click="play(sliderStream)">回放预览卡（view-only）</VaButton>
      <VaButton size="sm" :loading="running" @click="play(probeAllStream)">回放探针三连（分段/开关/排序）</VaButton>
      <VaButton size="sm" :loading="running" @click="play(planStream)">回放协作计划（挂起）</VaButton>
    </div>

    <div class="envelopes">
      <p class="line">
        <strong>信封日志（= 网络请求台账，actionTransport 注入）</strong>
        共 {{ envelopeLog.length }} 次回传
      </p>
      <p v-for="line in envelopeLog" :key="line" class="line mono">{{ line }}</p>
      <p v-if="!envelopeLog.length" class="line muted">
        （0 次回传：拖滑块、编辑计划步骤都不产生任何信封——交互在客户端本地裁决；
        确认/放弃才各发出一次终态信封）
      </p>
    </div>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; padding: 8px 12px 12px; }
.log { font-size: 12.5px; line-height: 1.6; max-height: 340px; overflow-y: auto; width: 100%; padding: 12px 16px; }
.line { margin: 0 0 6px; }
.muted { color: var(--va-muted, #6f6d66); }
.mono { font-family: ui-monospace, monospace; font-size: 11.5px; word-break: break-all; }
.buttons { display: flex; gap: 8px; flex-wrap: wrap; }
.envelopes { border-top: 1px dashed var(--va-muted, #6f6d66); padding-top: 8px; width: 100%; }
</style>
