<script setup lang="ts">
/**
 * 文件内容查看弹窗（右栏文件树 → 只读预览）：
 * - 按服务端分类（kind）分发渲染：markdown → VaMarkdown；image → data URL img；
 *   text → 行号等宽 pre；binary/不支持 → 提示条 + 下载兜底（attachment 直链）
 * - 文本超 512KB 由服务端截断并标记 truncated（提示条说明）
 * - 触发：文件树叶子的 @open 事件（ConsoleRightSidebar 接线），本组件只负责弹窗呈现
 */
import { computed, ref, watch } from "vue";
import { Download } from "@lucide/vue";
import { VaDialog, VaMarkdown, VaSkeleton } from "@vuagent/ui";
import {
  fetchWorkspaceFileContent,
  workspaceFileDownloadUrl,
  type WorkspaceFileContent,
} from "../api/client";
import { useConsoleCopy } from "../locale";

/** 超过此大小的 markdown 回落行号纯文本渲染：
 *  markdown-it 解析 + 生成数千 DOM 节点在大文件下会卡顿（罕见，防御性保护） */
const MARKDOWN_RICH_RENDER_MAX_BYTES = 128 * 1024;

const props = defineProps<{
  workspaceId: string;
  /** 打开的文件相对路径；null = 弹窗关闭 */
  filePath: string | null;
}>();

const emit = defineEmits<{ (e: "close"): void }>();

const { t } = useConsoleCopy();

const open = ref(false);
const loading = ref(false);
const file = ref<WorkspaceFileContent | null>(null);
/** 请求序号：快速连续打开 A→B 时，慢的 A 响应后到不得覆盖 B 的内容
 *  （last-request-wins；评审 Required 回归——同时修复 GitPanel.openFileDiff 同款竞态） */
let fetchSeq = 0;

watch(
  [() => props.filePath, () => props.workspaceId],
  async ([path, wsId]) => {
    if (path === null) {
      open.value = false;
      file.value = null;
      return;
    }
    const seq = ++fetchSeq;
    open.value = true;
    loading.value = true;
    file.value = null;
    try {
      const result = await fetchWorkspaceFileContent(wsId, path);
      if (seq !== fetchSeq) return; // 已切到其他文件：过期响应丢弃
      file.value =
        result ?? {
          supported: false,
          reason: t("console.fileViewer.loadFailed"),
          path,
          kind: "binary",
          size: 0,
          truncated: false,
        };
    } catch (err) {
      // 网络异常（httpGet 契约向上抛出）：弹窗内降级为失败提示，不悬挂 skeleton
      if (seq !== fetchSeq) return;
      console.error("[FileContentDialog] 文件内容加载失败:", err);
      file.value = {
        supported: false,
        reason: t("console.fileViewer.loadFailed"),
        path,
        kind: "binary",
        size: 0,
        truncated: false,
      };
    } finally {
      if (seq === fetchSeq) loading.value = false;
    }
  },
  { immediate: true }
);

function close() {
  open.value = false;
  emit("close");
}

/** 行号等宽文本：单 pre 文本节点（万行级 DOM 友好），行号右对齐拼接。
 *  computed：避免组件任意重渲染时重复执行万行级拼接 */
const numberedText = computed((): string => {
  const content = file.value?.content ?? "";
  if (!content) return "";
  const lines = content.split("\n");
  const width = String(lines.length).length;
  return lines.map((line, i) => `${String(i + 1).padStart(width, " ")} │ ${line}`).join("\n");
});

const fileNameOf = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
const sizeLabel = (bytes: number): string =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** markdown 是否走富渲染：超过 128KB 回落行号纯文本（防大文件卡顿） */
const richMarkdown = computed(
  () => file.value?.kind === "markdown" && file.value.size <= MARKDOWN_RICH_RENDER_MAX_BYTES
);
</script>

