<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import type { Component } from "vue";
import {
  ChevronDown,
  File,
  FileArchive,
  FileCode,
  FileJson,
  FileText,
  Image,
} from "@lucide/vue";
import type { FileNode, FileStatus, FileTreeEvents, FileTreeProps } from "./types";
import { FILE_STATUS_LABEL } from "./types";
import { countStatus } from "./tree";
import { useFileTree } from "./useFileTree";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = withDefaults(defineProps<FileTreeProps>(), {
  lazy: false,
});

const emit = defineEmits<FileTreeEvents>();

const STATUS_TITLE = computed<Record<FileStatus, string>>(() => ({
  modified: t("fileTree.statusModified"),
  added: t("fileTree.statusAdded"),
  deleted: t("fileTree.statusDeleted"),
  untracked: t("fileTree.statusUntracked"),
}));

/* ---------- 文件类型图标：扩展名映射，颜色经 data-cat 走令牌（不发明新色相） ---------- */

/** cat 取值：code(info) / config(warning) / doc(muted) / media(success) / archive·other(muted) */
const ICON_BY_EXT: Record<string, { icon: Component; cat: string }> = {
  ts: { icon: FileCode, cat: "code" },
  tsx: { icon: FileCode, cat: "code" },
  js: { icon: FileCode, cat: "code" },
  jsx: { icon: FileCode, cat: "code" },
  mjs: { icon: FileCode, cat: "code" },
  cjs: { icon: FileCode, cat: "code" },
  vue: { icon: FileCode, cat: "code" },
  svelte: { icon: FileCode, cat: "code" },
  py: { icon: FileCode, cat: "code" },
  go: { icon: FileCode, cat: "code" },
  rs: { icon: FileCode, cat: "code" },
  rb: { icon: FileCode, cat: "code" },
  php: { icon: FileCode, cat: "code" },
  java: { icon: FileCode, cat: "code" },
  kt: { icon: FileCode, cat: "code" },
  swift: { icon: FileCode, cat: "code" },
  c: { icon: FileCode, cat: "code" },
  h: { icon: FileCode, cat: "code" },
  cpp: { icon: FileCode, cat: "code" },
  cs: { icon: FileCode, cat: "code" },
  sh: { icon: FileCode, cat: "code" },
  bash: { icon: FileCode, cat: "code" },
  zsh: { icon: FileCode, cat: "code" },
  json: { icon: FileJson, cat: "config" },
  jsonc: { icon: FileJson, cat: "config" },
  yaml: { icon: FileJson, cat: "config" },
  yml: { icon: FileJson, cat: "config" },
  toml: { icon: FileJson, cat: "config" },
  ini: { icon: FileJson, cat: "config" },
  env: { icon: FileJson, cat: "config" },
  xml: { icon: FileJson, cat: "config" },
  lock: { icon: FileJson, cat: "config" },
  md: { icon: FileText, cat: "doc" },
  mdx: { icon: FileText, cat: "doc" },
  txt: { icon: FileText, cat: "doc" },
  rst: { icon: FileText, cat: "doc" },
  pdf: { icon: FileText, cat: "doc" },
  png: { icon: Image, cat: "media" },
  jpg: { icon: Image, cat: "media" },
  jpeg: { icon: Image, cat: "media" },
  gif: { icon: Image, cat: "media" },
  webp: { icon: Image, cat: "media" },
  svg: { icon: Image, cat: "media" },
  ico: { icon: Image, cat: "media" },
  avif: { icon: Image, cat: "media" },
  zip: { icon: FileArchive, cat: "archive" },
  tar: { icon: FileArchive, cat: "archive" },
  gz: { icon: FileArchive, cat: "archive" },
  tgz: { icon: FileArchive, cat: "archive" },
  rar: { icon: FileArchive, cat: "archive" },
  "7z": { icon: FileArchive, cat: "archive" },
};

const ICON_DEFAULT = { icon: File, cat: "other" } as const;

function fileIconOf(name: string): { icon: Component; cat: string } {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return ICON_DEFAULT; // 无扩展名 / 点开头（.gitignore 等）走默认
  return ICON_BY_EXT[name.slice(dot + 1).toLowerCase()] ?? ICON_DEFAULT;
}

const { toggleDir, currentSelected, select, rows, moveFocus, isActive } = useFileTree(props);

const rootEl = ref<HTMLElement | null>(null);

/** lazy：目录未加载（children === undefined）且将展开 → 请求宿主按层加载 */
function requestLoad(row: { node: FileNode; isDir: boolean; expanded: boolean }) {
  if (props.lazy && row.isDir && !row.expanded && row.node.children === undefined) {
    emit("load", row.node);
  }
}

