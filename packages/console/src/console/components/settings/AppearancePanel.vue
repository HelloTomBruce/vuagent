<script setup lang="ts">
/**
 * 「外观」设置面板（模式 × 主题 两维）
 * - 模式维：VaSegmentedControl 三态（浅色/深色/跟随系统），消费 useTheme 模块级单例
 * - 主题维：@vuagent/ui 的 SKINS 描述表 → 主题卡网格；卡片活体预览 = 卡内容器直接挂
 *   data-skin + data-theme（skins.css 选择器不锚 html，任意子树可换肤）——预览即真实
 *   渲染，零贴图，同时是对令牌级联健康度的持续验证
 * - 切换即时生效并持久化（useTheme watchEffect → localStorage + documentElement）
 * - 样式：console/styles/appearance.css（按域拆分，经 Console.vue 入口聚合进产物）
 */
import { computed } from "vue";
import { VaSegmentedControl } from "@vuagent/ui";
import { SKINS, type SkinId } from "@vuagent/ui";
import { useTheme, type ThemePreference } from "../../composables/useTheme";
import { useConsoleCopy } from "../../locale";

const theme = useTheme();
const { t } = useConsoleCopy();

/** 模式分段选项（复用 console.root.theme* 文案键，与命令菜单同源）。
 *  computed 包装：t 依赖 locale store，setup 期一次性求值会让标签停留旧语言 */
const modeOptions = computed(() => [
  { value: "light" as ThemePreference, label: t("console.root.themeLight") },
  { value: "dark" as ThemePreference, label: t("console.root.themeDark") },
  { value: "system" as ThemePreference, label: t("console.root.themeSystem") },
]);

/** 主题卡文案键（console.settings.appearance.skin.<id>.name/description） */
function skinName(id: SkinId): string {
  return t(`console.settings.appearance.skin.${id}.name`);
}
function skinDesc(id: SkinId): string {
  return t(`console.settings.appearance.skin.${id}.description`);
}
</script>

<template>
  <div class="va-settings__panel va-settings__panel--appearance">
    <!-- 模式维：浅色 / 深色 / 跟随系统（紧凑 section，不参与高度均分） -->
    <div class="va-settings__section va-settings__section--auto">
      <div class="va-settings__lang">
        <div>
          <div class="va-settings__section-title">{{ t('console.settings.appearance.modeTitle') }}</div>
          <p class="va-console__modal-sub">{{ t('console.settings.appearance.modeDesc') }}</p>
        </div>
        <VaSegmentedControl
          :model-value="theme.preference.value"
          :options="modeOptions"
          :aria-label="t('console.settings.appearance.modeTitle')"
          @update:model-value="(v: string) => theme.setPreference(v as ThemePreference)"
        />
      </div>
    </div>

    <!-- 主题维：SKINS 表驱动卡片网格，活体预览 -->
    <div class="va-settings__section">
      <div>
        <div class="va-settings__section-title">{{ t('console.settings.appearance.skinTitle') }}</div>
        <p class="va-console__modal-sub">{{ t('console.settings.appearance.skinDesc') }}</p>
      </div>

      <div class="va-appearance__grid" role="radiogroup" :aria-label="t('console.settings.appearance.skinTitle')">
        <button
          v-for="s in SKINS"
          :key="s.id"
          type="button"
          class="va-appearance__card"
          :class="{ 'va-appearance__card--on': theme.skin.value === s.id }"
          role="radio"
          :aria-checked="theme.skin.value === s.id"
          @click="theme.setSkin(s.id)"
        >
          <span v-if="theme.skin.value === s.id" class="va-appearance__tick" aria-hidden="true">✓</span>
          <!-- 活体预览：挂 data-skin + data-theme，令牌级联真实换肤（非贴图） -->
          <span class="va-appearance__tp" :data-skin="s.id" :data-theme="theme.resolved.value" aria-hidden="true">
            <span class="va-appearance__tp-top">
              <span class="va-appearance__tp-dot"></span>
              <span class="va-appearance__tp-name">vuagent</span>
            </span>
            <span class="va-appearance__tp-body">
              <span class="va-appearance__tp-u"></span>
              <span class="va-appearance__tp-a"></span>
            </span>
            <span class="va-appearance__tp-cmp">
              <span class="va-appearance__tp-in"></span>
              <span class="va-appearance__tp-go"></span>
            </span>
          </span>
          <span class="va-appearance__meta">
            <span class="va-appearance__name">
              {{ skinName(s.id) }}
              <span v-if="theme.skin.value === s.id" class="va-appearance__cur">{{ t('console.settings.appearance.current') }}</span>
            </span>
            <span class="va-appearance__desc">{{ skinDesc(s.id) }}</span>
            <span class="va-appearance__sw">
              <span class="va-appearance__swdot" :style="{ background: s.accentLight }"></span>
              <span class="va-appearance__swlabel">{{ t('console.settings.appearance.light') }}</span>
              <span class="va-appearance__swdot" :style="{ background: s.accentDark }"></span>
              <span class="va-appearance__swlabel">{{ t('console.settings.appearance.dark') }}</span>
            </span>
          </span>
        </button>
      </div>
    </div>
  </div>
</template>
