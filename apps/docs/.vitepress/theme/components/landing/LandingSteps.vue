<script setup lang="ts">
import { ref } from "vue";
import { withBase } from "vitepress";
import { useDocsLocale } from "../../composables/useDocsLocale";

const COPY = {
  zh: {
    heading: "三步接入，业务工具即 Agent 能力",
    sub: "任何能写成函数的业务能力，加上一份 TypeBox 契约就是 agent 的工具；工具返回组件声明，界面自动获得 Generative UI。以下代码与 examples/ 案例同源。",
    step1Title: "安装组件库与服务端",
    step1Code: `npm i @vuagent/ui @vuagent/server @vuagent/protocol

# 或 shadcn-vue 单文件拷贝（代码完全可控）：
npx shadcn-vue add @vuagent/approval-card`,
    step2Title: "起 Harness 服务端，注册业务工具",
    step2Code: `import { createHarnessServer } from "@vuagent/server";
import { Type } from "@sinclair/typebox";
import type { HarnessTool } from "@vuagent/server";

const inspectTool: HarnessTool = {
  name: "inspect_cluster",
  description: "检查微服务集群健康度",
  parameters: Type.Object({
    service: Type.String({ description: "服务名" }),
  }),
  riskLevel: "low",
  requiresApproval: false,
  writesWorkspace: false,
  execute: async (ctx) => {
    return { status: "healthy", pods: [] /* 业务数据 */ };
  },
};

const { app } = createHarnessServer({
  dbPath: ".vuagent/harness.db",
  customTools: [inspectTool],
});`,
    step3Title: "前端注册卡片，消息流自动挂载",
    step3Code: `import { registerCardComponent } from "@vuagent/ui";
import ClusterHealthCard from "./ClusterHealthCard.vue";

// 工具返回 { rendered: true, component: "ui_cluster_health", props }
// 消息流渲染分发器自动挂载对应卡片
registerCardComponent("ui_cluster_health", ClusterHealthCard);`,
    copiedLabel: "已复制 ✓",
    copyLabel: "复制",
    copyCmdLabel: "复制命令",
    guideLabel: "阅读接入指南",
  },
  en: {
    heading: "Three steps in: your business tools become agent capabilities",
    sub: "Any business capability you can write as a function becomes an agent tool with a TypeBox contract; tools return component declarations and the UI gains Generative UI automatically. The code below mirrors the examples/ demos.",
    step1Title: "Install the component library and server",
    step1Code: `npm i @vuagent/ui @vuagent/server @vuagent/protocol

# or copy a single file via shadcn-vue (fully own the code):
npx shadcn-vue add @vuagent/approval-card`,
    step2Title: "Start the Harness server and register business tools",
    step2Code: `import { createHarnessServer } from "@vuagent/server";
import { Type } from "@sinclair/typebox";
import type { HarnessTool } from "@vuagent/server";

const inspectTool: HarnessTool = {
  name: "inspect_cluster",
  description: "Check microservice cluster health",
  parameters: Type.Object({
    service: Type.String({ description: "Service name" }),
  }),
  riskLevel: "low",
  requiresApproval: false,
  writesWorkspace: false,
  execute: async (ctx) => {
    return { status: "healthy", pods: [] /* business data */ };
  },
};

const { app } = createHarnessServer({
  dbPath: ".vuagent/harness.db",
  customTools: [inspectTool],
});`,
    step3Title: "Register the card on the frontend; the message stream mounts it",
    step3Code: `import { registerCardComponent } from "@vuagent/ui";
import ClusterHealthCard from "./ClusterHealthCard.vue";

// Tool returns { rendered: true, component: "ui_cluster_health", props }
// The message-stream render dispatcher auto-mounts the matching card
registerCardComponent("ui_cluster_health", ClusterHealthCard);`,
    copiedLabel: "Copied ✓",
    copyLabel: "Copy",
    copyCmdLabel: "Copy command",
    guideLabel: "Read the integration guide",
  },
} as const;
const { copy: resolveCopy, localePath } = useDocsLocale();
/** copy() 是取词函数、不是对象：漏调即整页文案 undefined（见 useDocsLocale 注释） */
const copy = resolveCopy(COPY);

const installCmd = "npm i @vuagent/ui @vuagent/server @vuagent/protocol";
const copied = ref(false);

async function copyInstall() {
  try {
    await navigator.clipboard.writeText(installCmd);
    copied.value = true;
    setTimeout(() => (copied.value = false), 1600);
  } catch {
    /* 剪贴板不可用时静默：文本本身可手动圈选 */
  }
}

const steps = [
  { num: "01", title: copy.step1Title, lang: "bash", code: copy.step1Code },
  { num: "02", title: copy.step2Title, lang: "ts", code: copy.step2Code },
  { num: "03", title: copy.step3Title, lang: "ts", code: copy.step3Code },
];
</script>

