import { Type } from "@sinclair/typebox";
import type { HarnessTool, ToolExecutionContext } from "../../core/types.js";
import type { ActionResponse } from "../../core/action-hub.js";
import type {
  MissionSupervisor,
  MissionSupervisorError,
} from "../../core/mission-supervisor.js";

/**
 * Envoy 编排工具组（envoy-orchestration-p1-design.md §1）：
 * 父会话 agent 派发/统筹/答复特使的七件套。
 *
 * - dispatch_mission 默认 async（立即返回 missionId）——agent 统筹主循环：
 *   check_missions 信箱出口（询问/新终态非阻塞收取），suspended 即
 *   「特使询问」进入父上下文，agent 调 answer_mission 裁决（note 携带指导语，
 *   顺管道写进子任务上下文——「主动答复」的实现机制）。
 * - await:true 为简化模式：子 escalate 经父 ActionHub 挂起卡转人工兜底。
 * - tighten-only 默认策略：未传 policy → 全 deny（只读工具 requiresApproval=false
 *   天然可用，无需规则）；父传规则只能收紧面，放宽面靠 answer 答复（拍板④）。
 * - 全组 requiresApproval=false：派发/统筹动作本身由本组注册（配置显隐）授权，
 *   子任务内的危险动作由子任务策略治理——两层互不越权。
 * - 无删除工具：mission 记录是审计事实源，删除仅 console 人（设计拍板）。
 */

export interface MissionToolsDeps {
  supervisor: MissionSupervisor;
  /** 父会话当前模型档案 id（特使缺省继承父会话模型用；未传则不继承） */
  getSessionModelProfile?: (sessionId: string) => Promise<string | undefined>;
  /** 已配置模型档案清单（list_models 工具数据面；密钥由调用方剥离） */
  listModelProfiles?: () => Promise<
    Array<{ id: string; name: string; provider: string; model: string; apiKey?: string }>
  >;
}

const BUDGET_DEFAULTS = {
  maxSteps: 30,
  timeoutMs: 1_800_000,
  maxCostUsd: 2,
  // maxRunTokens 无默认（2026-12-24 语义定案）：未传 = 不设模型侧上限，
  // 走设置链 execution.maxRunTokens（0 = 不限）——控制权归部署方设置
};


type PolicyArg = {
  default?: "deny";
  rules?: Array<{
    id?: string;
    tools: string[];
    commandPrefix?: string[];
    decision: "auto" | "deny" | "escalate";
  }>;
};

function compilePolicy(policy: PolicyArg | undefined): Record<string, unknown> {
  // tighten-only 默认：无策略 = 全 deny；模型传规则仅追加收紧/升级面
  if (!policy) return { default: "deny", rules: [], escalation: { onTimeout: "deny" } };
  for (const [i, rule] of (policy.rules ?? []).entries()) {
    if (!Array.isArray(rule.tools) || rule.tools.length === 0) {
      throw new Error(`policy.rules[${i}].tools 必须是非空字符串数组`);
    }
    if (!["auto", "deny", "escalate"].includes(rule.decision)) {
      throw new Error(`policy.rules[${i}].decision 非法: ${String(rule.decision)}`);
    }
  }
  return {
    default: policy.default ?? "deny",
    ...(policy.rules ? { rules: policy.rules } : {}),
    escalation: { onTimeout: "deny" },
  };
}

function compileBudget(budget: Record<string, unknown> | undefined): Record<string, number> {
  const out: Record<string, number> = { ...BUDGET_DEFAULTS };
  if (budget) {
    for (const key of Object.keys(BUDGET_DEFAULTS)) {
      const v = budget[key];
      if (typeof v === "number" && Number.isFinite(v) && v > 0) out[key] = v;
    }
    // maxRunTokens：模型显式传入才进 envelope（未传 = 走设置链，不设模型侧上限）
    const tokens = budget.maxRunTokens;
    if (typeof tokens === "number" && Number.isFinite(tokens) && tokens >= 1_000) {
      out.maxRunTokens = tokens;
    }
    // escalationTimeoutMs：0 是合法语义（无超时），独立于「v>0 才生效」的默认值填充链
    const escTimeout = budget.escalationTimeoutMs;
    if (typeof escTimeout === "number" && Number.isFinite(escTimeout) && escTimeout >= 0) {
      out.escalationTimeoutMs = escTimeout;
    }
  }
  return out;
}

