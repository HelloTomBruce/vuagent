<script setup lang="ts">
import { VaMarkdown } from "@vuagent/ui";

const content = `## 发布结果

- **@vuagent/cli** 0.9.0 已上传
- 冒烟等待 registry validate 阶段

> 注意：validate 可能持续数小时。

\`\`\`bash
gh workflow run smoke.yml -f version=0.9.0
\`\`\`
`;
</script>

<template>
  <VaMarkdown :content="content" />
</template>
