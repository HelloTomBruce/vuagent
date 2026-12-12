<script setup lang="ts">
import { VaApprovalCard, VaForm } from "@vuagent/ui";
import { withBase } from "vitepress";
import { useDocsLocale } from "../../composables/useDocsLocale";

const COPY = {
  zh: {
    secTitle: "可交互组件：Agent 不只输出，还会提问",
    secSub: "HITL 在 vuagent 是从协议到像素的一条链：挂起是 wire protocol 的一等事件，回传统一走 交互信封（submit / cancel / patch），决策端点、表单卡、协作计划、断线重连后的卡片重建 全部内建——多数框架只给挂起原语，界面留给宿主自己写。三级能力，注册时声明即得。",
    step1Title: "审批决策",
    step1Desc: "高风险操作先过人这一关：VaApprovalCard 呈现风险与参数预览，批准放行、驳回以非错误摘要唤醒——模型明确「这是用户的决定」，不重试轰炸。",
    step2Title: "表单采集",
    step2Desc: "ui_form 六型字段挂起等填写：必填缺失就地回显修正，secret 字段打码为占位引用——模型精确理解每个值，却永远看不到令牌明文。",
    step3Title: "协作计划",
    step3Desc: "agent_plan 进入协作态：编辑步骤以 patch 增量暂存（不唤醒模型），点「确认」合并为最终计划——Agent 按用户改完的计划继续跑。",
    note: "右侧是真实的 VaApprovalCard 与 VaForm——不是截图，你现在就可以和它们交互。",
    approvalTitle: "生产变更安全审批：ops_scale_replicas 申请执行",
    detailReason: "营销大促洪峰流量横向扩容",
    formTitle: "创建生产部署 — 参数采集",
    formDescription: "示例：agent 向你收集部署参数（演示数据，不会真实提交）",
    fieldEnv: "部署环境",
    optionProduction: "生产（8C16G）",
    optionStaging: "预发（4C8G）",
    fieldReplicas: "副本数",
    unitReplicas: "个",
    fieldApiKey: "访问令牌",
    submitLabel: "提交部署参数",
    ctaPrimary: "了解可交互组件",
    ctaSource: "查看 examples 源码 ↗",
  },
  en: {
    secTitle: "Interactive components: agents don't just answer — they ask",
    secSub: "In vuagent, HITL is one chain from protocol to pixels: suspension is a first-class wire-protocol event, resumes travel in interaction envelopes (submit / cancel / patch), and approval endpoints, form cards, collaborative plans, and card rebuilds after reconnect are all built in — most frameworks give you a suspend primitive and leave the UI to the host. Three capability tiers, declared at registration.",
    step1Title: "Approval decisions",
    step1Desc: "High-risk operations go through a human first: VaApprovalCard presents the risk and parameter preview; approval releases the run, rejection wakes it with a non-error summary — the model knows \"this was the user's call\" and won't retry-storm.",
    step2Title: "Form collection",
    step2Desc: "ui_form's six field types suspend for input: missing required fields re-render in place for correction, and secret fields are masked as placeholder references — the model understands every value precisely yet never sees the token in plaintext.",
    step3Title: "Collaborative planning",
    step3Desc: "agent_plan enters a collaborative state: step edits are staged as incremental patches (without waking the model), and clicking \"Confirm\" merges them into the final plan — the agent keeps running on the user's edited plan.",
    note: "Real VaApprovalCard and VaForm on the right — not screenshots. You can interact with them right now.",
    approvalTitle: "Production change safety approval: ops_scale_replicas requests execution",
    detailReason: "Horizontal scale-out for the marketing campaign traffic peak",
    formTitle: "Create production deployment — parameter collection",
    formDescription: "Example: the agent collects deployment parameters from you (demo data, nothing is actually submitted)",
    fieldEnv: "Deployment environment",
    optionProduction: "Production (8C16G)",
    optionStaging: "Staging (4C8G)",
    fieldReplicas: "Replicas",
    unitReplicas: "",
    fieldApiKey: "Access token",
    submitLabel: "Submit deployment parameters",
    ctaPrimary: "Explore interactive components",
    ctaSource: "View examples source ↗",
  },
} as const;
const { copy: resolveCopy, localePath } = useDocsLocale();
/** copy() 是取词函数、不是对象：漏调即整页文案 undefined（见 useDocsLocale 注释） */
const copy = resolveCopy(COPY);

const detail = `{
  "tool": "ops_scale_replicas",
  "service": "order-service",
  "targetReplicas": 5,
  "currentReplicas": 2,
  "reason": ${JSON.stringify(copy.detailReason)}
}`;

const steps = [
  {
    num: "L1",
    title: copy.step1Title,
    desc: copy.step1Desc,
  },
  {
    num: "L2",
    title: copy.step2Title,
    desc: copy.step2Desc,
  },
  {
    num: "L3",
    title: copy.step3Title,
    desc: copy.step3Desc,
  },
];