function compileEnvelope(
  args: Record<string, unknown>,
  ctx: ToolExecutionContext,
  budget: Record<string, number>,
  inheritedModelProfileId?: string
): Record<string, unknown> {
  const workspace = typeof args.workspace === "string" && args.workspace
    ? args.workspace
    : ctx.workspace.rootPath; // 拍板②：缺省继承父会话工作区
  const policy = compilePolicy(args.policy as PolicyArg | undefined);
  return {
    specVersion: "1",
    mission: {
      prompt: String(args.prompt ?? ""),
      workspace,
      ...(typeof args.title === "string" && args.title ? { title: args.title } : {}),
      budget,
      ...(typeof args.permission === "string" &&
      ["auto", "review", "read-only"].includes(args.permission)
        ? { permission: args.permission }
        : {}),
    },
    // LLM 来源：显式 modelProfileId 优先，缺省继承父会话当前档（同款模型直觉）
    ...(typeof args.modelProfileId === "string" && args.modelProfileId
      ? { llm: { profileId: args.modelProfileId } }
      : inheritedModelProfileId
        ? { llm: { profileId: inheritedModelProfileId } }
        : {}),
    policy: { inline: policy },
    ...(Array.isArray(args.mcp) && args.mcp.length > 0
      ? { tools: { mcp: args.mcp } }
      : {}),
    lineage: { parentSessionId: ctx.sessionId },
  };
}

function errResult(error: unknown): Record<string, unknown> {
  const message = error instanceof Error ? error.message : String(error);
  return { isError: true, error: message };
}

const MISSION_ID_PARAM = Type.String({ minLength: 1, description: "missionId" });

const PROMPT_PARAM = Type.String({
  minLength: 1,
  maxLength: 100_000,
  description:
    "特使的任务指令（自包含：目标、边界、完成标准）。特使看不到本会话上下文，" +
    "需要的背景必须写全（仓库路径、约束、期望产出）。" +
    "结论契约：完成标准里要求特使把中间发现持续落盘（产物文件），" +
    "并用 finish_task 的 summary 写全结论与产物路径——预算截断时这是唯一可回收的产出。",
});
const TITLE_PARAM = Type.Optional(
  Type.String({ maxLength: 120, description: "观测面显示用标题" })
);
const WORKSPACE_PARAM = Type.Optional(
  Type.String({ description: "特使工作目录；缺省继承当前会话工作区" })
);
const BUDGET_PARAM = Type.Optional(
  Type.Object(
    {
      maxSteps: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000 })),
      maxRunTokens: Type.Optional(Type.Integer({ minimum: 1000 })),
      // 对齐 kernel watchdog 钳制（30s..1h）：schema 广告值 = 运行时生效值
      timeoutMs: Type.Optional(Type.Integer({ minimum: 30_000, maximum: 3_600_000 })),
      maxCostUsd: Type.Optional(Type.Number({ exclusiveMinimum: 0 })),
      // 预算询问等待上限（毫秒）：0 = 无超时（要求派发方在环）；
      // 显式设置时超时按 deny 软着陆（无人值守兜底出口）
      escalationTimeoutMs: Type.Optional(Type.Integer({ minimum: 0, maximum: 86_400_000 })),
    },
    {
      description:
        "预算（子任务硬闸）。必填项缺省值：maxSteps=30、timeoutMs=1800000（30 分钟）、" +
        "maxCostUsd=2；maxRunTokens 未传 = 走设置链（0=不限）。timeoutMs 生效域 30s..1h（kernel 钳制）。" +
        "预计步数/耗时/成本超过默认值的任务（批量检查、多方案探索等）务必显式传入更大上限。" +
        "预算用到约 80% 时特使会询问追加：approve 携带 budget 原地续跑，deny 优雅收尾；" +
        "硬线兜底才截断（截断后仍可 resumeOf 断点续跑）"
    }
  )
);
/** 权限三档（与 kernel permissionMode 同值域；派发时设定，特使级生效） */
/** 特使编排工具权威名单（envoy 子进程 registry 移除依据——禁止嵌套派发） */
export const MISSION_TOOL_NAMES: ReadonlySet<string> = new Set([
  "dispatch_mission",
  "check_missions",
  "get_missions",
  "answer_mission",
  "get_mission_report",
  "pause_mission",
  "resume_mission",
  "cancel_mission",
]);

