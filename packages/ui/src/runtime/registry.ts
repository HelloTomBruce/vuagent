/**
 * @vuagent/ui - Agent Component Registry
 * 全局 Agent UI 组件注册中心
 *
 * 注意：本模块刻意不携带任何顶层副作用（不在模块作用域调用 setupDefaultAgentRegistry），
 * 否则仅 import VaButton 的宿主也会被打入全部内置组件，tree-shaking 失效。
 * 由宿主或 runtime 显式初始化：useAgentChat() 内部会兜底调用 setupDefaultAgentRegistry()（幂等）。
 */

import type { RegisteredComponentEntry } from "./types.js";
import { readApprovalOutcome } from "./approval-outcome.js";
import { readFormOutcome } from "./form-outcome.js";
import { VaApprovalCard } from "../components/approval-card/index.js";
import { VaTrajectory } from "../components/trajectory/index.js";
import { VaCodeDiff } from "../components/code-diff/index.js";
import { VaAgentPlan } from "../components/agent-plan/index.js";
import { VaMetricChart } from "../components/metric-chart/index.js";
import { VaTerminalLog } from "../components/terminal-log/index.js";
import type { TerminalLine } from "../components/terminal-log/index.js";
import { VaFileTree } from "../components/file-tree/index.js";
import { VaTaskBoard } from "../components/task-board/index.js";
import { VaChangeSummary } from "../components/change-summary/index.js";
import { VaCommentThread } from "../components/comment-thread/index.js";
import { VaAiAnswer } from "../components/ai-answer/index.js";
import { VaForm } from "../components/form/index.js";
import type { FormFieldItem } from "../components/form/index.js";
import type { PlanStep } from "../components/agent-plan/index.js";
import { deriveFormResultSchema } from "./form-result-schema.js";
import {
  deriveOptionPickerResultSchema,
  deriveDataTableResultSchema,
  flattenWizardFields,
} from "./l2-result-schema.js";
import VaOptionPicker from "../components/option-picker/VaOptionPicker.vue";
import VaDataTable from "../components/data-table/VaDataTable.vue";
import { formFieldErrors, toFieldErrorArray } from "./form-errors.js";
import { getPlanStepsMirror, setPlanStepsMirror, clearPlanStepsMirror } from "./plan-steps-mirror.js";
import { tDefault } from "../locale/index.js";
import CardSkeleton from "./skeletons/CardSkeleton.vue";
import CodeSkeleton from "./skeletons/CodeSkeleton.vue";
import ChartSkeleton from "./skeletons/ChartSkeleton.vue";

const registry = new Map<string, RegisteredComponentEntry>();

/* ---------- propAdapter 入参守卫 ----------
 * args 来自大模型流式输出，必须视为不可信输入：可能为 null/非对象、字段类型错乱。
 * 这里统一做空值与类型兜底，避免裸取 args.xxx 导致渲染崩溃或透出脏值。 */
const asRecord = (v: unknown): Record<string, any> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {};

const asString = (v: unknown): string | undefined =>
  typeof v === "string" && v.length > 0 ? v : undefined;

const asNumber = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

const asBoolean = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const asEnum = <T extends string>(v: unknown, allowed: readonly T[]): T | undefined =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : undefined;

/**
 * 注册一个 Agent UI 组件
 */
export function registerAgentComponent(name: string, entry: RegisteredComponentEntry): void {
  registry.set(name, entry);
}

/**
 * 注销组件
 */
export function unregisterAgentComponent(name: string): boolean {
  return registry.delete(name);
}

/**
 * 获取注册项
 */
export function getAgentComponent(name: string): RegisteredComponentEntry | undefined {
  return registry.get(name);
}

let defaultsReady = false;

/**
 * 初始化并加载内置的核心 Agent-Ops 组件（幂等：重复调用不会重复注册）。
 */
