/**
 * 内置供应商预设表 —— 全仓唯一事实源。
 *
 * 此前这份知识散在三处且互相漂移：
 *  - `server/core/provider-defaults.ts`：kind → 默认 baseUrl；
 *  - `console/types.ts` 的 `PROVIDER_OPTIONS`（下拉）与 `PROVIDER_PRESETS`（新建模型预填）；
 *  - `adapters/*` 里内联的协议头判断。
 * 新增一个供应商要改三处、还容易漏（漏了就是「选了 A 却打到 B 端点」）。
 *
 * 现在：**加供应商 = 加一条 preset**。服务端据此决定默认端点与协议路由，前端据此渲染
 * 下拉与预填，域名规则（`endpoint-headers.ts`）据此匹配需要特殊请求头的端点。
 *
 * 参考实现：DSH 的 pi-ai 供应商目录（`providers/*.js` 的 id/name/baseUrl 口径），
 * 只保留「国内可直连 + 主流网关 + 常见自建」这些真正会被用到的，不做无脑堆砌。
 *
 * 排序约定：先按 `category`（国内 → 国际 → 聚合网关 → 本地 → 自定义），同厂商家族聚簇，
 * 家族内统一按「按量 OpenAI → 按量 Anthropic → 编程订阅 → 节省计划 / 国际站」排列。
 */

/** 协议族：决定走哪个 driver 与鉴权头形态 */
export type ProviderProtocol = "openai" | "anthropic" | "azure" | "gemini" | "native";

/** 鉴权头形态（由协议族与端点共同决定，域名规则可覆盖） */
export type AuthStyle = "bearer" | "x-api-key" | "api-key" | "none";

/** 供应商分组：驱动 Console 下拉的分组标题与展示顺序 */
export type ProviderCategory = "domestic" | "global" | "gateway" | "local" | "custom";

/** 分组展示顺序（UI 按此顺序渲染 role=group） */
export const PROVIDER_CATEGORY_ORDER: readonly ProviderCategory[] = [
  "domestic",
  "global",
  "gateway",
  "local",
  "custom",
] as const;

/**
 * 供应商 id 的**字面量联合**，与下面的预设表互为约束：
 * - 预设里写了元组里没有的 id → 编译报错；
 * - 元组里有 id 却没写预设 → `providers.test.ts` 断言失败。
 *
 * 为什么不用 `ProviderKind = string`（0.7.1 的写法）：一旦放宽成 string，
 * `Record<ProviderKind, T>` 会退化成 `Record<string, T>`，穷尽性检查全部失效，
 * 新增供应商时「迁移默认名是 undefined」这类 bug 编译期再也拦不住（评审 R1）。
 */
export const PROVIDER_PRESET_IDS = [
  // ── 国内厂商 ──
  "deepseek",
  "deepseek-anthropic",
  "qwen",
  "qwen-coding",
  "qwen-coding-anthropic",
  "qwen-token-plan",
  "qwen-token-plan-intl",
  "bailian-intl",
  "zhipu",
  "zhipu-coding",
  "zhipu-coding-anthropic",
  "zai",
  "zai-coding",
  "zai-coding-anthropic",
  "moonshot",
  "moonshot-anthropic",
  "kimi-coding",
  "kimi-coding-anthropic",
  "moonshot-global",
  "minimax-openai",
  "minimax",
  "minimax-global-openai",
  "minimax-global",
  "doubao",
  "doubao-coding",
  "doubao-coding-anthropic",
  "siliconflow",
  // ── 国际厂商 ──
  "openai",
  "anthropic",
  "gemini",
  "azure-openai",
  "xai",
  "mistral",
  "groq",
  "together",
  "fireworks",
  "cerebras",
  // ── 聚合与编程订阅网关 ──
  "openrouter",
  "opencode",
  "opencode-go",
  // ── 本地部署 ──
  "ollama",
  "lmstudio",
  // ── 自定义 ──
  "custom",
] as const;

export type ProviderId = (typeof PROVIDER_PRESET_IDS)[number];

