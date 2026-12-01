<script setup lang="ts">
import { VaAssistantTurn } from "@vuagent/ui";
</script>

<template>
  <VaAssistantTurn
    content="发布链已解耦：Publish 只对上传负责，产物冒烟由独立 Smoke 工作流在 validate 结束后验证。"
    thought="先确认根因：npm validate 阶段版本不可解析，10 分钟预算必然超时。"
    :thought-duration="4200"
    :tool-count="3"
  />
</template>
