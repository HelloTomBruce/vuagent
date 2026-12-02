/**
 * 模型自管上下文 · 三臂矩阵评测（TASK-108，对标 NOOA 论文口径）：
 * - 臂：harness（工具隐藏）/ hybrid（工具+兜底，默认）/ model（仅模型自管）
 * - 模型：一强（gpt-4.1）一弱（gpt-4o-mini）
 * - 预算档：8K 主实验（必然触发压力水位）；32K 仅强模型双臂（验证「预算充裕→无归档」）
 * - 四指标：archive 使用率 / 首压时机（% 窗口）/ token 消耗（臂间对比）/ recall 回取
 * 产出：evals/runs/<ts>-context-arms/{matrix.json, summary.md}
 * 运行：pnpm --filter @vuagent/eval exec tsx scripts/context-arms.mts
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { runScenario } from "../src/runner.js";
import { parseSuite } from "../src/schema.js";
import { findRepoRoot } from "../src/cli.js";

// .env.local 手动装载（eval 直跑不经 cli:dev 的 dotenv 链）
const repoRoot = findRepoRoot(process.cwd());
try {
  const envText = await readFile(path.join(repoRoot, ".env.local"), "utf8");
  for (const line of envText.split("\n")) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  }
} catch { /* 无 .env.local 时依赖 shell env */ }

if (!process.env.OPENAI_API_KEY) {
  console.error("✗ 缺 OPENAI_API_KEY（.env.local 或 shell env）——三臂评测必须真实模型");
  process.exit(1);
}

const parsed = parseSuite(await readFile(path.join(repoRoot, "evals/suites/context-arms.yaml"), "utf8"));
if (!parsed.ok) {
  console.error(`✗ ${parsed.error}`);
  process.exit(1);
}
const scenario = parsed.suite.scenarios[0];

const ARMS = [
  { id: "harness", patch: { contextManagementMode: "harness" } },
  { id: "hybrid", patch: { contextManagementMode: "hybrid" } },
  { id: "model", patch: { contextManagementMode: "model" } },
];
const MODELS = [
  // 可用环境变量覆盖：CTX_STRONG_MODEL / CTX_WEAK_MODEL（默认对齐智谱 coding 端点库存）
  { id: process.env.CTX_STRONG_MODEL ?? "glm-4.6", tier: "strong" },
  { id: process.env.CTX_WEAK_MODEL ?? "glm-4.5-air", tier: "weak" },
];

interface RunRow {
  model: string;
  tier: string;
  arm: string;
  budget: string;
  contextWindow: number;
  pass: boolean;
  failReason: string | null;
  steps: number;
  totalTokens: number | null;
  durationMs: number | null;
  statusCalls: number;
  archiveCalls: number;
  recallCalls: number;
  archiveCount: number;
  firstArchivePct: number | null;
  firstArchiveFreed: number | null;
}

const runs: RunRow[] = [];

async function runCell(model: string, tier: string, arm: (typeof ARMS)[number], budgetId: string, contextWindow: number) {
  console.log(`\n=== ${model} × ${arm.id} × ${budgetId} ===`);
  const r = await runScenario(scenario, {
    fixturesRoot: path.join(repoRoot, "evals"),
    modelOverride: { model, contextWindow },
    executionPatch: arm.patch,
  });
  const first = r.sessionArchives[0];
  const row: RunRow = {
    model,
    tier,
    arm: arm.id,
    budget: budgetId,
    contextWindow,
    pass: r.verdict.pass,
    failReason: r.verdict.failReason ?? null,
    steps: r.verdict.stepCount,
    totalTokens: r.verdict.totalTokens ?? null,
    durationMs: r.verdict.durationMs ?? null,
    statusCalls: r.contextToolCalls.status,
    archiveCalls: r.contextToolCalls.archive,
    recallCalls: r.contextToolCalls.recall,
    archiveCount: r.sessionArchives.length,
    firstArchivePct: first ? Math.round((first.beforeTokens / contextWindow) * 100) : null,
    firstArchiveFreed: first ? first.beforeTokens - first.afterTokens : null,
  };
  runs.push(row);
  console.log(
    `  ${row.pass ? "✓ pass" : `✗ fail(${row.failReason ?? "scorer"})`} · ${row.steps} 步 · ` +
      `${row.totalTokens ?? "?"} tokens · 归档调用 ${row.archiveCalls} · recall ${row.recallCalls} · ` +
      `落库 ${row.archiveCount} 条${row.firstArchivePct !== null ? ` · 首压 ${row.firstArchivePct}% 窗口` : ""}`
  );
}

