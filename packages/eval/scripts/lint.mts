import { readdirSync, existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseSuite } from "../src/schema.js";
import { findRepoRoot } from "../src/cli.js";

/**
 * 评测资产 lint（$0 层，agent-evals-plan.md §4 P1「PR CI 只跑零成本层」）：
 * 套件与失败案例 YAML 结构校验（schema 全量，未写完的失败案例标 ⏳ 不拦）、
 * 夹具目录存在性。真实模型全量跑走 .github/workflows/eval.yml（手动/夜间）。
 * 进包 test 链（"test": "vitest run && npm run lint"）——根 pnpm test 自动覆盖。
 */

interface LintItem {
  file: string;
  ok: boolean;
  pending?: boolean;
  error?: string;
}

async function lintSuiteFile(file: string, repoRoot: string): Promise<LintItem> {
  const yaml = await readFile(file, "utf-8");
  const parsed = parseSuite(yaml);
  if (!parsed.ok) return { file, ok: false, error: parsed.error };
  const suite = parsed.suite;
  const errors: string[] = [];
  let pending = false;
  for (const scenario of suite.scenarios) {
    const wsRel = scenario.workspace ?? path.join("fixtures", scenario.id);
    const wsDir = path.resolve(repoRoot, "evals", wsRel);
    if (!existsSync(wsDir)) {
      errors.push(`场景 ${scenario.id} 夹具不存在: evals/${wsRel}`);
    }
    // 失败案例脚手架的待填写标记（prompt 以 TODO 开头 = 人还没填，不拦 CI）
    if (scenario.prompt.startsWith("TODO")) pending = true;
    for (const scorer of scenario.scorers) {
      if (scorer.type === "judge" && !scorer.rubric.trim()) {
        errors.push(`场景 ${scenario.id} judge rubric 为空`);
      }
    }
  }
  return errors.length > 0
    ? { file, ok: false, error: errors.join("; ") }
    : { file, ok: true, pending };
}

async function main(): Promise<number> {
  const repoRoot = findRepoRoot(process.cwd());
  const evalsRoot = path.join(repoRoot, "evals");
  const items: LintItem[] = [];

  // 1) 正式套件（全量校验，任一失败即红）
  const suitesDir = path.join(evalsRoot, "suites");
  if (existsSync(suitesDir)) {
    for (const name of readdirSync(suitesDir)) {
      if (!name.endsWith(".yaml")) continue;
      items.push(await lintSuiteFile(path.join(suitesDir, name), repoRoot));
    }
  } else {
    items.push({ file: "evals/suites/", ok: false, error: "套件目录不存在" });
  }

  // 2) 失败案例（schema 同样全量校验；TODO 占位标 ⏳ 待填写，不算红）
  const failuresDir = path.join(evalsRoot, "failures");
  if (existsSync(failuresDir)) {
    for (const name of readdirSync(failuresDir)) {
      const scenarioYaml = path.join(failuresDir, name, "scenario.yaml");
      if (!existsSync(scenarioYaml)) continue;
      const item = await lintSuiteFile(scenarioYaml, repoRoot);
      items.push({ ...item, file: `evals/failures/${name}/scenario.yaml` });
    }
  }

  let failed = 0;
  for (const item of items) {
    if (!item.ok) {
      failed += 1;
      console.error(`✗ ${item.file}\n    ${item.error}`);
    } else if (item.pending) {
      console.log(`⏳ ${item.file}（含待填写的失败案例脚手架，不拦 CI）`);
    }
  }
  const checked = items.length;
  console.log(`评测资产 lint: ${checked - failed}/${checked} 通过`);
  return failed > 0 ? 1 : 0;
}

const code = await main();
process.exit(code);
