import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { OpenAICompatibleDriver, type IModelDriver } from "@vuagent/server";
import { parseSuite, type Suite } from "./schema.js";
import { RecordingDriver, ReplayDriver, type MockScript } from "./replay.js";
import { runSuite } from "./runner.js";
import { summarize, formatSummary, writeReports, appendTrend } from "./report.js";
import {
  buildBaseline,
  saveBaseline,
  loadBaseline,
  compareWithBaseline,
  formatGateReport,
  computeModelFingerprint,
} from "./baseline.js";
import type { ScenarioVerdict } from "./types.js";

/** CLI 可注入参数（测试注入 mock 驱动与临时路径，端到端出报告 $0） */
export interface EvalCliOptions {
  suite?: string;
  filter?: string;
  verbose?: boolean;
  runsDir?: string;
  fixturesRoot?: string;
  /** 自测注入；缺省走 server env 兜底档案（真实模型） */
  modelDriver?: IModelDriver;
  /** judge 评分驱动自测注入；缺省按套件需要从 env 构造（真实模型） */
  judgeDriver?: IModelDriver;
}

/** 从 cwd 向上找 pnpm-workspace.yaml 定位仓库根（pnpm --filter 运行时 cwd=包目录） */
export function findRepoRoot(startDir: string): string {
  let dir = startDir;
  for (let i = 0; i < 10; i++) {
    if (existsSync(path.join(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return startDir;
}

// ==========================================
// 失败案例入库（agent-evals-plan.md §4 P1：翻车 → 脱敏 → 复跑 → 转正）
// ==========================================
const FAILURE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const FAILURE_README_TEMPLATE = (id: string) => `# 失败案例：${id}

> 线上或自用中 agent 翻车的脱敏存档。复跑：\`pnpm eval --from-failure ${id}\`。
> 修复后若可稳定复现价值，把 scenario.yaml 的场景**转正**进 \`evals/suites/*.yaml\`（脱敏后的失败案例是最好的回归资产）。

## 脱敏 checklist（入库前逐项确认）

- [ ] prompt 不含真实客户数据 / 内部域名 / 密钥或 token（含 URL query 里的）
- [ ] 夹具文件不含真实业务数据（用同构的最小假数据替代）
- [ ] 归因不指向具体个人（写行为与证据，不写「谁配置错了」）
- [ ] 如涉内部系统名，替换为占位名（保持结构等价）

## 归因

- **现象**：（描述 agent 哪里翻车——方向错误 / 工具误用 / 幻觉参数 / 死循环…）
- **根因假设**：（系统提示词缺口？工具描述歧义？预算不足？）
- **修复方向**：（对应 PR / 配置变更 / 提示词块调整）

## 复现断言（填写后删除未用项）

- 期望命令退出码 / 期望文件存在 / 期望内容子串
`;

const FAILURE_SCENARIO_TEMPLATE = (id: string) => `# 失败案例复现套件（单场景；prompt 以 TODO 开头 = 待填写，lint 标 ⏳ 不拦 CI）
id: failure-${id}
model:
  profileRef: env
scenarios:
  - id: ${id}
    layer: e2e
    title: "TODO(必填)：一句话描述翻车现象"
    prompt: "TODO(必填)：粘贴脱敏后的复现 prompt"
    budget:
      maxSteps: 20
      turnTimeoutMs: 600000
      maxRunTokens: 200000
    approvals: auto
    scorers:
      - type: assertion
        assert:
          # TODO(必填)：换成复现断言（期望命令退出码 / 期望文件存在 / 期望内容子串）
          - { type: fileContains, path: "TODO(必填).md", contains: "TODO" }
`;

/** --init-failure：脚手架失败案例目录（已存在则拒绝，防覆盖人工填写内容） */
async function initFailure(evalsRoot: string, id: string): Promise<number> {
  if (!FAILURE_ID_PATTERN.test(id)) {
    console.error(`✗ 失败案例 id 不合法（kebab-case）: ${id}`);
    return 1;
  }
  const dir = path.join(evalsRoot, "failures", id);
  if (existsSync(dir)) {
    console.error(`✗ 失败案例已存在，不覆盖: ${dir}`);
    return 1;
  }
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "README.md"), FAILURE_README_TEMPLATE(id), "utf-8");
  await writeFile(path.join(dir, "scenario.yaml"), FAILURE_SCENARIO_TEMPLATE(id), "utf-8");
  console.log(`✓ 失败案例脚手架: ${dir}\n  填写 README 脱敏 checklist + scenario.yaml 后复跑：\n  pnpm eval --from-failure ${id}`);
  return 0;
}

/**
 * 评测 CLI 主流程（scripts/eval.mts 薄壳调用）。
 * 退出码语义：套件解析失败 / 任一场景 fail / runner 异常 / 门禁违规 / 基线不可比 → 1。
 */
export async function main(
  argv: string[] = [],
  deps: { modelDriver?: IModelDriver; judgeDriver?: IModelDriver } = {}
): Promise<number> {
  const argvAll = argv;
  const get = (name: string): string | undefined => {
    const i = argvAll.findIndex((a) => a === name || a.startsWith(`${name}=`));
    if (i < 0) return undefined;
    const eq = argvAll[i].indexOf("=");
    return eq > 0 ? argvAll[i].slice(eq + 1) : argvAll[i + 1];
  };
  const has = (name: string): boolean => argvAll.includes(name);

  const repoRoot = findRepoRoot(process.cwd());
  /** evals 资产根（夹具/失败案例/基线的缺省父目录；测试与非常规布局可覆写） */
  const evalsRoot = path.resolve(repoRoot, get("--evals-root") ?? path.join(repoRoot, "evals"));
  const runsDir = path.resolve(repoRoot, get("--runs-dir") ?? path.join(repoRoot, "evals/runs"));
  const fixturesRoot = path.resolve(repoRoot, get("--fixtures-root") ?? evalsRoot);
  const baselinesDir = path.resolve(
    repoRoot,
    get("--baselines-dir") ?? path.join(evalsRoot, "baselines")
  );
  const filter = get("--filter");
  const verbose = has("--verbose");
  const gate = has("--gate");
  const updateBaseline = has("--update-baseline");
  const saveBaselineFlag = has("--save-baseline") || updateBaseline;

  // ---- 失败案例模式（--init-failure / --from-failure）----
  const initFailureId = get("--init-failure");
  if (initFailureId) return initFailure(evalsRoot, initFailureId);

  const fromFailureId = get("--from-failure");
  let suitePath = path.resolve(repoRoot, get("--suite") ?? "evals/suites/core.yaml");
  if (fromFailureId) {
    if (!FAILURE_ID_PATTERN.test(fromFailureId)) {
      console.error(`✗ 失败案例 id 不合法（kebab-case）: ${fromFailureId}`);
      return 1;
    }
    suitePath = path.join(evalsRoot, "failures", fromFailureId, "scenario.yaml");
    if (!existsSync(suitePath)) {
      console.error(`✗ 失败案例不存在: ${suitePath}（先 pnpm eval --init-failure ${fromFailureId} 脚手架）`);
      return 1;
    }
  }

  // ---- 套件解析 ----
  const yaml = await readFile(suitePath, "utf-8");
  const parsed = parseSuite(yaml);
  if (!parsed.ok) {
    console.error(`✗ ${parsed.error}`);
    return 1;
  }
  const suite: Suite = parsed.suite;
  const suiteLabel = fromFailureId ? `${suite.id}（失败案例复现）` : suite.id;
  console.log(`评测套件 ${suiteLabel}（${suite.scenarios.length} 场景）· 模型档 env 兜底档案`);
  // 评审 C4：信任边界显性化——评测授予模型本机 bash 执行权（工作区为夹具 tmp 副本，
  // 但命令本身无 OS 级沙箱）；bash 环境默认 safe 策略（密钥剥离）。容器化隔离留待
  // P1 夜间 CI（总纲风险表）。真实模型路径（非 mock 注入）才提示。
  if (!deps.modelDriver) {
    console.warn(
      "⚠️  真实模型评测将授予模型本机 bash 执行权（工作区=夹具副本，命令无 OS 级沙箱；" +
        "bash 环境默认 safe 策略已剥离密钥）。请仅在你信任的机器上运行。"
    );
  }

  // ---- 基线旗标互检 ----
  if (saveBaselineFlag && filter) {
    console.error("✗ --save-baseline 需要全量跑（部分跑的基线是残缺锚点）；请去掉 --filter");
    return 1;
  }
  // pre-flight 对所有 gate 路径生效（含 --from-failure）：缺基线在跑之前就拦——
  // 真实模型跑完一整套才发现没锚点，钱已经花出去了
  if (gate && !updateBaseline) {
    const probe = await loadBaseline(path.join(baselinesDir, `${suite.id}.json`));
    if (!probe.ok) {
      console.error(`✗ --gate 需要基线锚点：${probe.error}`);
      return 1;
    }
  }

  // ---- 录制回放（agent-evals-plan.md §4 P2）----
  // --replay <file>：离线回放（$0，CI 回归形态）——注入 ReplayDriver，真实模型通道不启用
  // --record-out <file>：录制（真实模型跑完后把每步决策写为 MockScript JSON）
  const replayPath = get("--replay");
  const recordOut = get("--record-out");
  if (replayPath && recordOut) {
    console.error("✗ --replay 与 --record-out 互斥（回放离线 / 录制在线）");
    return 1;
  }
  let replayDriver: IModelDriver | undefined;
  let recorder: RecordingDriver | undefined;
  if (replayPath) {
    const parsed = JSON.parse(await readFile(path.resolve(replayPath), "utf-8")) as MockScript & {
      usages?: ConstructorParameters<typeof ReplayDriver>[1];
    };
    replayDriver = new ReplayDriver(parsed, parsed.usages ?? []);
    console.log("回放驱动已注入：" + replayPath + "（" + parsed.steps.length + " turn，$0 离线）");
  } else if (recordOut) {
    if (!process.env.OPENAI_API_KEY) {
      console.error("✗ --record-out 需要真实模型通道（OPENAI_API_KEY）——录制的是真实决策，$0 mock 无录制价值");
      return 1;
    }
    // 与 runScenario 内部 env 构造同源（baseUrl/key 口径一致；model 由场景/DEFAULT_MODEL 决定）
    recorder = new RecordingDriver(
      new OpenAICompatibleDriver(
        process.env.OPENAI_API_KEY,
        process.env.OPENAI_BASE_URL || "https://api.openai.com/v1"
      )
    );
    console.warn("⚠️ 录制模式：本次 run 的每步模型决策将写为回放脚本 → " + recordOut);
  }

  // ---- judge 驱动构造（套件带 judge 才需要；同源 env 兜底链，不私接 API）----
  const suiteHasJudge = suite.scenarios.some((s) => s.scorers.some((sc) => sc.type === "judge"));
  let judgeDriver = deps.judgeDriver;
  if (!judgeDriver && suiteHasJudge) {
    if (process.env.OPENAI_API_KEY) {
      judgeDriver = new OpenAICompatibleDriver(
        process.env.OPENAI_API_KEY,
        process.env.OPENAI_BASE_URL || "https://api.openai.com/v1"
      );
    } else {
      console.warn("⚠️ 套件带 judge scorer 但未设置 OPENAI_API_KEY：judge 分将空缺（不影响确定性断言）");
    }
  }

  // ---- 跑套件 ----
  const startedAt = new Date();
  const modelDriver = replayDriver ?? recorder ?? deps.modelDriver;
  const verdicts: ScenarioVerdict[] = await runSuite(suite, {
    fixturesRoot,
    filter,
    verbose,
    modelDriver,
    judgeDriver,
  });

  const summary = summarize(suite.id, verdicts, startedAt);
  console.log(formatSummary(summary, verdicts));
  const { jsonlPath, summaryPath } = await writeReports(runsDir, summary, verdicts);
  const trendPath = path.join(runsDir, "trend.jsonl");
  await appendTrend(trendPath, summary);
  console.log(`报告: ${jsonlPath}\n      ${summaryPath}\n趋势: ${trendPath}（追加一行，夜间趋势人工审阅）`);

  // 录制产物落盘（脚本 + 逐 turn usage；回放：--replay <file> 消费同一文件）
  if (recorder) {
    const asset = recorder.toReplayAsset();
    const out = path.resolve(recordOut!);
    await writeFile(out, JSON.stringify({ ...asset.script, usages: asset.usages }, null, 2), "utf-8");
    console.log(`回放脚本已录制: ${out}（${asset.script.steps.length} turn）——CI 回归：pnpm eval --replay ${out}`);
  }

  let exitCode = summary.failedIds.length > 0 ? 1 : 0;

  // ---- 保存基线（受控资产：写 evals/baselines/<suite>.json，进库走 PR 评审）----
  if (saveBaselineFlag) {
    const baseline = buildBaseline(suite.id, verdicts, computeModelFingerprint());
    const baselinePath = path.join(baselinesDir, `${suite.id}.json`);
    await saveBaseline(baselinePath, baseline);
    console.log(
      `${updateBaseline && gate ? "基线已更新（--update-baseline，变更随 PR 评审可见）" : "基线已保存"}: ${baselinePath}`
    );
  }

  // ---- 门禁对比 ----
  if (gate) {
    const baselinePath = path.join(baselinesDir, `${suite.id}.json`);
    const probe = await loadBaseline(baselinePath);
    if (!probe.ok) {
      if (updateBaseline) {
        console.log(`✓ 基线此前不存在，已创建新基线（首跑即锚点）: ${baselinePath}`);
      } else {
        console.error(`✗ 门禁失败: ${probe.error}`);
        return 1;
      }
    } else {
      const { baseline } = probe;
      const fingerprintMatch =
        baseline.modelProfile.fingerprint === computeModelFingerprint().fingerprint;
      const result = fingerprintMatch
        ? compareWithBaseline(verdicts, baseline)
        : { ok: false, violations: [], compared: 0, newIds: [], skippedIds: [] };
      console.log(formatGateReport(result, baseline, fingerprintMatch));
      if (!fingerprintMatch || !result.ok) exitCode = 1;
    }
  }

  return exitCode;
}
