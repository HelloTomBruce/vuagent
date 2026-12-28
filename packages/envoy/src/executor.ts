import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import {
  createHarnessServer,
  WorkspaceRepository,
  type AgentTurnRequest,
  type BudgetGate,
  type BudgetGateDecision,
  type BudgetUsageSnapshot,
  type IModelDriver,
  type ModelProfileEntity,
} from "@vuagent/server";
import {
  ENVOY_EXIT_CODES,
  parseEnvelope,
  resolveEffectiveBudget,
  resolveEffectiveLlm,
  makeTightenOnlyConfigResolver,
  PolicyActionHub,
  RoutingStorageDriver,
  StdioChannel,
  createEnvoyDataLayer,
  serializeReport,
  type ConfigResolverLike,
  type PolicySpec,
  type EnvoyReport,
  type EnvoyDataLayer,
  type FinishReason,
  type MissionEnvelope,
  type ReportStatus,
} from "./index.js";

/**
 * 单进程执行器（envoy-design.md §5 P0 主形态）：
 * eval runner 同款组装口径（createHarnessServer + storageDriver 注入），
 * 零端口零监听；驱动 API = executionHub.startOrAttachTurn + 事件回调。
 *
 * 与 eval 的两点关键差异：
 * - storageDriver = RoutingStorageDriver（配置/档案读主库、会话落 missions.db）；
 * - actionHub = PolicyActionHub（策略裁决而非自动批准）。
 */

export interface RunMissionOptions {
  /** envelope JSON 全文（CLI 从 --spec 文件或 stdin 读入） */
  specText: string;
  /** 数据目录（missions.db = <dataDir>/missions.db） */
  dataDir: string;
  /** server 主库路径（配置继承 + LLM 档案；缺省 = 无继承，CI 裸奔口径） */
  mainDbPath?: string;
  /** MCP server 配置文件路径（envelope.tools.mcp 白名单过滤落点由执行器生成） */
  mcpConfigPath?: string;
  /** 缺省 process.stdout（测试注入内存流） */
  stdout?: NodeJS.WritableStream;
  /** 缺省 process.stderr（测试注入内存流） */
  stderr?: NodeJS.WritableStream;
  /** undefined = 无双向通道（审批全走策略即时裁决/超时） */
  stdin?: NodeJS.ReadableStream | undefined;
  /** SIGINT/SIGTERM 联动（CLI 侧挂；缺省无） */
  signal?: AbortSignal;
  /** 测试注入：mock 模型驱动（agent-loop 直信任口径同 eval runner） */
  modelDriver?: IModelDriver;
}

export interface RunMissionResult {
  exitCode: number;
  report?: EnvoyReport;
  errors: string[];
}
const ENVOY_PROVIDER_KEY_ENV = "VUAGENT_ENVOY_PROVIDER_KEY";

/** status → exit code（envoy-design.md §4.1 粗路由） */
function exitCodeForStatus(status: ReportStatus): number {
  switch (status) {
    case "completed":
      return ENVOY_EXIT_CODES.COMPLETED;
    case "failed":
      return ENVOY_EXIT_CODES.FAILED;
    case "budget_exhausted":
      return ENVOY_EXIT_CODES.BUDGET_EXHAUSTED;
    case "approval_denied":
      return ENVOY_EXIT_CODES.APPROVAL_DENIED;
    case "cancelled":
      return ENVOY_EXIT_CODES.CANCELLED;
  }
}

/** envelope 交付断言期望（mission.deliverables.paths：相对 workspace 必须存在的文件） */
interface DeliverableExpectation {
  paths?: string[];
}

/**
 * 交付断言契约（结构与 server AgentLoopServices.deliverableAssertion 对齐）。
 * server 未公开导出该类型（index 无 finish-task 出口），envoy 本地结构等价定义
 * ——注入走运行时回填，形状由 AgentLoopServices 消费端校验。
 */
export interface EnvoyDeliverableAssertionInput {
  args: Partial<{ summary?: string; deliverables?: Array<{ kind: string; ref?: string }> }>;
  content: string;
  cardCount: number;
  stepCount: number;
}

export type EnvoyDeliverableVerdict = { ok: true } | { ok: false; reason: string };

export type EnvoyDeliverableAssertion = (
  input: EnvoyDeliverableAssertionInput
) => EnvoyDeliverableVerdict;

