/**
 * Composer 四段交互状态机（B2 迁移 TASK-117 P2）：从 Console.vue 内联段抽离。
 *
 * ── @提及（useMentions）── TASK-076
 * 交互契约：输入框文本末尾匹配 /(?:^|\s)@([^\s@]*)$/ 时打开浮层，继续输入即过滤；
 * ↑↓ 导航、Enter/Tab 选中、Esc 关闭（window capture 拦截，先于 composer 的 Enter=发送）；
 * 选中后以 @<path> 内联令牌插入，发送时由宿主 handleSend 展开为 [@引用文件] 块
 * （referencedFiles 集合随轮次文本自清洁）。
 */
import { computed, nextTick, ref, watch, type Ref } from "vue";

/** 可见 composer 元素定位（hero/chat 两场景同一时刻仅一个可见；@与/浮层共用锚点） */
export function findVisibleComposerEl(): HTMLElement | null {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(".va-console__main .va-cmp"))) {
    if (el.offsetParent !== null) return el;
  }
  return null;
}

export interface MentionDeps {
  composerText: Ref<string>;
  composerRef: Ref<{ focus(): void } | null>;
  /** 提及候选按工作区拉取（切换工作区后首开浮层时拉取一次） */
  activeWorkspaceId: Ref<string>;
  fetchWorkspaceFiles: (wsId: string) => Promise<{ tree?: unknown } | null>;
}

export function useMentions(deps: MentionDeps) {
  const { composerText, composerRef, activeWorkspaceId, fetchWorkspaceFiles } = deps;

  const mentionOpen = ref(false);
  const mentionQuery = ref("");
  const mentionFiles = ref<string[]>([]);
  const mentionFilesLoading = ref(false);
  const mentionActiveIdx = ref(0);
  /** 已插入的引用路径集合（发送时展开；按文本中是否仍存在自清洁） */
  const referencedFiles = new Set<string>();
  let mentionFetchedForWs = "";

  const mentionOptions = computed(() => {
    const q = mentionQuery.value.toLowerCase();
    const list = q ? mentionFiles.value.filter((f) => f.toLowerCase().includes(q)) : mentionFiles.value;
    return list.slice(0, 50);
  });

  /** 评审 N4：过滤收窄时 clamp 高亮下标（0..len-1），Enter 永不落在 undefined 上 */
  const mentionActiveSafe = computed(() => {
    const n = mentionOptions.value.length;
    return n === 0 ? 0 : Math.min(mentionActiveIdx.value, n - 1);
  });

  /** 提及浮层锚点：打开时测量可见 composer（两场景共享一个浮层实例） */
  const mentionAnchor = computed<HTMLElement | null>(() =>
    mentionOpen.value ? findVisibleComposerEl() : null
  );

  async function loadMentionFiles(wsId: string) {
    if (!wsId || mentionFetchedForWs === wsId) return;
    mentionFilesLoading.value = true;
    try {
      const data = await fetchWorkspaceFiles(wsId);
      const out: string[] = [];
      const walk = (nodes: Array<{ path: string; type?: string; children?: unknown[] }>): void => {
        for (const n of nodes ?? []) {
          if (n.type === "dir" && Array.isArray(n.children)) walk(n.children as never);
          else out.push(n.path);
        }
      };
      walk((data?.tree ?? []) as never);
      mentionFiles.value = out;
      mentionFetchedForWs = wsId;
    } finally {
      mentionFilesLoading.value = false;
    }
  }

  watch(composerText, (text) => {
    const m = /(?:^|\s)@([^\s@]*)$/.exec(text);
    if (m && activeWorkspaceId.value) {
      mentionQuery.value = m[1] ?? "";
      if (!mentionOpen.value) {
        mentionOpen.value = true;
        mentionActiveIdx.value = 0;
        void loadMentionFiles(activeWorkspaceId.value);
      }
    } else if (mentionOpen.value) {
      mentionOpen.value = false;
    }
  });

  function onMentionPick(path: string) {
    // 以 @<path> 内联令牌替换末尾 @query，并补尾随空格
    composerText.value = composerText.value.replace(/(?:^|\s)@([^\s@]*)$/, (full) =>
      full.startsWith("@") ? `@${path} ` : ` @${path} `,
    );
    referencedFiles.add(path);
    mentionOpen.value = false;
    composerRef.value?.focus();
  }

  /** 三点菜单「引用工作区文件…」直达浮层：清空尾随并插入 @ 触发，聚焦输入 */
  function openMentionPanel() {
    const t = composerText.value;
    if (!/@([^\s@]*)$/.test(t)) {
      composerText.value = t && !t.endsWith(" ") && !t.endsWith("\n") ? `${t} @` : `${t}@`;
    } else {
      mentionQuery.value = "";
      mentionOpen.value = true;
    }
    void loadMentionFiles(activeWorkspaceId.value);
    void nextTick(() => composerRef.value?.focus());
  }

  /** 浮层打开期间的键盘拦截（capture 先于 composer 自身的 Enter=发送） */
  function onMentionKeydown(e: KeyboardEvent) {
    if (!mentionOpen.value) return;
    const n = mentionOptions.value.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopImmediatePropagation();
      const dir = e.key === "ArrowDown" ? 1 : -1;
      const base = mentionActiveSafe.value;
      mentionActiveIdx.value = n > 0 ? (base + dir + n) % n : 0;
    } else if (e.key === "Enter" || e.key === "Tab") {
      const path = mentionOptions.value[mentionActiveSafe.value];
      if (path) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onMentionPick(path);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      mentionOpen.value = false;
    }
  }

  return {
    mentionOpen,
    mentionQuery,
    mentionFiles,
    mentionFilesLoading,
    mentionOptions,
    mentionActiveIdx,
    mentionActiveSafe,
    mentionAnchor,
    referencedFiles,
    loadMentionFiles,
    onMentionPick,
    openMentionPanel,
    onMentionKeydown,
  };
}
