<script setup lang="ts">
import { computed, ref } from "vue";
import { VaDock, type DockPaneState } from "@vuagent/ui";

const left = ref<DockPaneState>({
  tabs: [{ id: "diff", label: "变更" }, { id: "files", label: "文件" }],
  activeId: "diff",
});
const right = ref<DockPaneState>({
  tabs: [{ id: "terminal", label: "终端" }, { id: "log", label: "日志" }],
  activeId: "terminal",
});

const splitOn = ref(true);
const fullscreen = ref<number | null>(null);
const collapsed = ref(false);

const panes = computed(() => (splitOn.value ? [left.value, right.value] : [left.value]));
const paneAt = (i: number): DockPaneState => (i === 0 ? left.value : right.value);

function onAdd(i: number): void {
  const pane = paneAt(i);
  const id = `tab-${i}-${pane.tabs.length + 1}`;
  pane.tabs = [...pane.tabs, { id, label: `新面板 ${pane.tabs.length + 1}` }];
  pane.activeId = id;
}
function onClose(i: number, id: string): void {
  const pane = paneAt(i);
  pane.tabs = pane.tabs.filter((t) => t.id !== id);
  if (pane.activeId === id) pane.activeId = pane.tabs[0]?.id ?? "";
}
function onSelect(i: number, id: string): void {
  paneAt(i).activeId = id;
}
</script>

<template>
  <div class="col">
    <div v-if="collapsed" class="collapsed">
      面板区已收起
      <button type="button" class="link" @click="collapsed = false">展开</button>
    </div>
    <div v-else class="wrap">
      <VaDock
        :panes="panes"
        :fullscreen-pane="fullscreen"
        @add="onAdd"
        @close="onClose"
        @select="onSelect"
        @split="splitOn = true"
        @unsplit="splitOn = false"
        @fullscreen="fullscreen = $event"
        @collapse="collapsed = true"
      >
        <template #pane="{ paneIndex, tabId }">
          <div class="pane">
            面板 {{ paneIndex + 1 }} · 当前 Tab：{{ tabId || "（空）" }}
            <span class="hint">拖分隔条调比例（20%–80%）· 右上手势：分屏 / 全屏 / 收起</span>
          </div>
        </template>
      </VaDock>
    </div>
    <p class="meta">
      分屏 {{ splitOn ? "开" : "关" }} · 全屏 {{ fullscreen === null ? "关" : `面板 ${fullscreen + 1}` }}
    </p>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; }
.wrap { height: 220px; }
.pane { display: grid; gap: 6px; padding: 14px; font-size: 12.5px; }
.hint { color: var(--va-muted, #6f6d66); font-size: 11.5px; }
.meta { margin: 0; font-size: 12px; color: var(--va-muted, #6f6d66); }
.collapsed {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px;
  border: 1px dashed var(--va-edge, rgba(26, 25, 23, 0.12));
  border-radius: var(--va-radius-s, 8px);
  font-size: 12.5px;
}
.link {
  border: 0;
  background: none;
  padding: 0;
  font: inherit;
  color: var(--va-accent, #c2410c);
  cursor: pointer;
}
</style>
