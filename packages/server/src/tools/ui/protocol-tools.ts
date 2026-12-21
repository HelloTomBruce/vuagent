import {
  ApprovalCardToolSchema,
  TrajectoryToolSchema,
  CodeDiffToolSchema,
  MetricChartToolSchema,
  AgentPlanToolSchema,
  PlanCollabResultSchema,
  FileTreeToolSchema,
  TaskBoardToolSchema,
  ChangeSummaryToolSchema,
  CommentThreadToolSchema,
  AiAnswerToolSchema,
  FormToolSchema,
  coerceFormFields,
  deriveFormResultSchema,
  liftFormResultSchema,
  OptionPickerToolSchema,
  coerceOptionPickerOptions,
  deriveOptionPickerResultSchema,
  liftOptionPickerResultSchema,
  WizardToolSchema,
  flattenWizardFields,
  DataTableToolSchema,
  coerceDataTableColumns,
  deriveDataTableResultSchema,
  liftDataTableResultSchema,
} from "@vuagent/protocol";
import type { HarnessTool } from "../../core/types.js";

/** args 安全取对象（execute/deriveResultSchema 的模型入参不可信） */
function asRecord(args: unknown): Record<string, unknown> | undefined {
  return args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : undefined;
}

/**
 * 契约工具集合：直接复用 @vuagent/protocol 中的 TypeBox 规范
 * 这类工具用于模型向客户端 UI 发起结构化组件渲染
 */
export const UIApprovalCardTool: HarnessTool = {
  name: "ui_approval_card",
  description: "敏感高风险操作审批卡片，挂起并等待人工决策",
  parameters: ApprovalCardToolSchema,
  riskLevel: "high",
  requiresApproval: true,
  writesWorkspace: false, // 纯渲染契约工具，无工作区副作用
  category: "ui",
  deferrable: false,
  // TASK-089：L1 决策型交互声明（设计文档 §2）——回传按信封契约解析，
  // 批准路径的工具结果走「语义摘要 + JSON 附录」双层 content。
  interaction: { level: "L1", timeoutMeaning: "deny" },
  execute: async (ctx) => {
    return {
      rendered: true,
      component: "ui_approval_card",
      props: ctx.args,
    };
  },
};

/**
 * TASK-092（实施方案 TASK-E）：ui_form——L2 值采集首个落地组件（设计文档 §7）。
 *
 * 关键语义：
 * - **无审批挂起**：requiresApproval=false、riskLevel=low——挂起由 interaction.level="L2"
 *   驱动（执行器识别 L2 直接 actionHub.waitForAction），与 HITL 审批守卫完全解耦
 *   （「L2 挂起≠审批」：tool-guards 的 approvalDecision 不命中本工具，任何权限模式下
 *   都直接进入挂起等待填写，不产生审批卡）；
 * - **resultSchema 不允许模型声明**：由 deriveResultSchema 按模型入参 fields 推导
 *   （设计文档 §7：fields 是输入、resultSchema 是推导结果，防止模型自定义 resultSchema
 *   放宽校验）；liftFormResultSchema 把普通 JSON 提升为 TypeBox 供边界校验同口径消费；
 * - **secret 通道**：字段 secret:true 的回传值在路由边界剥离入 secret store，
 *   模型上下文/台账/落库只见 { ref, masked } 占位（设计文档 §5）。
 * 注：execute 在正常链路不会到达——L2 挂起路径以 earlyResult 短路沙箱执行
 * （工具结果 = 用户提交的摘要，而非渲染回执）；保留 execute 仅为契约形状完整。
 */
export const UIFormTool: HarnessTool = {
  name: "ui_form",
  description:
    "需要用户补充结构化信息（参数、配置、凭证）时调用：渲染表单并挂起等待填写提交。批量行数据采集优先 ui_data_table、多步骤向导优先 ui_wizard",
  parameters: FormToolSchema,
  riskLevel: "low",
  requiresApproval: false,
  writesWorkspace: false, // 纯渲染契约工具，无工作区副作用
  category: "ui",
  deferrable: false,
  interaction: {
    level: "L2",
    timeoutMeaning: "cancel",
    deriveResultSchema: (args) =>
      liftFormResultSchema(deriveFormResultSchema(coerceFormFields(args?.fields))),
  },
  execute: async (ctx) => {
    return {
      rendered: true,
      component: "ui_form",
      props: ctx.args,
    };
  },
};

export const UICodeDiffTool: HarnessTool = {
  name: "ui_code_diff",
  description: "展示代码或配置文件修改的前后差异对比 (Diff)",
  parameters: CodeDiffToolSchema,
  riskLevel: "low",
  requiresApproval: false,
  writesWorkspace: false,
  category: "ui",
  // fs_edit 成功时引擎已自动投影 diff 卡——常规编码场景本工具属冗余 Schema，
  // 转可延迟（决策 B 终态：延迟加载开启时节省每步系统开销）
  deferrable: true,
  catalogSummary: "展示代码或配置文件修改的前后差异对比",
  execute: async (ctx) => {
    return {
      rendered: true,
      component: "ui_code_diff",
      props: ctx.args,
    };
  },
};

