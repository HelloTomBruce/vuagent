<script setup lang="ts">
import { computed, ref } from "vue";
import { withBase } from "vitepress";
import { useDocsLocale } from "../../composables/useDocsLocale";

const COPY = {
  zh: {
    secTitle: "真实业务系统 × 嵌入式 Copilot",
    secSub: "三个真实接入形态的案例：已有业务系统保持原样，右侧 Copilot 嵌入后获得巡检、审批与任务管理能力。以下为案例实拍——不是概念图。",
    heroLabel: "总宣传片",
    heroTitle: "vuagent · 47 秒总览",
    heroDesc: "从「文本流」到「组件流」：三场景蒙太奇一次看完。",
    cloudopsLabel: "① 云运维 Copilot",
    cloudopsTitle: "巡检 → 事件深挖 → 审批扩容，一气呵成",
    cloudopsDesc: "只读巡检返回带趋势与 SLO 的健康卡；扩容属于高危写操作，安全引擎自动挂起，批准后执行链唤醒。",
    analysisLabel: "② 数据分析副驾",
    analysisTitle: "计划先行，图表即结果",
    analysisDesc: "agent 先把分析计划亮出来供核对，执行后 KPI 趋势与渠道构成渲染成图表卡，报告卡上可直接下钻明细。",
    tasksLabel: "③ 后台任务管家",
    tasksTitle: "任务在跑，日志在滚",
    tasksDesc: "耗时任务交给 agent 后台执行：收件箱统一管理状态演进，ANSI 终端卡实时跟踪日志流。",
    barNote: "视频后期上线 · 先看下方逐场景实拍",
    tablistAria: "选择演示场景",
    sourceLink: "案例源码 ↗",
    guideLink: "接入指南",
  },
  en: {
    secTitle: "Real business systems × embedded Copilot",
    secSub: "Three real integration patterns: your existing system stays as-is, while the embedded Copilot on the right gains inspection, approval, and task management. Real footage below — not concept renders.",
    heroLabel: "Main trailer",
    heroTitle: "vuagent · 47-second overview",
    heroDesc: "From text stream to component stream: a three-scene montage in one watch.",
    cloudopsLabel: "① Cloud Ops Copilot",
    cloudopsTitle: "Inspect → investigate → approve scale-out, in one flow",
    cloudopsDesc: "Read-only inspection returns health cards with trends and SLOs; scale-out is a high-risk write — the safety engine suspends it automatically, and the execution chain resumes on approval.",
    analysisLabel: "② Data Analysis Copilot",
    analysisTitle: "Plan first, charts as results",
    analysisDesc: "The agent shows its analysis plan for review first; after execution, KPI trends and channel mix render as chart cards, with drill-down straight from the report card.",
    tasksLabel: "③ Background Task Manager",
    tasksTitle: "Tasks run, logs roll",
    tasksDesc: "Hand long-running jobs to the agent: an inbox tracks every status transition, and ANSI terminal cards stream logs in real time.",
    barNote: "Video coming soon · see the per-scene footage below",
    tablistAria: "Choose a demo scene",
    sourceLink: "Example source ↗",
    guideLink: "Integration guide",
  },
} as const;
const { copy: resolveCopy, localePath } = useDocsLocale();
/** copy() 是取词函数、不是对象：漏调即整页文案 undefined（见 useDocsLocale 注释） */
const copy = resolveCopy(COPY);

/**
 * 演示视频注册表：视频就绪后把 src 置为 withBase("/videos/<name>.mp4")
 * （文件放 apps/docs/public/videos/），占位自动切换为可播放视频。
 */
const SLOTS = [
  {
    id: "hero",
    label: copy.heroLabel,
    title: copy.heroTitle,
    desc: copy.heroDesc,
    poster: withBase("/img/landing/host-cloudops-real.jpg"),
    video: withBase("/videos/hero.mp4"),
    featured: true,
  },
  {
    id: "cloudops",
    label: copy.cloudopsLabel,
    title: copy.cloudopsTitle,
    desc: copy.cloudopsDesc,
    poster: withBase("/img/landing/host-cloudops-real.jpg"),
    video: withBase("/videos/cloudops.mp4"),
    featured: false,
  },
  {
    id: "analysis",
    label: copy.analysisLabel,
    title: copy.analysisTitle,
    desc: copy.analysisDesc,
    poster: withBase("/img/landing/host-analysis-real.jpg"),
    video: withBase("/videos/analysis.mp4"),
    featured: false,
  },
  {
    id: "tasks",
    label: copy.tasksLabel,
    title: copy.tasksTitle,
    desc: copy.tasksDesc,
    poster: withBase("/img/landing/host-tasks-real.jpg"),
    video: withBase("/videos/tasks.mp4"),
    featured: false,
  },
];

const featured = SLOTS[0];
const scenes = SLOTS.filter((s) => !s.featured);

const active = ref(scenes[0].id);
const scene = computed(() => scenes.find((s) => s.id === active.value)!);

function onArrowKey(event: KeyboardEvent) {
  const ids = scenes.map((s) => s.id);
  const current = ids.indexOf(active.value);
  let next = current;
  if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (current + 1) % ids.length;
  else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (current - 1 + ids.length) % ids.length;
  else return;
  event.preventDefault();
  active.value = ids[next];
  document.getElementById(`lh-demo-tab-${ids[next]}`)?.focus();
}
</script>