/** 内核默认断言的本地等价实现（防空跑最小守卫：非空正文或至少一张卡片） */
export const envoyDefaultDeliverableAssertion: EnvoyDeliverableAssertion = (input) => {
  const hasContent = String(input.content ?? "").trim().length > 0;
  const hasCards = input.cardCount > 0;
  if (hasContent || hasCards) return { ok: true };
  return {
    ok: false,
    reason:
      "本轮没有产生任何实质性输出（正文为空且无任何卡片/工具产物）。请继续执行任务、产出用户可见的结果，而不是空转收尾。",
  };
};

function makeEnvoyDeliverableAssertion(
  workspace: string,
  expectation: DeliverableExpectation | undefined,
  /** 审批挂起查询（安全网：finish_task 前检查是否还有未决审批） */
  getPendingApprovalCount: () => number
): EnvoyDeliverableAssertion {
  const requiredPaths = expectation?.paths ?? [];
  return (input) => {
    // 第零层：未决审批安全网——命令还没批下来就宣告完成 = 过早收尾
    const pendingCount = getPendingApprovalCount();
    if (pendingCount > 0) {
      return {
        ok: false,
        reason:
          `还有 ${pendingCount} 条命令待审批，不能宣告完成。` +
          `请等待审批结果（审批通过后会自动继续执行），` +
          `或先取消不再需要的命令（通过后续步骤告知派发方），再重新收尾。`,
      };
    }
    // 第一层：内核默认断言（非空正文 / 卡片——防空跑）
    const base = envoyDefaultDeliverableAssertion(input);
    if (!base.ok) return base;
    // 第二层：信封期望（声明的交付路径必须真实存在于工作区）
    for (const rel of requiredPaths) {
      const abs = path.resolve(workspace, rel);
      if (!fs.existsSync(abs)) {
        return {
          ok: false,
          reason: `交付断言失败：声明的交付物 "${rel}" 在工作区中不存在`,
        };
      }
    }
    return { ok: true };
  };
}

/** MCP 白名单过滤：从主 mcp.json 生成仅含白名单 server 的临时配置（P0 收紧通道） */
async function resolveMcpConfigPath(
  mcpConfigPath: string | undefined,
  allowlist: string[] | undefined
): Promise<string | undefined> {
  if (!mcpConfigPath || !fs.existsSync(mcpConfigPath)) return undefined;
  // TASK-165：白名单起步——envelope.tools.mcp 缺省 = 不启用任何 MCP server（schema 契约）
  if (!allowlist || allowlist.length === 0) return undefined;
  let raw: { mcpServers?: Record<string, unknown> };
  try {
    raw = JSON.parse(await fsp.readFile(mcpConfigPath, "utf8")) as { mcpServers?: Record<string, unknown> };
  } catch {
    return undefined; // mcp.json 损坏 → 不启用 MCP（诚实降级而非崩溃）
  }
  const servers = raw.mcpServers ?? {};
  const filtered = Object.fromEntries(
    Object.entries(servers).filter(([name]) => allowlist.includes(name))
  );
  const tmpDir = await fsp.mkdtemp(path.join(tempRoot(), "envoy-mcp-"));
  const tmpPath = path.join(tmpDir, "mcp.json");
  // mode 0o600：MCP 配置可能含 auth tokens（共享系统防其他用户读取）
  await fsp.writeFile(tmpPath, JSON.stringify({ mcpServers: filtered }), { encoding: "utf8", mode: 0o600 });
  return tmpPath;
}

function tempRoot(): string {
  return process.env.TMPDIR || process.env.TEMP || "/tmp";
}

/**
 * 无主库（CI 裸奔）时的 BYO 档案：字段来自信封，密钥走 env——不发明密钥。
 * 已知限制：provider 硬编码 "openai"（OpenAI 兼容协议）——Anthropic 原生端点
 * 需走 ② profileId 引用主库档案路径。后续可从 envelope.llm.byo.provider 扩展。
 */