export const UIMetricChartTool: HarnessTool = {
  name: "ui_metric_chart",
  description: "展示业务统计指标、耗时监控或趋势图表",
  parameters: MetricChartToolSchema,
  riskLevel: "low",
  requiresApproval: false,
  writesWorkspace: false,
  category: "ui",
  deferrable: true,
  catalogSummary: "展示业务统计指标、耗时监控或趋势图表",
  execute: async (ctx) => {
    return {
      rendered: true,
      component: "ui_metric_chart",
      props: ctx.args,
    };
  },
};

export const UIAgentPlanTool: HarnessTool = {
  name: "ui_agent_plan",
  description: [
    "展示任务执行步骤规划与实时进展清单。",
    "更新纪律（重要，用户依赖计划卡实时了解进展）：",
    "- 开始执行任务前先调用本工具声明步骤清单，并把第一个步骤置为 running；",
    "- 每完成一个步骤立即重新调用本工具更新状态（该步骤置 done，下一个步骤置 running）——不要等全部完成才一次性更新；",
    "- 同一时间只有一个步骤处于 running；单个步骤实际未成功时置 error 并继续后续步骤；",
    "- 重新调用时 steps 必须携带完整清单（含已完成步骤的最终状态），而非只传变化的步骤；",
    "- collaborative:true（协作模式）下你在挂起等待用户在卡片上编辑/确认计划，不要轮询或重复调用本工具；",
  ].join("\n"),
  parameters: AgentPlanToolSchema,
  riskLevel: "low",
  requiresApproval: false,
  writesWorkspace: false,
  category: "ui",
  deferrable: false,
  /**
   * L3 协作 + 本地优先编辑（local-first-interactions.md §5）：collaborative
   * 协作声明——interaction 恒为 L3，但挂起由模型入参 collaborative 驱动（执行器
   * 识别 `parsedArgs.collaborative === true` 才 waitForAction；缺省 false 保持
   * 纯展示逐字节不变）。local: "edits-until-submit"：用户编辑增量在客户端镜像
   * 本地累积（零 patch、零网络来回），submit 终态一次全量回传；本组件的 patch
   * 通道关闭（patch 路由 422 PATCH_LOCAL_MODE）。终态由显式 submit/cancel/超时
   * 触发，回传值按 PlanCollabResultSchema 边界校验（与 patch 时代 submit 同口径）。
   */
  interaction: {
    level: "L3",
    local: "edits-until-submit",
    timeoutMeaning: "cancel",
    resultSchema: PlanCollabResultSchema,
  },
  execute: async (ctx) => {
    return {
      rendered: true,
      component: "ui_agent_plan",
      props: ctx.args,
    };
  },
};

export const UIFileTreeTool: HarnessTool = {
  name: "ui_file_tree",
  description: "展示工作区代码目录树或变更文件结构",
  parameters: FileTreeToolSchema,
  riskLevel: "low",
  requiresApproval: false,
  writesWorkspace: false,
  category: "ui",
  deferrable: true,
  catalogSummary: "展示工作区代码目录树或变更文件结构",
  execute: async (ctx) => {
    return {
      rendered: true,
      component: "ui_file_tree",
      props: ctx.args,
    };
  },
};

export const UITrajectoryTool: HarnessTool = {
  name: "ui_trajectory",
  description: "展示多泳道时序台账与事件流水线",
  parameters: TrajectoryToolSchema,
  riskLevel: "low",
  requiresApproval: false,
  writesWorkspace: false,
  category: "ui",
  deferrable: true,
  catalogSummary: "展示多泳道时序台账与事件流水线",
  execute: async (ctx) => {
    return {
      rendered: true,
      component: "ui_trajectory",
      props: ctx.args,
    };
  },
};

export const UITaskBoardTool: HarnessTool = {
  name: "ui_task_board",
  description: "把任务拆解、分工与状态流转展示为多列看板（列 + 任务卡）",
  parameters: TaskBoardToolSchema,
  riskLevel: "low",
  requiresApproval: false,
  writesWorkspace: false, // 纯渲染契约工具，无工作区副作用
  category: "ui",
  deferrable: true,
  catalogSummary: "把任务拆解、分工与状态流转展示为多列看板",
  execute: async (ctx) => {
    return {
      rendered: true,
      component: "ui_task_board",
      props: ctx.args,
    };
  },
};

export const UIChangeSummaryTool: HarnessTool = {
  name: "ui_change_summary",
  description: "一轮工作收尾时展示变更摘要卡：文件清单、增删行数、耗时与工具调用次数",
  parameters: ChangeSummaryToolSchema,
  riskLevel: "low",
  requiresApproval: false,
  writesWorkspace: false,
  category: "ui",
  deferrable: true,
  catalogSummary: "一轮工作收尾时展示变更摘要（文件清单、增删行数、耗时与工具调用次数）",
  execute: async (ctx) => {
    return {
      rendered: true,
      component: "ui_change_summary",
      props: ctx.args,
    };
  },
};

