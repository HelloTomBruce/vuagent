<script setup lang="ts">
import { VaToolCallCard, VaToolCallGroup } from "@vuagent/ui";

const started = Date.now() - 1800;
</script>

<template>
  <div class="col">
    <VaToolCallCard name="fs.read" status="success" :args="{ file: 'publish.yml' }" :result="{ ok: true, lines: 243 }" :duration="900" />
    <VaToolCallCard name="pnpm.test" status="running" :args="{ filter: 'ui' }" :started-at="started" />
    <VaToolCallCard
      name="registry.push"
      status="error"
      :args="{ tag: 'v0.9.0' }"
      error="registry 401：访问令牌已过期，请重新登录"
    />
    <VaToolCallGroup
      :calls="[
        { name: 'search_web', status: 'success', duration: 1600, args: { query: 'npm validate' } },
        { name: 'read_file', status: 'success', duration: 700, args: { file: 'smoke.yml' } },
        { name: 'gh_run', status: 'error', duration: 900, args: { workflow: 'smoke.yml' }, error: 'workflow not found on default branch' },
      ]"
    />
  </div>
</template>

<style scoped>
.col { display: grid; gap: 12px; max-width: 560px; }
</style>
