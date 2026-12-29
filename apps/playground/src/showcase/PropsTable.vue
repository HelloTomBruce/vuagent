<script setup lang="ts">
import type { ComponentPropMeta } from "../../../../meta/components.mjs";

defineProps<{ props: ComponentPropMeta[] }>();
</script>

<template>
  <table class="props">
    <thead>
      <tr>
        <th>Prop / 事件</th>
        <th>类型</th>
        <th>默认</th>
        <th>说明</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="p in props" :key="p.name">
        <td><code>{{ p.name }}</code></td>
        <td><code>{{ p.type }}</code></td>
        <td>{{ p.default }}</td>
        <td>{{ p.desc }}</td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
.props {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--va-fs-xs, 11px);
}

.props th {
  text-align: left;
  font-weight: var(--va-fw-semibold, 600);
  color: var(--va-muted, #6f6d66);
  padding: 6px 10px 6px 0;
  border-bottom: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  white-space: nowrap;
}

.props td {
  padding: 6px 10px 6px 0;
  border-bottom: 1px solid var(--va-edge-soft, rgba(26, 25, 23, 0.07));
  vertical-align: top;
  color: var(--va-ink-2, #43413c);
}

.props code {
  font-size: 11.5px;
  background: var(--va-bg-subtle, #efede7);
  border-radius: var(--va-radius-xs, 4px);
  padding: 1px 4px;
  white-space: nowrap;
}
</style>
