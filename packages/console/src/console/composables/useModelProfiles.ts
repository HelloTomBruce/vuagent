/**
 * 模型配置数据域（P0 重构：Provider 1:N Model）
 *
 * 分层：
 *   供应商（端点 + 凭证，配一次） ──1:N── 模型（标识 + 能力元数据）
 *
 * 交互形态（用户反馈后调整）：
 *   左列是**扁平的供应商列表**（不展开子项）；
 *   模型的增删改统一在右侧完成——选中供应商后，右侧同时给出
 *   「供应商凭证」与「该供应商下的模型清单 + 内联编辑表单」。
 *
 * 兼容：会话级 activeModel 仍然绑定 model id（会话选的是模型不是供应商），
 * 因此 Composer / 会话恢复逻辑无需感知分层。
 */
import { computed, reactive, ref } from "vue";
import { useConsoleCopy } from "../locale";
import {
  createModelUnderProvider,
  verifyModelCapabilities,
  createProviderApi,
  deleteModelProfileById,
  deleteProviderApi,
  discoverProviderModels,
  listProviders,
  testModelConnectionApi,
  updateModelProfileApi,
  updateProviderApi,
} from "../api/client";
import type { CapabilityVerdict, DetectedModelInfo, ProviderPayload } from "../api/client";
import { vaConfirm, vaToaster } from "@vuagent/ui";
import { AVAILABLE_MODELS, DEFAULT_MODEL_FORM, PROVIDER_PRESETS, localizedAvailableModels } from "../types";
import type {
  ModelCapabilities,
  ModelOption,
  ModelProfileItem,
  ProviderItem,
} from "../types";

export interface ModelProfilesOptions {
  closeMenus?: () => void;
  /** 当前会话 id getter（TASK-052：推理档位按会话隔离，新建态返回空串） */
  getSessionId?: () => string;
}

const EMPTY_PROVIDER_FORM = (): ProviderPayload & { id?: string; maskedApiKey?: string } => ({
  name: "",
  provider: "deepseek",
  baseUrl: "",
  apiKey: "",
  parameters: { temperature: 0.2 },
});

