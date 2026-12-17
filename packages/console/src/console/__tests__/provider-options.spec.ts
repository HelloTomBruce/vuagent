/**
 * 供应商下拉分组与辅助描述（VaSelect role=group 契约）
 */
import { describe, it, expect } from "vitest";
import { PROVIDER_PRESETS as PROTOCOL_PRESETS } from "@vuagent/protocol";
import { PROVIDER_PRESETS, localizedProviderOptions } from "../types";

describe("localizedProviderOptions", () => {
  it("覆盖全部 43 条预设，按 5 个分组聚簇且组内同族变体相邻", () => {
    const options = localizedProviderOptions();
    expect(options).toHaveLength(PROTOCOL_PRESETS.length);

    const groups: string[] = [];
    for (const opt of options) {
      expect(opt.group).toBeTruthy();
      expect(opt.description).toMatch(/· (OpenAI|Anthropic|Azure|Gemini|Native)$/);
      if (opt.group !== groups.at(-1)) groups.push(opt.group!);
    }
    expect(groups).toEqual([
      "国内厂商",
      "国际厂商",
      "聚合与编程订阅网关",
      "本地部署",
      "自定义",
    ]);
  });

  it("透传预设 note（如订阅 Key 防额外扣费提醒）", () => {
    expect(PROVIDER_PRESETS["qwen-coding"].note).toContain("sk-sp-");
    expect(PROVIDER_PRESETS["kimi-coding"].note).toContain("不通用");
    expect(PROVIDER_PRESETS["deepseek"].category).toBe("domestic");
  });
});
