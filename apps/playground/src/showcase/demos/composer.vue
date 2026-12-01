<script setup lang="ts">
import { ref } from "vue";
import { VaComposer } from "@vuagent/ui";

const text = ref("");
const models = [
  { id: "fast", label: "Claude Haiku", meta: "快" },
  { id: "deep", label: "Claude Sonnet", meta: "默认" },
];
const permissions = [
  { id: "ask", label: "每次询问", desc: "危险操作需批准" },
  { id: "auto", label: "自动批准", desc: "信任当前工作区" },
];
const model = ref("deep");
const permission = ref("ask");
</script>

<template>
  <VaComposer
    v-model:text="text"
    placeholder="描述你要做的事…"
    :models="models"
    :model="model"
    :permissions="permissions"
    :permission="permission"
    @update:model="model = $event"
    @update:permission="permission = $event"
    @send="text = ''"
  />
</template>
