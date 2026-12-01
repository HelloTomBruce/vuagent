<script setup lang="ts">
/**
 * VaSkillsPanel — 技能管理面板（TASK-099 自 console 设置面板晋升）
 * 受控展示组件：目录经 props 注入、启停经 toggle 事件上抛（数据编排/持久化归宿主）；
 * 搜索为组件内部展示态。文件级禁用（fileDisabled）的条目开关锁定且不触发事件。
 */
import { computed, ref } from "vue";
import { Sparkles } from "lucide-vue-next";
import type { SkillItem, SkillSourceMeta, SkillsPanelEvents, SkillsPanelProps } from "./types";

const props = withDefaults(defineProps<SkillsPanelProps>(), {
  loading: false,
  loadError: "",
  workspaceName: "",
});

const emit = defineEmits<SkillsPanelEvents>();

/** 来源徽标展示元数据（未知来源回退 user 行） */
const SOURCE_META: Record<string, SkillSourceMeta> = {
  project: { label: "项目", className: "va-skp__badge--accent" },
  user: { label: "用户", className: "va-skp__badge--neutral" },
  bundled: { label: "内置", className: "va-skp__badge--neutral" },
};
function sourceMetaOf(source: string): SkillSourceMeta {
  return SOURCE_META[source] ?? SOURCE_META.user;
}

/** 搜索过滤：按技能名或描述子串（大小写不敏感；组件内部展示态） */
const query = ref("");
const filteredSkills = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return props.skills;
  return props.skills.filter(
    (s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)
  );
});

const enabledCount = computed(() => props.skills.filter((s) => s.enabled).length);

function onToggle(skill: SkillItem) {
  if (skill.fileDisabled) return; // 文件级禁用锁定态
  emit("toggle", skill);
}
</script>

<template>
  <section class="va-skp" aria-label="技能管理">
    <!-- 拉取失败态 -->
    <p v-if="props.loadError" class="va-skp__hint va-skp__hint--danger">{{ props.loadError }}</p>

    <!-- 加载态 -->
    <p v-else-if="props.loading" class="va-skp__hint">正在加载技能目录…</p>

    <!-- 空态 -->
    <p v-else-if="props.skills.length === 0" class="va-skp__hint">
      暂无可用技能。将 SKILL.md 放入工作区 `.vuagent/skills/`（或生态通用的
      `.agents/skills/`）、用户目录 `~/.vuagent/skills/`（或 `~/.agents/skills/`）即可被发现。
    </p>

    <template v-else>
      <header class="va-skp__head">
        <h3 class="va-skp__title">
          <Sparkles :size="14" aria-hidden="true" />
          技能目录
        </h3>
        <p class="va-skp__scope">
          <template v-if="props.workspaceName">
            当前展示工作区「{{ props.workspaceName }}」的合并目录（项目 + 用户层）；
          </template>
          <template v-else> 未选择工作区，仅展示用户级与内置技能； </template>
          停用后下一轮对话生效。
        </p>
      </header>

      <!-- 搜索过滤（按技能名/描述子串） -->
      <input
        v-model="query"
        class="va-skp__search"
        type="text"
        placeholder="搜索技能（名称或描述）…"
        aria-label="搜索技能"
      />

      <div class="va-skp__list" role="listbox" aria-label="技能列表">
        <div v-for="skill in filteredSkills" :key="skill.name" class="va-skp__row" role="option">
          <div class="va-skp__text">
            <div class="va-skp__headline">
              <span class="va-skp__name">{{ skill.name }}</span>
              <span class="va-skp__badge" :class="sourceMetaOf(skill.source).className">
                {{ sourceMetaOf(skill.source).label }}
              </span>
              <span
                v-if="skill.fileDisabled"
                class="va-skp__badge va-skp__badge--danger"
                title="SKILL.md 的 disable-model-invocation 声明禁用；移除声明后可在此启用"
              >
                文件禁用
              </span>
            </div>
            <span class="va-skp__desc" :title="skill.description">{{ skill.description }}</span>
          </div>
          <button
            class="va-skp__switch"
            :class="{ 'va-skp__switch--on': skill.enabled }"
            type="button"
            role="switch"
            :aria-checked="skill.enabled"
            :aria-label="`启用 ${skill.name}`"
            :disabled="skill.fileDisabled"
            :aria-disabled="skill.fileDisabled ? 'true' : undefined"
            :title="skill.fileDisabled ? '由 SKILL.md 声明禁用，不可在此启用' : undefined"
            @click="onToggle(skill)"
          >
            <span class="va-skp__knob" />
          </button>
        </div>

        <p v-if="filteredSkills.length === 0" class="va-skp__hint">
          无匹配技能（按名称或描述过滤）。
        </p>
      </div>

      <footer class="va-skp__footer">已启用 {{ enabledCount }} / {{ props.skills.length }} 个技能。</footer>
    </template>
  </section>
</template>

<style src="./VaSkillsPanel.css"></style>