function byoProfileWithoutMainDb(llm: MissionEnvelope["llm"]): ModelProfileEntity | undefined {
  const byo = llm?.byo;
  if (!byo) return undefined;
  const apiKey = process.env[ENVOY_PROVIDER_KEY_ENV];
  return {
    id: "envoy-byo",
    name: `envoy-byo:${byo.model}`,
    provider: "openai",
    model: byo.model,
    baseUrl: byo.baseUrl,
    ...(apiKey ? { apiKey } : {}),
    parameters: {},
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

/** 权限三档特权序：read-only(0) < review(1) < auto(2)——地板取更严者 */
const PERMISSION_ORDER: Record<string, number> = { "read-only": 0, review: 1, auto: 2 };

export function clampToFloor(mode: string, floor: string | undefined): string {
  if (!floor || !(floor in PERMISSION_ORDER)) return mode;
  return PERMISSION_ORDER[mode] <= PERMISSION_ORDER[floor] ? mode : floor;
}

/**
 * 权限三档（2026-12-24 语义定案）：
 * **显式声明的 permission 是兜底行为的权威**——覆盖已有 ["*"] catch-all 的 decision
 * （此前"尊重已有 catch-all 不覆盖"的设计错误：派发 policy 常带模板化的
 * escalate 兜底规则，会把 auto 档挡回审批）。
 * permission 未声明（缺省 review）→ policy 原样生效（向后兼容：auto-all 信封不受影响）。
 * 🔒 地板钳制发生在进入本函数之前（clampToFloor）——部署方锁档不被派发侧绕过。
 */

/**
 * 旧 policy DSL 的 deny 规则 → tools.deny 编译（禁止 = 工具面移除，硬于任何档位）。
 * 带 commandPrefix 的 deny 无法降为工具级——忽略并 warning（诚实降级）。
 * 其余规则类型（auto/escalate）与 escalation.timeoutMs 随 DSL 退役忽略。
 */
export function compilePolicyDeniesToToolDeny(
  policy: PolicySpec | undefined,
  warnings: string[]
): string[] {
  const denyTools: string[] = [];
  for (const rule of policy?.rules ?? []) {
    if (rule.decision !== "deny") continue;
    if (rule.commandPrefix?.length) {
      warnings.push(
        `policy deny 规则（tools=${rule.tools.join(",")}）带 commandPrefix——DSL 退役后命令级禁止不支持，已忽略（如需禁止请用 tools.deny 整工具移除）`
      );
      continue;
    }
    denyTools.push(...rule.tools);
  }
  return denyTools;
}

/** read-only 档：registry 机械移除写工具（writesWorkspace=true） */
/** hub 通道策略：全部 escalate 问派发方（档位裁决上收 kernel 后的纯通道形态） */
const POLICY_DISPATCHER_ESCALATE = {
  default: "deny" as const,
  rules: [{ id: "dispatcher-channel", tools: ["*"], decision: "escalate" as const }],
  escalation: { onTimeout: "deny" as const },
};

/** 预算软着陆伪工具名（budget-softlanding-design §5）：步边界询问经 ActionHub 挂起 */
const BUDGET_REQUEST_TOOL = "budget_request";

export function applyReadOnlyTools(registry: {
  list(): Array<{ name: string; writesWorkspace?: boolean }>;
  remove(name: string): void;
}): void {
  for (const t of registry.list()) {
    if (t.writesWorkspace === true) registry.remove(t.name);
  }
}

export async function runMission(opts: RunMissionOptions): Promise<RunMissionResult> {
  const stdout = opts.stdout ?? process.stdout;
  const stderr = opts.stderr ?? process.stderr;

  // 1) envelope 解析（fail-closed：specVersion 不兼容 / 校验失败 → exit 4）
  let rawJson: unknown;
  try {
    rawJson = JSON.parse(opts.specText);
  } catch (err) {
    return {
      exitCode: ENVOY_EXIT_CODES.INVALID_SPEC,
      errors: [`spec 不是合法 JSON: ${(err as Error).message}`],
    };
  }
  const parsed = parseEnvelope(rawJson);
  if (!parsed.ok) {
    return { exitCode: ENVOY_EXIT_CODES.INVALID_SPEC, errors: parsed.errors };
  }
  const envelope = parsed.envelope;

  // P0 能力边界：skills 白名单收紧未支持——诚实拒绝而非静默忽略（宽松即违约）
  const skills = envelope.tools?.skills;
  if (skills && !(skills.length === 1 && skills[0] === "*")) {
    return {
      exitCode: ENVOY_EXIT_CODES.INVALID_SPEC,
      errors: ['envelope.tools.skills：P0 仅支持 ["*"]（继承全部）；按名收紧为 P1 能力'],
    };
  }
  // TASK-165：特使工具面白名单起步——技能/MCP 缺省关闭，仅 envelope 显式白名单开启
  const skillsAllowAll = Array.isArray(skills) && skills.includes("*");

  // 2) prompt 解析（promptFile → 读入；恰好其一已由 schema 校验）
  let prompt = envelope.mission.prompt;
  if (!prompt && envelope.mission.promptFile) {
    try {
      prompt = await fsp.readFile(envelope.mission.promptFile, "utf8");
    } catch (err) {
      return {
        exitCode: ENVOY_EXIT_CODES.INVALID_SPEC,
        errors: [`mission.promptFile 不可读: ${(err as Error).message}`],
      };
    }
  }
  if (!prompt || !prompt.trim()) {
    return { exitCode: ENVOY_EXIT_CODES.INVALID_SPEC, errors: ["mission.prompt 为空"] };
  }

  // 3) 数据层 + harness 组装（layer 创建在独立 try——SQLite 打开失败 → 结构化 exit 1）
  let layer: EnvoyDataLayer;
  try {
    layer = createEnvoyDataLayer({
      dataDir: opts.dataDir,
      mainDbPath: opts.mainDbPath,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    stderr.write(`envoy: 数据层创建失败: ${message}\n`);
    return { exitCode: ENVOY_EXIT_CODES.FAILED, errors: [message] };
  }
  let harness: ReturnType<typeof createHarnessServer> | undefined;
  let channel: StdioChannel | undefined;

  try {
    const routing = new RoutingStorageDriver(layer.mainDb ?? layer.missionsDb, layer.missionsDb);
    // 权限三档（2026-12-24）：派发设定 + 部署地板钳制（min_privilege，红线：不可放宽）
    const rawMode = envelope.mission.permission ?? "review";
    const floorNs = layer.config ? await layer.config.resolve("envoy") : null;
    const floor = (floorNs as Record<string, unknown> | null)?.maxPermission;
    const effectiveMode = clampToFloor(rawMode, typeof floor === "string" ? floor : undefined);
    stderr.write(`envoy: permission mode=${effectiveMode}${effectiveMode !== rawMode ? `（地板钳制自 ${rawMode}）` : ""}\n`);
    // 旧 DSL deny 规则 → tools.deny（禁止 = 工具面移除，硬于任何档位）
    const policyWarnings: string[] = [];
    const policyDenyTools = compilePolicyDeniesToToolDeny(parsed.policy, policyWarnings);
    // 配置继承 + 预算 min-merge（前移到 hub 构造前：escalationTimeoutMs 需编进 policy）
    const execution = layer.config ? await layer.config.resolve("execution") : null;
    const budget = resolveEffectiveBudget(envelope.mission.budget, execution);

    // hub 退化为纯「问派发方」通道：固定全 escalate 策略（档位裁决已上收 kernel，
    // DSL 规则表退役——matchPolicy 不再查任何派发侧规则）
    for (const w of policyWarnings) stderr.write(`envoy: ${w}\n`);
    // 预算询问等待上限（budget-softlanding-design §2）：编进 policy 的 escalation
    // 通道才真实生效——PolicyActionHub 以 effectiveEscalationTimeoutMs(policy) 覆盖
    // 调用方 metadata.timeoutMs（Critical 修复：此前经 waitForAction 传入的上限被
    // 静默丢弃，整条无人值守接线是死链路，suspended 行还在谎报 timeoutMs）。
    // 0/缺省 = 无超时（要求派发方在环）；工具审批同享此 mission 级兜底。
    const hub = new PolicyActionHub({
      policy: {
        ...POLICY_DISPATCHER_ESCALATE,
        escalation: {
          ...POLICY_DISPATCHER_ESCALATE.escalation,
          ...(budget.escalationTimeoutMs > 0
            ? { timeoutMs: budget.escalationTimeoutMs }
            : {}),
        },
      },
    });

    const effectiveMcpConfigPath = await resolveMcpConfigPath(
      opts.mcpConfigPath,
      envelope.tools?.mcp
    );
    harness = createHarnessServer({
      storageDriver: routing,
      actionHub: hub,
      // TASK-165：特使角色——工具面白名单起步（不注册编排工具；技能/MCP 仅在 envelope 白名单开启）
      role: "envoy",
      ...(skillsAllowAll ? { skills: true } : {}),
      ...(effectiveMcpConfigPath ? { mcpConfigPath: effectiveMcpConfigPath } : {}),
      ...(opts.modelDriver ? { modelDriver: opts.modelDriver } : {}),
    });

    // 交付断言注入：ServerOptions 无此注入位（AgentLoopServices 私有），envoy 拥有
    // 自建实例，构造后回填——P0 的务实通路；server 侧正式注入位是后续契约增量
    const expectation = envelope.mission.deliverables as DeliverableExpectation | undefined;
    const loopServices = (
      harness.agentLoop as unknown as {
        services: {
          deliverableAssertion?: EnvoyDeliverableAssertion;
          configResolver?: ConfigResolverLike;
        };
      }
    ).services;
    // 结论契约捕获：finish_task args 经断言入参流经此处（每次调用覆盖——
    // 被驳回后重新收尾的 args 以最后一次为准）
    let finishArgs: { summary?: string; deliverables?: Array<{ ref?: string; kind?: string }> } | undefined;
    loopServices.deliverableAssertion = makeEnvoyDeliverableAssertion(
      envelope.mission.workspace,
      expectation,
      () => hub.listSuspended().filter((s) => s.toolName.startsWith("bash")).length
    );
    const baseAssertion = loopServices.deliverableAssertion;
    loopServices.deliverableAssertion = (input) => {
      if (input.args && typeof input.args.summary === "string") {
        finishArgs = {
          summary: input.args.summary,
          deliverables: Array.isArray(input.args.deliverables)
            ? (input.args.deliverables as Array<{ ref?: string; kind?: string }>)
            : undefined,
        };
      }
      return baseAssertion(input);
    };
    // finishTaskMode=enforced 读路径强制收紧（§8：交付断言把关防空跑收尾；
    // 默认 off 是交互模式的向后兼容语义，envoy mission 需要显式终态协议支撑
    // EnvoyReport.finishReason=explicit 的语义）
    if (loopServices.configResolver) {
      loopServices.configResolver = makeTightenOnlyConfigResolver(loopServices.configResolver, {
        finishTaskMode: "enforced",
      });
    }

    // tools.deny（§3.1 白名单键：只能收紧）→ 注册表机械移除
    for (const name of [...(envelope.tools?.deny ?? []), ...policyDenyTools]) {
      harness.toolRegistry.remove(name);
    }
    // read-only 档：机械移除写工具（地板强制时同样生效——不依赖显式声明）
    if (effectiveMode === "read-only") {
      applyReadOnlyTools(harness.toolRegistry);
    }

    // 4) 工作区 + 会话 + mission 记录（workspace 软引用：路径恒存 + 已注册 id 快照）
    // 续跑（resumeOf）：复用原 mission 的子会话/工作区，从最新 checkpoint 断点继续
    const resumeOf = typeof envelope.resumeOf === "string" ? envelope.resumeOf : undefined;
    let resumeSession: Awaited<ReturnType<typeof harness.sessionRepo.get>> | undefined;
    let resumeCheckpointId: string | undefined;
    if (resumeOf) {
      const prevRow = await layer.missions.get(resumeOf);
      if (!prevRow) {
        return { exitCode: ENVOY_EXIT_CODES.FAILED, errors: [`resumeOf 指向的 mission 不存在: ${resumeOf}`] };
      }
      if (!prevRow.workspacePath) {
        // 旧行无 workspacePath 快照 → 无法校验工作区一致性，续跑会把断点上下文
        // 混入可能完全不同的工作区——fail-closed，拒绝续跑
        return {
          exitCode: ENVOY_EXIT_CODES.FAILED,
          errors: [`resumeOf 原 mission 行缺少 workspacePath 快照，无法校验工作区一致性: ${resumeOf}`],
        };
      }
      if (prevRow.workspacePath !== envelope.mission.workspace) {
        return {
          exitCode: ENVOY_EXIT_CODES.FAILED,
          errors: [`resumeOf 工作区不一致: 原 ${prevRow.workspacePath} vs 当前 ${envelope.mission.workspace}`],
        };
      }
      resumeSession = await harness.sessionRepo.get(prevRow.sessionId);
      if (!resumeSession) {
        return { exitCode: ENVOY_EXIT_CODES.FAILED, errors: [`resumeOf 原会话缺失: ${prevRow.sessionId}`] };
      }
      const lastTurn = resumeSession.turns[resumeSession.turns.length - 1];
      const cps = lastTurn?.checkpoints ?? [];
      resumeCheckpointId = cps.length > 0 ? cps[cps.length - 1].id : undefined;
      if (!resumeCheckpointId) {
        return {
          exitCode: ENVOY_EXIT_CODES.FAILED,
          errors: [`resumeOf 原 mission 无可续跑 checkpoint（turnId=${lastTurn?.id ?? "?"}）`],
        };
      }
      stderr.write(
        `envoy: 续跑 mission=${resumeOf} session=${prevRow.sessionId} checkpoint=${resumeCheckpointId}\n`
      );
    }
    const ws = resumeSession
      ? undefined
      : await harness.workspaceRepo.create({
          name: envelope.mission.title ?? "envoy-mission",
          rootPath: envelope.mission.workspace,
          permission: "read-write",
        });
    const session = resumeSession
      ? resumeSession
      : await harness.sessionRepo.create({
          workspaceId: ws!.id,
          title: envelope.mission.title ?? "envoy mission",
        });
    let workspaceIdSnapshot: string | undefined;
    if (layer.mainDb) {
      const mainWorkspaces = await new WorkspaceRepository(layer.mainDb).list();
      workspaceIdSnapshot = mainWorkspaces.find(
        (w) => w.rootPath === envelope.mission.workspace
      )?.id;
    }
    // ID 统一（2026-12-24 修复双 ID 分裂）：supervisor 派发时已在 envelope 注入
    // missionId——父内存键 / missions.db 行 id / console 操作 id 三处同键；
    // 直跑形态（无 supervisor）缺省自造。
    const missionId =
      (envelope as { missionId?: string }).missionId ??
      `mission-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const mission = await layer.missions.create({
      id: missionId,
      sessionId: session.id,
      workspacePath: envelope.mission.workspace,
      ...(workspaceIdSnapshot ? { workspaceIdSnapshot } : {}),
      ...(envelope.mission.title ? { title: envelope.mission.title } : {}),
      envelope,
      ...(envelope.lineage ? { lineage: envelope.lineage } : {}),
      pid: process.pid,
    });


    // 6) LLM 三级来源 → turn 请求注入（byo=合成档案走 modelOverride；profile=主库 id）
    let modelProfileId: string | undefined;
    let modelOverride: Partial<ModelProfileEntity> | undefined;
    if (layer.settings) {
      const resolved = await resolveEffectiveLlm(envelope.llm, layer.settings);
      if (resolved.source === "byo") {
        modelOverride = resolved.profile;
      } else {
        modelProfileId = resolved.profile.id;
      }
    } else {
      const byo = byoProfileWithoutMainDb(envelope.llm);
      if (byo) modelOverride = byo;
    }

    // 7) stdio 通道（progress NDJSON + stdin 裁决回写；管道关闭 fail-closed）
    channel = new StdioChannel({ stdout, stdin: opts.stdin });
    channel.attach(hub);

    // cost 硬闸数据源（budget-softlanding-design §4）：SQL 聚合下推（json_extract，
    // 不物化全表 JSON）——每步边界一次 O(库内扫描) 的聚合查询，替代逐行 JSON.parse
    const costProvider = async (): Promise<number> => {
      try {
        const rows = await layer.missionsDb.aggregateCostRecords({
          since: 0,
          until: Number.MAX_SAFE_INTEGER,
          sessionId: session.id, // WHERE 下推：O(该会话记录数)，不再全表分组 + JS 过滤
        });
        return rows[0] ? Number(rows[0].costUsd.toFixed(6)) : 0;
      } catch (err) {
        // fail-open：读取失败按 0 计（cost 维度本轮静默失效）——但留痕可 grep，
        // 静默降级不无声（评审⑪）
        stderr.write(
          `envoy: cost 查询失败，cost 硬闸本轮按 0 计: ${err instanceof Error ? err.message : String(err)}\n`
        );
        return 0;
      }
    };

    // 7.5) 预算软着陆 gate（envoy-budget-softlanding-design §5）：预算将至时经
    // ActionHub 发 budget_request 伪工具询问——复用工具审批同一条挂起生命周期
    // （全 escalate 策略天然命中 → 无超时等待派发方答复 + 审计落账 policyDecisions）。
    // suspended NDJSON 行在此手写（步边界询问不经 tool-step-executor 事件流），
    // supervisor 按既有 suspended 解析路径标记 escalation pending → auto-turn 通知。
    const budgetGate: BudgetGate = {
      // cost 维度随闸门对象携带（TASK-175 接口收敛：上限与数据源不可拆分传递）
      ...(budget.maxCostUsd > 0
        ? { costUsd: budget.maxCostUsd, costProvider }
        : {}),
      onRequestBudgetTopUp: async (
        usage: BudgetUsageSnapshot
      ): Promise<BudgetGateDecision> => {
        const actionId = `budget-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const args = usage as unknown as Record<string, unknown>;
        // 等待上限经 hub 的 policy 通道生效（见上方构造注释）；metadata 不传
        // （会被 policy 覆盖）。suspended 行 timeoutMs 与 policy 生效值一致。
        const askTimeoutMs = budget.escalationTimeoutMs ?? 0;
        const promise = hub.waitForAction(actionId, {
          toolName: BUDGET_REQUEST_TOOL,
          args,
        });
        channel?.writeEvent({
          type: "suspended",
          actionId,
          toolName: BUDGET_REQUEST_TOOL,
          args,
          timeoutMs: askTimeoutMs,
        });
        const response = await promise;
        if (!response.approved) return { decision: "deny" };
        return {
          decision: "approve",
          ...(response.budgetPatch ? { budgetPatch: response.budgetPatch } : {}),
        };
      },
    };


    // 8) 开轮（驱动 API 同 eval runner；permission 不传 = 配置中心地板接管）
    let toolCalls = 0;
    const request: AgentTurnRequest = {
      sessionId: session.id,
      workspaceId: ws?.id ?? session.workspaceId, // resume：沿用原子会话的工作区
      prompt,
      permission: effectiveMode as AgentTurnRequest["permission"],
      // 续跑：以原会话最新 checkpoint 的消息快照为历史起点（TASK-101），prompt 作继续指令
      ...(resumeCheckpointId ? { resumeFromCheckpointId: resumeCheckpointId } : {}),
      ...(modelProfileId ? { modelProfileId } : {}),
      ...(modelOverride ? { modelOverride } : {}),
      maxSteps: budget.maxSteps,
      timeoutMs: budget.timeoutMs,
      maxRunTokens: budget.maxRunTokens,
      // 预算软着陆（budget-softlanding-design §4/§6）：步边界 80% 预警 → budget_request
      // 挂起等派发方加预算；cost 硬闸数据源同步注入（此前 maxCostUsd 只进 report 不执行）
      budgetGate,
    };

    const onAbort = () => harness?.executionHub.abort(session.id, "user");
    opts.signal?.addEventListener("abort", onAbort, { once: true });

    try {
      await harness.executionHub.startOrAttachTurn(request, (ev) => {
        if (ev === "[DONE]") return;
        const e = ev as { type?: string };
        if (e.type === "tool_call_start") toolCalls += 1;
        channel?.writeEvent(ev);
      });
      // Critical 修复（drain 死线不随预算挂起顺延）：budgetGate 挂起等裁决可让
      // 轮次合法活过 budget.timeoutMs 死窗口——此前窗口一过 waitForDrain 返回
      // false 被吞，executor 读到仍 running 的 turn 误判 failed 并杀进程
      // （派发方 approve/deny 写进死管道）。改为：drain 超时但轮次仍 running
      // 时续等（挂起是合法存活；abort/SIGINT 路径 turn 收尾后自然放行）。
      for (;;) {
        const drained = await harness.executionHub
          .waitForDrain(session.id, budget.timeoutMs + 5_000)
          .catch(() => false);
        if (drained) break;
        const sessNow = await harness.sessionRepo.get(session.id);
        const lastTurn = sessNow?.turns[sessNow.turns.length - 1];
        if (!lastTurn || lastTurn.status !== "running") break; // 轮次已终态（异常路径）放行
        stderr.write("envoy: drain 死线已过但轮次仍在 running（预算挂起/长任务），继续等待\n");
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      stderr.write(`envoy: 开轮失败: ${message}\n`);
      const failReport: EnvoyReport = {
        reportVersion: "1",
        mission: {
          ...(envelope.mission.title ? { title: envelope.mission.title } : {}),
          workspace: envelope.mission.workspace,
        },
        status: "failed",
        finishReason: "natural",
        sessionId: session.id,
        metrics: { steps: 0, tokensIn: 0, tokensOut: 0, costUsd: 0, wallMs: 0, toolCalls: 0 },
        error: { code: "TURN_START_FAILED", message: message.slice(0, 4_000) },
      };
      await layer.missions.update(mission.id, { status: "failed", report: failReport });
      stdout.write(serializeReport(failReport));
      return { exitCode: ENVOY_EXIT_CODES.FAILED, report: failReport, errors: [message] };
    } finally {
      opts.signal?.removeEventListener("abort", onAbort);
    }

    // 9) 终态读取（TurnEntity 是事实源）+ status 映射
    const sess = await harness.sessionRepo.get(session.id);
    const turn = sess?.turns[sess.turns.length - 1];
    const abortedReason = turn?.abortedReason;
    let status: ReportStatus;
    let finishReason: FinishReason;
    if (!turn) {
      status = "failed";
      finishReason = "natural";
    } else if (turn.status === "error") {
      status = "failed";
      finishReason = "natural";
    } else if (abortedReason === "user") {
      status = "cancelled";
      finishReason = "cancelled";
    } else if (
      abortedReason === "timeout" ||
      abortedReason === "token_budget" ||
      turn.finishReason === "truncated"
    ) {
      status = "budget_exhausted";
      finishReason = turn.finishReason ?? "truncated";
    } else if (turn.finishReason) {
      status = "completed";
      finishReason = turn.finishReason;
    } else {
      status = "failed";
      finishReason = "natural";
    }

    // metrics（TurnEntity.telemetry 是聚合事实源；成本从 missions.db cost_records 汇总）
    const telemetry = turn?.telemetry;
    let costUsd = 0;
    try {
      // sessionId WHERE 下推（与 costProvider 同口径）：不再全表 list + JS 过滤
      const costRows = await layer.missionsDb.aggregateCostRecords({
        since: 0,
        until: Number.MAX_SAFE_INTEGER,
        sessionId: session.id,
      });
      costUsd = costRows[0] ? Number(costRows[0].costUsd.toFixed(6)) : 0;
    } catch {
      // 成本汇总失败不阻断报告（fail-open，costUsd 保持 0）
    }

    // 结论契约编译：finish_task args（summary/deliverables）优先于自然收尾文本
    const artifacts = (finishArgs?.deliverables ?? [])
      .map((d) => ({ path: String(d.ref ?? ""), kind: d.kind }))
      .filter((a) => a.path);
    const report: EnvoyReport = {
      reportVersion: "1",
      mission: {
        ...(envelope.mission.title ? { title: envelope.mission.title } : {}),
        workspace: envelope.mission.workspace,
      },
      status,
      finishReason,
      ...(finishArgs?.summary
        ? { summary: finishArgs.summary.slice(0, 20_000) }
        : turn?.content
          ? { summary: turn.content.slice(0, 20_000) }
          : {}),
      ...(artifacts.length > 0 ? { artifacts } : {}),
      ...(finishArgs?.deliverables?.length ? { deliverables: finishArgs.deliverables } : {}),
      sessionId: session.id,
      metrics: {
        steps: turn?.stepCount ?? 0,
        tokensIn: telemetry?.promptTokens ?? 0,
        tokensOut: telemetry?.completionTokens ?? 0,
        costUsd: Math.round(costUsd * 1e6) / 1e6,
        wallMs: telemetry?.durationMs ?? 0,
        toolCalls,
      },
      policyDecisions: hub.drainPolicyDecisions(),
      ...(status === "failed" && turn?.errorMessage
        ? { error: { code: "TURN_ERROR", message: turn.errorMessage.slice(0, 4_000) } }
        : {}),
    };

    await layer.missions.update(mission.id, { status, report });

    // 10) 复命（channel.report=file → 落文件；否则 stdout 终态行）
    const reportChannel = envelope.channel?.report ?? "stdout-json";
    if (reportChannel === "file" && envelope.channel?.reportFile) {
      await fsp.writeFile(envelope.channel.reportFile, serializeReport(report), "utf8");
    } else {
      stdout.write(serializeReport(report));
    }

    return { exitCode: exitCodeForStatus(status), report, errors: [] };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    stderr.write(`envoy: mission 执行异常: ${message}\n`);
    // R-2：mission 已创建时标记 failed（防 missions.db 里永远停在 running）
    try {
      const runningRows = await layer?.missions.list();
      for (const row of runningRows ?? []) {
        if (row.status === "running") {
          await layer.missions.update(row.id, { status: "failed" });
        }
      }
    } catch {
      // 状态更新也失败则彻底放弃（finally 关闭资源）
    }
    return { exitCode: ENVOY_EXIT_CODES.FAILED, errors: [message] };
  } finally {
    harness?.actionHub.clear();
    harness?.close();
    layer.close();
    channel?.close();
  }
}
