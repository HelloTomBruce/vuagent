<script setup lang="ts">
import { ref } from "vue";
import { VaPromptLibrary, type PromptItem } from "@vuagent/ui";

const prompts: PromptItem[] = [
  { id: "p1", title: "代码评审", body: "按五轴评审当前 diff：正确性、可读性、架构、安全、性能，逐条给级别与证据。", category: "工程", tags: ["review"] },
  { id: "p2", title: "发布前检查", body: "跑 typecheck / test / build / registry 新鲜度，报告每步 exit code。", category: "工程", tags: ["release"] },
  { id: "p3", title: "文档改写", body: "把这份技术说明改写成面向新人的上手文档，保留结论与命令。", category: "写作" },
];

const chosen = ref("（尚未选用）");
</script>

<template>
  <div class="col">
    <VaPromptLibrary :prompts="prompts" placeholder="搜索提示词…" :body-clamp="2" @use="chosen = `已选用「${$event.title}」`" />
    <p class="meta">{{ chosen }}</p>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; }
.meta { margin: 0; font-size: 12px; color: var(--va-muted, #6f6d66); }
</style>
