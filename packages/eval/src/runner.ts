import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createHarnessServer,
  MemoryStorageDriver,
  type IModelDriver,
} from "@vuagent/server";
import { EvalAutoApproveHub, scenarioToEnvelope } from "./eval-action-hub.js";
import { runAssertionScorer } from "./scorers/assertion.js";
import { runTrajectoryScorer } from "./scorers/trajectory.js";
import { runJudgeScorer, resolveJudgeModel } from "./scorers/judge.js";
import { composeVerdict } from "./verdict.js";
import type { ScenarioVerdict, ScorerOutcome } from "./types.js";
import type { Scenario, Suite } from "./schema.js";

export interface RunScenarioOptions {
  /** fixtures 根目录（场景 workspace 缺省解析为 fixtures/<id>） */
  fixturesRoot: string;
  /** 自测注入的模型驱动；缺省走 server env 兜底档案（真实模型） */
  modelDriver?: IModelDriver;
  /**
   * judge 评分驱动（LLM-as-judge，P1）：与主模型驱动分离注入——
   * 自测注入 mock（$0）；真实路径由 CLI 从 env 构造（同源兜底链，不私接 API）。
   * 缺省未注入且场景带 judge 时：judge 明细记「不可用」，不影响 pass。
   */
  judgeDriver?: IModelDriver;
  /** verbose：事件流打到 stdout（调试用） */
  verbose?: boolean;
  /**
   * 真实模型覆盖（TASK-108 三臂矩阵）：不传 = env 兜底档案。
   * model 覆盖档案 model 字段；contextWindow 注入档案（resolveContextWindow 钳制
   * 到 [8k, 2M]），用于「预算逐档」实验。
   */
  modelOverride?: { model?: string; contextWindow?: number };
  /**
   * execution 命名空间配置补丁（TASK-108）：如 { contextManagementMode: "hybrid" }，
   * 在开轮前 patch 进 harness 配置中心——三臂对比的臂切换通道。
   */
  executionPatch?: Record<string, unknown>;
  /**
   * 场景自定义工具（$0 自测注入 / 真实套件挂场景工具）——透传
   * createHarnessServer.customTools，与生产同一条注册链路。
   */
  customTools?: NonNullable<Parameters<typeof createHarnessServer>[0]>["customTools"];
}

export interface RunScenarioResult {
  verdict: ScenarioVerdict;
  events: unknown[];
  /** 会话归档记录（模型自管上下文指标源：使用率/首压时机/释放量） */
  sessionArchives: Array<{
    id: string;
    fromTurn: number;
    toTurn: number;
    tags: string[];
    beforeTokens: number;
    afterTokens: number;
    createdAt: number;
  }>;
  /** context.* 工具调用计数（从轨迹事件提取） */
  contextToolCalls: { status: number; archive: number; recall: number };
}

/**
 * 从 pristine 夹具（入库形态：普通文件、无 .git）拷贝出一次性工作副本。
 * 评审 R-B：此前夹具内嵌 .git 仓库（resetFixture 依赖 git reset），入库时会成为
 * gitlink——clone 后夹具为空指针；且 agent 的污染直接落在入库源上（跑完要手动重置）。
 * 改为 pristine 拷贝：入库即普通文件，重置 = 拷贝，agent 工作在 tmp 副本、永不触及入库源。
 */
export async function prepareWorkspaceFromPristine(pristineDir: string): Promise<string> {
  const workDir = await mkdtemp(path.join(tmpdir(), "vuagent-eval-ws-"));
  await cp(pristineDir, workDir, { recursive: true });
  return workDir;
}

