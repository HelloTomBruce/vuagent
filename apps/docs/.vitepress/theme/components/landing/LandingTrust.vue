<script setup lang="ts">
import { computed, ref } from "vue";
import { withBase } from "vitepress";
import { components } from "../../../../../../meta/components.mjs";
import { useDocsLocale, fmt } from "../../composables/useDocsLocale";

const COPY = {
  zh: {
    copiedLabel: "已复制 ✓",
    copyCmdLabel: "复制命令",
    guideLabel: "阅读接入指南",
    evidenceTitle: "证据链：自己看，别听我说",
    ev1Label: "GitHub 仓库",
    ev1Note: "源码 · Issues",
    ev2Label: "Releases v0.3.0",
    ev2Note: "三包 fixed 联动发版",
    ev3Label: "CHANGELOG",
    ev3Note: "逐版本变更记录",
    ev4Label: "llms-full.txt",
    ev4Note: "AI 编码工具专用全量 API",
    ev5Label: "examples 源码",
    ev5Note: "三场景接入案例",
    spec1Title: "契约单一事实来源",
    spec1Desc: "TypeBox Schema 单向推导三端类型，杜绝漂移",
    spec2Title: "强类型端到端",
    spec2Desc: "Props / 事件 / 18 种 SSE 事件全部有型可查",
    spec3Title: "零运行时依赖",
    spec3Desc: "peer 仅 vue ^3.5，图标随构建内联，装完即用",
    spec4Title: "诚实的恢复语义",
    spec4Desc: "进程重启不假装续跑：中断轮次诚实标记，checkpoint 进度保留可查",
    spec5Title: "亮暗双主题",
    spec5Desc: "--va-* 设计令牌一键换肤，跟随 data-theme",
    spec6Title: "动效尊重系统",
    spec6Desc: "全部动效遵循 prefers-reduced-motion",
    footerMeta: "3 组件包 · {total} 组件 · MIT License · 三包 fixed 联动发版",
  },
  en: {
    copiedLabel: "Copied ✓",
    copyCmdLabel: "Copy command",
    guideLabel: "Read the integration guide",
    evidenceTitle: "Evidence: see for yourself, don't take my word for it",
    ev1Label: "GitHub Repo",
    ev1Note: "Source · Issues",
    ev2Label: "Releases v0.3.0",
    ev2Note: "Three packages versioned in fixed lockstep",
    ev3Label: "CHANGELOG",
    ev3Note: "Per-release change log",
    ev4Label: "llms-full.txt",
    ev4Note: "Full API reference for AI coding tools",
    ev5Label: "Examples Source",
    ev5Note: "Three integration scenarios",
    spec1Title: "Contracts as the single source of truth",
    spec1Desc: "TypeBox schemas derive types for all three ends one-way — no drift",
    spec2Title: "End-to-end strong typing",
    spec2Desc: "Props, events, and all 18 SSE event kinds are fully typed",
    spec3Title: "Zero runtime dependencies",
    spec3Desc: "Only vue ^3.5 as a peer; icons inlined at build time — ready out of the box",
    spec4Title: "Honest recovery semantics",
    spec4Desc: "No fake resume after a restart: interrupted turns are marked honestly, checkpoint progress stays inspectable",
    spec5Title: "Light & dark themes",
    spec5Desc: "--va-* design tokens reskin in one move, following data-theme",
    spec6Title: "Motion respects the system",
    spec6Desc: "All animations honor prefers-reduced-motion",
    footerMeta: "3 component packages · {total} components · MIT License · fixed lockstep versioning",
  },
} as const;
const { copy: resolveCopy, localePath } = useDocsLocale();
/** copy() 是取词函数、不是对象：漏调即整页文案 undefined（见 useDocsLocale 注释） */
const copy = resolveCopy(COPY);

const total = computed(() => components.length);
const installCmd = "npm i @vuagent/ui @vuagent/server @vuagent/protocol";
const copied = ref(false);

async function copyInstall() {
  try {
    await navigator.clipboard.writeText(installCmd);
    copied.value = true;
    setTimeout(() => (copied.value = false), 1600);
  } catch {
    /* 剪贴板不可用时静默 */
  }
}

/** 证据链：真实可核验的入口，替代自我声明卡 */
const evidence = [
  { label: copy.ev1Label, href: "https://github.com/HelloTomBruce/vuagent", note: copy.ev1Note },
  { label: copy.ev2Label, href: "https://github.com/HelloTomBruce/vuagent/releases", note: copy.ev2Note },
  { label: copy.ev3Label, href: "https://github.com/HelloTomBruce/vuagent/blob/main/packages/ui/CHANGELOG.md", note: copy.ev3Note },
  { label: copy.ev4Label, href: "https://hellotombruce.github.io/vuagent/llms-full.txt", note: copy.ev4Note },
  { label: copy.ev5Label, href: "https://github.com/HelloTomBruce/vuagent/tree/main/examples/agent-gallery", note: copy.ev5Note },
];

const specs = [
  { title: copy.spec1Title, desc: copy.spec1Desc },
  { title: copy.spec2Title, desc: copy.spec2Desc },
  { title: copy.spec3Title, desc: copy.spec3Desc },
  { title: copy.spec4Title, desc: copy.spec4Desc },
  { title: copy.spec5Title, desc: copy.spec5Desc },
  { title: copy.spec6Title, desc: copy.spec6Desc },
];
</script>

