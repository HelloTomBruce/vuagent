<script setup lang="ts">
import { VaTipsPanel, type TipItem } from "@vuagent/ui";

const tips: TipItem[] = [
  { id: "t1", title: "⌘K 打开命令面板", body: "任何页面都能直接跳到组件或会话。" },
  { id: "t2", title: "按分类浏览", body: "左侧分类与 docs 站同一份 manifest，不会漂移。" },
  { id: "t3", title: "demo 即文档", body: "每张卡片都能展开 API 表与安装命令。" },
];
</script>

<template>
  <VaTipsPanel :tips="tips" title="上手提示" dismissible />
</template>
