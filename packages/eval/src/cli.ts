import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseSuite } from "./schema.js";
import { runSuite } from "./runner.js";
import { summarize, formatSummary, writeReports } from "./report.js";
import type { IModelDriver } from "@vuagent/server";

/** CLI 可注入参数（测试注入 mock 驱动与临时路径，端到端出报告 $0） */
export interface EvalCliOptions {
  suite?: string;
  filter?: string;
  verbose?: boolean;
  runsDir?: string;
  fixturesRoot?: string;
  /** 自测注入；缺省走 server env 兜底档案（真实模型） */
  modelDriver?: IModelDriver;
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

/**
 * 评测 CLI 主流程（scripts/eval.mts 薄壳调用）。
 * 退出码语义：套件解析失败 / 任一场景 fail / runner 异常 → 1。
 */
export async function main(
  argv: string[] = [],
  deps: { modelDriver?: IModelDriver } = {}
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
  const suitePath = path.resolve(repoRoot, get("--suite") ?? "evals/suites/core.yaml");
  const fixturesRoot = path.resolve(repoRoot, get("--fixtures-root") ?? path.join(repoRoot, "evals"));
  const runsDir = path.resolve(repoRoot, get("--runs-dir") ?? path.join(repoRoot, "evals/runs"));
  const filter = get("--filter");
  const verbose = has("--verbose");

  const yaml = await readFile(suitePath, "utf-8");
  const parsed = parseSuite(yaml);
  if (!parsed.ok) {
    console.error(`✗ ${parsed.error}`);
    return 1;
  }
  const suite = parsed.suite;
  console.log(`评测套件 ${suite.id}（${suite.scenarios.length} 场景）· 模型档 env 兜底档案`);
  // 评审 C4：信任边界显性化——评测授予模型本机 bash 执行权（工作区为夹具 tmp 副本，
  // 但命令本身无 OS 级沙箱）；bash 环境默认 safe 策略（密钥剥离）。容器化隔离留待
  // P1 夜间 CI（总纲风险表）。真实模型路径（非 mock 注入）才提示。
  if (!deps.modelDriver) {
    console.warn(
      "⚠️  真实模型评测将授予模型本机 bash 执行权（工作区=夹具副本，命令无 OS 级沙箱；" +
        "bash 环境默认 safe 策略已剥离密钥）。请仅在你信任的机器上运行。"
    );
  }

  const startedAt = new Date();
  const verdicts = await runSuite(suite, {
    fixturesRoot,
    filter,
    verbose,
    modelDriver: deps.modelDriver,
  });

  const summary = summarize(suite.id, verdicts, startedAt);
  console.log(formatSummary(summary, verdicts));
  const { jsonlPath, summaryPath } = await writeReports(runsDir, summary, verdicts);
  console.log(`报告: ${jsonlPath}\n      ${summaryPath}`);

  return summary.failedIds.length > 0 ? 1 : 0;
}
