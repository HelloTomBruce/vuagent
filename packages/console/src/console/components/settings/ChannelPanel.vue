<script setup lang="ts">
/**
 * IM 通道设置面板（im-channel-design.md D2b）：飞书通道的动态开关与配置。
 * 数据面 = channel 管理面（/api/channel/feishu，CLI fetch 组合挂载，非 server 路由）。
 * 组件自足：不发 props/emit，面板内自取自存——对既有设置面板零侵入。
 * 文案全走 i18n（console.settings.channel.*，locale:check 裸中文守卫）。
 */
import { computed, onMounted, ref } from "vue";
import { httpGet, httpSend, listWorkspaces } from "../../api/client";
import { VaSelect } from "@vuagent/ui";
import { useConsoleCopy } from "../../locale";

interface ChannelStatus {
  enabled: boolean;
  configured: boolean;
  allowedUserIds: string[];
  targetChatId?: string;
}

const { t } = useConsoleCopy();

const status = ref<ChannelStatus | null>(null);
const loadError = ref(false);
const busy = ref(false);
const appId = ref("");
const appSecret = ref("");
const allowedUserIdsInput = ref("");
const notice = ref<"enabled" | "disabled" | "failed" | "">("");
/** 管家工作区（IM 新建会话落点；存 workspace id，router 按 id/name 匹配） */
const workspaceId = ref("");

const enabledLabel = computed(() => (status.value?.enabled ? t("console.settings.channel.stateOn") : t("console.settings.channel.stateOff")));

/** 工作区选项（value=id；label=名称+路径） */
const workspaceOptions = ref<Array<{ value: string; label: string }>>([]);

async function fetchWorkspaces(): Promise<void> {
  const ws = await listWorkspaces();
  workspaceOptions.value = (ws ?? []).map((w) => ({
    value: w.id,
    label: `${w.name}（${w.rootPath}）`,
  }));
}

async function fetchStatus(): Promise<void> {
  loadError.value = false;
  status.value = await httpGet<ChannelStatus>("/api/channel/feishu/status");
  if (!status.value) loadError.value = true;
}

async function enable(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  notice.value = "";
  try {
    const body = {
      ...(appId.value ? { appId: appId.value } : {}),
      // 掩码回显未被修改 → 不提交（服务端沿用已存明文）
      ...(appSecret.value && !appSecret.value.startsWith("****") ? { appSecret: appSecret.value } : {}),
      // 管家工作区落点（空 = 不指定，回落第一个工作区）
      ...(workspaceId.value ? { workspace: workspaceId.value } : {}),
      allowedUserIds: allowedUserIdsInput.value
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    };
    const res = await httpSend<{ ok: boolean }>("/api/channel/feishu/enable", "POST", body);
    notice.value = res?.ok ? "enabled" : "failed";
    if (res?.ok) {
      appSecret.value = "";
      await fetchStatus();
    }
  } catch {
    notice.value = "failed";
  } finally {
    busy.value = false;
  }
}

async function disable(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  notice.value = "";
  try {
    await httpSend<{ ok: boolean }>("/api/channel/feishu/disable", "POST", {});
    notice.value = "disabled";
    await fetchStatus();
  } catch {
    notice.value = "failed";
  } finally {
    busy.value = false;
  }
}

/** 已存凭据回填（/config 与 enable 同级鉴权；token 由 authHeaders 携带） */
async function fetchSavedConfig(): Promise<void> {
  const saved = await httpGet<{
    appId: string;
    appSecret: string;
    allowedUserIds: string[];
    workspace?: string;
  }>("/api/channel/feishu/config");
  if (!saved) return;
  if (!appId.value && saved.appId) appId.value = saved.appId;
  if (!appSecret.value && saved.appSecret) appSecret.value = saved.appSecret;
  if (allowedUserIdsInput.value === "" && saved.allowedUserIds.length > 0) {
    allowedUserIdsInput.value = saved.allowedUserIds.join(", ");
  }
  if (workspaceId.value === "" && saved.workspace) workspaceId.value = saved.workspace;
}

onMounted(() => {
  void fetchStatus();
  void fetchSavedConfig();
  void fetchWorkspaces();
});
</script>

