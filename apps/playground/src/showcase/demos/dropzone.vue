<script setup lang="ts">
import { ref } from "vue";
import { VaDropzone, type DropzoneFile } from "@vuagent/ui";

const files = ref<DropzoneFile[]>([
  { id: "f1", name: "report.csv", size: 20480, progress: 100, status: "done" },
  { id: "f2", name: "screenshot.png", size: 90210, progress: 42, status: "uploading" },
  { id: "f3", name: "archive.zip", size: 30 * 1024 * 1024, status: "error", error: "超过 20MB 上限" },
]);
</script>

<template>
  <VaDropzone :files="files" multiple accept=".csv,image/*" label="拖入文件，或点击选择" />
</template>