const formFields = [
  { key: "env", label: copy.fieldEnv, type: "select", required: true, options: [
    { value: "production", label: copy.optionProduction },
    { value: "staging", label: copy.optionStaging },
  ] },
  { key: "replicas", label: copy.fieldReplicas, type: "number", unit: copy.unitReplicas, default: 2 },
  { key: "apiKey", label: copy.fieldApiKey, type: "text", secret: true, required: true },
];
</script>

<template>
  <section class="lh-hitl">
    <div class="lh-hitl__inner">
      <div class="lh-hitl__copy">
        <h2 class="lh-sec-title">{{ copy.secTitle }}</h2>
        <p class="lh-sec-sub">{{ copy.secSub }}</p>
        <div class="lh-hitl__steps">
          <div v-for="s in steps" :key="s.num" class="lh-hitl__step">
            <span class="lh-hitl__num">{{ s.num }}</span>
            <div>
              <div class="lh-hitl__step-title">{{ s.title }}</div>
              <p class="lh-hitl__step-desc">{{ s.desc }}</p>
            </div>
          </div>
        </div>
        <p class="lh-hitl__note">{{ copy.note }}</p>
      </div>
      <div class="lh-hitl__card">
        <VaApprovalCard
          :title="copy.approvalTitle"
          :detail="detail"
          risk="high"
        />
        <VaForm
          :title="copy.formTitle"
          :description="copy.formDescription"
          :fields="formFields"
          :submit-label="copy.submitLabel"
        />
        <div class="lh-hitl__ctas">
          <a class="lh-hitl__cta lh-hitl__cta--primary" :href="localePath('/guide/interactive-components')">{{ copy.ctaPrimary }}</a>
          <a
            class="lh-hitl__cta"
            href="https://github.com/HelloTomBruce/vuagent/tree/main/examples/agent-gallery"
            target="_blank"
            rel="noreferrer"
          >{{ copy.ctaSource }}</a>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.lh-hitl {
  /* 亮暗双主题：本地变量承载版块配色，.dark 祖先类翻转（与 tokens.css 的 .dark 块同机制） */
  --_bg: #f7f5f1;
  --_panel: #ffffff;
  --_ink: #1a1917;
  --_accent: #c2410c;
}
.dark .lh-hitl {
  --_bg: #141311;
  --_panel: #1c1a17;
  --_ink: #f0eee9;
  --_accent: #e8925e;
}
.lh-hitl {
  background: var(--_bg);
  border-top: 1px solid color-mix(in srgb, var(--_ink) 8%, transparent);
}
.lh-hitl__inner {
  max-width: 1280px;
  margin: 0 auto;
  padding: 76px 32px;
  display: grid;
  grid-template-columns: 1.1fr 0.9fr;
  gap: 56px;
  align-items: center;
}
.lh-sec-title {
  margin: 0;
  font-size: 34px;
  font-weight: 800;
  color: var(--_ink);
}
.lh-sec-sub {
  margin: 14px 0 0;
  font-size: 15px;
  color: color-mix(in srgb, var(--_ink) 74%, transparent);
  line-height: 1.85;
}
.lh-hitl__steps {
  display: flex;
  flex-direction: column;
  gap: 18px;
  margin-top: 32px;
}
.lh-hitl__step { display: flex; gap: 14px; align-items: flex-start; }
.lh-hitl__num {
  width: 30px; height: 30px; border-radius: 50%;
  background: var(--va-accent, #c2410c); color: var(--va-accent-contrast, #ffffff);
  display: flex; align-items: center; justify-content: center;
  font-size: 13px; font-weight: 700; flex-shrink: 0;
}
.lh-hitl__step-title { font-size: 16px; font-weight: 700; color: var(--_ink); }
.lh-hitl__step-desc { font-size: 13px; color: color-mix(in srgb, var(--_ink) 74%, transparent); line-height: 1.75; margin: 5px 0 0; }
.lh-hitl__note {
  margin: 26px 0 0;
  font-size: 12px;
  color: var(--_accent);
  letter-spacing: 0.03em;
}
.lh-hitl__card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-width: 480px;
  justify-self: center;
  width: 100%;
}
.lh-hitl__ctas { display: flex; gap: 12px; flex-wrap: wrap; }
.lh-hitl__cta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  padding: 9px 18px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--_ink) 22%, transparent);
  color: var(--_ink);
  text-decoration: none;
  transition: all 0.15s;
}
.lh-hitl__cta:hover { border-color: var(--_accent); color: var(--_accent); }
.lh-hitl__cta--primary {
  background: var(--va-accent, #c2410c);
  border-color: var(--va-accent, #c2410c);
  color: var(--va-accent-contrast, #ffffff);
}
.lh-hitl__cta--primary:hover { background: var(--va-accent-hover, #d9531e); color: var(--va-accent-contrast, #ffffff); }
@media (max-width: 960px) {
  .lh-hitl__inner { grid-template-columns: 1fr; gap: 36px; padding: 56px 20px; }
}
</style>