export const UICommentThreadTool: HarnessTool = {
  name: "ui_comment_thread",
  description: "展示 agent 起草的评论/评审意见线程，待审条目与正式评论视觉区分",
  parameters: CommentThreadToolSchema,
  riskLevel: "low",
  requiresApproval: false,
  writesWorkspace: false,
  category: "ui",
  deferrable: true,
  catalogSummary: "展示 agent 起草的评论/评审意见线程",
  execute: async (ctx) => {
    return {
      rendered: true,
      component: "ui_comment_thread",
      props: ctx.args,
    };
  },
};

export const UIAiAnswerTool: HarnessTool = {
  name: "ui_ai_answer",
  description: "结论性回答需要给出引用出处时使用：正文 [1][2] 角标 + 来源列表",
  parameters: AiAnswerToolSchema,
  riskLevel: "low",
  requiresApproval: false,
  writesWorkspace: false,
  category: "ui",
  deferrable: false,
  execute: async (ctx) => {
    return {
      rendered: true,
      component: "ui_ai_answer",
      props: ctx.args,
    };
  },
};

/**
 * 0.9.0 W3：L2 组件家族第二、三、四个落地组件。
 * 语义与 UIFormTool 完全同构（「L2 挂起≠审批」：无审批挂起由 interaction.level 驱动；
 * resultSchema 一律派生不允许模型声明；超时=cancel），差异只在入参形状与派生器：
 * - ui_option_picker：方案拍板（单选/多选），selected 恒为 id 数组（单选长度 1）；
 * - ui_wizard：多步表单——「一个 L2」语义（单次挂起单次回传），resultSchema 复用
 *   form 派生器（flatten 全部步字段）；
 * - ui_data_table：结构化行采集，回传 { values: Row[] }（行对象按 columns 推导）。
 */
export const UIOptionPickerTool: HarnessTool = {
  name: "ui_option_picker",
  description:
    "有多个候选方案需要用户拍板时调用（技术选型 / 方向决策）：渲染选项卡片并挂起等待选择",
  parameters: OptionPickerToolSchema,
  riskLevel: "low",
  requiresApproval: false,
  writesWorkspace: false,
  category: "ui",
  deferrable: false,
  interaction: {
    level: "L2",
    timeoutMeaning: "cancel",
    deriveResultSchema: (args) =>
      liftOptionPickerResultSchema(
        deriveOptionPickerResultSchema(
          coerceOptionPickerOptions(asRecord(args)?.options),
          asRecord(args)?.multiple === true
        )
      ),
  },
  execute: async (ctx) => {
    return {
      rendered: true,
      component: "ui_option_picker",
      props: ctx.args,
    };
  },
};

export const UIWizardTool: HarnessTool = {
  name: "ui_wizard",
  description:
    "需要用户分步补充较多结构化信息时调用（配置向导 / 多环节设置）：渲染分步表单，一次提交全部步骤值",
  parameters: WizardToolSchema,
  riskLevel: "low",
  requiresApproval: false,
  writesWorkspace: false,
  category: "ui",
  deferrable: true,
  catalogSummary: "分步采集较多结构化信息（配置向导 / 多环节设置），一次提交全部步骤值",
  interaction: {
    level: "L2",
    timeoutMeaning: "cancel",
    // wizard 是「表单的分步 UI」：回传校验复用 form 派生器（flatten 全部步字段）
    deriveResultSchema: (args) =>
      liftFormResultSchema(
        deriveFormResultSchema(coerceFormFields(flattenWizardFields((asRecord(args)?.steps ?? []) as never)))
      ),
  },
  execute: async (ctx) => {
    return {
      rendered: true,
      component: "ui_wizard",
      props: ctx.args,
    };
  },
};

export const UIDataTableTool: HarnessTool = {
  name: "ui_data_table",
  description:
    "需要用户批量提供结构化行数据时调用（名单 / 映射表 / 配置项清单）：渲染可增删行的表格并挂起等待提交",
  parameters: DataTableToolSchema,
  riskLevel: "low",
  requiresApproval: false,
  writesWorkspace: false,
  category: "ui",
  deferrable: true,
  catalogSummary: "批量采集结构化行数据（名单 / 映射表 / 配置项清单），可增删行表格",
  interaction: {
    level: "L2",
    timeoutMeaning: "cancel",
    deriveResultSchema: (args) => {
      const record = asRecord(args);
      return liftDataTableResultSchema(
        deriveDataTableResultSchema(coerceDataTableColumns(record?.columns), {
          minRows: typeof record?.minRows === "number" ? record.minRows : undefined,
          maxRows: typeof record?.maxRows === "number" ? record.maxRows : undefined,
        })
      );
    },
  },
  execute: async (ctx) => {
    return {
      rendered: true,
      component: "ui_data_table",
      props: ctx.args,
    };
  },
};

export const AllBuiltinTools: HarnessTool[] = [
  UIApprovalCardTool,
  UIFormTool,
  UIOptionPickerTool,
  UIWizardTool,
  UIDataTableTool,
  UICodeDiffTool,
  UIMetricChartTool,
  UIAgentPlanTool,
  UIFileTreeTool,
  UITrajectoryTool,
  UITaskBoardTool,
  UIChangeSummaryTool,
  UICommentThreadTool,
  UIAiAnswerTool,
];
