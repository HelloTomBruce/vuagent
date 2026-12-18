<script setup lang="ts">
/**
 * Git 状态面板（右栏 Git tab）：当前工作区的分支与未提交变更。
 * - 数据：GET /api/workspaces/:id/git-status（只读 porcelain，服务端优雅降级）；
 * - 展示：变更路径重建为文件树喂给 VaFileTree（复用其状态徽标与目录聚合计数），
 *   等价于 IDE 提交面板的「改动文件」视图——只列变更项，不是磁盘全量；
 * - 已删除文件仍列出（badge D），这是变更视图的语义而非磁盘视图；
 * - 点击变更文件 → VaDialog 弹窗 + VaCodeDiff 展示 HEAD vs 工作区 diff
 *   （数据经 /git-file-diff；untracked 旧版为空、deleted 新版为空、二进制提示不渲染）。
 */
import { computed, ref, watch } from "vue";
import { useConsoleCopy } from "../locale";
import { RefreshCw } from "@lucide/vue";
import { VaCodeDiff, VaDialog, VaFileTree, VaSkeleton, VaTooltip } from "@vuagent/ui";
import {
  fetchGitFileDiff,
  fetchWorkspaceGitStatus,
  type GitFileDiff,
  type GitFileStatus,
  type GitStatusEntry,
  type WorkspaceGitStatus,
} from "../api/client";

const props = defineProps<{ workspaceId: string }>();

const { t } = useConsoleCopy();

const status = ref<WorkspaceGitStatus | null>(null);
const loading = ref(false);

async function load(id: string) {
  status.value = null;
  if (!id) return;
  loading.value = true;
  status.value = await fetchWorkspaceGitStatus(id);
  loading.value = false;
}

watch(() => props.workspaceId, load, { immediate: true });

/** 变更条目重建为嵌套文件树（ VaFileTree 输入形态），文件节点挂状态徽标 */
function buildChangedTree(entries: GitStatusEntry[]) {
  interface TmpNode {
    path: string;
    type: "file" | "dir";
    status?: GitFileStatus;
    children?: TmpNode[];
  }
  const roots: TmpNode[] = [];
  for (const entry of entries) {
    const segs = entry.path.split("/");
    let list = roots;
    for (let i = 0; i < segs.length; i++) {
      const full = segs.slice(0, i + 1).join("/");
      const isLast = i === segs.length - 1;
      let node = list.find((n) => n.path === full);
      if (!node) {
        node = { path: full, type: isLast ? "file" : "dir", children: isLast ? undefined : [] };
        list.push(node);
      }
      if (isLast) node.status = entry.status;
      else list = node.children!;
    }
  }
  return roots;
}

const changedTree = computed(() => buildChangedTree(status.value?.entries ?? []));
const changeCount = computed(() => status.value?.entries?.length ?? 0);

/* ---------------- 文件 diff 弹窗 ---------------- */

const FILE_STATUS_TEXT = computed<Record<GitFileStatus, string>>(() => ({
  modified: t("console.gitPanel.statusModified"),
  added: t("console.gitPanel.statusAdded"),
  deleted: t("console.gitPanel.statusDeleted"),
  untracked: t("console.gitPanel.statusUntracked"),
}));

const diffOpen = ref(false);
const diffLoading = ref(false);
const diffPath = ref("");
const diffStatus = ref<GitFileStatus | null>(null);
const diff = ref<GitFileDiff | null>(null);
/** 请求序号：快速连续打开两个变更文件时，慢的先发响应后到不得覆盖新内容
 *  （last-request-wins；与 FileContentDialog 同款守卫） */
let diffSeq = 0;

async function openFileDiff(node: { path: string; status?: string }) {
  diffPath.value = node.path;
  diffStatus.value = (node.status as GitFileStatus) ?? null;
  diff.value = null;
  diffOpen.value = true;
  const seq = ++diffSeq;
  diffLoading.value = true;
  const result = await fetchGitFileDiff(props.workspaceId, node.path);
  if (seq !== diffSeq) return; // 已切到其他文件：过期响应丢弃
  diff.value = result;
  diffLoading.value = false;
}
</script>