// 矩阵规模：CTX_MATRIX=mini 只跑弱模型三臂 × 8K（3 格，省配额先出核心结论）
const MATRIX_MINI = process.env.CTX_MATRIX === "mini";

// 主实验：8K 档；mini 只跑弱模型，全量跑强弱两模型
for (const m of MATRIX_MINI ? MODELS.filter((x) => x.tier === "weak") : MODELS) {
  for (const arm of ARMS) {
    await runCell(m.id, m.tier, arm, "8k", 8000);
  }
}
// 可用性检查：32K 仅强模型双臂（预算充裕 → 预期零归档，验证「无压力不归档」不误触发）
if (!MATRIX_MINI) {
  const strong = MODELS[0];
  for (const armId of ["harness", "hybrid"] as const) {
    const arm = ARMS.find((a) => a.id === armId)!;
    await runCell(strong.id, strong.tier, arm, "32k", 32000);
  }
}

// ---- 产物 ----
const ts = new Date().toISOString().replace(/[:.]/g, "-");
const dir = path.join(repoRoot, "evals/runs", `${ts}-context-arms`);
await mkdir(dir, { recursive: true });
await writeFile(path.join(dir, "matrix.json"), JSON.stringify(runs, null, 2));

const armOf = (budget: string, model: string, arm: string) =>
  runs.find((r) => r.budget === budget && r.model === model && r.arm === arm);
const cell = (r: RunRow | undefined) =>
  r
    ? `${r.pass ? "✓" : "✗"} ${r.totalTokens ?? "?"}tok · 归档调用${r.archiveCalls} 落库${r.archiveCount} recall${r.recallCalls}${r.firstArchivePct !== null ? ` · 首压${r.firstArchivePct}%` : ""}`
    : "—";

const md: string[] = [
  "# 三臂上下文管理评测报告（TASK-108）",
  "",
  `- 时间：${new Date().toISOString()} · 场景：${scenario.id}（${scenario.title}）`,
  `- 地面真值：42 × 18；part-01 首地名 = 杭州`,
  `- 臂语义：harness=工具隐藏（现状滑窗）· hybrid=工具+滑窗兜底（默认）· model=仅模型自管（溢出自愈兜底）`,
  "",
  "## 主实验 · 8K 预算（强/弱模型 × 三臂）",
  "",
  "| 模型 | harness | hybrid | model |",
  "|---|---|---|---|",
  ...MODELS.map((m) => `| ${m.id}（${m.tier}） | ${cell(armOf("8k", m.id, "harness"))} | ${cell(armOf("8k", m.id, "hybrid"))} | ${cell(armOf("8k", m.id, "model"))} |`),
  "",
  "## 可用性检查 · 32K 预算（强模型双臂）",
  "",
  "| 模型 | harness | hybrid |",
  "|---|---|---|",
  `| ${MODELS[0].id} | ${cell(armOf("32k", MODELS[0].id, "harness"))} | ${cell(armOf("32k", MODELS[0].id, "hybrid"))} |`,
  "",
  "## 明细",
  "",
  "```json",
  JSON.stringify(runs, null, 2),
  "```",
  "",
];
await writeFile(path.join(dir, "summary.md"), md.join("\n"));
console.log(`\n报告: ${dir}/summary.md`);
const failures = runs.filter((r) => !r.pass).length;
console.log(`完成：${runs.length} 格 · 失败 ${failures} 格`);
process.exit(0);
