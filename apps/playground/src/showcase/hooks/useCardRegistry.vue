<script setup lang="ts">
import { computed, defineComponent, h } from "vue";
import { VaButton, useCardRegistry } from "@vuagent/ui";

const registry = useCardRegistry();

const DemoCard = defineComponent({
  props: { text: { type: String, default: "" } },
  setup(props) {
    return () =>
      h(
        "div",
        { style: "padding:10px 12px;border-radius:8px;background:#fff;border:1px solid rgba(26,25,23,.14);font-size:13px" },
        `自定义卡片：${props.text}`,
      );
  },
});

registry.register("demo-card", DemoCard);
const found = computed(() => registry.get("demo-card"));
const names = computed(() => Object.keys(registry.components.value ?? {}));
</script>

<template>
  <div class="col">
    <component :is="found" text="来自 register() 的组件" />
    <p class="meta">已注册：{{ names.join("、") || "（空）" }}</p>
    <VaButton size="sm" variant="ghost" @click="registry.unregister('demo-card')">注销</VaButton>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; }
.meta { margin: 0; font-size: 12px; color: var(--va-muted, #6f6d66); }
</style>
