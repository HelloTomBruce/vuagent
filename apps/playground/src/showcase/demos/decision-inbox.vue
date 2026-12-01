<script setup lang="ts">
import { VaDecisionInbox, type Decision } from "@vuagent/ui";

const decisions: Decision[] = [
  { id: "d1", title: "定价页新版本发布到生产环境", detail: "预计影响 12% 流量", primary: "立即发布", secondary: "先灰度" },
  { id: "d2", title: "给 30 天未活跃用户发召回邮件", detail: "共 1,204 人", primary: "发送", secondary: "先看名单" },
];
</script>

<template>
  <VaDecisionInbox :decisions="decisions" />
</template>
