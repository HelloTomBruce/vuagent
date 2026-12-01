<script setup lang="ts">
import { VaCommentThread, type CommentItem } from "@vuagent/ui";

const comments: CommentItem[] = [
  { id: "c1", author: "张贝", initials: "ZB", role: "作者", text: "冒烟拆出去之后，Publish 不再假红了。", createdAt: Date.now() - 3600000 },
  { id: "c2", author: "docs-agent", initials: "DA", role: "agent", text: "建议在 summary 里附上触发命令。", createdAt: Date.now() - 1200000 },
  { id: "c3", author: "你", initials: "ME", text: "已补。", pending: true },
];
</script>

<template>
  <VaCommentThread :comments="comments" placeholder="写一条评论…" composer />
</template>
