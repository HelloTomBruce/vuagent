<script setup lang="ts">
/**
 * 「交互」设置面板（TASK-017）
 * - 渲染逻辑表驱动：INTERACTION_SETTING_ITEMS 描述表 → 行式 toggle（标题 + 一句话说明 + switch）
 * - 数据层为 useInteractionSettings 模块级单例（与 AssistantTurn / CardRenderer 消费同一份），
 *   变更经 watch 自动持久化 localStorage，刷新页面后保持
 */
import { computed } from "vue";
import { useInteractionSettings } from "../../composables/useInteractionSettings";
import { requestDesktopNotificationPermission } from "../../composables/useDesktopNotifications";
import { useConsoleCopy } from "../../locale";
import { useLocaleStore, type LocalePreference } from "../../composables/useLocale";
import { VaSegmentedControl, vaToaster } from "@vuagent/ui";
import type { InteractionSettings } from "../../composables/useInteractionSettings";

import { INTERACTION_SETTING_ITEMS } from "./types";

const { settings, updateSetting } = useInteractionSettings();
const { t } = useConsoleCopy();
const localeStore = useLocaleStore();

/** 语言选项标签：语言名固定原生写法（国际惯例：语言名不随界面语言翻译），不进目录。
 *  computed 包装：语言名虽不翻译，但 options 数组若 setup 期一次性求值，
 *  VaSegmentedControl 的 label 引用与选中回显会随面板重渲染出现陈旧快照风险 */
const localeOptions = computed(() => [
  { value: "zh-CN" as LocalePreference, label: "中文" }, // va-i18n-allow: 语言名固定原生写法，不随界面语言翻译
  { value: "en-US" as LocalePreference, label: "English" },
]);

/**
 * 桌面通知开关特殊路径：开启 = 用户手势上下文里向浏览器申请权限，
 * granted 才落开关；denied / unsupported 时 toast 引导且不翻转（开关骗人比不可用更糟）。
 * 其余 key 走通用翻转。
 */
async function onToggle(key: keyof InteractionSettings) {
  if (key === "desktopNotifications" && !settings.value.desktopNotifications) {
    const outcome = await requestDesktopNotificationPermission();
    if (outcome === "granted") {
      updateSetting(key, true);
      return;
    }
    vaToaster.add({
      title: t(outcome === "denied" ? "console.desktopNotifications.denied.title" : "console.desktopNotifications.unsupported.title"),
      description: t(outcome === "denied" ? "console.desktopNotifications.denied.description" : "console.desktopNotifications.unsupported.description"),
      kind: "warning",
    });
    return;
  }
  updateSetting(key, !settings.value[key]);
}
</script>

<template>
  <div class="va-settings__panel va-settings__panel--interaction">
    <!-- 界面语言（i18n）：紧凑自适应 section（不参与高度均分），切换即时全树生效 -->
    <div class="va-settings__section va-settings__section--auto">
      <div class="va-settings__lang">
        <div>
          <div class="va-settings__section-title">{{ t('console.locale.sectionTitle') }}</div>
          <p class="va-console__modal-sub">
            {{ t('console.locale.sectionDesc') }}
          </p>
        </div>
        <VaSegmentedControl
          :model-value="localeStore.preference.value"
          :options="localeOptions"
          :aria-label="t('console.locale.sectionTitle')"
          @update:model-value="(v: string) => localeStore.setPreference(v as LocalePreference)"
        />
      </div>
    </div>

    <div class="va-settings__section">
      <div>
        <div class="va-settings__section-title">{{ t('console.interactionPanel.sectionTitle') }}</div>
        <p class="va-console__modal-sub" style="margin-top: 2px">
          {{ t('console.interactionPanel.sectionDesc') }}
        </p>
      </div>

      <div class="va-settings__toggle-list">
        <div v-for="item in INTERACTION_SETTING_ITEMS" :key="item.key" class="va-settings__toggle-row">
          <div class="va-settings__toggle-text">
            <span class="va-settings__toggle-title">{{ t(item.title) }}</span>
            <span class="va-settings__toggle-desc">{{ t(item.description) }}</span>
          </div>
          <button
            class="va-settings__switch"
            :class="{ 'va-settings__switch--on': settings[item.key] }"
            type="button"
            role="switch"
            :aria-checked="settings[item.key]"
            :aria-label="t(item.title)"
            @click="onToggle(item.key)"
          >
            <span class="va-settings__switch-knob" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