<template>
  <section class="lh-trust">
    <div class="lh-trust__inner">
      <!-- 终局 CTA -->
      <div class="lh-trust__cta">
        <code class="lh-trust__cmd"><span class="dollar">$</span>{{ installCmd }}</code>
        <button type="button" class="lh-trust__copy" @click="copyInstall">
          {{ copied ? copy.copiedLabel : copy.copyCmdLabel }}
        </button>
        <a class="lh-trust__cta-btn" :href="localePath('/guide/getting-started')">{{ copy.guideLabel }}</a>
      </div>

      <!-- 证据链 -->
      <h2 class="lh-sec-title">{{ copy.evidenceTitle }}</h2>
      <div class="lh-trust__evidence">
        <a v-for="e in evidence" :key="e.label" class="lh-trust__ev" :href="e.href" target="_blank" rel="noreferrer">
          <span class="lh-trust__ev-label">{{ e.label }} ↗</span>
          <span class="lh-trust__ev-note">{{ e.note }}</span>
        </a>
      </div>

      <!-- 规格速览 -->
      <div class="lh-trust__specs">
        <div v-for="b in specs" :key="b.title" class="lh-trust__spec">
          <span class="lh-trust__spec-title">{{ b.title }}</span>
          <p class="lh-trust__spec-desc">{{ b.desc }}</p>
        </div>
      </div>

      <div class="lh-trust__footer">
        <span class="lh-trust__brand">vuagent<span class="dot">.</span></span>
        <span class="lh-trust__meta">{{ fmt(copy.footerMeta, { total }) }}</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.lh-trust {
  /* 亮暗双主题：本地变量承载版块配色，.dark 祖先类翻转（与 tokens.css 的 .dark 块同机制） */
  --_bg: #f7f5f1;
  --_panel: #ffffff;
  --_ink: #1a1917;
  --_accent: #c2410c;
}
.dark .lh-trust {
  --_bg: #141311;
  --_panel: #1c1a17;
  --_ink: #f0eee9;
  --_accent: #e8925e;
}
.lh-trust {
  background: var(--_bg);
}
.lh-trust__inner { max-width: 1280px; margin: 0 auto; padding: 64px 32px 40px; }

.lh-trust__cta {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  background: var(--_panel);
  border: 1px solid color-mix(in srgb, var(--_accent) 28%, transparent);
  border-radius: 12px;
  padding: 14px 18px;
  margin-bottom: 56px;
}
.lh-trust__cmd {
  font-family: var(--va-font-mono, ui-monospace, monospace);
  font-size: 14px;
  color: var(--_ink);
  overflow-x: auto;
  white-space: nowrap;
}
.lh-trust__cmd .dollar { color: var(--_accent); margin-right: 8px; }
.lh-trust__copy {
  font-size: 12px;
  font-weight: 600;
  color: var(--_ink);
  background: none;
  border: 1px solid color-mix(in srgb, var(--_ink) 22%, transparent);
  border-radius: 6px;
  padding: 5px 12px;
  cursor: pointer;
}
.lh-trust__copy:hover { color: var(--_accent); border-color: var(--_accent); }
.lh-trust__cta-btn {
  margin-left: auto;
  font-size: 13px;
  font-weight: 700;
  padding: 9px 20px;
  border-radius: 8px;
  background: var(--va-accent, #c2410c);
  color: var(--va-accent-contrast, #ffffff);
  text-decoration: none;
}
.lh-trust__cta-btn:hover { background: var(--va-accent-hover, #d9531e); }

.lh-sec-title { margin: 0 0 22px; font-size: 30px; font-weight: 800; color: var(--_ink); }
.lh-trust__evidence {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 12px;
}
.lh-trust__ev {
  border: 1px solid color-mix(in srgb, var(--_ink) 14%, transparent);
  border-radius: 12px;
  padding: 14px 16px;
  text-decoration: none;
  display: flex;
  flex-direction: column;
  gap: 5px;
  transition: border-color 0.15s;
}
.lh-trust__ev:hover { border-color: var(--_accent); }
.lh-trust__ev-label { font-size: 14px; font-weight: 700; color: var(--_ink); }
.lh-trust__ev-note { font-size: 12px; color: color-mix(in srgb, var(--_ink) 72%, transparent); line-height: 1.6; }

.lh-trust__specs {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 12px;
  margin-top: 40px;
}
.lh-trust__spec {
  border: 1px solid color-mix(in srgb, var(--_ink) 10%, transparent);
  border-radius: 12px;
  padding: 14px 16px;
}
.lh-trust__spec-title { font-size: 13px; font-weight: 700; color: color-mix(in srgb, var(--_ink) 90%, transparent); }
.lh-trust__spec-desc { font-size: 12px; color: color-mix(in srgb, var(--_ink) 72%, transparent); line-height: 1.7; margin: 6px 0 0; }

.lh-trust__footer {
  margin-top: 48px;
  padding-top: 22px;
  border-top: 1px solid color-mix(in srgb, var(--_ink) 12%, transparent);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.lh-trust__brand { font-size: 22px; font-weight: 800; color: var(--_ink); }
.lh-trust__brand .dot { color: var(--va-accent, #c2410c); }
.lh-trust__meta {
  font-size: 12px;
  color: color-mix(in srgb, var(--_ink) 72%, transparent);
  font-family: var(--va-font-mono, ui-monospace, monospace);
}
</style>
