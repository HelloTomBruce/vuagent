import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { AssertionRule, AssertionScorer } from "../schema.js";
import type { ScorerOutcome } from "../types.js";

const execFileAsync = promisify(execFile);

/**
 * 确定性断言评分（agent-evals-p0-design.md §5.1）：
 * command 在夹具工作区执行（exit 非预期附 stdout 尾部 2KB）；fileExists /
 * fileContains 相对夹具解析、逐字节子串。全部通过 = 1，任一失败 = 0。
 */
export async function runAssertionScorer(
  scorer: AssertionScorer,
  fixtureDir: string
): Promise<ScorerOutcome> {
  const details: string[] = [];
  let passed = true;

  for (const rule of scorer.assert as AssertionRule[]) {
    if (rule.type === "command") {
      const expectExit = rule.expectExit ?? 0;
      try {
        const { stdout, stderr } = await execFileAsync(rule.run, {
          cwd: fixtureDir,
          shell: "/bin/sh",
          timeout: 60_000,
          maxBuffer: 4 * 1024 * 1024,
        });
        void stdout;
        void stderr;
        if (expectExit !== 0) {
          passed = false;
          details.push(`command "${rule.run}" 退出码 0，预期 ${expectExit}`);
        }
      } catch (err) {
        const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
        const exit = e.code ?? -1;
        if (exit !== expectExit) {
          passed = false;
          const tail = `${e.stdout ?? ""}${e.stderr ?? ""}`.slice(-2048);
          details.push(
            `command "${rule.run}" 退出码 ${exit}，预期 ${expectExit}` +
              (tail.trim() ? `；输出尾部: ${tail.trim()}` : "")
          );
        }
      }
    } else if (rule.type === "fileExists") {
      const full = path.resolve(fixtureDir, rule.path);
      try {
        await readFile(full);
      } catch {
        passed = false;
        details.push(`fileExists "${rule.path}" 不存在或不可读`);
      }
    } else {
      const full = path.resolve(fixtureDir, rule.path);
      let content: string;
      try {
        content = await readFile(full, "utf-8");
      } catch {
        passed = false;
        details.push(`fileContains "${rule.path}" 不存在或不可读（查找: ${rule.contains}）`);
        continue;
      }
      if (!content.includes(rule.contains)) {
        passed = false;
        details.push(`fileContains "${rule.path}" 未命中子串: ${rule.contains}`);
      }
    }
  }

  return { scorer: "assertion", passed, details };
}
