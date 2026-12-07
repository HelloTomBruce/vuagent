import type { InjectionKey } from "vue";

/**
 * Agent 活动下行（Host 双向联动的数据源）——画廊在「注册即渲染 B+」后
 * 仅存的宿主层胶水：业务页据此让「页面被 agent 驱动」可见
 * （如审批扩容完成后服务表副本/状态渐变切换）。App.vue provide，Host inject。
 *
 * 事件源：VaAgentChat 的 @event 透传（runtime onEvent 先于内部归约触发）。
 */
export interface AgentActivity {
  /** 正在执行的工具名（tool_call_executing → null @ result） */
  runningTool: string | null;
  /** 最近一次工具结果（args 取自 executing 事件，result 事件不携带） */
  lastToolResult: {
    name: string;
    args: Record<string, unknown>;
    status: "done" | "error";
  } | null;
  /** usage 累计（步级事件聚合） */
  usage: { tokens: number; steps: number };
}

/**
 * provide/inject 键：值与 App.vue 的 `reactive(createEmptyAgentActivity())` 对齐
 * （此前误标为 Ref，宿主靠 inject 显式泛型才侥幸正确——画廊是接入证明书，类型必须诚实）
 */
export const AGENT_ACTIVITY_KEY: InjectionKey<AgentActivity> = Symbol("agentActivity");

/** 构建活动存储（App.vue 用）：reactive 语义由调用方选择（Vue reactive） */
export function createEmptyAgentActivity(): AgentActivity {
  return { runningTool: null, lastToolResult: null, usage: { tokens: 0, steps: 0 } };
}