<template>
  <section class="lh-steps">
    <div class="lh-steps__inner">
      <h2 class="lh-sec-title">{{ copy.heading }}</h2>
      <p class="lh-sec-sub">{{ copy.sub }}</p>
      <div class="lh-steps__row">
        <div v-for="s in steps" :key="s.num" class="lh-steps__card">
          <div class="lh-steps__card-head">
            <span class="lh-steps__num">{{ s.num }}</span>
            <span class="lh-steps__title">{{ s.title }}</span>
          </div>
          <div class="lh-steps__codebox">
            <button
              v-if="s.num === '01'"
              type="button"
              class="lh-steps__copy"
              @click="copyInstall"
            >{{ copied ? copy.copiedLabel : copy.copyLabel }}</button>
            <pre class="lh-steps__code"><code>{{ s.code }}</code></pre>
          </div>
        </div>
      </div>

      <!-- 终局 CTA 行 -->
      <div class="lh-steps__cta">
        <code class="lh-steps__cta-cmd"><span class="dollar">$</span>{{ installCmd }}</code>
        <button type="button" class="lh-steps__cta-copy" @click="copyInstall">
          {{ copied ? copy.copiedLabel : copy.copyCmdLabel }}
        </button>
        <a class="lh-steps__cta-btn" :href="localePath('/guide/getting-started')">{{ copy.guideLabel }}</a>
      </div>
    </div>
  </section>
</template>

<style scoped>
.lh-steps {
  /* 亮暗双主题：本地变量承载版块配色，.dark 祖先类翻转（与 tokens.css 的 .dark 块同机制） */
  --_bg: #f7f5f1;
  --_panel: #ffffff;
  --_ink: #1a1917;
  --_accent: #c2410c;
}
.dark .lh-steps {
  --_bg: #141311;
  --_panel: #1c1a17;
  --_ink: #f0eee9;
  --_accent: #e8925e;
}
.lh-steps { background: var(--_bg); }
.lh-steps__inner { max-width: 1280px; margin: 0 auto; padding: 76px 32px; }
.lh-sec-title { margin: 0; font-size: 34px; font-weight: 800; color: var(--_ink); }
.lh-sec-sub { margin: 12px 0 0; font-size: 15px; color: color-mix(in srgb, var(--_ink) 74%, transparent); max-width: 780px; line-height: 1.8; }
.lh-steps__row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 16px;
  margin-top: 40px;
  align-items: start;
}
.lh-steps__card {
  background: var(--_panel);
  border: 1px solid color-mix(in srgb, var(--_ink) 14%, transparent);
  border-radius: 14px;
  overflow: hidden;
}
.lh-steps__card-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid color-mix(in srgb, var(--_ink) 10%, transparent);
}
.lh-steps__num {
  width: 24px; height: 24px; border-radius: 50%;
  background: var(--va-accent, #c2410c); color: var(--va-accent-contrast, #ffffff);
  display: flex; align-items: center; justify-content: center;
  font-size: 12px; font-weight: 700;
}
.lh-steps__title { font-size: 13px; font-weight: 700; color: var(--_ink); }
.lh-steps__codebox { position: relative; }
.lh-steps__copy {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 1;
  font-size: 11px;
  font-weight: 600;
  color: color-mix(in srgb, var(--_ink) 72%, transparent);
  background: color-mix(in srgb, var(--_bg) 85%, transparent);
  border: 1px solid color-mix(in srgb, var(--_ink) 20%, transparent);
  border-radius: 6px;
  padding: 3px 9px;
  cursor: pointer;
}
.lh-steps__copy:hover { color: var(--_accent); border-color: var(--_accent); }
.lh-steps__code {
  margin: 0;
  padding: 14px 16px 16px;
  background: #0b0f14;
  font-family: var(--va-font-mono, ui-monospace, monospace);
  font-size: 12px;
  line-height: 1.75;
  color: var(--ink-inverse, #e8e6e3);
  overflow-x: auto;
  min-height: 240px;
  white-space: pre;
}
.lh-steps__cta {
  margin-top: 30px;
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  background: var(--_panel);
  border: 1px solid color-mix(in srgb, var(--_accent) 28%, transparent);
  border-radius: 12px;
  padding: 14px 18px;
}
.lh-steps__cta-cmd {
  font-family: var(--va-font-mono, ui-monospace, monospace);
  font-size: 14px;
  color: var(--_ink);
  overflow-x: auto;
  white-space: nowrap;
}
.lh-steps__cta-cmd .dollar { color: var(--_accent); margin-right: 8px; }
.lh-steps__cta-copy {
  font-size: 12px;
  font-weight: 600;
  color: var(--_ink);
  background: none;
  border: 1px solid color-mix(in srgb, var(--_ink) 22%, transparent);
  border-radius: 6px;
  padding: 5px 12px;
  cursor: pointer;
}
.lh-steps__cta-copy:hover { color: var(--_accent); border-color: var(--_accent); }
.lh-steps__cta-btn {
  margin-left: auto;
  font-size: 13px;
  font-weight: 700;
  padding: 9px 20px;
  border-radius: 8px;
  background: var(--va-accent, #c2410c);
  color: var(--va-accent-contrast, #ffffff);
  text-decoration: none;
}
.lh-steps__cta-btn:hover { background: var(--va-accent-hover, #d9531e); }
@media (max-width: 1100px) {
  .lh-steps__row { grid-template-columns: 1fr; }
  .lh-steps__code { min-height: 0; }
}
</style>
