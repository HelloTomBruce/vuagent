<script setup lang="ts">
import { ref } from "vue";
import { VaTurnRail, type TurnRailItem } from "@vuagent/ui";

/**
 * 真实形态的迷你会话：滚动容器 + 带 data-turn-id 锚点的轮次行 + 右侧浮动的跳转轨。
 * 点击轨上的标记 → 容器平滑滚动到对应轮次；滚动时轨自动高亮当前轮并填充进度。
 * 轮次多到超出轨的高度上限（默认 min(52vh, 320px)）：轨内可滚动、上下缘出渐隐提示，
 * 当前轮滚出视野时轨自动跟随回来。
 */
const container = ref<HTMLElement | null>(null);

const SCRIPT: Array<[string, string]> = [
  ["把发布冒烟拆成独立工作流", "已拆分：Publish 只对上传负责，冒烟由 Smoke 工作流验证"],
  ["组件展示按分类重排", "重排完成，86 组件 + 17 hooks 全覆盖"],
  ["Dock 分屏布局修一下", "已修：分屏 grid 显式列定位"],
  ["给按钮补按压反馈", "已加 :active 缩放，reduced-motion 下自动关闭"],
  ["暗色主题对比度巡检", "巡检完成：3 处边线色升到 edge-strong"],
  ["token 门禁偶尔误报", "定位到 fallback 空白归一化，已补测试"],
  ["加一个没有 dead zone 的虚拟列表", "VaVirtualList 落地，wheel 链路打通"],
  ["文档站搜索索引重建", "已切到构建期预生成，首屏不再拉全量"],
  ["跑一遍全量发布冒烟", "门禁全绿：typecheck / test / build / registry"],
];

const items: TurnRailItem[] = SCRIPT.flatMap(([ask, answer], i): TurnRailItem[] => [
  { id: `t${i * 2 + 1}`, label: ask, role: "user" },
  {
    id: `t${i * 2 + 2}`,
    label: answer,
    role: "assistant",
    status: i === SCRIPT.length - 1 ? "streaming" : "done",
  },
]);
</script>

<template>
  <!-- position:relative 是 floating 轨的定位锚（轨 absolute 在容器右侧垂直居中） -->
  <div class="chat">
    <div ref="container" class="chat__scroll">
      <div
        v-for="(item, i) in items"
        :key="item.id"
        class="chat__turn"
        :class="`chat__turn--${item.role}`"
        :data-turn-id="item.id"
      >
        <p class="chat__meta">#{{ i + 1 }} · {{ item.role === "user" ? "你" : "agent" }}</p>
        <p class="chat__text">{{ item.label }}</p>
        <p v-for="n in 2" :key="n" class="chat__filler">（占位内容行，撑出滚动高度）</p>
      </div>
    </div>
    <VaTurnRail :items="items" :container="container" :min-items="1" floating />
  </div>
</template>

<style scoped>
.chat {
  position: relative;
  height: 260px;
}

.chat__scroll {
  height: 100%;
  overflow-y: auto;
  padding: 12px 40px 12px 12px;
  border-radius: var(--va-radius-s, 8px);
  background: var(--va-card, #fff);
  border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
}

.chat__turn { margin-bottom: 14px; }
.chat__turn--user .chat__text { color: var(--va-accent, #c2410c); font-weight: var(--va-fw-semibold, 600); }

.chat__meta,
.chat__text,
.chat__filler { margin: 0 0 4px; font-size: 12.5px; line-height: 1.5; }
.chat__meta { font-size: 11px; color: var(--va-muted, #6f6d66); }
.chat__filler { color: var(--va-muted, #6f6d66); font-size: 11.5px; }
</style>
