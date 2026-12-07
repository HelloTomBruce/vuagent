/**
 * Composer /技能 斜杠提及（TASK-098，镜像 useMentions 交互契约）：
 * 输入框文本末尾匹配 /(?:^|\s)\/([a-z0-9-]*)$/ 时打开浮层（"/" 逐字即出列表），
 * 继续输入即过滤；↑↓ 导航、Enter/Tab 选中、Esc 关闭（window capture 拦截）；
 * 选中后以 /<name> 内联令牌插入，服务端在轮次开始时展开技能正文注入上下文（确定性生效）。
 * 只列可用技能：设置里停用（enabled 恒 false）的不出现——server 侧斜杠展开同样拒绝
 * 禁用技能，这里是 UX 对齐。
 */
import { computed, ref, watch, type Ref } from "vue";
import { findVisibleComposerEl } from "./findVisibleComposerEl";

export interface SlashSkillItem {
  name: string;
  description?: string;
  enabled?: boolean;
}

export interface SlashSkillDeps {
  composerText: Ref<string>;
  composerRef: Ref<{ focus(): void } | null>;
  /** 技能目录（useConsoleSkills 数据域） */
  skills: Ref<SlashSkillItem[]>;
  /** 目录缺失（如首拉失败）时补拉 */
  fetchSkills: (wsId?: string) => Promise<unknown>;
  activeWorkspaceId: Ref<string>;
}

export function useSlashSkills(deps: SlashSkillDeps) {
  const { composerText, composerRef, skills, fetchSkills, activeWorkspaceId } = deps;

  const skillOpen = ref(false);
  const skillQuery = ref("");
  const skillActiveIdx = ref(0);

  const skillActiveSafe = computed(() => {
    const n = skillOptions.value.length;
    return n === 0 ? 0 : Math.min(skillActiveIdx.value, n - 1);
  });

  const skillOptions = computed(() => {
    const available = skills.value.filter((s) => s.enabled);
    const q = skillQuery.value.toLowerCase();
    const list = available.filter(
      (s) => !q || s.name.toLowerCase().includes(q) || s.description?.toLowerCase().includes(q)
    );
    return list.slice(0, 50);
  });

  /** 提及浮层锚点：打开时测量可见 composer（与 @ 浮层共享定位机制） */
  const skillAnchor = computed<HTMLElement | null>(() =>
    skillOpen.value ? findVisibleComposerEl() : null
  );

  watch(composerText, (text) => {
    const m = /(?:^|\s)\/([a-z0-9-]*)$/.exec(text);
    if (m) {
      skillQuery.value = m[1] ?? "";
      if (!skillOpen.value) {
        skillOpen.value = true;
        skillActiveIdx.value = 0;
        // 目录缺失（如首拉失败）时补拉；已拉取则直接用内存目录
        if (skills.value.length === 0) void fetchSkills(activeWorkspaceId.value || undefined);
      }
    } else if (skillOpen.value) {
      skillOpen.value = false;
    }
  });

  function onSkillPick(name: string) {
    // 以 /<name> 内联令牌替换末尾 /query，并补尾随空格
    composerText.value = composerText.value.replace(/(?:^|\s)\/([a-z0-9-]*)$/, (full) =>
      full.startsWith("/") ? `/${name} ` : ` /${name} `,
    );
    skillOpen.value = false;
    composerRef.value?.focus();
  }

  /** 浮层打开期间的键盘拦截（capture 先于 composer 自身的 Enter=发送） */
  function onSkillKeydown(e: KeyboardEvent) {
    if (!skillOpen.value) return;
    const n = skillOptions.value.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopImmediatePropagation();
      const dir = e.key === "ArrowDown" ? 1 : -1;
      const base = skillActiveSafe.value;
      skillActiveIdx.value = n > 0 ? (base + dir + n) % n : 0;
    } else if (e.key === "Enter" || e.key === "Tab") {
      const name = skillOptions.value[skillActiveSafe.value]?.name;
      if (name) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onSkillPick(name);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      skillOpen.value = false;
    }
  }

  return {
    skillOpen,
    skillQuery,
    skillOptions,
    skillActiveIdx,
    skillActiveSafe,
    skillAnchor,
    onSkillPick,
    onSkillKeydown,
  };
}
