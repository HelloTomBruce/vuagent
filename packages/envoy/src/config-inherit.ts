import type { ConfigResolver } from "@vuagent/server";
import type { MissionBudget } from "./envelope.js";

/**
 * 配置继承（envoy-design.md §8）：配置中心是唯一事实源，envoy 复用
 * ConfigResolver 同链解析（env 锁 > 存储 > 默认），三类合成规则：
 * - 🔒 安全地板（security/tools.bashEnvPolicy）：原样继承，mission 不可放宽
 *   （本模块只透传——收紧发生在 policy/tools.deny 合并处，TASK-155）；
 * - ➖ 预算类：min-merge（本模块核心，resolveEffectiveBudget）；
 * - ✅ 行为类：原样继承（调用方按命名空间取用）。
 */

export interface EffectiveBudget {
  maxSteps: number;
  maxRunTokens: number;
  timeoutMs: number;
  maxCostUsd: number;
  /** 预算询问等待上限（毫秒）；0 = 无超时（要求派发方在环）。envelope 直传，无配置对应项 */
  escalationTimeoutMs: number;
}

/** 配置中心语义：0 = 无上限（该项以 envelope 值生效）；负数/非数视为未配置 */
function configuredLimit(ns: Record<string, unknown> | null | undefined, key: string): number | undefined {
  const v = ns?.[key];
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
}

function mergeMin(envelopeValue: number, configured: number | undefined): number {
  return configured !== undefined ? Math.min(envelopeValue, configured) : envelopeValue;
}

/**
 * 预算解析（2026-12-24 语义定案）：
 * - maxSteps / timeoutMs：min-merge（envelope 与设置中心取更严者）；
 * - **maxRunTokens：envelope 未传 = 不设模型侧上限，直接走设置链**
 *   （execution.maxRunTokens > 0 生效；0/未配置 = 不限——控制权归部署方）；
 *   envelope 传入则与设置值 min-merge（只能收紧）；
 * - maxCostUsd：无配置对应项，envelope 硬闸唯一。
 */
export function resolveEffectiveBudget(
  envelopeBudget: MissionBudget,
  execution: Record<string, unknown> | null | undefined
): EffectiveBudget {
  const envelopeTokens = envelopeBudget.maxRunTokens;
  const maxRunTokens =
    envelopeTokens !== undefined
      ? mergeMin(envelopeTokens, configuredLimit(execution, "maxRunTokens"))
      : (configuredLimit(execution, "maxRunTokens") ?? 0);
  return {
    maxSteps: mergeMin(envelopeBudget.maxSteps, configuredLimit(execution, "maxSteps")),
    maxRunTokens,
    timeoutMs: mergeMin(envelopeBudget.timeoutMs, configuredLimit(execution, "turnTimeoutMs")),
    maxCostUsd: envelopeBudget.maxCostUsd,
    escalationTimeoutMs: envelopeBudget.escalationTimeoutMs ?? 0,
  };
}

/** envoy 消费的命名空间集合（§8 六命名空间中与 mission 执行相关的全部） */
export const INHERITED_NAMESPACES = [
  "execution",
  "security",
  "tools",
  "prompt",
  "finops",
] as const;

export type InheritedNamespaces = Record<(typeof INHERITED_NAMESPACES)[number], Record<string, unknown>>;

/**
 * 同链解析全部继承命名空间（每轮实时读的口径由调用方保持——长任务响应中途改配置）。
 * resolve 永不抛异常（未知命名空间 null → 空对象），容错口径与 server 读路径一致。
 */
export async function resolveInheritedNamespaces(
  config: ConfigResolver
): Promise<InheritedNamespaces> {
  const entries = await Promise.all(
    INHERITED_NAMESPACES.map(async (ns) => [ns, (await config.resolve(ns)) ?? {}] as const)
  );
  return Object.fromEntries(entries) as InheritedNamespaces;
}

/** 结构等价于 server ConfigResolver 的最小面（agent-loop services 消费口径） */
export interface ConfigResolverLike {
  resolve(namespace: string): Promise<Record<string, unknown> | null>;
  isDefault(namespace: string): Promise<boolean>;
}

/**
 * tighten-only 配置 overlay（§8：mission 只能收紧不能放宽的读路径实现）。
 * 包装 agent-loop 的 configResolver：execution 命名空间的指定键被 envoy 强制覆盖
 * （P0：finishTaskMode=enforced，交付断言把关防空跑收尾），其余键与其余命名空间
 * 全部透传。叠加 routing driver 的配置写禁令 = 双层防御（读路径强制收紧 + 存储层禁写）。
 */
export function makeTightenOnlyConfigResolver(
  inner: ConfigResolverLike,
  executionOverrides: Record<string, unknown>
): ConfigResolverLike {
  return {
    async resolve(namespace: string) {
      const values = await inner.resolve(namespace);
      if (namespace === "execution" && values) {
        return { ...values, ...executionOverrides };
      }
      return values;
    },
    isDefault(namespace: string) {
      return inner.isDefault(namespace);
    },
  };
}
