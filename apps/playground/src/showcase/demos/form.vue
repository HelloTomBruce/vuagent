<script setup lang="ts">
import { VaForm, type FormFieldItem } from "@vuagent/ui";

const fields: FormFieldItem[] = [
  { key: "name", label: "工作区名称", type: "text", required: true, placeholder: "如 vuagent" },
  { key: "path", label: "路径", type: "text", description: "留空则使用默认目录" },
  { key: "branch", label: "分支", type: "select", options: [{ value: "main", label: "main" }, { value: "next", label: "next" }] },
  { key: "note", label: "备注", type: "textarea" },
  { key: "trust", label: "信任此工作区", type: "boolean", description: "自动批准低风险操作" },
];
</script>

<template>
  <VaForm title="新建工作区" description="填写后由 agent 初始化环境。" :fields="fields" submit-label="创建" />
</template>