<template>
  <div class="va-settings__panel va-settings__panel--channel">
    <div class="va-settings__section">
      <div class="va-settings__section-title">{{ t("console.settings.channel.sectionTitle") }}</div>
      <p class="va-channel__desc">
        {{ t("console.settings.channel.desc1") }}
        {{ t("console.settings.channel.desc2") }}
        <a href="https://open.feishu.cn" target="_blank" rel="noopener">https://open.feishu.cn</a>
        {{ t("console.settings.channel.desc3") }}
      </p>

      <div v-if="loadError" class="va-channel__notice va-channel__notice--error">
        {{ t("console.settings.channel.loadError") }}
      </div>

      <div v-else-if="status" class="va-channel__status">
        <span>{{ t("console.settings.channel.currentState") }}</span>
        <strong :class="status.enabled ? 'va-channel__on' : 'va-channel__off'">{{ enabledLabel }}</strong>
        <span v-if="status.allowedUserIds.length > 0" class="va-channel__users">
          {{ t("console.settings.channel.allowlistCount", { count: String(status.allowedUserIds.length) }) }}
        </span>
      </div>

      <div class="va-channel__form">
        <label class="va-channel__field">
          <span>App ID</span>
          <input
            v-model="appId"
            type="text"
            placeholder="cli_xxxxxxxxxxxxxxxx"
            autocomplete="off"
            :disabled="busy"
          />
        </label>
        <label class="va-channel__field">
          <span>App Secret</span>
          <input
            v-model="appSecret"
            type="password"
            :placeholder="t('console.settings.channel.secretPlaceholder')"
            autocomplete="new-password"
            :disabled="busy"
          />
        </label>
        <label class="va-channel__field">
          <span>{{ t("console.settings.channel.workspaceLabel") }}</span>
          <VaSelect
            size="sm"
            :model-value="workspaceId"
            :options="workspaceOptions"
            @update:model-value="(v: unknown) => (workspaceId = String(Array.isArray(v) ? v[0] ?? '' : v))"
          />
        </label>
        <label class="va-channel__field">
          <span>{{ t("console.settings.channel.allowedIdsLabel") }}</span>
          <input
            v-model="allowedUserIdsInput"
            type="text"
            placeholder="ou_xxx, ou_yyy"
            autocomplete="off"
            :disabled="busy"
          />
        </label>
      </div>

      <p v-if="notice === 'enabled'" class="va-channel__notice">{{ t("console.settings.channel.enabledNotice") }}</p>
      <p v-else-if="notice === 'disabled'" class="va-channel__notice">{{ t("console.settings.channel.disabledNotice") }}</p>
      <p v-else-if="notice === 'failed'" class="va-channel__notice va-channel__notice--error">
        {{ t("console.settings.channel.failedNotice") }}
      </p>

      <div class="va-channel__actions">
        <button
          class="va-channel__btn va-channel__btn--primary"
          :disabled="busy"
          @click="enable"
        >
          {{ busy ? t("console.settings.channel.busy") : t("console.settings.channel.enableBtn") }}
        </button>
        <button
          v-if="status?.enabled"
          class="va-channel__btn"
          :disabled="busy"
          @click="disable"
        >
          {{ t("console.settings.channel.disableBtn") }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.va-settings__panel--channel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.va-channel__desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.7;
  opacity: 0.75;
}
.va-channel__status {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.va-channel__on {
  color: var(--va-success, #1a7f4b);
}
.va-channel__off {
  opacity: 0.6;
}
.va-channel__users {
  opacity: 0.6;
  font-size: 12px;
}
.va-channel__form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.va-channel__field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12.5px;
}
.va-channel__field input {
  padding: 7px 10px;
  border: 1px solid var(--va-border-color, rgba(128, 128, 128, 0.3));
  border-radius: var(--va-radius-m, 10px);
  background: transparent;
  color: inherit;
  font-size: 13px;
}
.va-channel__notice {
  margin: 0;
  font-size: 12.5px;
}
.va-channel__notice--error {
  color: var(--va-danger, #d5453c);
}
.va-channel__actions {
  display: flex;
  gap: 10px;
}
.va-channel__btn {
  padding: 7px 18px;
  border: 1px solid var(--va-border-color, rgba(128, 128, 128, 0.3));
  border-radius: var(--va-radius-m, 10px);
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: 13px;
}
.va-channel__btn--primary {
  background: var(--va-accent, #c2410c);
  border-color: transparent;
  color: #fff;
}
.va-channel__btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