export function useModelProfiles(options: ModelProfilesOptions = {}) {
  const { t } = useConsoleCopy();
  /* ==================== 会话级模型选择（结构不变） ==================== */
  // 服务端模型选项覆盖层：空 = 回落内置展示列表（getter 内经 t 即时本地化，语言切换即时跟随）
  const serverModelOptions = ref<ModelOption[]>([]);
  const availableModels = computed<ModelOption[]>({
    get: () => (serverModelOptions.value.length ? serverModelOptions.value : localizedAvailableModels(t)),
    set: (v) => {
      serverModelOptions.value = v;
    },
  });
  const activeModel = ref("deepseek-v3");
  const defaultModelId = ref("");

  /* ==================== 设置面板状态 ==================== */
  const isModelSettingsOpen = ref(false);
  const providers = ref<ProviderItem[]>([]);
  /** 扁平模型列表（Composer 选择器与会话恢复用） */
  const modelProfiles = ref<ModelProfileItem[]>([]);

  /** 左侧选中的供应商；空串表示列表为空 */
  const selectedProviderId = ref("");
  /** 是否正在新建供应商（左侧列表末尾的新建态） */
  const isCreatingProvider = ref(false);

  const providerForm = ref(EMPTY_PROVIDER_FORM());
  /** 右侧内联编辑中的模型草稿；null 表示当前没有在编辑模型 */
  const modelDraft = ref<ModelProfileItem | null>(null);
  /** 草稿是新建还是修改已有模型 */
  const isCreatingModel = ref(false);

  const showApiKey = ref(false);
  const isTestingConnection = ref(false);
  const testStatus = ref<{ ok: boolean; message: string } | null>(null);
  const isDiscovering = ref(false);
  /** 拉取到的可选模型 id 列表（供输入联想，避免手打模型标识） */
  const discoveredModels = ref<string[]>([]);
  /** 已成功拉取的 providerId：同 provider 不重复自动拉取（手动刷新始终放行） */
  const discoveredForProvider = ref("");
  /** 拉取到的模型详细信息（含能力探测结果，选中即自动填充） */
  const discoveredItems = ref<DetectedModelInfo[]>([]);

  const activeModelObj = computed(
    () => availableModels.value.find((m) => m.id === activeModel.value) || availableModels.value[0]
  );

  /** 当前会话模型的能力元数据（供附件入口等按能力联动） */
  const activeModelCapabilities = computed<ModelCapabilities | undefined>(
    () => modelProfiles.value.find((m) => m.id === activeModel.value)?.capabilities
  );

  /**
   * 当前模型是否声明支持图片输入。
   * 未声明一律按「不支持」保守处理——宁可提示用户换模型，也不要传图后让 provider 报错。
   */
  const supportsImageInput = computed(() => {
    const mods = activeModelCapabilities.value?.inputModalities;
    return Array.isArray(mods) && mods.includes("image");
  });

  /* ==================== 推理档位（能力运行时 P1） ==================== */

  /** 当前模型的推理能力声明（未声明返回 undefined） */
  const activeModelReasoning = computed(
    () => activeModelCapabilities.value?.reasoning
  );

  /**
   * 可选档位：仅当声明 supported 且 supportedEfforts 非空时给出，
   * 否则空数组（UI 不渲染选择器，请求不带档位——保守策略）。
   */
  const reasoningEffortOptions = computed(() => {
    const r = activeModelReasoning.value;
    return r?.supported && Array.isArray(r.supportedEfforts) && r.supportedEfforts.length
      ? r.supportedEfforts
      : [];
  });

  /**
   * 档位选择（TASK-052 会话级隔离）：每会话独立记忆，空串 = 不发送。
   * 无会话（新建态）落在 "" 键槽位。
   */
  // reactive Map：computed 依赖集合变更（Vue3 响应式集合，set 即触发失效）
  const sessionEfforts = reactive(new Map<string, string>());
  /**
   * 读取侧兜底（取代写入侧重置的 watch）：会话切换 / 模型切换 / 声明变化的
   * 一切组合在此收敛，不存在「watch 触发时刻会话 id 与模型未对齐」的竞态——
   *   会话未写过 → defaultEffort（模型有声明时的合理缺省）
   *   存值对当前模型非法（切模型后）→ 同样回落 defaultEffort
   *   模型无声明 → 空串（不发送）
   */
  const reasoningEffort = computed(() => {
    const opts = reasoningEffortOptions.value;
    if (opts.length === 0) return "";
    const stored = sessionEfforts.get(options.getSessionId?.() ?? "");
    if (stored && opts.includes(stored)) return stored;
    const def = activeModelReasoning.value?.defaultEffort;
    return def && opts.includes(def) ? def : opts[0];
  });

  function setReasoningEffort(effort: string): void {
    sessionEfforts.set(options.getSessionId?.() ?? "", effort);
  }

  /**
   * 草稿槽迁移（TASK-081）：新建态写入 "" 槽的档位，在会话创建成功后迁移到
   * 新 sessionId——否则读取侧按新 id 求值无槽回落 defaultEffort，用户在
   * 新会话首条消息前已选的档位会被静默丢弃（UI 同步跳回默认）。
   * 目标槽已有显式选择时不覆盖（防御重复调用 / 竞态下保留目标侧用户意图）。
   */
  function migrateSessionEffort(fromId: string, toId: string): void {
    if (!toId || fromId === toId) return;
    const stored = sessionEfforts.get(fromId);
    if (stored === undefined) return;
    if (!sessionEfforts.has(toId)) sessionEfforts.set(toId, stored);
    sessionEfforts.delete(fromId);
  }


  /** 当前选中的供应商 */
  const currentProvider = computed<ProviderItem | undefined>(() =>
    providers.value.find((p) => p.id === selectedProviderId.value)
  );

  /** 当前选中供应商下的模型（右侧列表数据源） */
  const currentProviderModels = computed<ModelProfileItem[]>(
    () => currentProvider.value?.models || []
  );

  /* ==================== 加载 ==================== */

  /**
   * 拉取供应商（服务端已把归属模型内联在每个 provider 下），并同步扁平模型列表。
   *
   * 不再额外请求 /api/settings/models：那会多一次往返，且服务端在两条路径上
   * 都要做一次全表扫描。扁平列表直接从 providers 展开即可。
   */
  async function loadProviders() {
    try {
      const list = await listProviders();
      if (!list) return;
      providers.value = list;

      // 选中项失效时（被删除/首次进入）回落到第一个
      const still = list.find((p) => p.id === selectedProviderId.value);
      if (!still) {
        if (list.length > 0) selectProvider(list[0].id);
        else selectedProviderId.value = "";
      } else {
        // 选中项仍在：只同步供应商字段，不动 apiKey（用户可能正在输入）
        providerForm.value = {
          ...providerForm.value,
          id: still.id,
          name: still.name,
          provider: still.provider,
          baseUrl: still.baseUrl || "",
          maskedApiKey: still.maskedApiKey,
        };
      }

      // 扁平模型列表从 providers 展开，并按 Provider 供应商组织层级与分组
      syncModelsFromProviders(list);
    } catch (e) {
      console.error("加载供应商失败:", e);
    }
  }

  /** 兼容旧入口：刷新供应商与归属模型列表 */
  async function fetchModelProfiles() {
    try {
      await loadProviders();
    } catch (e) {
      console.error("加载模型列表失败:", e);
    }
  }

  function syncModelsFromProviders(provList: ProviderItem[]) {
    const provMap = new Map<string, ProviderItem>();
    for (const p of provList) {
      provMap.set(p.id, p);
    }

    const flatModels: ModelProfileItem[] = [];
    const modelOptions: ModelOption[] = [];

    for (const p of provList) {
      const pName = p.name?.trim() || p.provider || t("console.modelProfiles.defaultProviderName");
      const pModels = p.models ?? [];
      for (const m of pModels) {
        flatModels.push(m);
        modelOptions.push({
          id: m.id,
          label: m.name,
          meta: m.model,
          provider: pName,
          model: m.model,
          contextWindow: m.contextWindow || m.capabilities?.contextWindow || 128000,
        });
      }
    }

    modelProfiles.value = flatModels;

    if (flatModels.length === 0) {
      // 无任何已配置模型时回落内置展示列表（availableModels getter 自动回落，清覆盖层即可）
      availableModels.value = [];
      defaultModelId.value = "";
      if (!AVAILABLE_MODELS.some((m) => m.id === activeModel.value)) {
        activeModel.value = AVAILABLE_MODELS[0]?.id ?? "";
      }
      return;
    }

    availableModels.value = modelOptions;

    const def = flatModels.find((m) => m.isDefault) || flatModels[0];
    defaultModelId.value = def.id;
    if (!activeModel.value || !flatModels.some((m) => m.id === activeModel.value)) {
      activeModel.value = def.id;
    }
  }

  function resetModelToDefault() {
    if (defaultModelId.value) activeModel.value = defaultModelId.value;
  }

  /* ==================== 面板开关 ==================== */

  async function openModelSettings() {
    options.closeMenus?.();
    isModelSettingsOpen.value = true;
    testStatus.value = null;
    modelDraft.value = null;
    isCreatingModel.value = false;
    await loadProviders();
    if (providers.value.length === 0) startCreateProvider();
  }

  function closeModelSettings() {
    isModelSettingsOpen.value = false;
    testStatus.value = null;
    modelDraft.value = null;
    isCreatingModel.value = false;
  }

  /* ==================== 供应商 ==================== */

  /** 选中供应商 → 右侧展示其凭证与该供应商下的模型清单 */
  function selectProvider(id: string) {
    const p = providers.value.find((x) => x.id === id);
    if (!p) return;
    isCreatingProvider.value = false;
    selectedProviderId.value = id;
    // 切换供应商时放弃未保存的模型草稿，避免串到别的供应商下
    modelDraft.value = null;
    isCreatingModel.value = false;
    testStatus.value = null;
    discoveredModels.value = [];
    discoveredItems.value = [];
    providerForm.value = {
      id: p.id,
      name: p.name,
      provider: p.provider,
      baseUrl: p.baseUrl || "",
      apiKey: "",
      maskedApiKey: p.maskedApiKey,
      parameters: { ...(p.parameters || {}) },
    };
  }

  function startCreateProvider() {
    isCreatingProvider.value = true;
    selectedProviderId.value = "";
    modelDraft.value = null;
    isCreatingModel.value = false;
    testStatus.value = null;
    discoveredModels.value = [];
    discoveredItems.value = [];
    providerForm.value = { ...EMPTY_PROVIDER_FORM(), name: t("console.modelProfiles.newProviderName") };
  }

  /** 供应商类型切换（仅新建时预填端点） */
  function onProviderKindChange(kind: string) {
    providerForm.value.provider = kind;
    if (!isCreatingProvider.value) return;
    const preset = PROVIDER_PRESETS[kind];
    if (preset) {
      providerForm.value.name = preset.name;
      providerForm.value.baseUrl = preset.baseUrl;
    }
  }

  async function saveProvider(): Promise<ProviderItem | null> {
    const form = providerForm.value;
    if (!form.name.trim()) {
      vaToaster.add({ title: t("console.modelProfiles.providerNameRequired"), kind: "warning" });
      return null;
    }

    const payload: ProviderPayload = {
      name: form.name.trim(),
      provider: form.provider,
      baseUrl: form.baseUrl?.trim() || undefined,
      apiKey: form.apiKey?.trim() || undefined,
      parameters: form.parameters,
    };

    try {
      if (isCreatingProvider.value) {
        const created = await createProviderApi(payload);
        if (created) {
          await loadProviders();
          selectProvider(created.id);
          testStatus.value = { ok: true, message: t("console.modelProfiles.providerCreated") };
          return created;
        } else {
          testStatus.value = { ok: false, message: t("console.modelProfiles.saveNoCreateResult") };
          return null;
        }
      } else if (form.id) {
        const updated = await updateProviderApi(form.id, payload);
        if (updated) {
          await loadProviders();
          selectProvider(form.id);
          testStatus.value = { ok: true, message: t("console.modelProfiles.providerUpdated") };
          return updated;
        } else {
          testStatus.value = { ok: false, message: t("console.modelProfiles.saveNoUpdateResult") };
          return null;
        }
      }
      return null;
    } catch (e: any) {
      testStatus.value = { ok: false, message: t("console.modelProfiles.saveFailed", { message: e.message || String(e) }) };
      return null;
    }
  }

  async function deleteProvider(id: string) {
    const p = providers.value.find((x) => x.id === id);
    const count = p?.models?.length ?? 0;

    const ok = await vaConfirm({
      title:
        count > 0
          ? t("console.modelProfiles.deleteProviderWithModelsTitle", { name: String(p?.name), count })
          : t("console.modelProfiles.deleteProviderTitle"),
      description:
        count > 0
          ? t("console.modelProfiles.deleteProviderWithModelsDesc")
          : t("console.modelProfiles.deleteProviderDesc", {
              name: p?.name || t("console.modelProfiles.untitledProvider"),
            }),
      confirmText: count > 0 ? t("console.modelProfiles.deleteAllConfirm") : t("console.common.delete"),
      tone: "danger",
      icon: true,
    });
    if (!ok) return;

    const res = await deleteProviderApi(id, count > 0);
    if (res?.success) {
      await loadProviders();
      if (providers.value.length > 0) selectProvider(providers.value[0].id);
      else startCreateProvider();
    } else {
      vaToaster.add({ title: res?.error || t("console.modelProfiles.deleteFailed"), kind: "danger" });
    }
  }

  /* ==================== 模型（右侧内联编辑） ==================== */

  /** 开始新建模型：草稿挂到当前供应商下（若在新建供应商态则自动先行保存供应商） */
  async function startCreateModel() {
    let provider = currentProvider.value;
    if (!provider && isCreatingProvider.value) {
      provider = (await saveProvider()) ?? undefined;
      if (!provider) return;
    }
    if (!provider) {
      vaToaster.add({ title: t("console.modelProfiles.saveProviderFirst"), kind: "warning" });
      return;
    }
    isCreatingModel.value = true;
    discoveredModels.value = [];
    discoveredItems.value = [];
    testStatus.value = null;
    const preset = PROVIDER_PRESETS[provider.provider];
    modelDraft.value = {
      ...DEFAULT_MODEL_FORM,
      id: "",
      providerId: provider.id,
      provider: provider.provider,
      name: "",
      model: "",
      contextWindow: preset?.contextWindow || 128000,
      capabilities: { source: "declared" },
      isDefault: false,
    };
    // 打开模型表单即自动拉取该供应商可用模型（静默；已有缓存则跳过）
    void discoverModels({ silent: true });
  }

  /** 开始编辑已有模型 */
  function editModel(m: ModelProfileItem) {
    isCreatingModel.value = false;
    capabilityVerdicts.value = [];
    discoveredModels.value = [];
    discoveredItems.value = [];
    testStatus.value = null;
    modelDraft.value = {
      id: m.id,
      providerId: m.providerId,
      name: m.name,
      provider: m.provider,
      model: m.model,
      baseUrl: m.baseUrl || "",
      apiKey: "",
      maskedApiKey: m.maskedApiKey,
      contextWindow: m.contextWindow || m.capabilities?.contextWindow || 128000,
      capabilities: m.capabilities ? { ...m.capabilities } : { source: "declared" },
      temperature: m.temperature ?? 0.2,
      isDefault: !!m.isDefault,
    };
    // 编辑已有模型同样预拉取候选列表（静默，同 provider 已拉取过则跳过）
    void discoverModels({ silent: true });
  }

  function cancelModelEdit() {
    modelDraft.value = null;
    isCreatingModel.value = false;
    capabilityVerdicts.value = [];
    discoveredModels.value = [];
    discoveredItems.value = [];
    testStatus.value = null;
  }

  async function saveModel() {
    const form = modelDraft.value;
    if (!form) return;
    if (!form.name.trim() || !form.model.trim()) {
      vaToaster.add({ title: t("console.modelProfiles.modelNameRequired"), kind: "warning" });
      return;
    }

    const capabilities: ModelCapabilities = {
      ...(form.capabilities || {}),
      contextWindow: form.contextWindow || undefined,
      source: form.capabilities?.source || "declared",
    };
    const shared = {
      name: form.name.trim(),
      model: form.model.trim(),
      contextWindow: form.contextWindow || undefined,
      capabilities,
      temperature: form.temperature,
      isDefault: form.isDefault,
    };

    try {
      const wasCreating = isCreatingModel.value;
      // 更新走 PATCH 白名单：provider 类型归属供应商层，模型层不可也不需要改
      const saved = wasCreating
        ? await createModelUnderProvider(form.providerId || selectedProviderId.value, shared)
        : await updateModelProfileApi(form.id, shared);

      if (saved) {
        await loadProviders();
        // 保存后收起草稿，回到模型清单（清单里能看到刚保存项）
        cancelModelEdit();
        testStatus.value = { ok: true, message: wasCreating ? t("console.modelProfiles.modelAdded") : t("console.modelProfiles.modelUpdated") };
      }
    } catch (e: any) {
      testStatus.value = { ok: false, message: t("console.modelProfiles.saveFailed", { message: e.message || String(e) }) };
    }
  }

  async function deleteModel(id: string) {
    // 允许删到最后一个：供应商下零模型是合法状态（面板有空态），
    // 服务端 resolveEffectiveSettings 在无 profile 时自有兜底配置
    const targetModel = modelProfiles.value.find((m) => m.id === id);
    const ok = await vaConfirm({
      title: t("console.modelProfiles.deleteModelConfirmTitle"),
      description: t("console.modelProfiles.deleteModelDesc", {
        name: targetModel?.name || t("console.modelProfiles.untitledModel"),
      }),
      confirmText: t("console.common.delete"),
      tone: "danger",
      icon: true,
    });
    if (!ok) return;
    try {
      const res = await deleteModelProfileById(id);
      if (res) {
        if (modelDraft.value?.id === id) cancelModelEdit();
        await loadProviders();
      }
    } catch (e) {
      console.error("删除模型失败:", e);
    }
  }

  /* ==================== 模型列表发现 ==================== */

  async function discoverModels(options?: { silent?: boolean }) {
    const silent = options?.silent === true;
    const providerId = currentProvider.value?.id;
    if (!providerId) {
      if (!silent) vaToaster.add({ title: t("console.modelProfiles.saveProviderBeforeDiscover"), kind: "warning" });
      return;
    }
    // 自动拉取防抖：同一 provider 已成功拉取过则跳过（手动刷新不受限）
    if (silent && discoveredForProvider.value === providerId && discoveredModels.value.length > 0) {
      return;
    }
    isDiscovering.value = true;
    try {
      const res = await discoverProviderModels(providerId);
      if (res?.ok && res.models) {
        discoveredModels.value = res.models;
        discoveredItems.value = res.items ?? [];
        discoveredForProvider.value = providerId;
        const withCap = discoveredItems.value.filter((i) => i.capabilities).length;
        if (!silent) {
          vaToaster.add({
            title: t("console.modelProfiles.discoveredTitle", { count: res.models.length }),
            description:
              withCap > 0
                ? t("console.modelProfiles.discoveredWithCapabilities", { count: withCap })
                : t("console.modelProfiles.discoveredNoCapabilities"),
            kind: "success",
          });
        }
      } else if (!silent) {
        vaToaster.add({
          title: t("console.modelProfiles.discoverFailedWithReason", {
            message: res?.error || t("console.modelProfiles.endpointNoResponse"),
          }),
          kind: "warning",
        });
      }
    } catch (e: any) {
      if (!silent) {
        vaToaster.add({
          title: t("console.modelProfiles.discoverFailed", { message: e.message || String(e) }),
          kind: "warning",
        });
      }
    } finally {
      isDiscovering.value = false;
    }
  }

  /**
   * 选中某个探测到的模型：自动填充模型标识、显示名与能力元数据。
   * 来源标记为 detected，用户仍可手动覆盖（覆盖后写回 declared 由保存时决定）。
   */
  function applyDetected(item: DetectedModelInfo) {
    const draft = modelDraft.value;
    if (!draft) return;
    const detectedCap = item.capabilities;
    const merged: ModelCapabilities = {
      ...(draft.capabilities || {}),
      ...(detectedCap || {}),
      source: detectedCap ? "detected" : draft.capabilities?.source || "declared",
    };
    modelDraft.value = {
      ...draft,
      model: item.id,
      // 选择模型即以所选模型为准回填显示名称（用户可随后自行改名）——
      // 旧口径「名称非空不覆盖」会让切换模型后残留上一个模型的名称，被误读为回填失效
      name: item.displayName || item.id,
      contextWindow: detectedCap?.contextWindow || draft.contextWindow,
      capabilities: merged,
    };
  }

  /**
   * VaSelect 选择模型标识：按 id 回查发现项并复用 applyDetected 的自动回填
   * （显示名称始终覆盖为 displayName/id、能力 detected 优先）；找不到发现项
   * （如手动刷新后列表变化）时仅回填标识与名称，不覆盖能力。
   */
  function selectDiscoveredModel(id: string) {
    const item = discoveredItems.value.find((d) => d.id === id);
    if (item) {
      applyDetected(item);
      return;
    }
    const draft = modelDraft.value;
    if (!draft) return;
    modelDraft.value = {
      ...draft,
      model: id,
      name: id,
    };
  }

  /* ==================== 能力验证（TASK-058） ==================== */

  const isVerifyingCapabilities = ref(false);
  /** 当前模型编辑器对应的验证结果；换模型/收起草稿时清空 */
  const capabilityVerdicts = ref<CapabilityVerdict[]>([]);

  async function verifyCapabilities() {
    const draft = modelDraft.value;
    if (!draft?.id || isVerifyingCapabilities.value) return;
    const probeCount =
      (draft.capabilities?.inputModalities?.includes("image") ? 1 : 0) +
      (draft.capabilities?.reasoning?.supported ? 1 : 0);
    if (probeCount === 0) {
      vaToaster.add({ title: t("console.modelProfiles.noProbeableCapabilities"), kind: "info" });
      return;
    }
    const ok = await vaConfirm({
      title: t("console.modelProfiles.probeConfirmTitle", { count: probeCount }),
      description: t("console.modelProfiles.probeConfirmDesc"),
      confirmText: t("console.modelProfiles.probeConfirmStart"),
      tone: "default",
      icon: true,
    });
    if (!ok) return;

    isVerifyingCapabilities.value = true;
    capabilityVerdicts.value = [];
    try {
      const res = await verifyModelCapabilities(draft.id);
      if (res) {
        capabilityVerdicts.value = res.results ?? [];
        if (capabilityVerdicts.value.length === 0) {
          vaToaster.add({ title: res.note || t("console.modelProfiles.noProbeableCapabilities"), kind: "info" });
        }
      }
    } catch (e: unknown) {
      vaToaster.add({
        title: t("console.modelProfiles.verifyFailed", {
          message: e instanceof Error ? e.message : String(e),
        }),
        kind: "danger",
      });
    } finally {
      isVerifyingCapabilities.value = false;
    }
  }

  /* ==================== 连通性测试 ==================== */

  /**
   * 连通性测试。
   *
   * 端点解析必须带上下文，否则会测错地方：
   *   · 编辑已保存模型 → 传 profileId，服务端 hydrate 出所属供应商的凭证
   *   · 新建模型（草稿无 id）→ 传 providerId（草稿所属供应商），仍然测的是用户配的端点
   *   · 未编辑任何模型 → 传当前选中的供应商
   * 三者都缺失时会退回服务端环境变量，那测的就不是用户的配置了。
   */
  /**
   * 列表行快捷探测（不进编辑表单）：按已保存档案直接测（profileId → 服务端
   * hydrate 出端点与凭证），结果走全局 toaster **并内联落模型行**——toast 几秒
   * 即逝且常被弹窗遮挡，行内记录才是稳定呈现（0.9 实测：截图抓三次才抓到 toast）。
   * 结果为进程内存态：面板重开清空（不落库，探测是即时诊断不是配置）。
   */
  const testingProfileId = ref<string>("");
  interface ProfileProbeResult {
    ok: boolean;
    latencyMs?: number;
    error?: string;
    at: number;
  }
  const probeResults = ref<Map<string, ProfileProbeResult>>(new Map());
  async function testProfileConnection(m: ModelProfileItem) {
    if (testingProfileId.value) return;
    testingProfileId.value = m.id;
    try {
      const result = await testModelConnectionApi({ profileId: m.id, model: m.model }, t);
      probeResults.value.set(m.id, {
        ok: result.ok,
        latencyMs: result.latencyMs,
        error: result.ok ? undefined : result.error || t("console.modelProfiles.endpointNoResponse"),
        at: Date.now(),
      });
      if (result.ok) {
        vaToaster.add({
          title: t("console.modelProfiles.profileConnectOkTitle", { name: m.name || m.model }),
          description: t("console.modelProfiles.firstResponse", { latency: result.latencyMs, model: result.model }),
          kind: "success",
        });
      } else {
        vaToaster.add({
          title: t("console.modelProfiles.probeFailedTitle", { name: m.name || m.model }),
          description: result.error || t("console.modelProfiles.endpointNoResponse"),
          kind: "warning",
        });
      }
    } catch (e: any) {
      probeResults.value.set(m.id, { ok: false, error: e.message || String(e), at: Date.now() });
      vaToaster.add({ title: t("console.modelProfiles.probeRequestFailed"), description: e.message || String(e), kind: "warning" });
    } finally {
      testingProfileId.value = "";
    }
  }

  async function testModelConnection() {
    // 防呆：模型标识为空时不发请求——服务端已拒绝空标识探测（回退默认值会在
    // 非 OpenAI 端点产出与配置无关的 1211 误报），这里直接给出可操作的提示
    if (!modelDraft.value?.model?.trim()) {
      testStatus.value = {
        ok: false,
        message: t("console.modelProfiles.selectModelFirst"),
      };
      return;
    }
    isTestingConnection.value = true;
    testStatus.value = null;
    try {
      const draft = modelDraft.value;
      const result = await testModelConnectionApi({
        profileId: draft?.id || undefined,
        providerId: draft ? draft.providerId || currentProvider.value?.id : currentProvider.value?.id,
        model: draft?.model?.trim(),
      }, t);
      testStatus.value = result.ok
        ? {
            ok: true,
            message: t("console.modelProfiles.connectionOk", {
              model: result.model,
              endpoint: result.endpoint,
              latency: result.latencyMs,
            }),
          }
        : {
            ok: false,
            message: t("console.modelProfiles.probeFailedWithDuration", {
              latency: result.latencyMs,
              message: result.error || t("console.modelProfiles.endpointNoResponse"),
            }),
          };
    } catch (e: any) {
      testStatus.value = { ok: false, message: t("console.modelProfiles.probeFailedShort", { message: e.message || String(e) }) };
    } finally {
      isTestingConnection.value = false;
    }
  }

  /* ==================== 能力标记辅助（作用于 modelDraft） ==================== */

  function toggleModality(mod: string) {
    const draft = modelDraft.value;
    if (!draft) return;
    const cap = draft.capabilities || {};
    const current = new Set(cap.inputModalities || ["text"]);
    current.has(mod as any) ? current.delete(mod as any) : current.add(mod as any);
    current.add("text"); // 文本恒可用
    modelDraft.value = { ...draft, capabilities: { ...cap, inputModalities: [...current] as any } };
  }

  function toggleReasoning() {
    const draft = modelDraft.value;
    if (!draft) return;
    const cap = draft.capabilities || {};
    const supported = !cap.reasoning?.supported;
    modelDraft.value = {
      ...draft,
      capabilities: {
        ...cap,
        reasoning: supported
          ? { supported: true, supportedEfforts: ["low", "medium", "high"], defaultEffort: "medium" }
          : { supported: false },
      },
    };
  }

  function toggleToolUse() {
    const draft = modelDraft.value;
    if (!draft) return;
    const cap = draft.capabilities || {};
    const params = new Set(cap.supportedParameters || ["temperature"]);
    params.has("tools") ? params.delete("tools") : params.add("tools");
    modelDraft.value = { ...draft, capabilities: { ...cap, supportedParameters: [...params] } };
  }

  return {
    /* 会话级 */
    availableModels,
    activeModel,
    activeModelObj,
    activeModelCapabilities,
    supportsImageInput,
    /* 推理档位（能力运行时 P1，TASK-052 会话级隔离） */
    reasoningEffort,
    setReasoningEffort,
    migrateSessionEffort,
    reasoningEffortOptions,
    defaultModelId,
    resetModelToDefault,
    /* 设置面板 */
    isModelSettingsOpen,
    providers,
    modelProfiles,
    selectedProviderId,
    isCreatingProvider,
    currentProvider,
    currentProviderModels,
    providerForm,
    modelDraft,
    isCreatingModel,
    showApiKey,
    isTestingConnection,
    isDiscovering,
    testStatus,
    discoveredModels,
    discoveredItems,
    /* 加载 */
    loadProviders,
    fetchModelProfiles,
    openModelSettings,
    closeModelSettings,
    /* 供应商 */
    selectProvider,
    startCreateProvider,
    onProviderKindChange,
    saveProvider,
    deleteProvider,
    /* 模型 */
    startCreateModel,
    editModel,
    cancelModelEdit,
    saveModel,
    deleteModel,
    /* 辅助 */
    isVerifyingCapabilities,
    capabilityVerdicts,
    verifyCapabilities,
    discoverModels,
    applyDetected,
    selectDiscoveredModel,
    discoveredForProvider,
    testProfileConnection,
    testingProfileId,
    probeResults,
    testModelConnection,
    toggleModality,
    toggleReasoning,
    toggleToolUse,
  };
}