/** 单场景评测：生产同款 hub→loop→守卫链路径 + EvalAutoApproveHub 自动批准 */
export async function runScenario(
  scenario: Scenario,
  opts: RunScenarioOptions
): Promise<RunScenarioResult> {
  const pristineDir = path.resolve(
    opts.fixturesRoot,
    scenario.workspace ?? path.join("fixtures", scenario.id)
  );
  let workDir: string;
  try {
    workDir = await prepareWorkspaceFromPristine(pristineDir);
  } catch (err) {
    // 夹具缺失/不可读：转场景级 fail（lint 层已拦，这里是运行期兜底，不炸 CLI）
    return {
      verdict: {
        id: scenario.id,
        title: scenario.title,
        pass: false,
        failReason: "error",
        stepCount: 0,
        scorerOutcomes: [],
        trajectoryDetails: [
          `夹具不可用: ${pristineDir}（${err instanceof Error ? err.message : String(err)}）`,
        ],
        autoApprovals: 0,
      },
      events: [],
      sessionArchives: [],
      contextToolCalls: { status: 0, archive: 0, recall: 0 },
    };
  }
  const fixtureDir = workDir; // agent 的工作区是 tmp 副本，pristine 永不被污染

  // TASK-156 自举：场景 → Mission Envelope 编译回环（契约漂移即红灯）；
  // 轮次预算自此从 envelope 契约取用——eval 套件是 envelope 契约的第一个消费者
  const envelope = scenarioToEnvelope(scenario, fixtureDir);

  const hub: EvalAutoApproveHub = new EvalAutoApproveHub();
  const harness = createHarnessServer({
    storageDriver: new MemoryStorageDriver(),
    actionHub: hub,
    ...(opts.modelDriver ? { modelDriver: opts.modelDriver } : {}),
    ...(opts.customTools ? { customTools: opts.customTools } : {}),
  });
  // TASK-108 三臂通道：开轮前 patch execution 命名空间（agent-loop 每轮重读配置，
  // 运行中改档即时生效——此处开轮前一次性写入即可）
  if (opts.executionPatch && Object.keys(opts.executionPatch).length > 0) {
    await harness.harnessConfigRepo.patchNamespace("execution", opts.executionPatch);
  }
  /** 指标空值（早退路径共用：未开轮即失败的场景无上下文指标） */
  const emptyContextMetrics = {
    sessionArchives: [] as RunScenarioResult["sessionArchives"],
    contextToolCalls: { status: 0, archive: 0, recall: 0 },
  };

  try {
    if (opts.modelDriver) {
      // 自测注入：mock 驱动被 agent-loop 直接信任，档案仅占位
      await harness.settingsRepo.createProfile({
        id: "eval-model",
        name: "Eval Model",
        provider: "openai",
        model: "eval-mock",
        isDefault: true,
      });
    } else {
      // 真实模型：显式从 env 构造档案——不能依赖内存库的演示档案播种 + env 兜底链
      // （已存默认档案优先于 env 兜底，会把 OPENAI_BASE_URL 旁路到 api.openai.com，
      //  首轮真实验收即踩中：智谱端点被旁路，三场景全部连接失败）
      const apiKey = process.env.OPENAI_API_KEY;
      if (!apiKey) {
        throw new Error(
          "评测需要真实模型：请设置 OPENAI_API_KEY / OPENAI_BASE_URL / DEFAULT_MODEL（或对 runner 注入 modelDriver）"
        );
      }
      await harness.settingsRepo.createProfile({
        id: "eval-model",
        name: "Eval Model",
        provider: "openai",
        model: (opts.modelOverride?.model ?? process.env.DEFAULT_MODEL) || "gpt-4o",
        ...(process.env.OPENAI_BASE_URL ? { baseUrl: process.env.OPENAI_BASE_URL } : {}),
        ...(opts.modelOverride?.contextWindow
          ? { contextWindow: opts.modelOverride.contextWindow }
          : {}),
        apiKey,
        isDefault: true,
      });
    }
    const ws = await harness.workspaceRepo.create({
      name: scenario.id,
      rootPath: fixtureDir,
      permission: "read-write",
    });
    const session = await harness.sessionRepo.create({ workspaceId: ws.id });

    const events: unknown[] = [];
    try {
      // 评审 R-C：await 捕获开轮失败（并发拒绝等）转为场景 fail，杜绝 unhandledRejection
      await harness.executionHub.startOrAttachTurn(
        {
          sessionId: session.id,
          workspaceId: ws.id,
          prompt: scenario.prompt,
          permission: "auto",
          maxSteps: envelope.mission.budget.maxSteps,
          timeoutMs: envelope.mission.budget.timeoutMs,
          maxRunTokens: envelope.mission.budget.maxRunTokens,
        },
        (ev) => {
          if (ev === "[DONE]") return;
          events.push(ev);
          if (opts.verbose) console.log(`  [ev] ${(ev as { type?: string }).type}`);
        }
      );
    } catch (err) {
      return {
        verdict: {
          id: scenario.id,
          title: scenario.title,
          pass: false,
          failReason: "error",
          stepCount: 0,
          scorerOutcomes: [],
          trajectoryDetails: [`开轮失败: ${err instanceof Error ? err.message : String(err)}`],
          autoApprovals: hub.autoApprovals,
        },
        events,
        ...emptyContextMetrics,
      };
    }

    const drained = await harness.executionHub.waitForDrain(
      session.id,
      envelope.mission.budget.timeoutMs + 5_000
    );
    if (!drained) {
      harness.executionHub.abort(session.id, "user");
      await harness.executionHub.waitForDrain(session.id, 5_000).catch(() => {});
    }

    // TASK-101 联动：resume 场景 → priming 轮完成后，取最新 checkpoint 开续跑轮，
    // 评分对象切到续跑轮（turn2）；内建确定性断言 = turn_start 必须携带 resumed 归因
    let resumeAttributed = true;
    if (scenario.resume) {
      const primingEntity = await harness.sessionRepo.get(session.id);
      const primingTurn = primingEntity?.turns[primingEntity.turns.length - 1];
      const cpId = primingTurn?.checkpoints?.[primingTurn.checkpoints.length - 1]?.id;
      if (!cpId) {
        return {
          verdict: {
            id: scenario.id,
            title: scenario.title,
            pass: false,
            failReason: "error",
            stepCount: 0,
            scorerOutcomes: [],
            trajectoryDetails: ["resume 场景失败：priming 轮无可用 checkpoint"],
            autoApprovals: hub.autoApprovals,
          },
          events,
          ...emptyContextMetrics,
        };
      }
      const events2: unknown[] = [];
      try {
        await harness.executionHub.startOrAttachTurn(
          {
            sessionId: session.id,
            workspaceId: ws.id,
            prompt: scenario.resume.prompt,
            permission: "auto",
            maxSteps: envelope.mission.budget.maxSteps,
            timeoutMs: envelope.mission.budget.timeoutMs,
            maxRunTokens: envelope.mission.budget.maxRunTokens,
            resumeFromCheckpointId: cpId,
            resumeSideEffectFreeTools: scenario.resume.sideEffectFreeTools,
          },
          (ev) => {
            if (ev === "[DONE]") return;
            events2.push(ev);
            if (opts.verbose) console.log(`  [ev:resume] ${(ev as { type?: string }).type}`);
          }
        );
      } catch (err) {
        return {
          verdict: {
            id: scenario.id,
            title: scenario.title,
            pass: false,
            failReason: "error",
            stepCount: 0,
            scorerOutcomes: [],
            trajectoryDetails: [
              `resume 轮开轮失败: ${err instanceof Error ? err.message : String(err)}`,
            ],
            autoApprovals: hub.autoApprovals,
          },
          events,
          ...emptyContextMetrics,
        };
      }
      const drained2 = await harness.executionHub.waitForDrain(
        session.id,
        envelope.mission.budget.timeoutMs + 5_000
      );
      if (!drained2) {
        harness.executionHub.abort(session.id, "user");
        await harness.executionHub.waitForDrain(session.id, 5_000).catch(() => {});
      }
      // 内建断言：续跑轮 turn_start 携带 resumed 归因（缺失 = fail）
      const turnStart2 = events2.find((e) => (e as { type?: string }).type === "turn_start") as {
        resumed?: boolean;
        resumedCheckpointId?: string;
      } | undefined;
      resumeAttributed =
        turnStart2?.resumed === true && turnStart2?.resumedCheckpointId === cpId;
      events.push(...events2);
    }

    const sessionEntity = await harness.sessionRepo.get(session.id);
    const turn = sessionEntity?.turns[sessionEntity.turns.length - 1];
    if (!turn) {
      return {
        verdict: {
          id: scenario.id,
          title: scenario.title,
          pass: false,
          failReason: drained ? "error" : "budget-timeout",
          stepCount: 0,
          scorerOutcomes: [],
          trajectoryDetails: [],
          autoApprovals: hub.autoApprovals,
        },
        events,
        ...emptyContextMetrics,
      };
    }

    const trajEvents = (turn.telemetry?.events ?? []).map((e) => ({
      lane: e.lane,
      title: e.title,
      detail: e.detail,
      result: e.result,
      turn: e.turn,
    }));

    // TASK-108 上下文指标：context.* 调用计数（轨迹事件 title = "工具执行: <name>"）
    // + 会话归档记录（首压时机 = archives[0].beforeTokens / 预算窗口）
    const toolNameOf = (title: string): string =>
      title.startsWith("工具执行: ") ? title.slice("工具执行: ".length) : title;
    const contextToolCalls = { status: 0, archive: 0, recall: 0 };
    for (const e of trajEvents) {
      if (e.lane !== "tool") continue;
      const name = toolNameOf(e.title);
      if (name === "context_status") contextToolCalls.status += 1;
      else if (name === "context_archive") contextToolCalls.archive += 1;
      else if (name === "context_recall") contextToolCalls.recall += 1;
    }
    const sessionArchives = (sessionEntity?.archives ?? []).map((a) => ({
      id: a.id,
      fromTurn: a.fromTurn,
      toTurn: a.toTurn,
      tags: a.tags,
      beforeTokens: a.beforeTokens,
      afterTokens: a.afterTokens,
      createdAt: a.createdAt,
    }));

    const outcomes: ScorerOutcome[] = [];
    for (const scorer of scenario.scorers) {
      if (scorer.type === "assertion") {
        outcomes.push(await runAssertionScorer(scorer, fixtureDir));
      } else if (scorer.type === "judge") {
        if (opts.judgeDriver) {
          outcomes.push(
            await runJudgeScorer(
              scorer,
              { scenarioPrompt: scenario.prompt, agentContent: turn.content ?? "" },
              opts.judgeDriver,
              resolveJudgeModel(scorer.model?.profileRef)
            )
          );
        } else {
          // judge 不可用 ≠ 场景失败（判定纪律）：记明细，score 空缺，
          // 报告与 gate 的 judge 维度自然缺席
          outcomes.push({
            scorer: "judge",
            passed: false,
            details: ["judge 不可用：未注入 judgeDriver 且未配置 OPENAI_API_KEY"],
          });
        }
      } else {
        outcomes.push(runTrajectoryScorer(scorer, trajEvents, turn.stepCount));
      }
    }

    const verdict = composeVerdict({
      scenario,
      status: turn.status,
      finishReason: turn.finishReason,
      errorMessage: turn.errorMessage,
      abortedReason: turn.abortedReason,
      stepCount: turn.stepCount,
      totalTokens: turn.telemetry?.totalTokens,
      durationMs: turn.telemetry?.durationMs,
      content: turn.content,
      scorerOutcomes: outcomes,
      autoApprovals: hub.autoApprovals,
    });
    if (!drained) {
      verdict.pass = false;
      verdict.failReason = "budget-timeout";
    }
    // resume 场景内建断言：续跑归因缺失 → fail（确定性，先红后绿）
    if (scenario.resume && !resumeAttributed && verdict.pass) {
      verdict.pass = false;
      verdict.failReason = "scorer";
      verdict.trajectoryDetails.push(
        "resume 归因缺失：续跑轮 turn_start 未携带 resumed/resumedCheckpointId"
      );
    }
    return { verdict, events, sessionArchives, contextToolCalls };
  } finally {
    await harness.close();
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/** 套件评测：逐场景顺序执行（隔离 server 实例，场景间零状态泄漏） */
export async function runSuite(
  suite: Suite,
  opts: RunScenarioOptions & { filter?: string }
): Promise<ScenarioVerdict[]> {
  const scenarios = opts.filter
    ? suite.scenarios.filter((s) => s.id === opts.filter)
    : suite.scenarios;
  const verdicts: ScenarioVerdict[] = [];
  for (const scenario of scenarios) {
    console.log(`▶ 场景 ${scenario.id}（${scenario.title}）`);
    const { verdict } = await runScenario(scenario, opts);
    console.log(
      `  ${verdict.pass ? "✓ pass" : `✗ fail（${verdict.failReason ?? "scorer"}）`} · ` +
        `${verdict.stepCount} 步 · ${verdict.totalTokens ?? "?"} tokens · ` +
        `${((verdict.durationMs ?? 0) / 1000).toFixed(1)}s`
    );
    verdicts.push(verdict);
  }
  return verdicts;
}

export { EvalAutoApproveHub };
