<script setup lang="ts">
import { ref } from "vue";
import { VaEmptyHero } from "@vuagent/ui";

const creating = ref(false);
const workspaces = [
  { id: "w1", name: "vuagent", path: "~/code/vuagent" },
  { id: "w2", name: "docs", path: "~/code/vuagent-docs" },
];
</script>

<template>
  <VaEmptyHero
    title="开始一个新会话"
    description="选择工作区，或让 agent 自己找路。"
    :workspaces="workspaces"
    :creating="creating"
    @create-session="creating = true"
  />
</template>
