/**
 * .gitignore 解析匹配 + buildFileTree 集成过滤
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, afterEach } from "vitest";
import { parseGitignore, isGitignored } from "../src/core/gitignore.js";
import { buildFileTree, type WorkspaceFileNode } from "../src/core/workspace-files.js";

const tmpDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tmpDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function makeRoot(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-gitignore-"));
  tmpDirs.push(dir);
  return dir;
}

const flatten = (nodes: WorkspaceFileNode[]): string[] =>
  nodes.flatMap((n) => [n.path, ...flatten(n.children ?? [])]);

describe("parseGitignore / isGitignored", () => {
  it("方括号类健壮性：未闭合不抛错按字面处理，[^]] / []] 按 fnmatch 语义（评审 Required 回归）", () => {
    const root = "/repo";
    const rules = parseGitignore("[a\n[^]]\n[]]\n[unclosed", root);
    const check = (rel: string) => isGitignored(path.join(root, rel), false, rules);

    // "[unclosed" 未闭合：[ 按字面量，规则不抛错、其余规则不受影响
    expect(() => parseGitignore("[a\\]\n*.log", root)).not.toThrow();
    expect(check("[a")).toBe(true);
    // [^]]：任意非 ] 单字符——"a" 恰好命中（规则语义正确）
    expect(check("a")).toBe(true);
    // [^]]：非 ] 字符
    expect(check("x")).toBe(true);
    // []]：恰好匹配 ]（last-match-wins 覆盖前一条取反规则）
    expect(check("]")).toBe(true);
    // 两字符输入不命中任何单字符类
    expect(check("xy")).toBe(false);
  });

  it("支持通配符、**、字符类、目录后缀、根锚定与 ! 取反", () => {
    const root = "/repo";
    const rules = parseGitignore(
      [
        "# 注释",
        "",
        "*.log",
        "!keep.log",
        "logs/",
        "/dist",
        "docs/generated",
        "**/temp/**",
        "[ab].js",
        "a/**/z.ts",
      ].join("\n"),
      root
    );
    const check = (rel: string, isDir = false) => isGitignored(path.join(root, rel), isDir, rules);

    expect(check("a.log")).toBe(true);
    expect(check("sub/b.log")).toBe(true);
    expect(check("keep.log")).toBe(false);
    expect(check("sub/keep.log")).toBe(false);

    expect(check("logs", true)).toBe(true);
    expect(check("logs/readme.txt")).toBe(false); // 目录本身被剪枝；logs/ 规则只匹配目录名
    expect(check("a.txt")).toBe(false);

    expect(check("dist", true)).toBe(true);
    expect(check("sub/dist", true)).toBe(false); // /dist 仅锚定根

    expect(check("docs/generated", true)).toBe(true);
    expect(check("sub/docs/generated", true)).toBe(false);

    expect(check("temp/x/y.txt")).toBe(true);
    expect(check("sub/temp/x.txt")).toBe(true);
    expect(check("sub/not-temp/x.txt")).toBe(false);

    expect(check("a.js")).toBe(true);
    expect(check("c.js")).toBe(false);
    expect(check("a/z.ts")).toBe(true);
    expect(check("a/x/y/z.ts")).toBe(true);
  });
});

describe("buildFileTree · .gitignore 集成", () => {
  it("根与子目录嵌套 .gitignore 生效；被忽略目录不占 maxNodes 配额；可用 respectGitignore=false 关闭", async () => {
    const root = await makeRoot();
    await fs.writeFile(path.join(root, ".gitignore"), "ignored-dir/\n*.log\n!keep.log\n");
    await fs.mkdir(path.join(root, "ignored-dir"), { recursive: true });
    await fs.writeFile(path.join(root, "ignored-dir", "secret.txt"), "x");
    await fs.writeFile(path.join(root, "debug.log"), "x");
    await fs.writeFile(path.join(root, "keep.log"), "x");

    await fs.mkdir(path.join(root, "packages/server/generated"), { recursive: true });
    await fs.writeFile(path.join(root, "packages/server/.gitignore"), "generated/\n");
    await fs.writeFile(path.join(root, "packages/server/index.ts"), "x");
    await fs.mkdir(path.join(root, "packages/other"), { recursive: true });
    await fs.writeFile(path.join(root, "packages/other/index.ts"), "x");
    await fs.mkdir(path.join(root, "packages/other/generated"), { recursive: true });
    await fs.writeFile(path.join(root, "packages/other/generated/keep.ts"), "x");

    const { tree, truncated } = await buildFileTree(root, { maxNodes: 10 });
    const paths = flatten(tree);
    expect(paths).toContain("packages/server/index.ts");
    expect(paths).toContain("packages/other/generated/keep.ts");
    expect(paths).toContain("keep.log");
    expect(paths).toContain(".gitignore");
    expect(paths).not.toContain("debug.log");
    expect(paths.some((p) => p.startsWith("ignored-dir"))).toBe(false);
    expect(paths.some((p) => p.startsWith("packages/server/generated"))).toBe(false);
    expect(truncated).toBe(false);

    const all = await buildFileTree(root, { respectGitignore: false });
    expect(flatten(all.tree)).toContain("debug.log");
    expect(flatten(all.tree)).toContain("ignored-dir/secret.txt");
  });
});