const PERMISSION_PARAM = Type.Optional(
  Type.Union([Type.Literal("auto"), Type.Literal("review"), Type.Literal("read-only")], {
    description:
      "权限三档（缺省 review）：auto = 未命中策略的动作自动放行（适合可信只读调研等高频场景，" +
      "免去逐工具审批往返）；review = 未命中 escalate 问派发方；read-only = 机械移除写工具只留读取面。" +
      "生效值受设置中心 envoy.maxPermission 地板钳制（不可放宽）。",
  })
);

const POLICY_PARAM = Type.Optional(
  Type.Object(
    {
      default: Type.Optional(Type.Literal("deny")),
      rules: Type.Optional(
        Type.Array(
          Type.Object({
            id: Type.Optional(Type.String()),
            tools: Type.Array(Type.String(), { minItems: 1 }),
            commandPrefix: Type.Optional(Type.Array(Type.String(), { minItems: 1 })),
            decision: Type.Union([
              Type.Literal("auto"),
              Type.Literal("deny"),
              Type.Literal("escalate"),
            ]),
          })
        )
      ),
    },
    {
      description:
        "特使审批策略（缺省全 deny，只读工具天然可用）。" +
        "escalate = 询问回流到本会话（answer_mission 裁决）。",
    }
  )
);
const MCP_PARAM = Type.Optional(
  Type.Array(Type.String(), { description: "允许特使使用的 MCP server 名白名单" })
);

