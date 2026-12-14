import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { main, findRepoRoot } from "../src/cli.js";
import { parseSuite } from "../src/schema.js";
import { EvalMockDriver } from "../tests/helpers/eval-mock-driver.js";

const cleanups: string[] = [];

afterEach(async () => {
  while (cleanups.length) {
    const dir = cleanups.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

async function makeGitFixture(root: string, id: string, files: Record<string, string>) {
  const dir = path.join(root, "fixtures", id);
  await fs.mkdir(dir, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    await fs.writeFile(path.join(dir, rel), content, "utf-8");
  }
  return dir;
}

async function makeTempRoot(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-eval-cli-"));
  cleanups.push(dir);
  return dir;
}

const PASS_YAML = (id: string) => `
id: clisuite
model:
  profileRef: env
scenarios:
  - id: ${id}
    layer: e2e
    title: CLI 端到端
    prompt: "读文件即可"
    budget: { maxSteps: 5, turnTimeoutMs: 30000, maxRunTokens: 20000 }
    approvals: auto
    scorers:
      - type: assertion
        assert:
          - { type: fileContains, path: note.txt, contains: "hello" }
`;

describe("评测 CLI（TASK-103）", () => {
  it("真实套件文件 evals/suites/core.yaml 通过 schema 校验（门禁锁）", async () => {
    const repoRoot = findRepoRoot(process.cwd());
    const yaml = await readFile(path.join(repoRoot, "evals", "suites", "core.yaml"), "utf-8");
    const result = parseSuite(yaml);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.suite.scenarios.map((s) => s.id)).toEqual([
        "fix-failing-test",
        "greeter-function",
        "readme-answer",
      ]);
    }
  });

  it("端到端（mock 驱动注入，$0）：全场景过 → 退出码 0 + 报告落盘", async () => {
    const root = await makeTempRoot();
    await makeGitFixture(root, "cli-case", { "note.txt": "hello eval" });
    const suitePath = path.join(root, "suite.yaml");
    await fs.writeFile(suitePath, PASS_YAML("cli-case"), "utf-8");
    const runsDir = path.join(root, "runs");

    const code = await main(
      ["--suite", suitePath, "--fixtures-root", root, "--runs-dir", runsDir],
      { modelDriver: new EvalMockDriver([[{ type: "text", text: "完成" }]]) }
    );
    expect(code).toBe(0);
    const files = await fs.readdir(runsDir);
    // trend.jsonl（P2 夜间趋势追加）+ run 目录（jsonl/summary）
    expect(files).toContain("trend.jsonl");
    const runDirs = files.filter((f) => f !== "trend.jsonl");
    expect(runDirs).toHaveLength(1);
    const summary = JSON.parse(
      await fs.readFile(path.join(runsDir, runDirs[0]!, "summary.json"), "utf-8")
    );
    expect(summary.passed).toBe(1);
    expect(summary.failedIds).toEqual([]);
    // trend 行落盘（P2-b）：与 writeReports 同步追加
    const trend = (await fs.readFile(path.join(runsDir, "trend.jsonl"), "utf-8")).trim().split("\n");
    expect(trend).toHaveLength(1);
    expect(JSON.parse(trend[0]!).failedIds).toEqual([]);
  });

  it("场景 fail → 退出码 1；坏套件 → 解析即拒绝", async () => {
    const root = await makeTempRoot();
    await makeGitFixture(root, "bad-case", { "note.txt": "hello eval" });
    const failYaml = PASS_YAML("bad-case").replace('contains: "hello"', 'contains: "不存在"');
    const suitePath = path.join(root, "suite.yaml");
    await fs.writeFile(suitePath, failYaml, "utf-8");

    const code = await main(
      ["--suite", suitePath, "--fixtures-root", root, "--runs-dir", path.join(root, "runs")],
      { modelDriver: new EvalMockDriver([[{ type: "text", text: "完成" }]]) }
    );
    expect(code).toBe(1);

    const badSuite = path.join(root, "bad.yaml");
    await fs.writeFile(badSuite, "id: [broken", "utf-8");
    const code2 = await main(
      ["--suite", badSuite, "--fixtures-root", root, "--runs-dir", path.join(root, "runs2")],
      {}
    );
    expect(code2).toBe(1);
  });

  it("findRepoRoot：从包目录向上定位仓库根", () => {
    const repoRoot = findRepoRoot(process.cwd()); // packages/eval
    expect(path.basename(repoRoot)).toBe("vuagent");
  });
});
