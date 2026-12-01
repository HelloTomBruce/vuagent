<script setup lang="ts">
import { ref } from "vue";
import { VaDock, type DockPaneState } from "@vuagent/ui";

const panes = ref<DockPaneState[]>([
  { tabs: [{ id: "diff", label: "变更" }, { id: "files", label: "文件" }], activeId: "diff" },
  { tabs: [{ id: "terminal", label: "终端" }, { id: "log", label: "日志" }], activeId: "terminal" },
]);
</script>

<template>
  <div class="wrap">
    <VaDock :panes="panes">
      <!-- 面板内容由宿主经 #pane 作用域插槽注入（paneIndex / tabId） -->
      <template #pane="{ paneIndex, tabId }">
        <div class="pane">
          面板 {{ paneIndex + 1 }} · 当前 Tab：{{ tabId || "（空）" }}
          <span class="hint">拖分隔条可调比例（20%–80%），支持全屏与折叠</span>
        </div>
      </template>
    </VaDock>
  </div>
</template>

<style scoped>
.wrap { height: 200px; }
.pane { display: grid; gap: 6px; padding: 14px; font-size: 12.5px; }
.hint { color: var(--va-muted, #6f6d66); font-size: 11.5px; }
</style>