export function setupDefaultAgentRegistry(): void {
  if (defaultsReady) return;
  defaultsReady = true;

  // 1. 审批卡片（危险操作最后闸门：安全语义收敛在组件内部——Enter/Esc 默认均为拒绝，
  //    这里刻意不透出模型 args 中的 approveShortcut，防止模型自行开启 Enter=批准）
  //    TASK-090：声明 L1 交互等级；回传一律走信封（设计文档 §3）——
  //    approve/deny 都是 submit 的 values 形态（deny 不是 cancel；
  //    cancel 留给「关闭/放弃」语义，审批卡无此出口；超时的权威裁决在 server，
  //    客户端倒计时触发的 deny 以 note 携带 "timeout" 供摘要展示）。
  registerAgentComponent("ui_approval_card", {
    component: VaApprovalCard,
    skeleton: CardSkeleton,
    progressive: true,
    interaction: { level: "L1" },
    propAdapter: (rawArgs, ctx) => {
      const args = asRecord(rawArgs);
      const countdown = asNumber(args.countdown);
      // 挂起块路径（v0.14 B）：args.timeoutMs/expiresAt 由 runtime 物化时注入——
      // 墙钟换算优先（组件重挂载不从头重数），与 console 卡片同质量。
      // 已过期归 0（非 1）：0 使卡内倒计时条/计时器 v-if 关闭——诚实呈现「窗口已尽」
      const expiresAt = asNumber(args.expiresAt);
      const timeoutCountdown =
        expiresAt !== undefined
          ? Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000))
          : asNumber(args.timeoutMs) !== undefined
            ? Math.max(0, Math.ceil(asNumber(args.timeoutMs)! / 1000))
            : undefined;
      // 终态映射收敛至纯函数 approval-outcome.ts（评审 O1/O2）：
      // 两族形状（resumed 载荷 / 乐观信封）+ cancel / approved / error 语义单点可测。
      const { status, reason: terminalReason } = readApprovalOutcome(ctx.status, ctx.result);
      // 过期即终态（评审 O3）：挂起窗口已尽时呈现只读「超时已拒」，
      // 不留「无计时器但按钮仍可点」的假可交互态（服务端权威裁决随 resumed 到达）
      const expired =
        ctx.status === "executing" && expiresAt !== undefined && timeoutCountdown === 0;
      const displayStatus = expired ? "denied" : status;
      const displayReason = expired ? "timeout" : terminalReason;
      // 审批闸兜底挂起的结构化字段（策略表产物，见 suspension-materialization.ts）：
      // 标题默认值（toolName 派生）与详情 JSON 视图（originalArgs 渲染）由
      // VaApprovalCard 组件层派生——呈现文案不出 runtime/adapter 层
      const originalArgs = asRecord(args.originalArgs);
      return {
        title: asString(args.title),
        toolName: asString(args.toolName) ?? undefined,
        detail:
          asString(args.detail) ??
          (Object.keys(originalArgs).length > 0 ? JSON.stringify(originalArgs, null, 2) : undefined),
        risk: asEnum(args.risk, ["low", "medium", "high"] as const),
        preview: asString(args.preview),
        confirmLabel: asString(args.confirmLabel),
        denyLabel: asString(args.denyLabel),
        reason: displayReason ?? asString(args.reason),
        status: displayStatus,
        countdown: ctx.status === "executing" && !expired ? (timeoutCountdown ?? countdown) : 0,
        shortcuts: asBoolean(args.shortcuts) ?? (ctx.status === "executing" && !expired),
        // 绑定事件到 onSubmitAction 回调（产出信封；ctx.status 自查保留为双保险，
        // 第一道防线是 VaAgentRenderer 渲染层守卫：非 executing 态只透传 no-op）
        // M5 自主权阶梯：本会话总是允许——同一 approved 语义 + scope=session，
        // 服务端写会话级 allowlist；硬底线卡不渲染此按钮（floor 标记透传自事件）
        onApproveSession: () => {
          if (ctx.onSubmitAction && ctx.status === "executing") {
            ctx.onSubmitAction({
              kind: "submit",
              values: { approved: true, scope: "session" },
              meta: { editedFields: [] },
            });
          }
        },
        // 仅「审批闸兜底挂起」（suspensionGate，由物化策略表写入）且非硬底线时提供
        // 第三按钮——模型自声明的 ui_approval_card 拿不到该标记，避免被模型 args 操纵
        // （评审 O1；服务端写入侧还有一道 interaction 闸门，双保险）
        allowSessionApprove: args.suspensionGate === true && args.floor !== "hard-floor",
        onApprove: () => {
          if (ctx.onSubmitAction && ctx.status === "executing") {
            ctx.onSubmitAction({
              kind: "submit",
              values: { approved: true },
              meta: { editedFields: [] },
            });
          }
        },
        onDeny: (reason?: unknown) => {
          if (ctx.onSubmitAction && ctx.status === "executing") {
            ctx.onSubmitAction({
              kind: "submit",
              values: { approved: false, note: asString(reason) ?? "manual" },
              meta: { editedFields: [] },
            });
          }
        },
      };
    },
  });

  // 2. 轨迹流与时间线台账
  registerAgentComponent("ui_trajectory", {
    component: VaTrajectory,
    skeleton: CardSkeleton,
    progressive: true,
    propAdapter: (rawArgs) => {
      const args = asRecord(rawArgs);
      return {
        events: asArray(args.events),
        ledgerMaxHeight: asNumber(args.ledgerMaxHeight),
      };
    },
  });

  // 3. 代码对比
  registerAgentComponent("ui_code_diff", {
    component: VaCodeDiff,
    skeleton: CodeSkeleton,
    progressive: false, // Diff 需要代码段完整比对
    propAdapter: (rawArgs) => {
      const args = asRecord(rawArgs);
      return {
        oldText: asString(args.oldText) ?? "",
        newText: asString(args.newText) ?? "",
        fileName: asString(args.fileName),
        context: asNumber(args.context),
        wordLevel: asBoolean(args.wordLevel),
        defaultExpandAll: asBoolean(args.defaultExpandAll),
        maxHeight: asNumber(args.maxHeight),
        layout: asEnum(args.layout, ["unified", "side"] as const) ?? "unified",
      };
    },
  });

  // 4. 指标图表
  registerAgentComponent("ui_metric_chart", {
    component: VaMetricChart,
    skeleton: ChartSkeleton,
    progressive: false, // 待序列完整后呈现精美图表
    propAdapter: (rawArgs, ctx) => {
      const args = asRecord(rawArgs);
      return {
        title: asString(args.title) ?? (ctx.t ?? tDefault)("runtime.metricTrendTitle"),
        chartType: asEnum(args.chartType, ["line", "bar"] as const) ?? "bar",
        unit: asString(args.unit),
        series: asArray(args.series),
      };
    },
  });

  // 4.5 终端日志（统一卡片投影：同时接受引擎投影的结构化字段与历史 { title, lines } 形态）
  registerAgentComponent("ui_terminal_log", {
    component: VaTerminalLog,
    skeleton: CardSkeleton,
    progressive: false,
    propAdapter: (rawArgs, ctx) => {
      const args = asRecord(rawArgs);
      const copy = ctx.t ?? tDefault;
      const title = asString(args.title) ?? copy("runtime.terminalExecTitle", { toolName: "bash_run" });

      // 兼容旧形态：已组装好的 lines[]（历史 checkpoint / 模型显式调用 ui_terminal_log）
      if (Array.isArray(args.lines)) {
        const lines: Array<string | TerminalLine> = [];
        for (const item of args.lines) {
          if (typeof item === "string") {
            lines.push(item);
          } else {
            const rec = asRecord(item);
            const text = asString(rec.text);
            if (text !== undefined) {
              lines.push({
                text,
                ...(asEnum(rec.kind, ["cmd", "out", "err", "warn", "ok"] as const)
                  ? { kind: rec.kind as TerminalLine["kind"] }
                  : {}),
              });
            }
          }
        }
        // 历史 { title, lines } 形态：静态历史输出，刻意不启用折叠
        // （collapsible 仅引擎投影的结构化卡携带，见下方分支）
        return { title, lines };
      }

      // 引擎投影的结构化字段 → 组装状态行 + stdout/stderr/hint
      const status = asEnum(args.status, ["done", "error"] as const) ?? "done";
      const enforcementRaw = asString(args.enforcement) ?? "direct";
      const enforcement = asEnum(enforcementRaw, ["direct", "seatbelt", "windows-account"] as const) ?? "direct";
      const command = asString(args.command) ?? "";
      const stdout = asString(args.stdout) ?? "";
      const stderr = asString(args.stderr) ?? "";
      const hint = asString(args.hint);
      const exitCode = asNumber(args.exitCode);
      const lines: TerminalLine[] = [
        {
          text: copy("runtime.terminalStatusLabel", {
            status: exitCode !== undefined && exitCode !== 0 ? `${status} · exit ${exitCode}` : status,
            enforcement: copy(`runtime.enforcement.${enforcement}`),
          }),
          kind: status === "error" ? "err" : "cmd",
        },
      ];
      if (command) lines.push({ text: `$ ${command}`, kind: "cmd" });
      if (stdout) lines.push({ text: stdout, kind: status === "error" ? "err" : "out" });
      if (stderr) lines.push({ text: stderr, kind: "err" });
      if (hint) lines.push({ text: hint, kind: "warn" });
      // 折叠纪律（对齐思考框）：完成即收起（done 默认收起、error 保持展开），点击标题栏切换
      return { title, lines, collapsible: true, status, defaultExpanded: status === "error" };
    },
  });

  // 5. 任务计划（L3 协作回传 + 本地优先编辑，设计文档 §2/§3 与
  // docs/design/local-first-interactions.md §4.1）
  // 步骤同样视为不可信输入：逐项类型守卫收敛后才渲染/回传（脏项丢弃，
  // 同 ui_form sanitizeFormFields 先例）。协作模式下四条回传通道
  // （interaction.local = "edits-until-submit"：编辑增量零信封、终态一次全量）：
  // - update:steps → 只写本地镜像（propAdapter 读取镜像驱动回显），零网络来回
  // - retry        → submit 信封（编辑过时 values 携带 {steps, retryStepId} 全量，终态）
  // - confirm      → submit 信封（编辑过时 values {steps}；未编辑 {} 同现状，终态）
  // - cancel       → cancel 信封（终态：用户放弃计划，一等公民而非错误）
  const PLAN_STEP_STATUSES: ReadonlySet<string> = new Set(["pending", "running", "done", "error"]);
  const sanitizePlanStep = (item: unknown): PlanStep | null => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return null;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || !r.id) return null;
    if (typeof r.title !== "string" || !r.title) return null;
    const step: PlanStep = { id: r.id, title: r.title };
    if (typeof r.detail === "string") step.detail = r.detail;
    if (typeof r.status === "string" && PLAN_STEP_STATUSES.has(r.status)) {
      step.status = r.status as PlanStep["status"];
    }
    if (typeof r.startedAt === "number" && Number.isFinite(r.startedAt)) step.startedAt = r.startedAt;
    if (typeof r.duration === "number" && Number.isFinite(r.duration)) step.duration = r.duration;
    return step;
  };
  const sanitizePlanSteps = (raw: unknown): PlanStep[] => {
    if (!Array.isArray(raw)) return [];
    const steps: PlanStep[] = [];
    for (const item of raw) {
      const step = sanitizePlanStep(item);
      if (step) steps.push(step);
    }
    return steps;
  };

  registerAgentComponent("ui_agent_plan", {
    component: VaAgentPlan,
    skeleton: CardSkeleton,
    progressive: true, // 步骤随大模型输出渐进追加
    interaction: {
      level: "L3",
      timeoutMeaning: "cancel",
      // 本地优先编辑（local-first-interactions.md §4.1）：编辑增量只在客户端
      // 镜像累积，submit 终态一次全量回传——patch 通道对本组件关闭
      // （server 侧 422 PATCH_LOCAL_MODE，接线错误挡在边界上）。
      local: "edits-until-submit",
      // L3 结果形状是静态的（submit=steps 全量 / retryStepId 或空确认），
      // 与 server 侧 PlanCollabResultSchema 语义一致——静态字面量供本地预校验
      // （interaction-validation）与摘要词汇表使用；权威校验仍在 server 边界（§8）。
      resultSchema: {
        type: "object",
        properties: {
          steps: { type: "array", description: "用户编辑后的完整计划步骤数组（submit 终态全量回传）" }, // va-i18n-allow: resultSchema description 属校验元数据，不随界面语言切换
          retryStepId: { type: "string", description: "用户要求重试的失败步骤 id（submit 终态）" }, // va-i18n-allow: 同上
        },
      },
    },
    propAdapter: (rawArgs, ctx) => {
      const args = asRecord(rawArgs);
      // 本地草稿（local-first-interactions.md §4.1）：渲染输入优先取「本地累积的
      // steps」镜像——纯 props 驱动的组件每次渲染都从原始 args 计算，用户编辑
      // 会被静默覆盖（连续编辑丢失数据 + UI 回弹旧值）。镜像存在即 dirty 信号：
      // submit 终态据此决定是否全量携带 steps 与上报 editedFields。
      const base = {
        title: asString(args.title) ?? (ctx.t ?? tDefault)("runtime.planTitle"),
        steps: sanitizePlanSteps(getPlanStepsMirror(ctx.toolCallId) ?? args.steps),
        // 编辑入口仅挂起态透出：确认/放弃/超时（done/cancelled/timeout）后计划
        // 只读——否则「添加步骤」输入框在终态残留可输入（真机回归发现）。
        editable: ctx.status === "executing" ? (asBoolean(args.editable) ?? false) : false,
      };
      // 缺省形态（模型未显式 collaborative=true 或非挂起态）：
      // 不透出任何协作 prop——视觉/行为与既有渲染零变化。
      if (args.collaborative !== true || ctx.status !== "executing") return base;
      // 协作形态（挂起等待人工）：透传协作开关 + 四条回传通道。
      // 所有发射前再自查 ctx.status === "executing"（渲染层 no-op 桩守卫之外的双保险）。
      return {
        ...base,
        collaborative: true,
        disabled: ctx.status !== "executing",
        // submit 被 server 422 拒绝的 fieldErrors 就地回显
        // （§4.2 重填闭环，复用 form-errors 响应式通道；propAdapter 在
        // activeProps computed 内执行，读取即注册响应依赖）
        fieldErrors: formFieldErrors.get(ctx.toolCallId),
        "onUpdate:steps": (steps: unknown) => {
          // 本地优先：编辑增量只写本地镜像，零信封发射、零网络来回——
          // 模型只在 submit 终态看到一次全量（patch 通道对本组件已关闭）。
          // dirty 精确化：改回原始值（sanitize 后深等）视为未编辑，清镜像——
          // editedFields 不谎报「改过」。
          if (ctx.status !== "executing") return;
          const clean = sanitizePlanSteps(steps);
          const original = sanitizePlanSteps(asRecord(rawArgs).steps);
          if (JSON.stringify(clean) === JSON.stringify(original)) {
            clearPlanStepsMirror(ctx.toolCallId);
          } else {
            setPlanStepsMirror(ctx.toolCallId, clean);
          }
        },
        onRetry: (step: unknown) => {
          if (ctx.status !== "executing" || !ctx.onSubmitAction) return;
          const retryStepId =
            step !== null && typeof step === "object"
              ? asString((step as Record<string, unknown>).id)
              : undefined;
          if (!retryStepId) return; // 脏步骤（无合法 id）不发射
          // 终态全量回传：编辑过的步骤随 retry 一次带走（未编辑同现状只带
          // retryStepId——终态落账值与 patch 暂存时代逐场景等价）；editedFields
          // 如实上报（修复 patch 时代「编辑过却按默认值透传生成摘要」的信号丢失）。
          const editedSteps = getPlanStepsMirror(ctx.toolCallId);
          const values = editedSteps
            ? { steps: editedSteps, retryStepId }
            : { retryStepId };
          const editedFields = editedSteps ? ["steps", "retryStepId"] : ["retryStepId"];
          // 镜像生命周期随提交结果裁决（而非发射前清空）：失败（throw，或宿主
          // 422 后写入 fieldErrors 通道且不抛错）时原样回写草稿——§4.2 重填闭环
          // 下用户编辑不丢、重提交仍是全量 edited 口径；成功/放弃路径清镜像。
          // patch 时代编辑实时进 server PatchStash 天然可恢复，本地优先后镜像
          // 是唯一草稿，发射前清空会把「失败可恢复」退化为「失败即丢失」。
          void Promise.resolve(ctx.onSubmitAction({ kind: "submit", values, meta: { editedFields } })).then(
            () => {
              if (formFieldErrors.get(ctx.toolCallId)) {
                if (editedSteps) setPlanStepsMirror(ctx.toolCallId, editedSteps);
              } else {
                clearPlanStepsMirror(ctx.toolCallId);
              }
            },
            () => {
              if (editedSteps) setPlanStepsMirror(ctx.toolCallId, editedSteps);
            }
          );
        },
        onConfirm: () => {
          if (ctx.status !== "executing" || !ctx.onSubmitAction) return;
          // 终态全量回传：编辑过则 values {steps}（server 合并空 stash 恒等）；
          // 未编辑发 {} 同现状。editedFields 由镜像 dirty 位如实上报。
          const editedSteps = getPlanStepsMirror(ctx.toolCallId);
          const values = editedSteps ? { steps: editedSteps } : {};
          const editedFields = editedSteps ? ["steps"] : [];
          // 镜像生命周期随提交结果裁决（同 onRetry 的失败可恢复语义）
          void Promise.resolve(ctx.onSubmitAction({ kind: "submit", values, meta: { editedFields } })).then(
            () => {
              if (formFieldErrors.get(ctx.toolCallId)) {
                if (editedSteps) setPlanStepsMirror(ctx.toolCallId, editedSteps);
              } else {
                clearPlanStepsMirror(ctx.toolCallId);
              }
            },
            () => {
              if (editedSteps) setPlanStepsMirror(ctx.toolCallId, editedSteps);
            }
          );
        },
        onCancel: () => {
          if (ctx.status !== "executing" || !ctx.onSubmitAction) return;
          clearPlanStepsMirror(ctx.toolCallId); // 终态：放弃协作编辑
          void ctx.onSubmitAction({ kind: "cancel" });
        },
      };
    },
  });

  // 6. 工作区文件树
  registerAgentComponent("ui_file_tree", {
    component: VaFileTree,
    skeleton: CardSkeleton,
    progressive: true,
    propAdapter: (rawArgs, ctx) => {
      const args = asRecord(rawArgs);
      return {
        title: asString(args.title) ?? (ctx.t ?? tDefault)("runtime.fileTreeTitle"),
        tree: asArray(args.tree),
        defaultExpandDepth: asNumber(args.defaultExpandDepth) ?? 1,
        maxHeight: asNumber(args.maxHeight) ?? 360,
      };
    },
  });

  // 7. 任务看板（agent 任务拆解/分工/状态流转）
  registerAgentComponent("ui_task_board", {
    component: VaTaskBoard,
    skeleton: CardSkeleton,
    progressive: true, // 列与任务随模型输出渐进追加
    propAdapter: (rawArgs) => {
      const args = asRecord(rawArgs);
      return {
        columns: asArray(args.columns),
        tasks: asArray(args.tasks),
      };
    },
  });

  // 8. 变更摘要（一轮工作收尾的 N 文件 +adds −dels 台账）
  registerAgentComponent("ui_change_summary", {
    component: VaChangeSummary,
    skeleton: CardSkeleton,
    progressive: false, // 文件清单齐备后一次性呈现
    propAdapter: (rawArgs) => {
      const args = asRecord(rawArgs);
      return {
        title: asString(args.title),
        files: asArray(args.files),
        duration: asNumber(args.duration),
        toolCalls: asNumber(args.toolCalls),
        finishedAt: asNumber(args.finishedAt),
      };
    },
  });

  // 9. 评论线程（契约卡为持久化记录：关闭输入框，不做无后端的"发布"假交互）
  registerAgentComponent("ui_comment_thread", {
    component: VaCommentThread,
    skeleton: CardSkeleton,
    progressive: true,
    propAdapter: (rawArgs) => {
      const args = asRecord(rawArgs);
      return {
        comments: asArray(args.comments),
        maxHeight: asNumber(args.maxHeight) ?? 360,
        composer: false,
      };
    },
  });

  // 10. 引用回答（正文 [n] 角标 + 来源列表；流式阶段带光标）
  registerAgentComponent("ui_ai_answer", {
    component: VaAiAnswer,
    skeleton: CardSkeleton,
    progressive: true,
    propAdapter: (rawArgs, ctx) => {
      const args = asRecord(rawArgs);
      return {
        question: asString(args.question),
        answer: asString(args.answer) ?? "",
        sources: asArray(args.sources),
        streaming: ctx.status === "streaming",
      };
    },
  });

  // 11. 表单（TASK-092，首个 L2 值采集组件；设计文档 §7）
  // resultSchema 不允许模型自行声明——由 deriveResultSchema 按挂起 args.fields
  // 派生（deriveFormResultSchema vendored 副本，与 protocol 逐字同步，
  // check-protocol-sync 函数级语料锁死）。本地预校验（useAgentChat）与
  // server 边界校验（validateEnvelopeValues）共用同一推导口径。
  // 渲染字段同样视为不可信输入：逐字段类型守卫收敛后才交给 VaForm。
  const FORM_FIELD_TYPES: ReadonlySet<string> = new Set([
    "text",
    "textarea",
    "number",
    "boolean",
    "select",
    "date",
  ]);
  const sanitizeFormFields = (raw: unknown): FormFieldItem[] => {
    if (!Array.isArray(raw)) return [];
    const fields: FormFieldItem[] = [];
    for (const item of raw) {
      if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
      const r = item as Record<string, unknown>;
      if (typeof r.key !== "string" || !r.key) continue;
      // 保留键防御（评审 N-12，与 protocol coerceFormFields 同口径）
      if (/^(?:__proto__|constructor|prototype)$/.test(r.key)) continue;
      if (typeof r.label !== "string" || !r.label) continue;
      if (typeof r.type !== "string" || !FORM_FIELD_TYPES.has(r.type)) continue;
      const field: FormFieldItem = {
        key: r.key,
        label: r.label,
        type: r.type as FormFieldItem["type"],
      };
      if (typeof r.description === "string") field.description = r.description;
      if (typeof r.placeholder === "string") field.placeholder = r.placeholder;
      if (typeof r.unit === "string") field.unit = r.unit;
      if (r.required === true) field.required = true;
      if (r.secret === true) field.secret = true;
      if ("default" in r) field.default = r.default;
      if (Array.isArray(r.options)) {
        const options = r.options
          .filter(
            (o): o is { value: string; label: string } =>
              o !== null && typeof o === "object" &&
              typeof (o as Record<string, unknown>).value === "string" &&
              typeof (o as Record<string, unknown>).label === "string"
          )
          .map((o) => ({ value: o.value, label: o.label }));
        if (options.length > 0) field.options = options;
      }
      fields.push(field);
    }
    // 上限收紧（与 FormToolSchema.fields.maxItems 同口径）
    return fields.slice(0, 32);
  };

  registerAgentComponent("ui_form", {
    component: VaForm,
    skeleton: CardSkeleton,
    progressive: true,
    interaction: {
      level: "L2",
      // resultSchema 由 fields 派生（args 到达时才有形状）——server 侧
      // resolveInteractionResultSchema 与 ui 本地预校验同走 deriveResultSchema
      deriveResultSchema: (args) => deriveFormResultSchema(sanitizeFormFields(asRecord(args).fields)),
    },
    propAdapter: (rawArgs, ctx) => {
      const args = asRecord(rawArgs);
      return {
        title: asString(args.title) ?? (ctx.t ?? tDefault)(ctx.status === "streaming" ? "runtime.formGenerating" : "runtime.formTitle"),
        description: asString(args.description),
        fields: sanitizeFormFields(args.fields),
        submitLabel: asString(args.submitLabel) ?? (ctx.t ?? tDefault)("runtime.submit"),
        disabled: ctx.status !== "executing",
        // 终态回执映射收敛至纯函数 form-outcome.ts（对齐 approval-outcome.ts 单一事实源模式）
        settledStatus: readFormOutcome(ctx.status, ctx.result),
        // server 422 / 本地预校验的逐字段错误就地回显（form-errors 响应式通道）
        fieldErrors: formFieldErrors.get(ctx.toolCallId),
        onSubmit: async (values: Record<string, unknown>, editedFields: string[]) => {
          if (ctx.status !== "executing" || !ctx.onSubmitAction) return;
          // clientValidated 由 useAgentChat 本地预校验通过后自动补记（TASK-090）
          await ctx.onSubmitAction({ kind: "submit", values, meta: { editedFields } });
        },
        onCancel: () => {
          if (ctx.status !== "executing" || !ctx.onSubmitAction) return;
          void ctx.onSubmitAction({ kind: "cancel" });
        },
      };
    },
  });

  // ── 0.9.0 W3：L2 组件家族（契约/派生器见 protocol/l2-components.ts）──

  // ui_option_picker（方案拍板）：selected 恒为 id 数组（单选长度 1，与派生
  // resultSchema 同口径）；recommended 徽标 + description 展开由组件渲染
  registerAgentComponent("ui_option_picker", {
    component: VaOptionPicker,
    skeleton: CardSkeleton,
    progressive: true,
    interaction: {
      level: "L2",
      deriveResultSchema: (args) => {
        const a = asRecord(args);
        return deriveOptionPickerResultSchema(
          Array.isArray(a?.options) ? a.options : [],
          a?.multiple === true
        );
      },
    },
    propAdapter: (rawArgs, ctx) => {
      const args = asRecord(rawArgs);
      return {
        title: asString(args.title) ?? (ctx.t ?? tDefault)(ctx.status === "streaming" ? "runtime.optionsGenerating" : "runtime.optionsTitle"),
        description: asString(args.description),
        options: Array.isArray(args.options) ? args.options : [],
        multiple: args.multiple === true,
        submitLabel: asString(args.submitLabel) ?? (ctx.t ?? tDefault)("runtime.confirmSelection"),
        disabled: ctx.status !== "executing",
        // server 422 fieldErrors 就地回显（§4.2 重填闭环）：本组件消费数组形态
        // {path,message}[]——form-errors 通道为 Record，这里按组件口径转换；
        // 通道为空时不落键（props 形状与零错误回归基线一致）
        ...(formFieldErrors.has(ctx.toolCallId)
          ? { fieldErrors: toFieldErrorArray(formFieldErrors.get(ctx.toolCallId)) }
          : {}),
        onSubmit: async (selected: string[]) => {
          if (ctx.status !== "executing" || !ctx.onSubmitAction) return;
          await ctx.onSubmitAction({ kind: "submit", values: { selected }, meta: {} });
        },
        onCancel: () => {
          if (ctx.status !== "executing" || !ctx.onSubmitAction) return;
          void ctx.onSubmitAction({ kind: "cancel" });
        },
      };
    },
  });

  // ui_wizard（多步表单）：v0.9 渲染为「按步骤分组的单表单」（VaForm 摊平，
  // 步标题以字段 description 前缀携带；分步交互 UI 留 0.10 渐进升级）——
  // 语义不变：一个 L2，一次提交全部步骤值（回传校验复用 form 派生器）
  registerAgentComponent("ui_wizard", {
    component: VaForm,
    skeleton: CardSkeleton,
    progressive: true,
    interaction: {
      level: "L2",
      deriveResultSchema: (args) =>
        deriveFormResultSchema(sanitizeFormFields(flattenWizardFields(asRecord(args).steps))),
    },
    propAdapter: (rawArgs, ctx) => {
      const args = asRecord(rawArgs);
      const steps = Array.isArray(args.steps) ? args.steps : [];
      // 摊平：步标题进字段 description 前缀（用户在单表单里看到「① 步骤 — 字段说明」）
      const fields = steps.flatMap((s: any) =>
        (Array.isArray(s?.fields) ? s.fields : []).map((f: any) => ({
          ...f,
          description: `${s?.title ? `${s.title}${f.description ? `：${f.description}` : ""}` : (f.description ?? "")}`,
        }))
      );
      return {
        title: asString(args.title) ?? (ctx.t ?? tDefault)(ctx.status === "streaming" ? "runtime.wizardGenerating" : "runtime.wizardTitle"),
        description: asString(args.description),
        fields,
        submitLabel: asString(args.submitLabel) ?? (ctx.t ?? tDefault)("runtime.submitAllSteps"),
        disabled: ctx.status !== "executing",
        fieldErrors: formFieldErrors.get(ctx.toolCallId),
        onSubmit: async (values: Record<string, unknown>, editedFields: string[]) => {
          if (ctx.status !== "executing" || !ctx.onSubmitAction) return;
          await ctx.onSubmitAction({ kind: "submit", values, meta: { editedFields } });
        },
        onCancel: () => {
          if (ctx.status !== "executing" || !ctx.onSubmitAction) return;
          void ctx.onSubmitAction({ kind: "cancel" });
        },
      };
    },
  });

  // ui_data_table（结构化行采集）：可增删行 + 四型列单元格编辑；
  // 回传 values = 行对象数组（与派生 resultSchema 的 items 同形状）
  registerAgentComponent("ui_data_table", {
    component: VaDataTable,
    skeleton: CardSkeleton,
    progressive: true,
    interaction: {
      level: "L2",
      deriveResultSchema: (args) => {
        const a = asRecord(args);
        return deriveDataTableResultSchema(Array.isArray(a?.columns) ? a.columns : [], {
          minRows: typeof a?.minRows === "number" ? a.minRows : undefined,
          maxRows: typeof a?.maxRows === "number" ? a.maxRows : undefined,
        });
      },
    },
    propAdapter: (rawArgs, ctx) => {
      const args = asRecord(rawArgs);
      return {
        title: asString(args.title) ?? (ctx.t ?? tDefault)(ctx.status === "streaming" ? "runtime.tableGenerating" : "runtime.tableTitle"),
        description: asString(args.description),
        columns: Array.isArray(args.columns) ? args.columns : [],
        rows: Array.isArray(args.rows) ? args.rows : [],
        minRows: typeof args.minRows === "number" ? args.minRows : 0,
        maxRows: typeof args.maxRows === "number" ? args.maxRows : 50,
        submitLabel: asString(args.submitLabel) ?? (ctx.t ?? tDefault)("runtime.submit"),
        disabled: ctx.status !== "executing",
        // server 422 fieldErrors 就地回显（§4.2 重填闭环，行级定位）：
        // 数组形态转换同 ui_option_picker（通道空时不落键）
        ...(formFieldErrors.has(ctx.toolCallId)
          ? { fieldErrors: toFieldErrorArray(formFieldErrors.get(ctx.toolCallId)) }
          : {}),
        onSubmit: async (values: Record<string, unknown>[]) => {
          if (ctx.status !== "executing" || !ctx.onSubmitAction) return;
          await ctx.onSubmitAction({ kind: "submit", values: { values }, meta: {} });
        },
        onCancel: () => {
          if (ctx.status !== "executing" || !ctx.onSubmitAction) return;
          void ctx.onSubmitAction({ kind: "cancel" });
        },
      };
    },
  });
}

export { registry as AgentUIRegistry, CardSkeleton, CodeSkeleton, ChartSkeleton };
