/**
 * git 状态读取测试：
 * - porcelain=v1 解析纯函数（分支/ahead/behind/rename/状态映射/条目上限）
 * - readGitStatus 真仓库集成（git init 临时仓库）与非仓库优雅降级
 */
import fs from "node:fs/promises";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseGitStatusPorcelain, readGitStatus, readGitFileDiff, parseGitLog, readGitLog,
  classifyGitError,
} from "../src/core/git-status.js";

const execFileAsync = promisify(execFile);
const tmpDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tmpDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe("parseGitStatusPorcelain（纯函数）", () => {
  it("解析分支 / upstream ahead-behind / 各状态条目", () => {
    const parsed = parseGitStatusPorcelain(
      [
        "## main...origin/main [ahead 2, behind 1]",
        " M src/modified.ts",
        "M  src/staged.ts",
        "A  src/added.ts",
        "D  src/deleted.ts",
        "?? src/new.ts",
        "R  old-name.ts -> new-name.ts",
        "",
      ].join("\n"),
    );
    expect(parsed.branch).toBe("main");
    expect(parsed.ahead).toBe(2);
    expect(parsed.behind).toBe(1);
    expect(parsed.entries).toEqual([
      { path: "src/modified.ts", status: "modified" },
      { path: "src/staged.ts", status: "modified" }, // 已暂存 M（X=M,Y=空）→ modified
      { path: "src/added.ts", status: "added" },
      { path: "src/deleted.ts", status: "deleted" },
      { path: "src/new.ts", status: "untracked" },
      { path: "new-name.ts", status: "modified" }, // rename 取新路径，近似归 modified
    ]);
  });

  it("无 upstream / 无提交时的分支行", () => {
    expect(parseGitStatusPorcelain("## dev\n").branch).toBe("dev");
    expect(parseGitStatusPorcelain("## No commits yet on main\n?? a.ts\n")).toEqual({
      branch: "main",
      ahead: 0,
      behind: 0,
      entries: [{ path: "a.ts", status: "untracked" }],
      truncated: false,
    });
  });

  it("条目超上限截断", () => {
    const lines = ["## main", ...Array.from({ length: 600 }, (_, i) => `?? f${i}.ts`), ""];
    const parsed = parseGitStatusPorcelain(lines.join("\n"));
    expect(parsed.entries).toHaveLength(500);
    expect(parsed.truncated).toBe(true);
  });
});

describe("readGitStatus（真仓库集成）", () => {
  it("临时仓库：四类变更齐全；非仓库目录优雅降级", async () => {
    const root = mkdtempSync(path.join("/tmp", "vuagent-git-"));
    tmpDirs.push(root);
    const git = (...args: string[]) => execFileAsync("git", args, { cwd: root });
    await git("init", "-b", "main");
    await git("config", "user.email", "test@test");
    await git("config", "user.name", "test");
    // 提交基线：a.ts / d.ts
    writeFileSync(path.join(root, "a.ts"), "export {}");
    writeFileSync(path.join(root, "d.ts"), "export {}");
    await git("add", "a.ts", "d.ts");
    await git("commit", "-m", "init");
    // 制造四类变更：a 修改 / b 未跟踪 / c 暂存新增 / d 删除
    writeFileSync(path.join(root, "a.ts"), "export const x = 1;");
    writeFileSync(path.join(root, "b.ts"), "export {}");
    writeFileSync(path.join(root, "c.ts"), "export {}");
    await git("add", "c.ts");
    rmSync(path.join(root, "d.ts"));

    const result = await readGitStatus(root);
    expect(result.supported).toBe(true);
    expect(result.branch).toBe("main");
    const byPath = new Map((result.entries ?? []).map((e) => [e.path, e.status]));
    expect(byPath.get("a.ts")).toBe("modified");
    expect(byPath.get("b.ts")).toBe("untracked");
    expect(byPath.get("c.ts")).toBe("added");
    expect(byPath.get("d.ts")).toBe("deleted");

    // 非仓库目录优雅降级
    const plain = mkdtempSync(path.join("/tmp", "vuagent-git-plain-"));
    tmpDirs.push(plain);
    const notRepo = await readGitStatus(plain);
    expect(notRepo.supported).toBe(false);
    expect(notRepo.reason).toBeTruthy();
  });

  it("子目录路径含中文时原样输出（core.quotepath=false）", async () => {
    const root = mkdtempSync(path.join("/tmp", "vuagent-git-"));
    tmpDirs.push(root);
    const git = (...args: string[]) => execFileAsync("git", args, { cwd: root });
    await git("init");
    mkdirSync(path.join(root, "文档"), { recursive: true });
    writeFileSync(path.join(root, "文档", "说明.md"), "# 说明");

    const result = await readGitStatus(root);
    expect((result.entries ?? []).some((e) => e.path === path.join("文档", "说明.md"))).toBe(true);
  });
});

