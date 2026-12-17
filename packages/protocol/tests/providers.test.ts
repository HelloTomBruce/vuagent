/**
 * 内置供应商预设表的一致性（0.7.2）：这是全仓唯一事实源，
 * 服务端默认端点/协议路由与前端下拉都从它派生——它自相矛盾就会全线错。
 */
import { describe, it, expect } from "vitest";
import {
  PROVIDER_PRESETS,
  PROVIDER_PRESETS_IDS,
  PROVIDER_PRESET_BY_ID,
  PROVIDER_CATEGORY_ORDER,
  providerPreset,
  type ProviderId,
} from "../src/providers.js";
import { PROVIDER_KINDS, isProviderKind } from "../src/models.js";

describe("PROVIDER_PRESETS", () => {
  it("id 唯一，且 PROVIDER_KINDS 与之完全一致", () => {
    const ids = PROVIDER_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...PROVIDER_KINDS].sort()).toEqual([...ids].sort());
    expect(PROVIDER_PRESETS_IDS).toHaveLength(ids.length);
  });

  it("每条预设字段合法：label 非空、baseUrl 可解析、协议与鉴权形态在枚举内", () => {
    const protocols = new Set(["openai", "anthropic", "azure", "gemini", "native"]);
    const authStyles = new Set(["bearer", "x-api-key", "api-key", "none"]);
    for (const p of PROVIDER_PRESETS) {
      expect(p.label.length).toBeGreaterThan(0);
      expect(() => new URL(p.baseUrl)).not.toThrow();
      expect(protocols.has(p.protocol)).toBe(true);
      expect(authStyles.has(p.authStyle)).toBe(true);
      if (p.contextWindow !== undefined) expect(p.contextWindow).toBeGreaterThan(0);
    }
  });

  it("协议与鉴权形态自洽：anthropic→x-api-key，azure→api-key，本地→none", () => {
    for (const p of PROVIDER_PRESETS) {
      if (p.protocol === "anthropic") expect(p.authStyle).toBe("x-api-key");
      if (p.protocol === "azure") expect(p.authStyle).toBe("api-key");
      if (p.domain === "localhost") expect(p.authStyle).toBe("none");
    }
  });

  it("每个域名至多归属一条预设（域名规则据此匹配，重复会导致判定歧义）", () => {
    const seen = new Map<string, string>();
    for (const p of PROVIDER_PRESETS) {
      if (!p.domain) continue;
      if (p.domain === "localhost") continue; // 本地多个端口共用
      const prev = seen.get(p.domain);
      expect(prev ?? p.id).toBe(p.id);
      seen.set(p.domain, p.id);
    }
  });

  it("国内常用供应商都在 featured 里（默认下拉第一屏可用）", () => {
    const featured = new Set<string>(PROVIDER_PRESETS.filter((p) => p.featured).map((p) => p.id));
    for (const id of ["deepseek", "qwen", "zhipu", "moonshot", "openai", "anthropic", "siliconflow"]) {
      expect(featured.has(id)).toBe(true);
    }
  });

  it("providerPreset 对未知 id 回落 custom（旧库里的历史 id 不能炸）", () => {
    expect(providerPreset("not-a-provider").id).toBe("custom");
    expect(isProviderKind("not-a-provider")).toBe(false);
    expect(PROVIDER_PRESET_BY_ID.deepseek?.baseUrl).toContain("api.deepseek.com");
  });

  it("id 元组的每个成员都有对应预设（R1：元组与表互为约束）", () => {
    for (const id of PROVIDER_PRESETS_IDS) {
      const preset = PROVIDER_PRESET_BY_ID[id];
      expect(preset, `缺少预设：${id}`).toBeDefined();
    }
  });

  it("至少覆盖 20 家（内置清单不能只有 5-6 家）", () => {
    expect(PROVIDER_PRESETS.length).toBeGreaterThanOrEqual(20);
  });

  it("category 合法且预设表按 PROVIDER_CATEGORY_ORDER 聚簇排序（同族变体相邻）", () => {
    const valid = new Set<string>(PROVIDER_CATEGORY_ORDER);
    const ranks = PROVIDER_PRESETS.map((p) => {
      expect(valid.has(p.category), `非法 category: ${p.id}`).toBe(true);
      return PROVIDER_CATEGORY_ORDER.indexOf(p.category);
    });
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    // 同厂商家族（如 Kimi / Moonshot）在数组中连续聚簇，不被其他厂商打断
    const familyOf = (id: string) =>
      id.startsWith("moonshot") || id.startsWith("kimi-coding") ? "kimi" : id.split("-")[0];
    const families = PROVIDER_PRESETS.map((p) => familyOf(p.id));
    // 每个厂商家族只出现一段连续区间，不被其他厂商打断
    const seen = new Set<string>();
    let prev = "";
    for (const f of families) {
      if (f !== prev) {
        expect(seen.has(f), `厂商家族 ${f} 被拆成了多段`).toBe(false);
        seen.add(f);
        prev = f;
      }
    }
  });

  it("OpenCode Go 订阅网关与 Zen 按量网关分开（同一 key 走错网关会 402/模型不在订阅）", () => {
    const go = PROVIDER_PRESET_BY_ID["opencode-go"];
    const zen = PROVIDER_PRESET_BY_ID.opencode;
    expect(go?.baseUrl).toBe("https://opencode.ai/inference/go/openai/v1");
    expect(zen?.baseUrl).toBe("https://opencode.ai/inference/openai/v1");
    // Go 与 Zen 同域：x-opencode-session 规则靠规则表的 domains 命中，
    // 预设 domain 字段受「每域名至多一条」约束，Go 条目不带 domain
    expect(go?.domain).toBeUndefined();
    expect(zen?.domain).toBe("opencode.ai");
  });

  it("Kimi 开放平台与 Kimi For Coding 编程订阅分开（端点与密钥体系互不通用）", () => {
    const platform = PROVIDER_PRESET_BY_ID.moonshot;
    const coding = PROVIDER_PRESET_BY_ID["kimi-coding"];
    const codingAnthropic = PROVIDER_PRESET_BY_ID["kimi-coding-anthropic"];
    expect(platform?.baseUrl).toBe("https://api.moonshot.cn/v1");
    expect(platform?.keyEnv).toBe("MOONSHOT_API_KEY");
    expect(coding?.baseUrl).toBe("https://api.kimi.com/coding/v1");
    expect(coding?.protocol).toBe("openai");
    expect(coding?.keyEnv).toBe("KIMI_API_KEY");
    expect(coding?.suggestedModel).toBe("kimi-for-coding");
    expect(codingAnthropic?.baseUrl).toBe("https://api.kimi.com/coding");
    expect(codingAnthropic?.protocol).toBe("anthropic");
    expect(codingAnthropic?.keyEnv).toBe("KIMI_API_KEY");
    // 与 kimi-coding 同域：domain 受「每域名至多一条」约束不重复声明
    expect(codingAnthropic?.domain).toBeUndefined();
  });

  it.each([
    ["deepseek-anthropic", "anthropic", "https://api.deepseek.com/anthropic", "DEEPSEEK_API_KEY"],
    ["qwen-coding", "openai", "https://coding.dashscope.aliyuncs.com/v1", "DASHSCOPE_API_KEY"],
    ["qwen-coding-anthropic", "anthropic", "https://coding.dashscope.aliyuncs.com/apps/anthropic", "DASHSCOPE_API_KEY"],
    ["qwen-token-plan", "openai", "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1", "DASHSCOPE_API_KEY"],
    ["qwen-token-plan-intl", "openai", "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1", "DASHSCOPE_API_KEY"],
    ["zhipu-coding", "openai", "https://open.bigmodel.cn/api/coding/paas/v4", "ZHIPU_API_KEY"],
    ["zhipu-coding-anthropic", "anthropic", "https://open.bigmodel.cn/api/anthropic", "ZHIPU_API_KEY"],
    ["zai", "openai", "https://api.z.ai/api/paas/v4", "ZAI_API_KEY"],
    ["zai-coding", "openai", "https://api.z.ai/api/coding/paas/v4", "ZAI_API_KEY"],
    ["zai-coding-anthropic", "anthropic", "https://api.z.ai/api/anthropic", "ZAI_API_KEY"],
    ["moonshot-anthropic", "anthropic", "https://api.moonshot.cn/anthropic", "MOONSHOT_API_KEY"],
    ["minimax-openai", "openai", "https://api.minimaxi.com/v1", "MINIMAX_API_KEY"],
    ["minimax-global", "anthropic", "https://api.minimax.io/anthropic", "MINIMAX_API_KEY"],
    ["minimax-global-openai", "openai", "https://api.minimax.io/v1", "MINIMAX_API_KEY"],
    ["doubao-coding", "openai", "https://ark.cn-beijing.volces.com/api/coding/v3", "ARK_API_KEY"],
    ["doubao-coding-anthropic", "anthropic", "https://ark.cn-beijing.volces.com/api/coding", "ARK_API_KEY"],
  ] as const)("%s 预设指向已核实的官方端点（%s）", (id, protocol, baseUrl, keyEnv) => {
    const preset = PROVIDER_PRESET_BY_ID[id];
    expect(preset?.protocol).toBe(protocol);
    expect(preset?.baseUrl).toBe(baseUrl);
    expect(preset?.keyEnv).toBe(keyEnv);
  });

  it("编程订阅与按量网关的默认端点不混用（防 Key 走错网关产生额外扣费/401）", () => {
    const pairs: Array<[ProviderId, ProviderId, string]> = [
      ["qwen", "qwen-coding", "dashscope.aliyuncs.com/compatible-mode"],
      ["zhipu", "zhipu-coding", "/api/paas/v4"],
      ["doubao", "doubao-coding", "/api/v3"],
      ["minimax", "minimax-openai", "/anthropic"],
    ];
    for (const [paygo, coding, paygoFragment] of pairs) {
      expect(PROVIDER_PRESET_BY_ID[paygo]?.baseUrl).toContain(paygoFragment);
      expect(PROVIDER_PRESET_BY_ID[coding]?.baseUrl).not.toBe(PROVIDER_PRESET_BY_ID[paygo]?.baseUrl);
    }
  });
});
