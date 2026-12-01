<script setup lang="ts">
import { ref } from "vue";
import { VaSkillsPanel, type SkillItem } from "@vuagent/ui";

const skills: SkillItem[] = [
  { name: "code-review", description: "代码评审流程：五轴检查（正确性/可读性/架构/安全/性能）", source: "project", fileDisabled: false, enabled: true },
  { name: "deploy", description: "部署操作知识：构建 → 镜像 → 滚动发布 → 健康检查", source: "user", fileDisabled: false, enabled: true },
  { name: "legacy-migration", description: "旧库迁移手册（SKILL.md 声明禁用，开关锁定）", source: "user", fileDisabled: true, enabled: false },
  { name: "sql-opt", description: "SQL 优化清单：索引/执行计划/慢查询定位", source: "bundled", fileDisabled: false, enabled: false },
];

const skillsState = ref(skills);

function onToggle(skill: SkillItem) {
  const target = skillsState.value.find((s) => s.name === skill.name);
  if (target) target.enabled = !target.enabled;
}
</script>

<template>
  <div class="col">
    <VaSkillsPanel
      :skills="skillsState"
      workspace-name="vuagent"
      @toggle="onToggle"
    />
  </div>
</template>

<style scoped>
.col { display: grid; gap: 16px; max-width: 640px; }
</style>
