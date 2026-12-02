import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createHarnessServer,
  MemoryStorageDriver,
  type IModelDriver,
} from "@vuagent/server";
import { EvalAutoApproveHub } from "./eval-action-hub.js";
import { runAssertionScorer } from "./scorers/assertion.js";
import { runTrajectoryScorer } from "./scorers/trajectory.js";
import { composeVerdict } from "./verdict.js";
import type { ScenarioVerdict, ScorerOutcome } from "./types.js";
import type { Scenario, Suite } from "./schema.js";

export interface RunScenarioOptions {
  /** fixtures 根目录（场景 workspace 缺省解析为 fixtures/<id>） */
  fixturesRoot: string;
  /** 自测注入的模型驱动；缺省走 server env 兜底档案（真实模型） */
  modelDriver?: IModelDriver;
  /** verbose：事件流打到 stdout（调试用） */
  verbose?: boolean;
}

export interface RunScenarioResult {
  verdict: ScenarioVerdict;
  events: unknown[];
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
  const workDir = await prepareWorkspaceFromPristine(pristineDir);
  const fixtureDir = workDir; // agent 的工作区是 tmp 副本，pristine 永不被污染

  const hub: EvalAutoApproveHub = new EvalAutoApproveHub();
  const harness = createHarnessServer({
    storageDriver: new MemoryStorageDriver(),
    actionHub: hub,
    ...(opts.modelDriver ? { modelDriver: opts.modelDriver } : {}),
  });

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
        model: process.env.DEFAULT_MODEL || "gpt-4o",
        ...(process.env.OPENAI_BASE_URL ? { baseUrl: process.env.OPENAI_BASE_URL } : {}),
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
          maxSteps: scenario.budget.maxSteps,
          timeoutMs: scenario.budget.turnTimeoutMs,
          maxRunTokens: scenario.budget.maxRunTokens,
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
      };
    }

    const drained = await harness.executionHub.waitForDrain(
      session.id,
      scenario.budget.turnTimeoutMs + 5_000
    );
    if (!drained) {
      harness.executionHub.abort(session.id, "user");
      await harness.executionHub.waitForDrain(session.id, 5_000).catch(() => {});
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
      };
    }

    const trajEvents = (turn.telemetry?.events ?? []).map((e) => ({
      lane: e.lane,
      title: e.title,
      detail: e.detail,
      result: e.result,
      turn: e.turn,
    }));

    const outcomes: ScorerOutcome[] = [];
    for (const scorer of scenario.scorers) {
      if (scorer.type === "assertion") {
        outcomes.push(await runAssertionScorer(scorer, fixtureDir));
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
    return { verdict, events };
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
