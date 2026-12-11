<script setup lang="ts">
/**
 * VaSkillsPanel — 技能管理面板（TASK-099 自 console 设置面板晋升）
 * 受控展示组件：目录经 props 注入、启停经 toggle 事件上抛（数据编排/持久化归宿主）；
 * 搜索为组件内部展示态。文件级禁用（fileDisabled）的条目开关锁定且不触发事件。
 */
import { computed, ref } from "vue";
import { Sparkles } from "@lucide/vue";
import type { SkillItem, SkillsPanelEvents, SkillsPanelProps } from "./types";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = withDefaults(defineProps<SkillsPanelProps>(), {
  loading: false,
  loadError: "",
  workspaceName: "",
});

const emit = defineEmits<SkillsPanelEvents>();

/** 来源徽标样式修饰类（未知来源回退 user 行）；徽标文案经 t() 按 locale 取值 */
const SOURCE_CLASS: Record<string, string> = {
  project: "va-skp__badge--accent",
  user: "va-skp__badge--neutral",
  bundled: "va-skp__badge--neutral",
};
function sourceClassOf(source: string): string {
  return SOURCE_CLASS[source] ?? SOURCE_CLASS.user;
}
function sourceLabelOf(source: string): string {
  const key = source === "project" || source === "bundled" ? source : "user";
  return t(`skillsPanel.source${key[0].toUpperCase()}${key.slice(1)}`);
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
  <section class="va-skp" :aria-label="t('skillsPanel.ariaLabel')">
    <!-- 拉取失败态 -->
    <p v-if="props.loadError" class="va-skp__hint va-skp__hint--danger">{{ props.loadError }}</p>

    <!-- 加载态 -->
    <p v-else-if="props.loading" class="va-skp__hint">{{ t("skillsPanel.loading") }}</p>

    <!-- 空态 -->
    <p v-else-if="props.skills.length === 0" class="va-skp__hint">
      {{ t("skillsPanel.empty") }}
    </p>

    <template v-else>
      <header class="va-skp__head">
        <h3 class="va-skp__title">
          <Sparkles :size="14" aria-hidden="true" />
          {{ t("skillsPanel.title") }}
        </h3>
        <p class="va-skp__scope">
          <template v-if="props.workspaceName">
            {{ t("skillsPanel.scopeWorkspace", { name: props.workspaceName }) }}
          </template>
          <template v-else> {{ t("skillsPanel.scopeGlobal") }} </template>
          {{ t("skillsPanel.scopeNote") }}
        </p>
      </header>

      <!-- 搜索过滤（按技能名/描述子串） -->
      <input
        v-model="query"
        class="va-skp__search"
        type="text"
        :placeholder="t('skillsPanel.searchPlaceholder')"
        :aria-label="t('skillsPanel.searchAriaLabel')"
      />

      <div class="va-skp__list" role="listbox" :aria-label="t('skillsPanel.listAriaLabel')">
        <div v-for="skill in filteredSkills" :key="skill.name" class="va-skp__row" role="option">
          <div class="va-skp__text">
            <div class="va-skp__headline">
              <span class="va-skp__name">{{ skill.name }}</span>
              <span class="va-skp__badge" :class="sourceClassOf(skill.source)">
                {{ sourceLabelOf(skill.source) }}
              </span>
              <span
                v-if="skill.fileDisabled"
                class="va-skp__badge va-skp__badge--danger"
                :title="t('skillsPanel.fileDisabledTip')"
              >
                {{ t("skillsPanel.fileDisabled") }}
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
            :aria-label="t('skillsPanel.enable', { name: skill.name })"
            :disabled="skill.fileDisabled"
            :aria-disabled="skill.fileDisabled ? 'true' : undefined"
            :title="skill.fileDisabled ? t('skillsPanel.fileDisabledSwitchTip') : undefined"
            @click="onToggle(skill)"
          >
            <span class="va-skp__knob" />
          </button>
        </div>

        <p v-if="filteredSkills.length === 0" class="va-skp__hint">
          {{ t("skillsPanel.noMatch") }}
        </p>
      </div>

      <footer class="va-skp__footer">{{ t("skillsPanel.enabledSummary", { enabled: enabledCount, total: props.skills.length }) }}</footer>
    </template>
  </section>
</template>

<style src="./VaSkillsPanel.css"></style>
