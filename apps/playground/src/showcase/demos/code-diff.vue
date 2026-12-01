<script setup lang="ts">
import { VaCodeDiff } from "@vuagent/ui";

const oldText = `-  for i in $(seq 1 40); do
-    CODE=$(curl -s -o /dev/null -w '%{http_code}' ".../$VERSION")
-    if [ "$CODE" = "200" ]; then READY=yes; break; fi
-  done`;
const newText = `+  ERR="$(npm view "@vuagent/cli@$VERSION" version 2>&1 >/dev/null || true)"
+  if [ -z "$ERR" ]; then STATE="已可解析"
+  elif printf '%s' "$ERR" | grep -qE 'E404|ETARGET'; then STATE="validate 中"
+  else STATE="探测异常"; fi`;
</script>

<template>
  <VaCodeDiff file-name="publish.yml" :old-text="oldText" :new-text="newText" layout="side" />
</template>