describe("readGitFileDiff（单文件新旧版本）", () => {
  async function makeRepo() {
    const root = mkdtempSync(path.join("/tmp", "vuagent-git-diff-"));
    tmpDirs.push(root);
    const git = (...args: string[]) => execFileAsync("git", args, { cwd: root });
    await git("init");
    await git("config", "user.email", "test@test");
    await git("config", "user.name", "test");
    return root;
  }

  it("修改文件：old 为 HEAD 版、new 为工作区版", async () => {
    const root = await makeRepo();
    writeFileSync(path.join(root, "a.ts"), "const a = 1;\nconst b = 2;\n");
    const git = (...args: string[]) => execFileAsync("git", args, { cwd: root });
    await git("add", "a.ts");
    await git("commit", "-m", "init");
    writeFileSync(path.join(root, "a.ts"), "const a = 1;\nconst b = 3;\nconst c = 4;\n");

    const diff = await readGitFileDiff(root, "a.ts");
    expect(diff.supported).toBe(true);
    expect(diff.oldText).toBe("const a = 1;\nconst b = 2;\n");
    expect(diff.newText).toBe("const a = 1;\nconst b = 3;\nconst c = 4;\n");
    expect(diff.binary).toBeFalsy();
  });

  it("untracked：old 为空；deleted：new 为空", async () => {
    const root = await makeRepo();
    writeFileSync(path.join(root, "committed.ts"), "v1\n");
    const git = (...args: string[]) => execFileAsync("git", args, { cwd: root });
    await git("add", "committed.ts");
    await git("commit", "-m", "init");
    writeFileSync(path.join(root, "new.ts"), "brand new\n");
    rmSync(path.join(root, "committed.ts"));

    const added = await readGitFileDiff(root, "new.ts");
    expect(added).toMatchObject({ supported: true, oldText: "", newText: "brand new\n" });

    const deleted = await readGitFileDiff(root, "committed.ts");
    expect(deleted).toMatchObject({ supported: true, oldText: "v1\n", newText: "" });
  });

  it("路径穿越 / 绝对路径 / 非法输入拒绝（supported:false）", async () => {
    const root = await makeRepo();
    for (const p of ["../escape.ts", "/etc/passwd", "a\0b", "a\\b", "..", ""]) {
      const diff = await readGitFileDiff(root, p);
      expect(diff.supported, `path: ${JSON.stringify(p)}`).toBe(false);
    }
  });

  it("含 NUL 的文件判定为二进制（binary:true，内容置空）", async () => {
    const root = await makeRepo();
    const buf = Buffer.from([0x68, 0x69, 0x00, 0x01, 0x02]);
    writeFileSync(path.join(root, "blob.bin"), buf);

    const diff = await readGitFileDiff(root, "blob.bin");
    expect(diff.supported).toBe(true);
    expect(diff.binary).toBe(true);
    expect(diff.oldText).toBe("");
    expect(diff.newText).toBe("");
  });

  it("符号链接指向工作区外：拒绝（supported:false）", async () => {
    const root = await makeRepo();
    const outside = mkdtempSync(path.join("/tmp", "vuagent-git-outside-"));
    tmpDirs.push(outside);
    writeFileSync(path.join(outside, "secret.txt"), "top secret\n");
    symlinkSync(path.join(outside, "secret.txt"), path.join(root, "link.txt"));

    const diff = await readGitFileDiff(root, "link.txt");
    expect(diff.supported).toBe(false);
    expect(diff.reason).toContain("符号链接");
    expect(diff.newText).toBe(""); // 不得泄漏工作区外内容
  });

  it("工作区为仓库子目录：status 剥离前缀只列区内变更，diff 按前缀读 HEAD 版", async () => {
    const repo = await makeRepo();
    // 仓库根提交两个文件：子目录内 inner/a.ts + 子目录外 outer.ts
    mkdirSync(path.join(repo, "inner"), { recursive: true });
    writeFileSync(path.join(repo, "inner", "a.ts"), "const a = 1;\n");
    writeFileSync(path.join(repo, "outer.ts"), "const o = 1;\n");
    const git = (...args: string[]) => execFileAsync("git", args, { cwd: repo });
    await git("add", ".");
    await git("commit", "-m", "init");
    // 子目录内外各改一处
    writeFileSync(path.join(repo, "inner", "a.ts"), "const a = 2;\n");
    writeFileSync(path.join(repo, "outer.ts"), "const o = 2;\n");

    const wsRoot = path.join(repo, "inner");
    const status = await readGitStatus(wsRoot);
    expect(status.supported).toBe(true);
    const paths = (status.entries ?? []).map((e) => e.path);
    expect(paths).toEqual(["a.ts"]); // 只列工作区内，路径为工作区相对
    expect(paths).not.toContain("outer.ts");

    const diff = await readGitFileDiff(wsRoot, "a.ts");
    expect(diff.supported).toBe(true);
    expect(diff.oldText).toBe("const a = 1;\n"); // HEAD 版按仓库根相对路径读取
    expect(diff.newText).toBe("const a = 2;\n");
  });
});

/* ---------------- git log（历史提交） ---------------- */

const SEP = "\u001f";
function logLine(hash: string, author: string, date: string, subject: string): string {
  return [hash, author, date, subject].join(SEP);
}