export interface ProviderPreset {
  /** 落库的 provider 值（= ProviderKind = ProviderId） */
  id: ProviderId;
  /** UI 显示名 */
  label: string;
  /** 下拉分组归类 */
  category: ProviderCategory;
  protocol: ProviderProtocol;
  /** 默认端点（用户可覆盖） */
  baseUrl: string;
  authStyle: AuthStyle;
  /** 建议的密钥环境变量名（doctor / 提示文案用） */
  keyEnv?: string;
  /** 端点主机名（用于「端点是否被改过」的提示；域名请求头规则按 baseUrl host 匹配） */
  domain?: string;
  /** 新建第一个模型时的预填值 */
  suggestedModel?: string;
  /** 预填的上下文窗口 */
  contextWindow?: number;
  /** 特殊说明（展示在供应商表单下方） */
  note?: string;
  docsUrl?: string;
  /** 常用主力供应商标记（保留字段；下拉分组内顺序统一按数组顺序） */
  featured?: boolean;
}

/**
 * 预设清单。顺序即下拉组内顺序：category 聚簇 → 同厂商家族聚簇。
 */
export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  /* ==================== 国内厂商（domestic） ==================== */
  // ── DeepSeek ──
  {
    id: "deepseek",
    label: "DeepSeek（官方）",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    authStyle: "bearer",
    keyEnv: "DEEPSEEK_API_KEY",
    domain: "api.deepseek.com",
    suggestedModel: "deepseek-chat",
    contextWindow: 128000,
    featured: true,
    docsUrl: "https://api-docs.deepseek.com",
  },
  {
    id: "deepseek-anthropic",
    label: "DeepSeek（Anthropic 协议）",
    category: "domestic",
    protocol: "anthropic",
    baseUrl: "https://api.deepseek.com/anthropic",
    authStyle: "x-api-key",
    keyEnv: "DEEPSEEK_API_KEY",
    suggestedModel: "deepseek-chat",
    contextWindow: 128000,
    note: "DeepSeek 官方 Anthropic Messages 兼容端点，与 OpenAI 端点共用同一 API Key。",
    docsUrl: "https://api-docs.deepseek.com/guides/anthropic_api",
  },
  // ── 通义千问 / 阿里云百炼 ──
  {
    id: "qwen",
    label: "通义千问 / 阿里云百炼（按量）",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    authStyle: "bearer",
    keyEnv: "DASHSCOPE_API_KEY",
    domain: "dashscope.aliyuncs.com",
    suggestedModel: "qwen-plus",
    contextWindow: 128000,
    note: "按量计费网关；Coding Plan 编程订阅请选下方专属预设（sk-sp- 套餐 Key）。",
    featured: true,
  },
  {
    id: "qwen-coding",
    label: "通义千问 Coding Plan（编程订阅）",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://coding.dashscope.aliyuncs.com/v1",
    authStyle: "bearer",
    keyEnv: "DASHSCOPE_API_KEY",
    domain: "coding.dashscope.aliyuncs.com",
    suggestedModel: "qwen3.7-plus",
    contextWindow: 1000000,
    note: "编程订阅专属网关，需使用以 sk-sp- 开头的套餐 Key；误用按量 Key 会产生额外按量费用。",
    docsUrl: "https://help.aliyun.com/zh/model-studio/coding-plan",
  },
  {
    id: "qwen-coding-anthropic",
    label: "通义千问 Coding Plan（Anthropic 协议）",
    category: "domestic",
    protocol: "anthropic",
    baseUrl: "https://coding.dashscope.aliyuncs.com/apps/anthropic",
    authStyle: "x-api-key",
    keyEnv: "DASHSCOPE_API_KEY",
    suggestedModel: "qwen3.7-plus",
    contextWindow: 1000000,
    note: "编程订阅的 Anthropic Messages 兼容端点，使用 sk-sp- 套餐 Key。",
    docsUrl: "https://help.aliyun.com/zh/model-studio/coding-plan",
  },
  {
    id: "qwen-token-plan",
    label: "通义千问 Token Plan（节省计划·国内）",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
    authStyle: "bearer",
    keyEnv: "DASHSCOPE_API_KEY",
    domain: "token-plan.cn-beijing.maas.aliyuncs.com",
    suggestedModel: "qwen-plus",
    contextWindow: 1000000,
    note: "百炼 Token Plan 节省计划专属网关（华北2·北京），走套餐额度抵扣。",
  },
  {
    id: "qwen-token-plan-intl",
    label: "通义千问 Token Plan（节省计划·国际）",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
    authStyle: "bearer",
    keyEnv: "DASHSCOPE_API_KEY",
    domain: "token-plan.ap-southeast-1.maas.aliyuncs.com",
    suggestedModel: "qwen-plus",
    contextWindow: 1000000,
    note: "百炼 Token Plan 节省计划国际网关（新加坡）。",
  },
  {
    id: "bailian-intl",
    label: "阿里云百炼（国际站按量）",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    authStyle: "bearer",
    keyEnv: "DASHSCOPE_API_KEY",
    domain: "dashscope-intl.aliyuncs.com",
    suggestedModel: "qwen-plus",
    contextWindow: 128000,
  },
  // ── 智谱 GLM / Z.ai ──
  {
    id: "zhipu",
    label: "智谱 GLM（标准按量）",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    authStyle: "bearer",
    keyEnv: "ZHIPU_API_KEY",
    domain: "open.bigmodel.cn",
    suggestedModel: "glm-4-plus",
    contextWindow: 128000,
    note: "标准按量 API；GLM Coding Plan 编程套餐请选下方专属预设（Key 互不通用）。",
    featured: true,
  },
  {
    id: "zhipu-coding",
    label: "智谱 GLM Coding Plan（编程套餐）",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
    authStyle: "bearer",
    keyEnv: "ZHIPU_API_KEY",
    suggestedModel: "glm-5.4",
    contextWindow: 200000,
    note: "编程套餐专属网关，需在套餐控制台单独创建 Key（与标准 API Key 不通用）。",
    docsUrl: "https://docs.bigmodel.cn/cn/coding-plan/quick-start",
  },
  {
    id: "zhipu-coding-anthropic",
    label: "智谱 GLM Coding Plan（Anthropic 协议）",
    category: "domestic",
    protocol: "anthropic",
    baseUrl: "https://open.bigmodel.cn/api/anthropic",
    authStyle: "x-api-key",
    keyEnv: "ZHIPU_API_KEY",
    suggestedModel: "glm-5.4",
    contextWindow: 200000,
    note: "编程套餐的 Anthropic Messages 兼容端点，使用套餐专属 Key。",
    docsUrl: "https://docs.bigmodel.cn/cn/coding-plan/tool/claude",
  },
  {
    id: "zai",
    label: "Z.ai / 智谱国际站（按量）",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://api.z.ai/api/paas/v4",
    authStyle: "bearer",
    keyEnv: "ZAI_API_KEY",
    domain: "api.z.ai",
    suggestedModel: "glm-5.4",
    contextWindow: 200000,
    note: "智谱国际站 Z.ai 标准按量 API。",
    docsUrl: "https://docs.z.ai/",
  },
  {
    id: "zai-coding",
    label: "Z.ai / 智谱国际站 Coding Plan",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://api.z.ai/api/coding/paas/v4",
    authStyle: "bearer",
    keyEnv: "ZAI_API_KEY",
    suggestedModel: "glm-5.4",
    contextWindow: 200000,
    note: "Z.ai 国际站编程套餐专属网关（OpenAI Chat Completions）。",
    docsUrl: "https://docs.z.ai/devpack/overview",
  },
  {
    id: "zai-coding-anthropic",
    label: "Z.ai / 智谱国际站 Coding Plan（Anthropic 协议）",
    category: "domestic",
    protocol: "anthropic",
    baseUrl: "https://api.z.ai/api/anthropic",
    authStyle: "x-api-key",
    keyEnv: "ZAI_API_KEY",
    suggestedModel: "glm-5.4",
    contextWindow: 200000,
    note: "Z.ai 国际站编程套餐的 Anthropic Messages 兼容端点。",
    docsUrl: "https://docs.z.ai/devpack/overview",
  },
  // ── Kimi / Moonshot ──
  {
    id: "moonshot",
    label: "Kimi / Moonshot 开放平台（国内按量）",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://api.moonshot.cn/v1",
    authStyle: "bearer",
    keyEnv: "MOONSHOT_API_KEY",
    domain: "api.moonshot.cn",
    suggestedModel: "moonshot-v1-8k",
    contextWindow: 128000,
    note: "按量计费的开放平台；Kimi For Coding 编程订阅请选下方专属预设。",
    featured: true,
  },
  {
    id: "moonshot-anthropic",
    label: "Kimi / Moonshot 开放平台（Anthropic 协议）",
    category: "domestic",
    protocol: "anthropic",
    baseUrl: "https://api.moonshot.cn/anthropic",
    authStyle: "x-api-key",
    keyEnv: "MOONSHOT_API_KEY",
    suggestedModel: "kimi-k3",
    contextWindow: 262144,
    note: "开放平台的 Anthropic Messages 兼容端点，与 OpenAI 端点共用 MOONSHOT_API_KEY。",
    docsUrl: "https://platform.kimi.com/docs/guide/claude-code-kimi",
  },
  {
    id: "kimi-coding",
    label: "Kimi For Coding（编程订阅）",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://api.kimi.com/coding/v1",
    authStyle: "bearer",
    keyEnv: "KIMI_API_KEY",
    domain: "api.kimi.com",
    suggestedModel: "kimi-for-coding",
    contextWindow: 262144,
    note: "编程订阅专属网关，密钥请在 kimi.com/code 控制台获取（与开放平台 MOONSHOT_API_KEY 不通用）。",
    docsUrl: "https://www.kimi.com/code/",
  },
  {
    id: "kimi-coding-anthropic",
    label: "Kimi For Coding（Anthropic 协议）",
    category: "domestic",
    protocol: "anthropic",
    baseUrl: "https://api.kimi.com/coding",
    authStyle: "x-api-key",
    keyEnv: "KIMI_API_KEY",
    suggestedModel: "kimi-for-coding",
    contextWindow: 262144,
    // 不写 domain：与 kimi-coding 同域，受「每域名至多一条预设」约束（同 opencode-go）
    note: "编程订阅的 Anthropic Messages 兼容端点（自动追加 /v1/messages），走 x-api-key 鉴权。",
    docsUrl: "https://www.kimi.com/code/",
  },
  {
    id: "moonshot-global",
    label: "Moonshot AI（国际站按量）",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://api.moonshot.ai/v1",
    authStyle: "bearer",
    keyEnv: "MOONSHOT_API_KEY",
    domain: "api.moonshot.ai",
    suggestedModel: "moonshot-v1-8k",
    contextWindow: 128000,
  },
  // ── MiniMax ──
  {
    id: "minimax-openai",
    label: "MiniMax 国内站（OpenAI 协议）",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://api.minimaxi.com/v1",
    authStyle: "bearer",
    keyEnv: "MINIMAX_API_KEY",
    suggestedModel: "MiniMax-M2",
    contextWindow: 200000,
  },
  {
    id: "minimax",
    label: "MiniMax 国内站（Anthropic 协议）",
    category: "domestic",
    protocol: "anthropic",
    baseUrl: "https://api.minimaxi.com/anthropic",
    authStyle: "x-api-key",
    keyEnv: "MINIMAX_API_KEY",
    domain: "api.minimaxi.com",
    suggestedModel: "MiniMax-M2",
    contextWindow: 200000,
    note: "国内站 Anthropic 兼容端点；国际站（api.minimax.io）账号密钥与国内不通用。",
  },
  {
    id: "minimax-global-openai",
    label: "MiniMax 国际站（OpenAI 协议）",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://api.minimax.io/v1",
    authStyle: "bearer",
    keyEnv: "MINIMAX_API_KEY",
    suggestedModel: "MiniMax-M2",
    contextWindow: 200000,
  },
  {
    id: "minimax-global",
    label: "MiniMax 国际站（Anthropic 协议）",
    category: "domestic",
    protocol: "anthropic",
    baseUrl: "https://api.minimax.io/anthropic",
    authStyle: "x-api-key",
    keyEnv: "MINIMAX_API_KEY",
    domain: "api.minimax.io",
    suggestedModel: "MiniMax-M2",
    contextWindow: 200000,
    note: "国际站端点，账号与 API Key 同国内站（minimaxi.com）不通用。",
  },
  // ── 豆包 / 火山方舟 ──
  {
    id: "doubao",
    label: "豆包 / 火山方舟（按量）",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    authStyle: "bearer",
    keyEnv: "ARK_API_KEY",
    domain: "ark.cn-beijing.volces.com",
    suggestedModel: "doubao-pro-32k",
    contextWindow: 32000,
    note: "按量计费；模型名需填「推理接入点 ID」（ep-xxxx）或已开通的模型名。Coding Plan 请选下方专属预设。",
  },
  {
    id: "doubao-coding",
    label: "豆包 / 火山方舟 Coding Plan（编程订阅）",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://ark.cn-beijing.volces.com/api/coding/v3",
    authStyle: "bearer",
    keyEnv: "ARK_API_KEY",
    suggestedModel: "ark-code-latest",
    contextWindow: 256000,
    note: "编程订阅专属网关，支持 ark-code-latest（控制台切换模型）或具体模型名，无需填 ep-xxx。",
    docsUrl: "https://www.volcengine.com/docs/82379/1928261",
  },
  {
    id: "doubao-coding-anthropic",
    label: "豆包 / 火山方舟 Coding Plan（Anthropic 协议）",
    category: "domestic",
    protocol: "anthropic",
    baseUrl: "https://ark.cn-beijing.volces.com/api/coding",
    authStyle: "x-api-key",
    keyEnv: "ARK_API_KEY",
    suggestedModel: "ark-code-latest",
    contextWindow: 256000,
    note: "编程订阅的 Anthropic Messages 兼容端点，支持 ark-code-latest 或具体模型名。",
    docsUrl: "https://www.volcengine.com/docs/82379/1928261",
  },
  // ── 硅基流动 ──
  {
    id: "siliconflow",
    label: "硅基流动 SiliconFlow",
    category: "domestic",
    protocol: "openai",
    baseUrl: "https://api.siliconflow.cn/v1",
    authStyle: "bearer",
    keyEnv: "SILICONFLOW_API_KEY",
    domain: "api.siliconflow.cn",
    suggestedModel: "deepseek-ai/DeepSeek-V3",
    contextWindow: 128000,
    featured: true,
  },

  /* ==================== 国际厂商（global） ==================== */
  {
    id: "openai",
    label: "OpenAI",
    category: "global",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    authStyle: "bearer",
    keyEnv: "OPENAI_API_KEY",
    domain: "api.openai.com",
    suggestedModel: "gpt-4o",
    contextWindow: 128000,
    featured: true,
  },
  {
    id: "anthropic",
    label: "Anthropic（Claude）",
    category: "global",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    authStyle: "x-api-key",
    keyEnv: "ANTHROPIC_API_KEY",
    domain: "api.anthropic.com",
    suggestedModel: "claude-sonnet-4-20250514",
    contextWindow: 200000,
    featured: true,
  },
  {
    id: "gemini",
    label: "Google Gemini",
    category: "global",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    authStyle: "bearer",
    keyEnv: "GEMINI_API_KEY",
    domain: "generativelanguage.googleapis.com",
    suggestedModel: "gemini-2.0-flash",
    contextWindow: 1000000,
    note: "走 Gemini 的 OpenAI 兼容层（/v1beta/openai）。",
  },
  {
    id: "azure-openai",
    label: "Azure OpenAI",
    category: "global",
    protocol: "azure",
    baseUrl: "https://YOUR-RESOURCE.openai.azure.com/openai/v1",
    authStyle: "api-key",
    keyEnv: "AZURE_OPENAI_API_KEY",
    domain: "openai.azure.com",
    suggestedModel: "gpt-4o",
    contextWindow: 128000,
    note: "端点填你的资源域名；鉴权用 api-key 头（域名规则自动切换）。部署名需与模型一致。",
  },
  {
    id: "xai",
    label: "xAI Grok",
    category: "global",
    protocol: "openai",
    baseUrl: "https://api.x.ai/v1",
    authStyle: "bearer",
    keyEnv: "XAI_API_KEY",
    domain: "api.x.ai",
    suggestedModel: "grok-2-latest",
    contextWindow: 131072,
  },
  {
    id: "mistral",
    label: "Mistral",
    category: "global",
    protocol: "openai",
    baseUrl: "https://api.mistral.ai/v1",
    authStyle: "bearer",
    keyEnv: "MISTRAL_API_KEY",
    domain: "api.mistral.ai",
    suggestedModel: "mistral-large-latest",
    contextWindow: 128000,
  },
  {
    id: "groq",
    label: "Groq",
    category: "global",
    protocol: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    authStyle: "bearer",
    keyEnv: "GROQ_API_KEY",
    domain: "api.groq.com",
    suggestedModel: "llama-3.3-70b-versatile",
    contextWindow: 128000,
  },
  {
    id: "together",
    label: "Together AI",
    category: "global",
    protocol: "openai",
    baseUrl: "https://api.together.ai/v1",
    authStyle: "bearer",
    keyEnv: "TOGETHER_API_KEY",
    domain: "api.together.ai",
    contextWindow: 128000,
  },
  {
    id: "fireworks",
    label: "Fireworks AI",
    category: "global",
    protocol: "openai",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    authStyle: "bearer",
    keyEnv: "FIREWORKS_API_KEY",
    domain: "api.fireworks.ai",
    contextWindow: 128000,
  },
  {
    id: "cerebras",
    label: "Cerebras",
    category: "global",
    protocol: "openai",
    baseUrl: "https://api.cerebras.ai/v1",
    authStyle: "bearer",
    keyEnv: "CEREBRAS_API_KEY",
    domain: "api.cerebras.ai",
    contextWindow: 128000,
  },

  /* ==================== 聚合与编程订阅网关（gateway） ==================== */
  {
    id: "openrouter",
    label: "OpenRouter（聚合网关）",
    category: "gateway",
    protocol: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    authStyle: "bearer",
    keyEnv: "OPENROUTER_API_KEY",
    domain: "openrouter.ai",
    suggestedModel: "anthropic/claude-sonnet-4",
    contextWindow: 200000,
    docsUrl: "https://openrouter.ai/docs",
  },
  {
    id: "opencode",
    label: "OpenCode Zen（按量）",
    category: "gateway",
    protocol: "openai",
    baseUrl: "https://opencode.ai/inference/openai/v1",
    authStyle: "bearer",
    keyEnv: "OPENCODE_API_KEY",
    domain: "opencode.ai",
    suggestedModel: "claude-sonnet-4",
    contextWindow: 200000,
    note: "该网关按会话做路由：会自动附带 x-opencode-session 请求头（按域名规则注入）。",
  },
  {
    // Go 订阅（$10/月起，oc_sk_ key）有专属网关 /inference/go/*——走 Zen 的按量计费
    // 网关会报 402/「模型不在订阅内」。不写 domain：域名唯一性约束（每域名至多一条
    // 预设，tests/providers.test.ts），x-opencode-session 规则按 opencode.ai 命中，
    // 与 domain 字段无关（规则表独立于预设表）。
    id: "opencode-go",
    label: "OpenCode Go（订阅）",
    category: "gateway",
    protocol: "openai",
    baseUrl: "https://opencode.ai/inference/go/openai/v1",
    authStyle: "bearer",
    keyEnv: "OPENCODE_API_KEY",
    suggestedModel: "deepseek-v4.1-flash",
    contextWindow: 1000000,
    note: "Go 订阅专属网关（订阅内模型清单见 opencode.ai/console/go）；按量计费请用 OpenCode Zen 预设。",
  },

  /* ==================== 本地部署（local） ==================== */
  {
    id: "ollama",
    label: "Ollama（本地）",
    category: "local",
    protocol: "openai",
    baseUrl: "http://localhost:11434/v1",
    authStyle: "none",
    domain: "localhost",
    suggestedModel: "qwen2.5-coder:7b",
    contextWindow: 32000,
  },
  {
    id: "lmstudio",
    label: "LM Studio（本地）",
    category: "local",
    protocol: "openai",
    baseUrl: "http://localhost:1234/v1",
    authStyle: "none",
    domain: "localhost",
    suggestedModel: "local-model",
    contextWindow: 32000,
  },

  /* ==================== 自定义（custom） ==================== */
  {
    id: "custom",
    label: "自定义（OpenAI 兼容）",
    category: "custom",
    protocol: "openai",
    baseUrl: "http://localhost:8000/v1",
    authStyle: "bearer",
    suggestedModel: "custom-model",
    contextWindow: 32000,
    note: "任何 OpenAI 兼容端点：自建 vLLM / Ollama / 中转网关都填这里。",
  },
];

/** id → 预设（未知 id 返回 undefined，调用方决定兜底） */
export const PROVIDER_PRESET_BY_ID: Readonly<Partial<Record<ProviderId, ProviderPreset>>> =
  Object.fromEntries(PROVIDER_PRESETS.map((p) => [p.id, p]));

/** 取预设；未知 id 回落 `custom`（绝不抛错：旧库可能存着已删除的供应商 id） */
export function providerPreset(id: string): ProviderPreset {
  // 入参可能是库里的历史 id 或 HTTP 来的任意字符串 → 索引前收窄到已知 id
  const known = (PROVIDER_PRESETS_IDS as readonly string[]).includes(id);
  const preset = known ? PROVIDER_PRESET_BY_ID[id as ProviderId] : undefined;
  return preset ?? (PROVIDER_PRESET_BY_ID.custom as ProviderPreset);
}

/** 全部供应商 id（运行时枚举，用于入参校验）；直接复用元组，避免第二份清单 */
export const PROVIDER_PRESETS_IDS: readonly ProviderId[] = PROVIDER_PRESET_IDS;
