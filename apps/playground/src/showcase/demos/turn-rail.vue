<script setup lang="ts">
import { ref } from "vue";
import { VaTurnRail, type TurnRailItem } from "@vuagent/ui";

/**
 * 真实形态的迷你会话：滚动容器 + 带 data-turn-id 锚点的轮次行 + 右侧浮动的跳转轨。
 * 点击轨上的标记 → 容器平滑滚动到对应轮次；滚动时轨自动高亮当前轮并填充进度。
 */
const container = ref<HTMLElement | null>(null);

const items: TurnRailItem[] = [
  { id: "t1", label: "把发布冒烟拆成独立工作流", role: "user" },
  { id: "t2", label: "已拆分：Publish 只对上传负责，冒烟由 Smoke 工作流验证", role: "assistant", status: "done" },
  { id: "t3", label: "组件展示按分类重排", role: "user" },
  { id: "t4", label: "重排完成，86 组件 + 17 hooks 全覆盖", role: "assistant", status: "done" },
  { id: "t5", label: "Dock 分屏布局修一下", role: "user" },
  { id: "t6", label: "已修：分屏 grid 显式列定位", role: "assistant", status: "streaming" },
];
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