<template>
  <VaDialog
    :open="open"
    size="lg"
    :title="props.filePath ?? ''"
    :aria-label="t('console.fileViewer.dialogAria')"
    @update:open="(v: boolean) => (!v ? close() : undefined)"
  >
    <div class="va-fileview__body">
      <div v-if="loading" class="va-rsb__skeleton" :aria-label="t('console.fileViewer.loadingAria')">
        <VaSkeleton :height="14" radius="4px" />
        <VaSkeleton :height="14" radius="4px" width="86%" />
        <VaSkeleton :height="14" radius="4px" width="72%" />
      </div>

      <template v-else-if="file">
        <!-- 不支持（安全拒绝/超上限/二进制）：提示 + 下载兜底 -->
        <div v-if="!file.supported" class="va-fileview__note">
          <p>{{ file.reason }}</p>
          <a
            v-if="props.filePath"
            class="va-fileview__download"
            :href="workspaceFileDownloadUrl(props.workspaceId, file.path)"
            download
          >
            <Download :size="13" />
            {{ t('console.fileViewer.download') }}
          </a>
        </div>

        <template v-else>
          <div class="va-fileview__meta">
            <span>{{ t('console.fileViewer.size', { size: sizeLabel(file.size) }) }}</span>
            <span v-if="file.truncated" class="va-fileview__truncated">
              {{ t('console.fileViewer.truncated') }}
            </span>
            <a
              class="va-fileview__download"
              :href="workspaceFileDownloadUrl(props.workspaceId, file.path)"
              download
            >
              <Download :size="13" />
              {{ t('console.fileViewer.download') }}
            </a>
          </div>

          <!-- markdown：复用消息正文同一渲染组件（安全口径一致）；超大文件回落行号纯文本 -->
          <VaMarkdown
            v-if="richMarkdown"
            class="va-fileview__markdown"
            :content="file.content ?? ''"
          />

          <!-- 图片：data URL img（MIME 由服务端按扩展名判定：svg → image/svg+xml；
               SVG 走 img 不内联，天然隔离脚本） -->
          <div v-else-if="file.kind === 'image'" class="va-fileview__image">
            <img
              :src="`data:${file.mime ?? 'application/octet-stream'};base64,${file.content ?? ''}`"
              :alt="fileNameOf(file.path)"
            />
          </div>

          <!-- 文本/JSON/超大 markdown：行号等宽 -->
          <pre v-else class="va-fileview__text">{{ numberedText }}</pre>
        </template>
      </template>
    </div>
  </VaDialog>
</template>

<style>
/* 文件查看弹窗：标题栏下方 meta（大小/截断/下载）+ 内容区限高滚动 */
.va-fileview__body {
  max-height: 70vh;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: var(--va-s3, 8px);
}

.va-fileview__meta {
  display: flex;
  align-items: center;
  gap: var(--va-s3, 8px);
  font-size: var(--va-fs-xs, 11px);
  color: var(--va-muted, #6f6d66);
}

.va-fileview__truncated {
  color: var(--va-danger, #d5453c);
}

.va-fileview__download {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  color: var(--va-muted, #6f6d66);
  text-decoration: none;
  font-size: var(--va-fs-xs, 11px);
}
.va-fileview__download:hover {
  color: var(--va-ink-2, #43413c);
  text-decoration: underline;
}

.va-fileview__note {
  display: flex;
  align-items: center;
  gap: var(--va-s3, 8px);
  padding: var(--va-s3, 8px) var(--va-s4, 12px);
  border: 1px dashed var(--va-edge, rgba(26, 25, 23, 0.12));
  border-radius: var(--va-radius-s, 8px);
  color: var(--va-muted, #6f6d66);
  font-size: var(--va-fs-sm, 12px);
}
.va-fileview__note p { margin: 0; }

.va-fileview__markdown {
  font-size: var(--va-fs-md, 13px);
}

.va-fileview__image {
  display: flex;
  justify-content: center;
  padding: var(--va-s3, 8px);
}
.va-fileview__image img {
  max-width: 100%;
  max-height: 60vh;
  border-radius: var(--va-radius-s, 8px);
}

/* 行号等宽文本：右侧滚动、横向不换行 */
.va-fileview__text {
  margin: 0;
  padding: var(--va-s3, 8px) var(--va-s4, 12px);
  background: var(--va-bg-subtle, #efede7);
  border-radius: var(--va-radius-s, 8px);
  font-family: var(--va-font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: var(--va-fs-sm, 12px);
  line-height: 1.6;
  color: var(--va-ink-2, #43413c);
  overflow: auto;
  white-space: pre;
  tab-size: 4;
}
</style>