<template>
  <div class="va-gittab">
    <div v-if="loading && !status" class="va-rsb__skeleton" :aria-label="t('console.gitPanel.loadingAria')">
      <VaSkeleton :height="14" radius="4px" />
      <VaSkeleton :height="14" radius="4px" width="86%" />
      <VaSkeleton :height="14" radius="4px" width="72%" />
    </div>

    <template v-else>
      <header v-if="status?.supported" class="va-gittab__head">
        <span class="va-gittab__branch" :title="t('console.gitPanel.branchTitle', { branch: String(status.branch) })">{{ status.branch || t("console.gitPanel.noBranch") }}</span>
        <span v-if="status.ahead || status.behind" class="va-gittab__ab">
          <template v-if="status.ahead">↑{{ status.ahead }}</template>
          <template v-if="status.behind">↓{{ status.behind }}</template>
        </span>
        <span class="va-gittab__spacer" />
        <span v-if="changeCount > 0" class="va-gittab__count">{{ changeCount }}</span>
        <VaTooltip :content="t('console.gitPanel.refresh')" placement="left">
          <button class="va-gittab__refresh" type="button" :aria-label="t('console.gitPanel.refreshAria')" @click="load(props.workspaceId)">
            <RefreshCw :size="13" />
          </button>
        </VaTooltip>
      </header>

      <VaFileTree
        v-if="status?.supported && changedTree.length"
        :tree="changedTree"
        :default-expand-depth="2"
        :aria-label="t('console.gitPanel.changesAria')"
        @open="openFileDiff"
      />
      <div v-else-if="status?.supported" class="va-console__rtab-empty">
        <p>{{ t('console.gitPanel.noChanges') }}</p>
      </div>
      <div v-else class="va-console__rtab-empty">
        <p>{{ status?.reason ?? t('console.gitPanel.statusFailed') }}</p>
      </div>
    </template>

    <!-- 单文件 diff 弹窗：HEAD vs 工作区（lg 720px，内容区限高滚动） -->
    <VaDialog
      v-model:open="diffOpen"
      size="lg"
      :title="diffPath"
      :description="diffStatus ? FILE_STATUS_TEXT[diffStatus] : undefined"
      :aria-label="t('console.gitPanel.dialogAria')"
    >
      <div class="va-gittab__diff-body">
        <div v-if="diffLoading" class="va-rsb__skeleton" :aria-label="t('console.gitPanel.diffLoadingAria')">
          <VaSkeleton :height="14" radius="4px" />
          <VaSkeleton :height="14" radius="4px" width="86%" />
          <VaSkeleton :height="14" radius="4px" width="72%" />
        </div>
        <template v-else-if="diff">
          <div v-if="!diff.supported" class="va-gittab__diff-note">{{ diff.reason ?? t('console.gitPanel.diffFailed') }}</div>
          <div v-else-if="diff.binary" class="va-gittab__diff-note">{{ t('console.gitPanel.binaryNote') }}</div>
          <VaCodeDiff
            v-else
            :old-text="diff.oldText"
            :new-text="diff.newText"
            :file-name="diffPath"
            :context="3"
            word-level
          />
        </template>
      </div>
    </VaDialog>
  </div>
</template>

<style>
.va-gittab__head {
  display: flex;
  align-items: center;
  gap: var(--va-s3h, 6px);
  padding: var(--va-s3h, 6px) var(--va-s4, 12px);
  border-bottom: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  font-size: var(--va-fs-sm, 12px);
}
.va-gittab__branch {
  font-family: var(--va-font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-weight: var(--va-fw-semibold, 600);
  color: var(--va-ink, #1a1917);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.va-gittab__ab {
  flex: none;
  font-family: var(--va-font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: var(--va-fs-xs, 11px);
  color: var(--va-info, #2563eb);
  font-variant-numeric: tabular-nums;
}
.va-gittab__spacer { flex: 1; }
.va-gittab__count {
  flex: none;
  font-size: var(--va-fs-xs, 11px);
  color: var(--va-muted, #6f6d66);
  font-variant-numeric: tabular-nums;
}
.va-gittab__refresh {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: var(--va-radius-s, 8px);
  background: transparent;
  color: var(--va-muted, #6f6d66);
  cursor: pointer;
  transition: color var(--va-dur-1, 120ms) var(--va-ease, cubic-bezier(0.22, 1, 0.36, 1)), background var(--va-dur-1, 120ms) var(--va-ease, cubic-bezier(0.22, 1, 0.36, 1));
}
.va-gittab__refresh:hover { color: var(--va-ink-2, #43413c); background: var(--va-bg-subtle, #efede7); }

/* diff 弹窗内容：限高滚动 + 失败/二进制提示 */
.va-gittab__diff-body {
  max-height: min(60vh, 640px);
  overflow-y: auto;
}
.va-gittab__diff-note {
  padding: var(--va-s4, 12px);
  font-size: var(--va-fs-sm, 12px);
  color: var(--va-muted, #6f6d66);
}
</style>
