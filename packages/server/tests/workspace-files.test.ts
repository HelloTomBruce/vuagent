/**
 * GET /api/workspaces/:id/files 测试：
 * - 目录树结构（目录在前、按名排序、相对路径 POSIX 分隔）
 * - 忽略 node_modules 等目录
 * - 未知工作区 404
 * - 目录忽略清单回归（buildFileTree 单元级，含 .pnpm-store）
 */
import fs from "node:fs/promises";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, afterEach, beforeEach } from "vitest";
import { createHarnessServer } from "../src/server.js";
import { buildFileTree, type WorkspaceFileNode } from "../src/core/workspace-files.js";

const tmpDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tmpDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function makeTempWorkspace() {
  const root = await fs.mkdtemp(path.join("/tmp", "vuagent-ws-"));
  tmpDirs.push(root);
  await fs.writeFile(path.join(root, "README.md"), "# demo");
  await fs.writeFile(path.join(root, "a.ts"), "export {}");
  await fs.mkdir(path.join(root, "src/lib"), { recursive: true });
  await fs.writeFile(path.join(root, "src/index.ts"), "export {}");
  await fs.writeFile(path.join(root, "src/lib/util.ts"), "export {}");
  await fs.mkdir(path.join(root, "node_modules/pkg"), { recursive: true });
  await fs.writeFile(path.join(root, "node_modules/pkg/index.js"), "module.exports = 1");

  const { app } = createHarnessServer({ dbPath: ":memory:" });
  const created = await app.request("/api/workspaces", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "demo", rootPath: root, permission: "read-write" }),
  });
  const ws = await created.json();
  return { app, ws };
}

interface FileNodeLite {
  path: string;
  type: "file" | "dir";
  children?: FileNodeLite[];
}

function findNode(nodes: FileNodeLite[], p: string): FileNodeLite | undefined {
  for (const n of nodes) {
    if (n.path === p) return n;
    if (n.children) {
      const hit = findNode(n.children, p);
      if (hit) return hit;
    }
  }
  return undefined;
}

describe("GET /api/workspaces/:id/files", () => {
  it("返回目录树：目录在前、忽略 node_modules、相对路径", async () => {
    const { app, ws } = await makeTempWorkspace();
    const res = await app.request(`/api/workspaces/${ws.id}/files`);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.root).toBe(ws.rootPath);
    expect(json.truncated).toBe(false);

    const tree: FileNodeLite[] = json.tree;
    const src = findNode(tree, "src");
    expect(src?.type).toBe("dir");
    // 目录在前：第一个节点是 src 目录
    expect(tree[0]?.path).toBe("src");
    // node_modules 被忽略
    expect(findNode(tree, "node_modules")).toBeUndefined();
    // 深层文件可达（src/lib/util.ts）
    const util = findNode(tree, "src/lib/util.ts");
    expect(util?.type).toBe("file");
    // 顶层文件在列
    expect(findNode(tree, "README.md")?.type).toBe("file");
  });

  it("未知工作区返回 404", async () => {
    const { app } = createHarnessServer({ dbPath: ":memory:" });
    const res = await app.request("/api/workspaces/ws-not-exist/files");
    expect(res.status).toBe(404);
  });

  it("rootPath 不存在时返回空树而非 500", async () => {
    const { app } = createHarnessServer({ dbPath: ":memory:" });
    const created = await app.request("/api/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "ghost", rootPath: "/tmp/vuagent-not-exist-xyz", permission: "read-write" }),
    });
    const ws = await created.json();
    const res = await app.request(`/api/workspaces/${ws.id}/files`);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.tree).toEqual([]);
  });
});

/* ==========================================================================
   目录忽略清单回归（单元级）：过滤发生在服务端数据源，VaFileTree 是纯展示
   组件——清单锁在这里，防止清单项被无意删除后海量依赖/store 文件占满
   maxNodes 上限、把正常源码挤出截断边界。
   ========================================================================== */

describe("buildFileTree 目录忽略清单", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(path.join("/tmp", "vuagent-ws-files-"));
    tmpDirs.push(root);
    // node_modules（npm/pnpm 依赖）
    mkdirSync(path.join(root, "node_modules/.pnpm/pkg@1"), { recursive: true });
    writeFileSync(path.join(root, "node_modules/.pnpm/pkg@1/int.js"), "x");
    // .pnpm-store（pnpm content-addressable store 落在工作区内时以万计文件）
    mkdirSync(path.join(root, ".pnpm-store/v3/files/ab"), { recursive: true });
    writeFileSync(path.join(root, ".pnpm-store/v3/files/ab/cd"), "x");
    // .git（版本控制元数据）
    mkdirSync(path.join(root, ".git/objects"), { recursive: true });
    // 正常源码
    mkdirSync(path.join(root, "src/deep"), { recursive: true });
    writeFileSync(path.join(root, "src/index.ts"), "export {}");
    writeFileSync(path.join(root, "src/deep/util.ts"), "export {}");
  });

  /** 展平整棵树（含嵌套 children）取全部路径 */
  function flatten(nodes: WorkspaceFileNode[]): string[] {
    return nodes.flatMap((n) => [n.path, ...flatten(n.children ?? [])]);
  }

  it("过滤 node_modules / .pnpm-store / .git，保留正常源码", async () => {
    const { tree, truncated } = await buildFileTree(root, { maxDepth: 4, maxNodes: 2000 });

    const paths = flatten(tree);
    expect(paths).toContain("src");
    expect(paths).toContain("src/index.ts");
    expect(paths).toContain("src/deep/util.ts");
    expect(paths.some((p) => p.includes("node_modules"))).toBe(false);
    expect(paths.some((p) => p.includes(".pnpm-store"))).toBe(false);
    expect(paths.some((p) => p.startsWith(".git"))).toBe(false);
    expect(truncated).toBe(false);
  });

  it("所有以 . 开头的目录一律隐藏（如 .github / .vscode / .agents），点文件保留展示", async () => {
    mkdirSync(path.join(root, ".github/workflows"), { recursive: true });
    writeFileSync(path.join(root, ".github/workflows/ci.yml"), "on: push");
    mkdirSync(path.join(root, ".vscode"), { recursive: true });
    mkdirSync(path.join(root, ".agents/skills"), { recursive: true });
    writeFileSync(path.join(root, ".env.example"), "FOO=1");
    writeFileSync(path.join(root, ".gitignore"), "dist/\n");

    const { tree } = await buildFileTree(root, { maxDepth: 4, maxNodes: 2000 });
    const paths = flatten(tree);
    expect(paths.some((p) => p.startsWith(".github"))).toBe(false);
    expect(paths.some((p) => p.startsWith(".vscode"))).toBe(false);
    expect(paths.some((p) => p.startsWith(".agents"))).toBe(false);
    expect(paths).toContain(".env.example");
    expect(paths).toContain(".gitignore");
  });
});