function activate(row: { node: FileNode; isDir: boolean; expanded: boolean }) {
  if (row.isDir) {
    requestLoad(row);
    const value = toggleDir(row.node.path);
    emit("toggle", row.node, value);
    return;
  }
  emit("update:selected", select(row.node.path));
  emit("select", row.node);
  emit("open", row.node);
}

/** 把焦点移回"当前项"（键盘操作后） */
function refocus() {
  nextTick(() => rootEl.value?.querySelector<HTMLElement>("[data-active='true']")?.focus());
}

/** 行级键盘：↑↓ 移动，← 折叠/回父级，→ 展开，Enter/Space 激活 */
function onKeydown(e: KeyboardEvent, row: { node: FileNode; isDir: boolean; expanded: boolean }) {
  switch (e.key) {
    case "ArrowUp":
      e.preventDefault();
      moveFocus(-1);
      refocus();
      break;
    case "ArrowDown":
      e.preventDefault();
      moveFocus(1);
      refocus();
      break;
    case "ArrowRight":
      if (row.isDir && !row.expanded) {
        e.preventDefault();
        requestLoad(row);
        emit("toggle", row.node, toggleDir(row.node.path, true));
      }
      break;
    case "ArrowLeft":
      if (row.isDir && row.expanded) {
        e.preventDefault();
        emit("toggle", row.node, toggleDir(row.node.path, false));
      } else {
        const parent = row.node.path.split("/").slice(0, -1).join("/");
        if (parent) {
          e.preventDefault();
          moveFocusTo(parent);
        }
      }
      break;
    case "Enter":
    case " ":
      e.preventDefault();
      activate(row);
      break;
  }
}

function moveFocusTo(path: string) {
  // useFileTree 只暴露相对移动：按可见行重定位（父目录一定在上方，找到即可）
  const idx = rows.value.findIndex((r) => r.node.path === path);
  if (idx >= 0) {
    const cur = rows.value.findIndex((r) => isActive(r.node.path));
    if (cur >= 0) moveFocus(idx - cur);
    refocus();
  }
}
</script>

<template>
  <div class="va-ftree">
    <header v-if="props.title" class="va-ftree__head">{{ props.title }}</header>
    <div
      ref="rootEl"
      class="va-ftree__body"
      role="tree"
      :aria-label="props.title || t('fileTree.label')"
      :style="props.maxHeight ? { maxHeight: `${props.maxHeight}px` } : undefined"
    >
      <div
        v-for="row in rows"
        :key="row.node.path"
        role="treeitem"
        :aria-level="row.level"
        :aria-expanded="row.isDir ? row.expanded : undefined"
        :aria-selected="row.isDir ? undefined : currentSelected === row.node.path"
        :data-active="isActive(row.node.path)"
        :tabindex="isActive(row.node.path) ? 0 : -1"
        class="va-ftree__row"
        :class="{
          'va-ftree__row--dir': row.isDir,
          'va-ftree__row--selected': !row.isDir && currentSelected === row.node.path,
        }"
        :style="{ paddingLeft: `${(row.level - 1) * 16 + 8}px` }"
        @click="activate(row)"
        @keydown="onKeydown($event, row)"
      >
        <span v-if="row.isDir" class="va-ftree__caret" aria-hidden="true" :data-open="row.expanded || undefined">
          <ChevronDown :size="12" />
        </span>
        <span v-else class="va-ftree__ficon" :data-cat="fileIconOf(row.node.path.split('/').pop() || '').cat" aria-hidden="true">
          <component :is="fileIconOf(row.node.path.split('/').pop() || '').icon" :size="14" />
        </span>
        <span class="va-ftree__name">{{ row.node.path.split("/").pop() }}</span>
        <span class="va-ftree__spacer" />
        <span v-if="row.isDir && countStatus(row.node)" class="va-ftree__count" :aria-label="t('fileTree.countLabel')">{{ countStatus(row.node) }}</span>
        <span
          v-if="row.node.status"
          class="va-ftree__status"
          :data-status="row.node.status"
          :title="`${FILE_STATUS_LABEL[row.node.status]} · ${STATUS_TITLE[row.node.status]}`"
        >{{ FILE_STATUS_LABEL[row.node.status] }}</span>
      </div>
      <p v-if="!rows.length" class="va-ftree__empty va-fade-in">{{ t('fileTree.empty') }}</p>
    </div>
  </div>
</template>

<style src="./VaFileTree.css"></style>
