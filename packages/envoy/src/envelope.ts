import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import {
  DEFAULT_POLICY,
  PolicyInputSchema,
  type PolicyInput,
  type PolicySpec,
} from "./policy.js";

/**
 * Mission Envelope 契约（envoy-design.md §3）——agent 派发任务的启动规范。
 *
 * 双口径（对齐 config-resolver 的读宽容/写严格分工）：
 * - 顶层与 mission/llm/policy/tools/channel/lineage 各段：未知键剥除放行
 *   （specVersion 主版本内的前向兼容，剥除记入 warnings）；
 * - **budget 段严格拒绝未知键**：红线"无预算不启动"不容 fail-open——
 *   旧 runner 静默丢掉新护栏字段等于跑飞。
 *
 * prompt / promptFile 恰好其一必填；workspace 必须绝对路径。
 */

export const SPEC_VERSION = "1";

const BudgetSchema = Type.Object(
  {
    /** 单轮模型-工具往返上限；与配置中心 execution.maxSteps 取 min（min-merge） */
    maxSteps: Type.Integer({ minimum: 1, maximum: 10_000 }),
    /**
     * 单轮累计 token 上限。**可缺省（2026-12-24 语义定案）**：未传 = 不设模型侧
     * 上限，走设置链 execution.maxRunTokens（0 = 不限）——控制权归部署方设置；
     * 传入则与设置值取 min（mission 可收紧不可放宽）。
     */
    maxRunTokens: Type.Optional(
      Type.Integer({ minimum: 1_000, maximum: 100_000_000 })
    ),
    /** 整轮看门狗超时；与 execution.turnTimeoutMs 取 min */
    timeoutMs: Type.Integer({ minimum: 1_000, maximum: 86_400_000 }),
    /**
     * 预算询问等待上限（毫秒；无人值守兜底出口，budget-softlanding-design §2/§6）。
     * 可缺省：未传 = 无超时（与工具审批同口径，要求派发方在环）；超时按 deny
     * 软着陆收尾（产出 completed + 完整结论摘要，非硬截断）。
     */
    escalationTimeoutMs: Type.Optional(Type.Integer({ minimum: 0, maximum: 86_400_000 })),
    /** 成本硬闸（美元）。0/缺省不允许——无预算不启动。 */
    maxCostUsd: Type.Number({ exclusiveMinimum: 0, maximum: 1_000_000 }),
  },
  { additionalProperties: false }
);

export type MissionBudget = Static<typeof BudgetSchema>;

const MissionSchema = Type.Object(
  {
    /** 任务指令正文；与 promptFile 恰好其一（运行时校验，报错带定位语义） */
    prompt: Type.Optional(Type.String({ minLength: 1, maxLength: 200_000 })),
    /** 任务指令文件（绝对路径）；长文本不进 argv/stdin 的替代通道 */
    promptFile: Type.Optional(Type.String({ minLength: 1, maxLength: 4_096 })),
    /** 工作目录即边界；必须绝对路径 */
    workspace: Type.String({ minLength: 1, maxLength: 4_096 }),
    title: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    budget: BudgetSchema,
    /**
     * 权限三档（2026-12-24：派发时设定，替代逐工具审批往返）：
     * - "auto"：未命中策略的动作自动放行（policy 追加兜底 auto 规则）
     * - "review"：未命中 → escalate 问派发方（缺省，向后兼容）
     * - "read-only"：机械移除写工具（writesWorkspace=true），只留读取面
     * 生效值受部署地板 envoy.maxPermission 钳制（min_privilege，不可放宽）。
     */
    permission: Type.Optional(
      Type.Union([Type.Literal("auto"), Type.Literal("review"), Type.Literal("read-only")])
    ),
    /** 交付断言输入（透传 server DeliverableAssertion 契约；结构由 server 侧定稿） */
    deliverables: Type.Optional(Type.Unknown()),
  },
  { additionalProperties: false }
);

export type Mission = Static<typeof MissionSchema>;

const LlmSchema = Type.Object(
  {
    /** 引用主库已注册模型档案（只读；console 配好的档案直接可用） */
    profileId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    /** 显式自带档案（CI/沙箱无共享数据目录时）；密钥经 env 注入，绝不入 envelope */
    byo: Type.Optional(
      Type.Object(
        {
          baseUrl: Type.String({ minLength: 1, maxLength: 2_048 }),
          model: Type.String({ minLength: 1, maxLength: 256 }),
          headers: Type.Optional(
            Type.Record(Type.String({ maxLength: 128 }), Type.String({ maxLength: 4_096 }), {
              maxProperties: 32,
            })
          ),
        },
        { additionalProperties: false }
      )
    ),
  },
  { additionalProperties: false }
);

const ToolsSchema = Type.Object(
  {
    /** 允许暴露的 MCP server 名白名单；缺省 = 不启用任何 MCP server */
    mcp: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 128 }), { maxItems: 64 })),
    /** 允许暴露的 skill 名白名单；"*" 表示全部 */
    skills: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 128 }), { maxItems: 256 })),
    /**
     * 额外拒绝工具名单——覆盖白名单键之一（§3.1）：只能收紧不能放宽，
     * 与配置中心 hideTools 取并集。
     */
    deny: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 128 }), { maxItems: 128 })),
  },
  { additionalProperties: false }
);

