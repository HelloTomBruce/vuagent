import { SettingsRepository, type ModelProfileEntity } from "@vuagent/server";
import type { MissionEnvelope } from "./envelope.js";

/**
 * LLM 三级来源（envoy-design.md §7）：按引用优先，密钥全程 env → 主库 secret 路径，
 * 永不进 envelope/argv/report。
 *
 * 实现完全站在 server resolveEffectiveSettings 口径上（profileId → default → env
 * 兜底同一条链，含空库自动播种语义），本模块只补两件事：
 * - ① BYO：档案字段来自信封（无密钥字段，schema 已锁），密钥走
 *   VUAGENT_ENVOY_PROVIDER_KEY env 注入，缺失回落主库兜底档案的 key；
 * - source 诚实标注：resolveEffectiveSettings 返回 fallback-default 实体 = env 兜底
 *   生效（主库档案与播种档案都算 "profile"——"库里没档案"不是 env 信号，播种是）。
 */

export const ENVOY_PROVIDER_KEY_ENV = "VUAGENT_ENVOY_PROVIDER_KEY";

export type LlmSource = "byo" | "profile" | "env";

export interface ResolvedLlm {
  source: LlmSource;
  profile: ModelProfileEntity;
}

export async function resolveEffectiveLlm(
  llm: MissionEnvelope["llm"],
  settings: SettingsRepository
): Promise<ResolvedLlm> {
  // ① BYO：档案字段来自信封，密钥只从 env / 主库兜底档案来
  if (llm?.byo) {
    const base = await settings.resolveEffectiveSettings();
    const envKey = process.env[ENVOY_PROVIDER_KEY_ENV] || base.apiKey;
    const profile: ModelProfileEntity = {
      ...base,
      name: `envoy-byo:${llm.byo.model}`,
      model: llm.byo.model,
      baseUrl: llm.byo.baseUrl,
      ...(envKey ? { apiKey: envKey } : {}),
      parameters: { ...base.parameters },
      updatedAt: Date.now(),
    };
    return { source: "byo", profile };
  }

  // ②③ profileId 引用 / 无声明：server 同链解析（含播种与 env 兜底）
  const profile = await settings.resolveEffectiveSettings(llm?.profileId);
  return { source: profile.id === "fallback-default" ? "env" : "profile", profile };
}
