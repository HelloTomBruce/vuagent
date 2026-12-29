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
  // workspace 切换：历史区状态一并重置（不残留上一个仓库的提交数据）
  gitLog.value = null;
  logOpen.value = false;
  if (!id) return;
  loading.value = true;
  status.value = await fetchWorkspaceGitStatus(id);
  loading.value = false;
}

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

/* ---------------- 历史提交（惰性拉取：展开折叠区时才请求；折叠态与刷新解耦） ---------------- */

import {
  fetchWorkspaceGitLog,
  type WorkspaceGitLog,
} from "../api/client";

const logOpen = ref(false);
const logLoading = ref(false);
const gitLog = ref<WorkspaceGitLog | null>(null);

// immediate 同步执行 load（引用 gitLog/logOpen）——注册点必须在这些 ref
// 初始化之后，否则 TDZ ReferenceError：fetch 永不发出、面板静默显示
// 「读取 git 状态失败」（变化回调在挂载完成后触发，故面板常开时表现正常）
watch(() => props.workspaceId, load, { immediate: true });

function shortHash(hash: string): string {
  return hash.slice(0, 7);
}

/** 提交时间本地化短格式（跟随界面语言：Intl 由 locale 决定） */
function formatCommitDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function toggleLog() {
  logOpen.value = !logOpen.value;
  // 首次展开惰性拉取；再次点击 = 收起（不重拉，重取走顶部刷新按钮）
  if (!logOpen.value || gitLog.value) return;
  logLoading.value = true;
  try {
    const result = await fetchWorkspaceGitLog(props.workspaceId);
    // 非 2xx httpGet 返回 null：显式转失败态渲染提示（不留 240px 空白盒）
    gitLog.value = result ?? { root: "", supported: false };
  } catch {
    gitLog.value = { root: "", supported: false };
  } finally {
    logLoading.value = false;
  }
}

/** 头部刷新：改动区必刷；历史区展开中则并发重取（提交代码后历史不陈旧） */
async function refresh() {
  await load(props.workspaceId);
  if (logOpen.value) {
    logLoading.value = true;
    try {
      const result = await fetchWorkspaceGitLog(props.workspaceId);
      gitLog.value = result ?? { root: "", supported: false };
    } catch {
      gitLog.value = { root: "", supported: false };
    } finally {
      logLoading.value = false;
    }
  }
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
          <button class="va-gittab__refresh" type="button" :aria-label="t('console.gitPanel.refreshAria')" @click="refresh">
            <RefreshCw :size="13" />
          </button>
        </VaTooltip>
      </header>

      <div v-if="status?.supported" class="va-gittab__changes">
        <VaFileTree
          v-if="changedTree.length"
          :tree="changedTree"
          :default-expand-depth="2"
          :aria-label="t('console.gitPanel.changesAria')"
          @open="openFileDiff"
        />
        <div v-else class="va-console__rtab-empty">
          <p>{{ t('console.gitPanel.noChanges') }}</p>
        </div>
      </div>
      <div v-else class="va-gittab__changes">
        <div class="va-console__rtab-empty">
          <p>{{ status?.reason ?? t('console.gitPanel.statusFailed') }}</p>
        </div>
      </div>

      <!-- 历史提交（折叠区：支持的仓库才显示；展开惰性拉取最近 100 条） -->
      <button
        v-if="status?.supported"
        class="va-gittab__log-toggle"
        type="button"
        :aria-expanded="logOpen"
        @click="toggleLog"
      >
        <span>{{ t('console.gitPanel.logTitle') }}</span>
        <span class="va-gittab__log-chevron" :class="{ 'is-open': logOpen }">▾</span>
      </button>
      <div v-if="logOpen && status?.supported" class="va-gittab__log">
        <div v-if="logLoading" class="va-rsb__skeleton" :aria-label="t('console.gitPanel.logLoadingAria')">
          <VaSkeleton :height="14" radius="4px" />
          <VaSkeleton :height="14" radius="4px" width="86%" />
          <VaSkeleton :height="14" radius="4px" width="72%" />
        </div>
        <template v-else-if="gitLog">
          <div v-if="!gitLog.supported" class="va-console__rtab-empty"><p>{{ gitLog.reason ?? t('console.gitPanel.logFailed') }}</p></div>
          <div v-else-if="!gitLog.commits?.length" class="va-console__rtab-empty"><p>{{ t('console.gitPanel.logEmpty') }}</p></div>
          <ol v-else class="va-gittab__log-list">
            <li v-for="c in gitLog.commits" :key="c.hash" class="va-gittab__log-item">
              <code class="va-gittab__log-hash" :title="c.hash">{{ shortHash(c.hash) }}</code>
              <div class="va-gittab__log-main">
                <p class="va-gittab__log-subject" :title="c.subject">{{ c.subject }}</p>
                <p class="va-gittab__log-meta">{{ c.author }} · {{ formatCommitDate(c.date) }}</p>
              </div>
            </li>
          </ol>
          <p v-if="gitLog.truncated" class="va-gittab__log-truncated">{{ t('console.gitPanel.logTruncated') }}</p>
        </template>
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

/* 历史提交折叠区（flex 布局：toggle 固定底部；展开区固定默认高度独立滚动，
   改动区 flex:1 弹性让出空间——两区各自滚动互不挤压） */
.va-gittab { display: flex; flex-direction: column; min-height: 0; }
.va-gittab__changes { flex: 1 1 0; min-height: 0; overflow-y: auto; }
.va-gittab__log-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: var(--va-s3h, 6px) var(--va-s4, 12px);
  border: none;
  border-top: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  background: transparent;
  cursor: pointer;
  font-size: var(--va-fs-sm, 12px);
  color: var(--va-ink-2, #43413c);
  text-align: left;
}
.va-gittab__log-toggle:hover { background: var(--va-bg-subtle, #efede7); }
.va-gittab__log-chevron { transition: transform var(--va-dur-2, 200ms) ease; }
.va-gittab__log-chevron.is-open { transform: rotate(180deg); }
.va-gittab__log {
  flex: none;
  height: 240px; /* 展开默认高度；改动区由 flex 自动让出空间 */
  border-top: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  overflow-y: auto;
}
.va-gittab__log-list { list-style: none; margin: 0; padding: var(--va-s2, 4px) 0; }
.va-gittab__log-item { display: flex; gap: var(--va-s3h, 6px); padding: var(--va-s2, 4px) var(--va-s4, 12px); }
.va-gittab__log-hash { flex: none; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: var(--va-muted, #6f6d66); padding-top: 2px; }
.va-gittab__log-main { min-width: 0; }
.va-gittab__log-subject { margin: 0; font-size: var(--va-fs-sm, 12px); color: var(--va-ink, #1a1917); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.va-gittab__log-meta { margin: 0; font-size: 11px; color: var(--va-muted, #6f6d66); }
.va-gittab__log-truncated { margin: 0; padding: var(--va-s2, 4px) var(--va-s4, 12px); font-size: 11px; color: var(--va-muted, #6f6d66); }
</style>