const ChannelSchema = Type.Object(
  {
    /** 终态 EnvoyReport 通道；"file" 时 reportFile 必填（运行时校验） */
    report: Type.Union([Type.Literal("stdout-json"), Type.Literal("file")]),
    reportFile: Type.Optional(Type.String({ minLength: 1, maxLength: 4_096 })),
    /** 进度通道；"stdio-ndjson" 时 stdout 变 NDJSON 事件流并接受 stdin 裁决回写 */
    progress: Type.Union([Type.Literal("none"), Type.Literal("stdio-ndjson")]),
  },
  { additionalProperties: false }
);

const LineageSchema = Type.Object(
  {
    parentSessionId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    traceId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
  },
  { additionalProperties: false }
);

/** 已知顶层键（未知键剥除放行，记 warnings） */
const TOP_LEVEL_KEYS = [
  "specVersion",
  "missionId",
  "mission",
  "llm",
  "policy",
  "tools",
  "channel",
  "resumeOf",
  "lineage",
] as const;

/** Mission Envelope 完整 schema（顶层未知键由 parseEnvelope 剥除后再校验） */
export const MissionEnvelopeSchema = Type.Object({
  specVersion: Type.String({ pattern: "^[0-9]+(\\.[0-9]+)?$", maxLength: 16 }),
  /**
   * missionId（可选，supervisor 派发时注入）：父侧内存键 / missions.db 行 id /
   * console 操作 id 三处同键——统一后观测与生命周期操作才有一致主键
   * （2026-12-24 修复双 ID 分裂：此前子进程自造 id 导致父侧操作 404）。
   * 直跑 `vuagent envoy run`（无 supervisor）时缺省，由 executor 自造。
   */
  missionId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
  mission: MissionSchema,
  llm: Type.Optional(LlmSchema),
  policy: Type.Optional(PolicyInputSchema),
  tools: Type.Optional(ToolsSchema),
  channel: Type.Optional(ChannelSchema),
  /** 续跑：引用既有 mission——载入其子会话最新 checkpoint 断点继续执行（换模型/续任务） */
  resumeOf: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
  lineage: Type.Optional(LineageSchema),
});

export type MissionEnvelope = Omit<Static<typeof MissionEnvelopeSchema>, "policy"> & {
  policy?: PolicyInput;
};

export type ParseEnvelopeOk = {
  ok: true;
  envelope: MissionEnvelope;
  policy: PolicySpec;
  /** 被剥除的未知键（前向兼容放行，调用方可记录） */
  warnings: string[];
};

export type ParseEnvelopeError = {
  ok: false;
  /** INCOMPATIBLE_SPEC_VERSION → exit 4；INVALID_SPEC → exit 4 */
  code: "INCOMPATIBLE_SPEC_VERSION" | "INVALID_SPEC";
  errors: string[];
};

export type ParseEnvelopeResult = ParseEnvelopeOk | ParseEnvelopeError;

function stripUnknownKeys(
  raw: Record<string, unknown>,
  known: readonly string[],
  path: string,
  warnings: string[]
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(raw)) {
    // 显式 undefined 按缺失处理（JSON 本就无 undefined；JS 调用方的便捷写法归一到 absent 语义）
    if (raw[key] === undefined) continue;
    if (known.includes(key)) {
      out[key] = raw[key];
    } else {
      warnings.push(`${path}.${key}（未知键已剥除，主版本内前向兼容）`);
    }
  }
  return out;
}

/** 主版本一致即兼容（"1.1" vs "1"），对齐 server 协议协商口径 */
function isCompatibleSpecVersion(raw: string): boolean {
  return raw.split(".")[0] === SPEC_VERSION.split(".")[0];
}

function formatValueErrors(path: string, errors: unknown[]): string[] {
  return errors.map((e) => `${path}: ${JSON.stringify(e)}`);
}

/**
 * envelope 解析：specVersion 协商 → 未知键剥除（budget 除外，严格）→ 逐段校验。
 * 永不抛异常——调用方（CLI/执行器）据 ok 与 code 决定 exit 4 出口。
 */
