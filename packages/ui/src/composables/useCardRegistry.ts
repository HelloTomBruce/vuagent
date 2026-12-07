import { shallowRef, type Component } from "vue";
import {
  getAgentComponent,
  registerAgentComponent,
  unregisterAgentComponent,
  setupDefaultAgentRegistry,
} from "../runtime/registry";
import type { RegisteredComponentEntry } from "../runtime/types";

/**
 * 前端场景组件注册表 (CardComponentRegistry)
 * 允许业务方 / 开发者注册特定场景下的富组件（例如股票 K 线卡片、CRM 工单卡片等），
 * 供 CardRenderer 动态挂载并渲染大模型下发的组件数据。
 *
 * **单轨收口（Phase 2.1）**：`registerCardComponent` 内部桥接到 AgentUIRegistry
 * （`registerAgentComponent`），不再维护第二套组件表——
 * - 自定义组件与内置组件走同一查找路径，允许同名覆盖内置条目；
 * - 未提供 `propAdapter` 时自动包装 `sanitizePassthroughProps`，消除宿主
 *   `v-bind="uiProps"` 裸透传模型入参的风险（null/非对象/原型污染键）；
 * - 声明 `interaction` 的自定义组件因此也能接入 L1/L2/L3 交互链路。
 *
 * `customCardComponents`（响应式名字镜像）保留原签名导出：`ToolsPanel` 的
 * 「✨ 前端已就绪」判定与既有单测依赖它，语义收窄为「业务方注册过的名字」。
 */

/** 需要透传 props 时拦截的原型污染键 */
const UNSAFE_KEY = /^(?:__proto__|constructor|prototype)$/;

/**
 * 透传入参清洗：模型 args 是不可信输入。
 * 非对象（null/数组/原始值）一律降级为空对象，危险键剔除（防原型链污染）。
 */
export function sanitizePassthroughProps(raw: unknown): Record<string, unknown> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (UNSAFE_KEY.test(key)) continue;
    out[key] = value;
  }
  return out;
}

/** 自定义注册的可选项（与 RegisteredComponentEntry 同形，component 除外） */
export type CardComponentOptions = Omit<RegisteredComponentEntry, "component">;

/** 业务方注册的名字镜像（响应式；ToolsPanel 消费） */
const customCardComponents = shallowRef<Map<string, Component>>(new Map());

/**
 * 注册自定义卡片组件
 * @param name 组件唯一标识（需与后端 UIComponentDefinition.name 一致）
 * @param component Vue 3 组件对象
 * @param options 可选的交互声明 / 入参适配器 / 骨架屏 / 渐进开关；
 *                缺省 propAdapter 时使用透传清洗适配器
 */
export function registerCardComponent(
  name: string,
  component: Component,
  options: CardComponentOptions = {}
): void {
  // 注册时序防线：先确保内置默认组件已就位，否则「业务先注册、事后首次
  // setupDefaultAgentRegistry()」会用内置条目反向覆盖业务注册。
  setupDefaultAgentRegistry();

  const entry: RegisteredComponentEntry = {
    component,
    ...options,
    // 拍板 #3（无条件注入，设计 §2.4）：ask / onSubmitAction 标准回调在两条路径上
    // 都后置合入且权威——组件未声明对应 prop 时 Vue 静默丢弃，无副作用；声明即获得
    // 「驱动对话 / HITL 回传」能力，无需宿主接线。
    // ⚠️ 注意：后置合入会**覆盖** adapter 返回的同名键——第三方 adapter 若自行注入
    // onSubmitAction / ask（如包一层日志），会被这里静默替换。这是有意契约（模型 args
    // 不得劫持回调通道）；需要包装提交行为的卡片在**组件层**包装（收 prop 后再调自身
    // 逻辑），不在 adapter 层替换。
    propAdapter: options.propAdapter
      ? (rawArgs, ctx) => ({
          ...options.propAdapter!(rawArgs, ctx),
          ask: ctx.ask,
          onSubmitAction: ctx.onSubmitAction,
        })
      : (rawArgs, ctx) => ({
          ...sanitizePassthroughProps(rawArgs),
          ask: ctx.ask,
          onSubmitAction: ctx.onSubmitAction,
        }),
  };
  registerAgentComponent(name, entry);

  const next = new Map(customCardComponents.value);
  next.set(name, component);
  customCardComponents.value = next;
}

/**
 * 注销自定义卡片组件（同时从统一注册表移除）
 */
export function unregisterCardComponent(name: string): boolean {
  if (!customCardComponents.value.has(name)) return false;
  unregisterAgentComponent(name);
  const next = new Map(customCardComponents.value);
  next.delete(name);
  customCardComponents.value = next;
  return true;
}

/**
 * 获取已注册的自定义卡片组件
 */
export function getCardComponent(name: string): Component | undefined {
  return customCardComponents.value.get(name);
}

/**
 * 清空所有已注册的自定义组件（主要用于测试沙箱重置）
 */
export function clearCardComponents(): void {
  for (const name of customCardComponents.value.keys()) unregisterAgentComponent(name);
  customCardComponents.value = new Map();
}

/**
 * Composable 入口
 */
export function useCardRegistry() {
  return {
    components: customCardComponents,
    register: registerCardComponent,
    unregister: unregisterCardComponent,
    get: getCardComponent,
    clear: clearCardComponents,
    /** 统一注册表查找（含内置条目；同名自定义注册优先） */
    getAgent: getAgentComponent,
  };
}
