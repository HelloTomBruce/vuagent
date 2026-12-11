<script setup lang="ts">
import { categories, components } from "../../../../meta/components.mjs";

// Categories share one source with the demo shell (categories in meta/components.mjs) to prevent drift between the two.
// Display title uses labelEn (falling back to label); filtering matches x.category against the
// ORIGINAL zh label (strict-equality contract in meta).
const cats = categories.map((c) => ({ ...c, display: c.labelEn ?? c.label }));
// zh-side literal defaults (API facts recorded in meta) would leak Chinese into the
// English page — show a neutral marker instead (defaults resolve at runtime via locale)
function renderDefault(v?: string) {
  return v && /[\u4e00-\u9fff]/.test(v) ? "locale-managed" : v;
}
</script>

# Components overview and category navigation

> Vuagent ships {{ components.length }} strongly-typed Vue 3 components built for the runtime operations layer of AI agents (Agent Ops).
> Every component follows the "**thin template + standalone styles + strong types + composable logic**" unit spec, with zero extra runtime dependencies.

---

## 🌟 Curated categories (with live demos)

To let you experience each component's interaction quality more directly, we split interactive demo pages by core business domain:

| Category | Core value | Representative components | Quick link |
| :--- | :--- | :--- | :--- |
| **Agent-Ops flagship** | task plan tracking, high-risk approval gates, tool call chains, code diffs and the context gauge | `VaApprovalCard` · `VaAgentPlan` · `VaToolCallCard` · `VaContextWindow` · `VaCodeDiff` | [See live demos ➔](/en/components/agent-ops) |
| **Chat interaction** | thinking-chain carousel loading, streaming typewriter, message action bar and composer | `VaThinkingLoader` · `VaStreamAnswer` · `VaMessageActions` · `VaComposer` | [See live demos ➔](/en/components/chat) |
| **Base & overlay primitives** | button variants, `useFloating`-based popovers, accessible select and tooltip, scroll-follow container | `VaButton` · `VaPopover` · `VaTooltip` · `VaSelect` · `VaDialog` · `VaScrollFollow` | [See live demos ➔](/en/components/overlays) |
| **Forms & integrations** | stepper form, date range, prompt assets, setup guide and third-party integrations | `VaStepperForm` · `VaDateRangePicker` · `VaPromptLibrary` · `VaSetupGuide` · `VaIntegrationPicker` | [See live demos ➔](/en/components/forms) |
| **Feedback & chart visualization** | zero heavy-chart dependencies, hand-written SVG mini trend cards, time-series line charts and AI smart suggestions | `VaKpiChart` · `VaMetricChart` · `VaSmartRecommendation` | [See live demos ➔](/en/components/charts) |
| **Screens & workspace blocks** | out-of-the-box full-screen interfaces and workspace blocks, ready to embed into business systems | `VaAgentChat` · `VaMessageStream` · `VaAgentRun` · `VaAppShell` · `VaTaskBoard` · `VaAIWorkspace` | [See live demos ➔](/en/components/screens) |
| **Motion & illustration** | text reveal, gradient glow, grid background, 3D tilt and pure CSS/SVG illustrations | `VaTextReveal` · `VaGradientText` · `VaTiltCard` · `VaVoiceOrb` | [See live demos ➔](/en/components/effects) |

---

## Full component prop reference

A machine-readable version of all component props is available as `llms-full.txt` at the repository root.

<template v-for="cat in cats" :key="cat.id">
  <h2 :id="cat.display">{{ cat.display }}</h2>
  <section v-for="c in components.filter(x => x.category === cat.label)" :key="c.slug" class="comp-card">
    <h3>{{ c.title }}</h3>
    <p class="comp-slug">registry: <code>@vuagent/{{ c.slug }}</code> · components: <code v-for="name in c.components" :key="name">{{ name }} </code></p>
    <p>{{ c.descEn ?? c.desc }}</p>
    <table>
      <thead>
        <tr><th>Prop / event</th><th>Type</th><th>Default</th><th>Description</th></tr>
      </thead>
      <tbody>
        <tr v-for="p in c.props" :key="p.name">
          <td><code>{{ p.name }}</code></td>
          <td><code>{{ p.type }}</code></td>
          <td>{{ renderDefault(p.default) }}</td>
          <td>{{ p.descEn ?? p.desc }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style>
.comp-card { border: 1px solid var(--vp-c-divider); border-radius: 10px; padding: 4px 20px 8px; margin: 14px 0; }
.comp-slug { font-size: 12px; color: var(--vp-c-text-3); }
.comp-slug code { font-size: 11.5px; }
</style>
