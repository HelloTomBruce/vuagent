<script setup lang="ts">
/**
 * IM 通道设置面板（im-channel-design.md D2b）：飞书通道的动态开关与配置。
 * 数据面 = channel 管理面（/api/channel/feishu，CLI fetch 组合挂载，非 server 路由）。
 * 组件自足：不发 props/emit，面板内自取自存——对既有设置面板零侵入。
 * 文案全走 i18n（console.settings.channel.*，locale:check 裸中文守卫）；
 * 按钮/确认/反馈统一组件库（VaButton / vaConfirm / vaToaster）。
 */
import { computed, onMounted, ref } from "vue";
import { httpGet, httpSend, pickDirectory } from "../../api/client";
import { VaButton, vaToaster } from "@vuagent/ui";
import { useConsoleCopy } from "../../locale";

interface ChannelStatus {
  enabled: boolean;
  configured: boolean;
}

const { t } = useConsoleCopy();

/** 白名单人数（来自已存配置回填——status 端点已按安全口径精简，不再回传名单） */
const allowlistCount = computed(() =>
  allowedUserIdsInput.value.split(",").map((s) => s.trim()).filter(Boolean).length
);

const status = ref<ChannelStatus | null>(null);
const loadError = ref(false);
const busy = ref(false);
const appId = ref("");
const appSecret = ref("");
const allowedUserIdsInput = ref("");
const notice = ref<"enabled" | "disabled" | "failed" | "">("");
/** IM 工作区（会话落点目录；存 workspace id，目录选择器创建/去重后回填） */
const workspaceId = ref("");
/** 已选工作区展示（名称+路径） */
const pickedWorkspaceLabel = ref("");

const enabledLabel = computed(() =>
  status.value?.enabled ? t("console.settings.channel.stateOn") : t("console.settings.channel.stateOff"),
);

function toast(kind: "success" | "danger" | "warning", titleKey: string, description?: string): void {
  vaToaster.add({ title: t(titleKey), ...(description ? { description } : {}), kind });
}

/** 系统目录选择（同「新建工作区」流程）：pick → 去重建工作区 → 设为落点 */
async function pickStewardWorkspace(): Promise<void> {
  const outcome = await pickDirectory(t);
  if (outcome.kind === "cancelled") return;
  if (outcome.kind === "busy") {
    toast("warning", "console.settings.channel.pickBusyTitle", outcome.error);
    return;
  }
  if (outcome.kind === "unavailable") {
    toast("danger", "console.settings.channel.pickUnavailableTitle", outcome.error);
    return;
  }
  const ws = outcome.workspace;
  workspaceId.value = ws.id ?? "";
  pickedWorkspaceLabel.value = `${ws.name ?? ""}（${ws.rootPath ?? ""}）`;
  if (outcome.existed) {
    toast("success", "console.settings.channel.duplicateTitle");
  }
}

/** 回填展示：按 id/name 反查工作区 label（重启/他人配置场景） */
async function resolveSavedWorkspaceLabel(): Promise<void> {
  if (!workspaceId.value) return;
  const ws = await httpGet<Array<{ id: string; name: string; rootPath: string }>>("/api/workspaces");
  const found = (ws ?? []).find((w) => w.id === workspaceId.value || w.name === workspaceId.value);
  if (found) {
    workspaceId.value = found.id;
    pickedWorkspaceLabel.value = `${found.name}（${found.rootPath}）`;
  }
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
  // 回显必须在 workspaceId 就位后反查（此前 onMounted 并行调用，读到的恒为空）
  await resolveSavedWorkspaceLabel();
}

onMounted(() => {
  void fetchStatus();
  void fetchSavedConfig();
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
        <span v-if="allowlistCount > 0" class="va-channel__users">
          {{ t("console.settings.channel.allowlistCount", { count: String(allowlistCount) }) }}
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
          <div class="va-channel__ws-row">
            <VaButton variant="secondary" size="sm" :disabled="busy" @click="pickStewardWorkspace">
              {{ t("console.settings.channel.pickBtn") }}
            </VaButton>
            <span v-if="pickedWorkspaceLabel" class="va-channel__ws-picked">{{ pickedWorkspaceLabel }}</span>
          </div>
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
        <VaButton variant="accent" size="sm" :loading="busy" @click="enable">
          {{ t("console.settings.channel.enableBtn") }}
        </VaButton>
        <VaButton v-if="status?.enabled" variant="secondary" size="sm" :disabled="busy" @click="disable">
          {{ t("console.settings.channel.disableBtn") }}
        </VaButton>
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
  border: 1px solid var(--va-edge-strong, rgba(26, 25, 23, 0.22));
  border-radius: var(--va-radius-s, 8px);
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
  justify-content: flex-end;
  gap: 10px;
}
.va-channel__ws-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.va-channel__ws-picked {
  font-size: 12.5px;
  color: var(--va-ink, #1a1917);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