export function parseEnvelope(raw: unknown): ParseEnvelopeResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, code: "INVALID_SPEC", errors: ["envelope 必须是 JSON 对象"] };
  }
  const obj = raw as Record<string, unknown>;
  const warnings: string[] = [];

  // 1) specVersion 先于一切（未提供 = 旧调用方，按不兼容处理，fail-closed）
  const specVersion = obj.specVersion;
  if (typeof specVersion !== "string" || !isCompatibleSpecVersion(specVersion)) {
    return {
      ok: false,
      code: "INCOMPATIBLE_SPEC_VERSION",
      errors: [
        `specVersion 不兼容：got ${JSON.stringify(specVersion ?? null)}, supported major ${SPEC_VERSION}`,
      ],
    };
  }

  // 2) 顶层未知键剥除
  const cleaned = stripUnknownKeys(obj, TOP_LEVEL_KEYS, "envelope", warnings);

  // 3) mission 段：剥未知键后校验（budget 在 mission 内且严格——先剥 mission 未知键，再对 budget 原样严检）
  const rawMission = cleaned.mission;
  if (typeof rawMission !== "object" || rawMission === null || Array.isArray(rawMission)) {
    return { ok: false, code: "INVALID_SPEC", errors: ["envelope.mission 必须是对象"] };
  }
  const missionCleaned = stripUnknownKeys(
    rawMission as Record<string, unknown>,
    ["prompt", "promptFile", "workspace", "title", "budget", "permission", "deliverables"],
    "envelope.mission",
    warnings
  );

  // prompt/promptFile 恰好其一
  const hasPrompt = typeof missionCleaned.prompt === "string" && missionCleaned.prompt.length > 0;
  const hasPromptFile =
    typeof missionCleaned.promptFile === "string" && missionCleaned.promptFile.length > 0;
  if (hasPrompt === hasPromptFile) {
    return {
      ok: false,
      code: "INVALID_SPEC",
      errors: ["envelope.mission.prompt 与 promptFile 必须恰好提供其一"],
    };
  }
  // workspace 绝对路径（POSIX / 与 Windows 盘符两种形态）
  const workspace = missionCleaned.workspace;
  const isAbsolute =
    typeof workspace === "string" &&
    (workspace.startsWith("/") || /^[A-Za-z]:[\\/]/.test(workspace));
  if (!isAbsolute) {
    return {
      ok: false,
      code: "INVALID_SPEC",
      errors: [`envelope.mission.workspace 必须是绝对路径: ${JSON.stringify(workspace ?? null)}`],
    };
  }
  if (!Value.Check(MissionSchema, missionCleaned)) {
    return {
      ok: false,
      code: "INVALID_SPEC",
      errors: formatValueErrors("envelope.mission", [...Value.Errors(MissionSchema, missionCleaned)]),
    };
  }

  // 4) 可选段：对象段剥未知键后校验；budget 已随 MissionSchema 严检（未知键在此已被 Value.Errors 捕获）
  const result: Record<string, unknown> = {
    specVersion,
    ...(typeof cleaned.missionId === "string" ? { missionId: cleaned.missionId } : {}),
    ...(typeof cleaned.resumeOf === "string" ? { resumeOf: cleaned.resumeOf } : {}),
    mission: missionCleaned,
  };

  const objectSections = [
    ["llm", cleaned.llm, LlmSchema],
    ["tools", cleaned.tools, ToolsSchema],
    ["channel", cleaned.channel, ChannelSchema],
    ["lineage", cleaned.lineage, LineageSchema],
  ] as const;
  for (const [name, value, schema] of objectSections) {
    if (value === undefined) continue;
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return { ok: false, code: "INVALID_SPEC", errors: [`envelope.${name} 必须是对象`] };
    }
    const stripped = stripUnknownKeys(
      value as Record<string, unknown>,
      Object.keys(schema.properties),
      `envelope.${name}`,
      warnings
    );
    if (!Value.Check(schema, stripped)) {
      return {
        ok: false,
        code: "INVALID_SPEC",
        errors: formatValueErrors(`envelope.${name}`, [...Value.Errors(schema, stripped)]),
      };
    }
    result[name] = stripped;
  }

  // 4b) policy 段：Union（inline | ref），成员自带 additionalProperties: false
  // ——不剥键，未知键走严格拒绝（fail-closed）
  if (cleaned.policy !== undefined) {
    if (!Value.Check(PolicyInputSchema, cleaned.policy)) {
      return {
        ok: false,
        code: "INVALID_SPEC",
        errors: formatValueErrors("envelope.policy", [
          ...Value.Errors(PolicyInputSchema, cleaned.policy),
        ]),
      };
    }
    result.policy = cleaned.policy;
  }

  // 5) 跨字段运行时校验：channel.report="file" 时 reportFile 必填
  const channel = result.channel as
    | { report: "stdout-json" | "file"; reportFile?: string; progress: "none" | "stdio-ndjson" }
    | undefined;
  if (channel?.report === "file" && !channel.reportFile) {
    return {
      ok: false,
      code: "INVALID_SPEC",
      errors: ['envelope.channel.report="file" 时必须提供 reportFile'],
    };
  }

  // 6) 策略归一：未声明 → DEFAULT_POLICY（红线 fail-closed）
  const policyInput = result.policy as PolicyInput | undefined;
  const policy: PolicySpec = policyInput
    ? "inline" in policyInput
      ? policyInput.inline
      : { ...DEFAULT_POLICY } // ref 形态：本层只定契约，预注册解析在 TASK-153 引擎侧
    : DEFAULT_POLICY;

  return {
    ok: true,
    envelope: result as unknown as MissionEnvelope,
    policy,
    warnings,
  };
}
