/**
 * 供应商 → 默认端点 / 协议 / 鉴权形态的解析。
 *
 * 事实源是 `@vuagent/protocol` 的 `PROVIDER_PRESETS`（全仓一张表）。此文件只做
 * 「id → 预设」的解析与端点相关判断，不再自己维护映射表：此前 agent-loop、供应商
 * discover 路由、console 下拉各写一份，漂移的后果是「选了 A 却打到 B 端点」或
 * 「anthropic 的 x-api-key 打在 OpenAI 端点上」。
 */
import {
  providerPreset,
  type ProviderPreset,
  type ProviderProtocol,
} from "@vuagent/protocol";

/** 取默认端点；未知 id 回落 custom 档，绝不抛错 */
export function defaultBaseUrlFor(kind: string): string {
  return providerPreset(kind).baseUrl;
}

/** 取协议族（决定走哪个 driver） */
export function protocolFor(kind: string): ProviderProtocol {
  return providerPreset(kind).protocol;
}

/** 取完整预设（调用方需要 note / keyEnv / suggestedModel 时用） */
export function presetFor(kind: string): ProviderPreset {
  return providerPreset(kind);
}

/**
 * 是否 Anthropic 原生端点（决定鉴权头用 x-api-key 还是 Bearer）。
 * 判定依据是供应商的协议族（与 AnthropicDriver 恒发 x-api-key 一致），而非域名——
 * 同一主机可能同时提供 OpenAI 与 Anthropic 协议（如 api.kimi.com），或用户改到自定义代理域名。
 */
export function isAnthropicNativeEndpoint(_baseUrl: string, protocol: ProviderProtocol): boolean {
  return protocol === "anthropic";
}