export function createMissionOrchestrationTools(deps: MissionToolsDeps): HarnessTool[] {
  const dispatchTool: HarnessTool = {
    name: "dispatch_mission",
    description:
      "派发一个特使（独立子进程 agent）执行自包含任务，立即返回 missionId。" +
      "特使拥有与本会话相同的工具面与配置，但审批由 policy 治理（缺省全 deny，" +
      "只读工具可用）；escalate 的询问会回流到本会话（无超时等待，挂起直到派发方答复后继续）；" +
      "适合可并行的独立子任务（调研、批量检查、多方案探索）。" +
      "派发后事件由系统自动推送（无需轮询）；可用 check_missions 按需查看，" +
      "询问用 answer_mission 答复（note 携带指导语写进特使上下文）。" +
      "预算软着陆：特使预算用到约 80% 时会发预算询问（budget_request）——" +
      "answer_mission approve 携带 budget（patch 后绝对上限）原地续跑，" +
      "或 deny 让它立即优雅收尾（completed + 完整结论摘要），硬线兜底才截断。" +
      "权限三档（permission，缺省 review）：高频只读调研场景用 auto 免逐工具审批；" +
      "敏感操作场景用 review；read-only 只留读取面。" +
      "模型（modelProfileId，缺省继承父会话当前模型）——特使与派发方同款模型。"+
      "续跑（resumeOf）：特使因 429/限流/预算耗尽/超时等中断时，换 modelProfileId（可选）" +
      "并引用原 missionId，从 checkpoint 断点继续执行、已完成工作不重做。"+
      "策略提示：未命中白名单动作的兜底行为二选一——①permission 档位（推荐，" +
      'auto=自动放行 / review=询问派发方，显式声明时覆盖 policy 里的 ["*"] 兜底规则）；' +
      '②policy 兜底规则（未声明 permission 时生效）。' +
      "commandPrefix 按 | / && / ; / 换行 分段校验每段首词；" +
      "无人值守场景可用 budget.escalationTimeoutMs 设预算询问等待上限（超时按 deny 软着陆）。",
    parameters: Type.Object({
      prompt: PROMPT_PARAM,
      title: TITLE_PARAM,
      workspace: WORKSPACE_PARAM,
      budget: BUDGET_PARAM,
      policy: POLICY_PARAM,
      mcp: MCP_PARAM,
      permission: PERMISSION_PARAM,
      modelProfileId: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: 128,
          description:
            "特使使用的模型档案 id（设置-模型供应商中配置）。缺省继承父会话当前模型；" +
            "父会话未指定时回落主库默认档案。",
        })
      ),
    }),
    riskLevel: "medium",
    requiresApproval: false,
    writesWorkspace: false,
    category: "control",
    deferrable: false,
    execute: async (ctx) => {
      const args = (ctx.args ?? {}) as Record<string, unknown>;
      let envelope: Record<string, unknown>;
      try {
        const explicitProfile = typeof args.modelProfileId === "string" && args.modelProfileId;
        const inheritedProfile = explicitProfile
          ? undefined
          : ctx.sessionId
            ? await deps.getSessionModelProfile?.(ctx.sessionId)
            : undefined;
        envelope = compileEnvelope(
          args,
          ctx,
          compileBudget(args.budget as Record<string, unknown> | undefined),
          inheritedProfile
        );
      } catch (err) {
        return errResult(err);
      }
      // 续跑引用（顶层字段）：换模型/续任务时指向原 mission
      if (typeof args.resumeOf === "string" && args.resumeOf) {
        envelope.resumeOf = args.resumeOf;
      }

      let missionId: string;
      try {
        missionId = deps.supervisor.dispatch(JSON.stringify(envelope), {
          title: typeof args.title === "string" ? args.title : undefined,
          parentSessionId: ctx.sessionId,
        });
      } catch (err) {
        return errResult(err);
      }

      return {
        missionId,
        status: "dispatched",
        hint:
          "特使已派发。事件（询问/完成）由系统自动推送——无需轮询等待；" +
          "check_missions 可按需查看当前状态，get_missions 查看台账。" +
          "现在可继续主任务，或在无其他工作时正常收尾（事件到达会自动开新轮次）。",
      };
    },
  };

  const listTool: HarnessTool = {
    name: "get_missions",
    description: "查看本会话派出的全部特使台账（状态/标题/未决询问）。",
    parameters: Type.Object({}),
    riskLevel: "low",
    requiresApproval: false,
    writesWorkspace: false,
    category: "control",
    execute: async (ctx) => {
      const mine = deps.supervisor
        .list()
        .filter((s) => !ctx.sessionId || s.parentSessionId === ctx.sessionId);
      return {
        missions: mine.map((s) => ({
          missionId: s.missionId,
          title: s.title,
          status: s.status,
          pendingAnswer: s.escalations.some((e) => !e.resolved),
          sessionId: s.sessionId,
        })),
      };
    },
  };

  const checkTool: HarnessTool = {
    name: "check_missions",
    description:
      "按需查看特使事件信箱的自上次检查以来的新增事件：待裁决询问（answer_mission 答复）、" +
      "新终态（含 report 摘要）、暂停。瞬时返回，不阻塞。" +
      "事件推送由系统负责（特使事件到达会自动开新轮次通知你）——本工具用于按需快照：" +
      "刚派发后确认状态、或答复后查看是否还有其他询问；**不要周期性轮询**。",
    parameters: Type.Object({}),
    riskLevel: "low",
    requiresApproval: false,
    writesWorkspace: false,
    category: "control",
    execute: async (ctx) => {
      const box = deps.supervisor.check(ctx.sessionId);
      return {
        ...box,
        hint:
          box.pendingAnswers.length > 0
            ? box.pendingAnswers.some((p) => p.tool === "budget_request")
              ? "有特使预算询问：answer_mission approve 携带 budget（patch 后绝对上限）原地续跑，或 deny 优雅收尾"
              : "有特使在询问：逐个 answer_mission 裁决（note 可携带指导语）"
            : box.newlySettled.length > 0
              ? "有特使完成：report 摘要在各自条目中；摘要不够用时 get_mission_report 拿完整结论与产物路径（不要查数据库）"
              : "暂无新事件。不要继续轮询本工具：特使有新事件时系统会自动开新轮次通知你。现在请继续主任务或正常收尾（finish_task）。",
      };
    },
  };

  const listModelsTool: HarnessTool = {
    name: "list_models",
    description:
      "查询已配置的模型档案清单（id/名称/供应商/模型名）——dispatch_mission 的 " +
      "modelProfileId 取值来源；current 标注本会话当前使用的档案。" +
      "只读、无审批；apiKey 永不出现在结果中。",
    parameters: Type.Object({}),
    riskLevel: "low",
    requiresApproval: false,
    writesWorkspace: false,
    category: "control",
    deferrable: false,
    execute: async (ctx) => {
      if (!deps.listModelProfiles) return errResult(new Error("模型档案查询未接入"));
      const profiles = await deps.listModelProfiles();
      const current = ctx.sessionId
        ? await deps.getSessionModelProfile?.(ctx.sessionId)
        : undefined;
      return {
        current: current ?? null,
        models: profiles.map((p) => ({
          id: p.id,
          name: p.name,
          provider: p.provider,
          model: p.model,
          ...(current === p.id ? { current: true } : {}),
        })),
      };
    },
  };

  const reportTool: HarnessTool = {
    name: "get_mission_report",
    description:
      "读取单个特使的完整结论报告（结论契约消费面）：status/finishReason/summary/artifacts 产物清单/" +
      "metrics/error。内存命中瞬时返回；server 重启等场景回落 missions.db（持久真值）。" +
      "用于通知摘要不够用、需要完整结论与产物路径时——替代手工查询数据库。" +
      "预算耗尽的特使 summary 可能为空（截断前未走收尾）——此时不要翻库，" +
      "优先 resumeOf 断点续跑让它补交总结；产物文件（artifacts）通常仍有效。",
    parameters: Type.Object({
      missionId: MISSION_ID_PARAM,
    }),
    riskLevel: "low",
    requiresApproval: false,
    writesWorkspace: false,
    category: "control",
    deferrable: false,
    execute: async (ctx) => {
      const args = (ctx.args ?? {}) as Record<string, unknown>;
      const missionId = String(args.missionId ?? "");
      if (!missionId) return errResult(new Error("missionId 必填"));
      // 属主校验：仅能读取本会话派发的特使报告（防跨会话读取）
      const report = await deps.supervisor.readReport(missionId, ctx.sessionId);
      if (!report) return errResult(new Error(`未知 mission：${missionId}`));
      return report;
    },
  };

  const answerTool: HarnessTool = {
    name: "answer_mission",
    description:
      "答复特使的询问：approve 放行 / deny 拒绝；note 会写进特使上下文（传递指导语）。" +
      "预算询问（budget_request，询问内容含已用/限额明细）二选一：approve 携带 budget " +
      "（patch 后的绝对上限）让特使原地续跑——已完成工作零浪费；deny 让它立即优雅收尾" +
      "（产出 completed + 完整结论摘要）。答复后用 check_missions 继续统筹。",
    parameters: Type.Object({
      missionId: MISSION_ID_PARAM,
      actionId: Type.String({ description: "询问的 actionId（check_missions 返回）" }),
      decision: Type.Union([Type.Literal("approve"), Type.Literal("deny")]),
      note: Type.Optional(
        Type.String({ maxLength: 2_000, description: "指导语（写进特使上下文）" })
      ),
      budget: Type.Optional(
        Type.Object(
          {
            maxSteps: Type.Optional(Type.Integer({ minimum: 1, maximum: 1_000 })),
            maxRunTokens: Type.Optional(Type.Integer({ minimum: 1_000 })),
            timeoutMs: Type.Optional(Type.Integer({ minimum: 10_000, maximum: 86_400_000 })),
            maxCostUsd: Type.Optional(Type.Number({ exclusiveMinimum: 0 })),
          },
          {
            description:
              "预算追加载荷（仅 budget_request 询问）：patch 后的绝对上限（非相对增量），" +
              "approve 时携带；deny 时无需此参数",
          }
        )
      ),
    }),
    riskLevel: "medium",
    requiresApproval: false,
    writesWorkspace: false,
    category: "control",
    execute: async (ctx) => {
      const args = (ctx.args ?? {}) as {
        missionId?: string;
        actionId?: string;
        decision?: "approve" | "deny";
        note?: string;
        budget?: Record<string, unknown>;
      };
      if (!args.missionId || !args.actionId || !args.decision) {
        return errResult(new Error("missionId / actionId / decision 必填"));
      }
      // budget 载荷仅预算询问可携带（防误用——非预算询问带 budget 语义不明，fail-fast）
      if (args.budget) {
        const escalation = deps.supervisor
          .get(args.missionId)
          ?.escalations.find((a) => a.actionId === args.actionId && !a.resolved);
        if (escalation && escalation.tool !== "budget_request") {
          return errResult(
            new Error("budget 参数仅用于预算询问（budget_request）；工具审批请只用 decision/note")
          );
        }
      }
      const ok = deps.supervisor.answer(
        args.missionId,
        args.actionId,
        args.decision,
        args.note,
        args.budget as ActionResponse["budgetPatch"] | undefined
      );
      return ok
        ? { answered: true, decision: args.decision, hint: "check_missions 继续统筹" }
        : errResult(new Error("未找到未决询问（可能已裁决或 mission 不存在）"));
    },
  };

  const lifecycle = (
    name: "pause_mission" | "resume_mission" | "cancel_mission",
    run: (supervisor: MissionSupervisor, missionId: string) => void,
    description: string
  ): HarnessTool => ({
    name,
    description,
    parameters: Type.Object({ missionId: MISSION_ID_PARAM }),
    riskLevel: "medium",
    requiresApproval: false,
    writesWorkspace: false,
    category: "control",
    execute: async (ctx) => {
      const { missionId } = (ctx.args ?? {}) as { missionId?: string };
      if (!missionId) return errResult(new Error("missionId 必填"));
      try {
        run(deps.supervisor, missionId);
        return { ok: true, missionId, status: deps.supervisor.get(missionId)?.status };
      } catch (err) {
        return errResult(err);
      }
    },
  });

  return [
    dispatchTool,
    checkTool,
    listTool,
    answerTool,
    reportTool,
    listModelsTool,
    lifecycle(
      "pause_mission",
      (sup, id) => sup.pause(id),
      "暂停特使（进程级冻结，预算计时一并暂停；POSIX；Windows 不可用）"
    ),
    lifecycle("resume_mission", (sup, id) => sup.resume(id), "恢复已暂停的特使"),
    lifecycle(
      "cancel_mission",
      (sup, id) => sup.cancel(id),
      "取消特使（优雅收尾，落 cancelled）——卡死/跑偏的特使由本工具回收"
    ),
  ];
}

export type { MissionSupervisorError };
