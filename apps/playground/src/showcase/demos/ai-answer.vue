<script setup lang="ts">
import { VaAiAnswer } from "@vuagent/ui";

const sources = [
  { id: "s1", title: "npm docs · publish validation", url: "https://docs.npmjs.com", origin: "npm" },
  { id: "s2", title: "registry 元数据端点", url: "https://registry.npmjs.org", origin: "registry" },
];
</script>

<template>
  <VaAiAnswer
    question="为什么发布后 10 分钟还装不上？"
    answer="版本发布后会进入 registry 的 validate 阶段，期间 packument 与安装都解析不到该版本；validate 可能持续数小时，结束后才对外可见。"
    :sources="sources"
  />
</template>