<template>
  <section class="lh-demo">
    <div class="lh-demo__inner">
      <h2 class="lh-sec-title">{{ copy.secTitle }}</h2>
      <p class="lh-sec-sub">{{ copy.secSub }}</p>

      <!-- 总宣传片位 -->
      <div class="lh-demo__featured">
        <video
          v-if="featured.video"
          class="lh-demo__frame"
          :src="featured.video"
          :poster="featured.poster"
          controls
          muted
          playsinline
          preload="metadata"
        ></video>
        <div v-else class="lh-demo__frame lh-demo__frame--placeholder">
          <img class="lh-demo__poster" :src="featured.poster" :alt="featured.title" />
          <div class="lh-demo__bar">
            <span class="lh-demo__bar-title">{{ featured.title }}</span>
            <span class="lh-demo__bar-note">{{ copy.barNote }}</span>
          </div>
        </div>
      </div>

      <!-- 逐场景 -->
      <div class="lh-demo__tabs" role="tablist" :aria-label="copy.tablistAria" @keydown="onArrowKey">
        <button
          v-for="s in scenes"
          :id="`lh-demo-tab-${s.id}`"
          :key="s.id"
          type="button"
          class="lh-demo__tab"
          :class="{ 'lh-demo__tab--active': s.id === active }"
          role="tab"
          :aria-selected="s.id === active"
          :aria-controls="`lh-demo-panel-${s.id}`"
          :tabindex="s.id === active ? 0 : -1"
          @click="active = s.id"
        >
          {{ s.label }}
        </button>
      </div>

      <div
        :id="`lh-demo-panel-${scene.id}`"
        class="lh-demo__stage"
        role="tabpanel"
        :aria-label="scene.label"
      >
        <video
          v-if="scene.video"
          class="lh-demo__frame"
          :src="scene.video"
          :poster="scene.poster"
          controls
          muted
          playsinline
          preload="metadata"
        ></video>
        <div v-else class="lh-demo__frame lh-demo__frame--placeholder">
          <img class="lh-demo__poster" :src="scene.poster" :alt="scene.title" />
          <div class="lh-demo__bar">
            <span class="lh-demo__bar-title">{{ scene.title }}</span>
            <span class="lh-demo__bar-links">
              <a
                href="https://github.com/HelloTomBruce/vuagent/tree/main/examples/agent-gallery"
                target="_blank"
                rel="noreferrer"
              >{{ copy.sourceLink }}</a>
              <a :href="localePath('/guide/getting-started')">{{ copy.guideLink }}</a>
            </span>
          </div>
        </div>
        <p class="lh-demo__desc">{{ scene.desc }}</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.lh-demo {
  /* 亮暗双主题：本地变量承载版块配色，.dark 祖先类翻转（与 tokens.css 的 .dark 块同机制） */
  --_bg: #f7f5f1;
  --_panel: #ffffff;
  --_ink: #1a1917;
  --_accent: #c2410c;
}
.dark .lh-demo {
  --_bg: #141311;
  --_panel: #1c1a17;
  --_ink: #f0eee9;
  --_accent: #e8925e;
}
.lh-demo { background: var(--_bg); }
.lh-demo__inner {
  max-width: 1180px;
  margin: 0 auto;
  padding: 76px 32px;
}
.lh-sec-title {
  margin: 0;
  font-size: 34px;
  font-weight: 800;
  color: var(--_ink);
}
.lh-sec-sub {
  margin: 12px 0 0;
  font-size: 16px;
  color: color-mix(in srgb, var(--_ink) 72%, transparent);
  max-width: 780px;
  line-height: 1.8;
}
.lh-demo__featured { margin-top: 32px; }

.lh-demo__tabs { display: flex; gap: 8px; margin-top: 40px; flex-wrap: wrap; }
.lh-demo__tab {
  font-size: 13px;
  font-weight: 600;
  padding: 8px 16px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--_ink) 18%, transparent);
  background: var(--_panel);
  color: color-mix(in srgb, var(--_ink) 72%, transparent);
  cursor: pointer;
  transition: all 0.15s;
}
.lh-demo__tab:hover { border-color: var(--_accent); color: var(--_accent); }
.lh-demo__tab--active {
  background: var(--va-accent, #c2410c);
  border-color: var(--va-accent, #c2410c);
  color: var(--va-accent-contrast, #ffffff);
}
.lh-demo__tab:focus-visible {
  outline: 2px solid var(--_accent);
  outline-offset: 2px;
}

.lh-demo__stage { margin-top: 20px; }
.lh-demo__frame {
  width: 100%;
  aspect-ratio: 16 / 9;
  border-radius: 16px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--_accent) 28%, transparent);
  box-shadow: 0 0 0 1px rgba(194, 65, 12, 0.1), 0 30px 90px rgba(0, 0, 0, 0.5);
  background: var(--_panel);
  display: block;
}
.lh-demo__frame--placeholder { position: relative; }
.lh-demo__poster {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center top;
  display: block;
  filter: saturate(0.94);
}
.lh-demo__bar {
  position: absolute;
  inset: auto 0 0 0;
  padding: 16px 22px;
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  background: linear-gradient(180deg, color-mix(in srgb, var(--_bg) 0%, transparent) 0%, color-mix(in srgb, var(--_bg) 82%, transparent) 55%);
}
.lh-demo__bar-title { color: var(--_ink); font-size: 16px; font-weight: 600; }
.lh-demo__bar-note { color: color-mix(in srgb, var(--_ink) 60%, transparent); font-size: 12px; }
.lh-demo__bar-links { margin-left: auto; display: flex; gap: 16px; }
.lh-demo__bar-links a {
  color: var(--_accent);
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
}
.lh-demo__bar-links a:hover { text-decoration: underline; }
.lh-demo__desc {
  margin: 16px 2px 0;
  font-size: 14px;
  color: color-mix(in srgb, var(--_ink) 72%, transparent);
  line-height: 1.8;
}
</style>