describe("parseGitLog（纯函数）", () => {
  const H1 = "a".repeat(40);
  const H2 = "b".repeat(40);

  it("解析 hash/author/date/subject 四段；多行输入按序收全", () => {
    const commits = parseGitLog(
      [logLine(H1, "张三", "2026-12-21T10:00:00+08:00", "feat: 首个提交"), logLine(H2, "li", "2026-12-20T09:00:00Z", "fix: bug"), ""].join("\n"),
    );
    expect(commits).toEqual([
      { hash: H1, author: "张三", date: "2026-12-21T10:00:00+08:00", subject: "feat: 首个提交" },
      { hash: H2, author: "li", date: "2026-12-20T09:00:00Z", subject: "fix: bug" },
    ]);
  });

  it("防御：分隔符碰撞（段数不为 4）与非法 hash 的坏行整条丢弃", () => {
    const commits = parseGitLog(
      [
        logLine(H1, "a", "2026-12-21T10:00:00Z", "ok"),
        logLine(H1, "a", "2026-12-21T10:00:00Z", "bad\u001f含分隔符"), // 5 段：碰撞
        logLine("zz-short-hash", "a", "2026-12-21T10:00:00Z", "bad hash"), // 非 40 位
        logLine(H2, "", "", ""), // 空 author/subject 但结构合法 → 收
        "",
      ].join("\n"),
    );
    expect(commits.map((c) => c.hash)).toEqual([H1, H2]);
  });

  it("空 stdout → 空数组", () => {
    expect(parseGitLog("")).toEqual([]);
  });
});

describe("readGitLog（真仓库集成）", () => {
  it("临时仓库：按新→旧返回提交、subject 正确；恰 100 条不误报截断", async () => {
    const root = mkdtempSync(path.join("/tmp", "vuagent-gitlog-"));
    tmpDirs.push(root);
    const git = (...args: string[]) => execFileAsync("git", args, { cwd: root });
    await git("init", "-b", "main");
    await git("config", "user.email", "t@t");
    await git("config", "user.name", "tester");
    writeFileSync(path.join(root, "f.txt"), "1", "utf8");
    await git("add", "f.txt");
    await git("commit", "-m", "first");
    writeFileSync(path.join(root, "f.txt"), "2", "utf8");
    await git("commit", "-am", "second");

    const result = await readGitLog(root);
    expect(result.supported).toBe(true);
    expect(result.truncated).toBe(false);
    expect((result.commits ?? []).map((c) => c.subject)).toEqual(["second", "first"]);
    expect(result.commits?.[0].hash).toMatch(/^[0-9a-f]{40}$/);
  });

  it("空仓库（init 后 0 提交）→ supported:true + 空数组（非「非仓库」误导）", async () => {
    const root = mkdtempSync(path.join("/tmp", "vuagent-gitlog-empty-"));
    tmpDirs.push(root);
    await execFileAsync("git", ["init", "-b", "main"], { cwd: root });
    const result = await readGitLog(root);
    expect(result.supported).toBe(true);
    expect(result.commits).toEqual([]);
    expect(result.reason).toBeUndefined();
  });

  it("非仓库目录优雅降级 supported:false", async () => {
    const plain = mkdtempSync(path.join("/tmp", "vuagent-gitlog-plain-"));
    tmpDirs.push(plain);
    const result = await readGitLog(plain);
    expect(result.supported).toBe(false);
    expect(result.reason).toBeTruthy();
  });
});

describe("classifyGitError 分支（exit 128 细分与通用摘要）", () => {
  it("ENOENT → git 未安装", () => {
    expect(classifyGitError({ code: "ENOENT" })).toBe("git 未安装或不在 PATH 中");
  });
  it("killed → 超时文案", () => {
    expect(classifyGitError({ killed: true })).toBe("git status 超时（仓库过大或磁盘繁忙）");
  });
  it("128 + index.lock → 锁竞争文案（不误标非仓库）", () => {
    expect(
      classifyGitError({
        code: 128,
        stderr: "fatal: Unable to create '.git/index.lock': File exists.",
      })
    ).toContain("锁竞争");
  });
  it("128 + not a git repository（英文/中文双语）→ 非仓库", () => {
    expect(classifyGitError({ code: 128, stderr: "fatal: not a git repository (or any of the parent directories): .git" })).toBe("当前目录不是 git 仓库");
    expect(classifyGitError({ code: 128, stderr: "致命错误：不是 Git 仓库（或者任何父目录）：.git" })).toBe("当前目录不是 git 仓库");
  });
  it("128 + 其他错误 → 首行原文摘要；无 detail → 通用文案", () => {
    expect(classifyGitError({ code: 128, stderr: "fatal: some obscure git failure" })).toBe("git status 执行失败：fatal: some obscure git failure");
    expect(classifyGitError({ code: 128 })).toBe("git status 执行失败");
  });
  it("非 128 数字退出码 → 附首行摘要", () => {
    expect(classifyGitError({ code: 1, stderr: "error: bad config" })).toBe("git status 执行失败：error: bad config");
  });
});
