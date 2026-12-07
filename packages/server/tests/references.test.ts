import { describe, expect, it, afterEach, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  parseReferenceDeclarations,
  resolveReferences,
  listRootEntries,
  MAX_REFERENCES,
  REFERENCE_DESCRIPTION_MAX,
} from "../src/core/references.js";
import { buildReferenceBlock } from "../src/core/system-prompt.js";
import { CONFIG_SCHEMA } from "../src/core/config-schema.js";
import { resolveNamespaceValues } from "../src/core/config-resolver.js";

const cleanups: string[] = [];
async function tmpDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-refs-"));
  cleanups.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (cleanups.length) {
    const dir = cleanups.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe("parseReferenceDeclarations", () => {
  it("合法声明数组正常解析", () => {
    const raw = JSON.stringify([
      { alias: "docs", path: "../docs", description: "产品文档" },
      { alias: "sdk", repository: "example/sdk", hidden: true },
    ]);
    const decls = parseReferenceDeclarations(raw);
    expect(decls).toHaveLength(2);
    expect(decls[0]).toEqual({ alias: "docs", path: "../docs", description: "产品文档" });
    expect(decls[1].alias).toBe("sdk");
    expect(decls[1].hidden).toBe(true);
  });

  it("损坏 JSON / 非数组 → 空数组（fail-open）", () => {
    expect(parseReferenceDeclarations("not json")).toEqual([]);
    expect(parseReferenceDeclarations('{"alias":"x"}')).toEqual([]);
    expect(parseReferenceDeclarations("")).toEqual([]);
  });

  it("非法条目跳过：alias 缺失/非法、path+repository 全缺", () => {
    const raw = JSON.stringify([
      { path: "../x" }, // 无 alias
      { alias: "bad alias", path: "../x" }, // alias 含空格
      { alias: "bad/slash", path: "../x" }, // alias 含斜杠
      { alias: "ok-but-empty" }, // 无 path 无 repository
      { alias: "good", path: "../x" },
    ]);
    const decls = parseReferenceDeclarations(raw);
    expect(decls.map((d) => d.alias)).toEqual(["good"]);
  });

  it("description 截断到上限", () => {
    const raw = JSON.stringify([
      { alias: "d", path: "../x", description: "长".repeat(REFERENCE_DESCRIPTION_MAX + 50) },
    ]);
    const decls = parseReferenceDeclarations(raw);
    expect(decls[0].description!.length).toBe(REFERENCE_DESCRIPTION_MAX);
  });

  it("超过 MAX_REFERENCES 上限的条目丢弃", () => {
    const items = Array.from({ length: MAX_REFERENCES + 5 }, (_, i) => ({
      alias: `r${i}`,
      path: `../x${i}`,
    }));
    expect(parseReferenceDeclarations(JSON.stringify(items))).toHaveLength(MAX_REFERENCES);
  });
});

describe("resolveReferences", () => {
  it("相对路径按 workspaceRoot 解析；目录存在才保留", async () => {
    const root = await tmpDir();
    await fs.mkdir(path.join(root, "docs"), { recursive: true });
    const resolved = await resolveReferences(
      [{ alias: "docs", path: "docs", description: "文档" }],
      root
    );
    expect(resolved).toHaveLength(1);
    expect(resolved[0].path).toBe(path.join(root, "docs"));
    expect(resolved[0].description).toBe("文档");
  });

  it("目录缺失 / 指向文件 → 降级跳过（不抛异常）", async () => {
    const root = await tmpDir();
    await fs.writeFile(path.join(root, "afile.txt"), "x", "utf-8");
    const resolved = await resolveReferences(
      [
        { alias: "missing", path: "no-such-dir" },
        { alias: "afile", path: "afile.txt" }, // 文件不是目录
        { alias: "real", path: "." },
      ],
      root
    );
    expect(resolved.map((r) => r.alias)).toEqual(["real"]);
  });

  it("同名 alias 先到先得", async () => {
    const root = await tmpDir();
    await fs.mkdir(path.join(root, "d1"), { recursive: true });
    const resolved = await resolveReferences(
      [
        { alias: "dup", path: "d1", description: "first" },
        { alias: "dup", path: "d1", description: "second" },
      ],
      root
    );
    expect(resolved).toHaveLength(1);
    expect(resolved[0].description).toBe("first");
  });

  it("~ 展开：homedir 打桩后 ~/xxx 解析到打桩目录", async () => {
    const root = await tmpDir();
    const fakeHome = await tmpDir();
    await fs.mkdir(path.join(fakeHome, "reflib"), { recursive: true });
    const spy = vi.spyOn(os, "homedir").mockReturnValue(fakeHome);
    const resolved = await resolveReferences([{ alias: "lib", path: "~/reflib" }], root);
    spy.mockRestore();
    expect(resolved).toHaveLength(1);
    expect(resolved[0].path).toBe(path.join(fakeHome, "reflib"));
  });
});

describe("listRootEntries", () => {
  it("非递归一层清单（含文件与目录类型）", async () => {
    const root = await tmpDir();
    await fs.mkdir(path.join(root, "sub"), { recursive: true });
    await fs.writeFile(path.join(root, "f.txt"), "x", "utf-8");
    // 嵌套层不应出现
    await fs.mkdir(path.join(root, "sub", "deeper"), { recursive: true });

    const entries = await listRootEntries(root);
    const names = entries.map((e) => e.name).sort();
    expect(names).toEqual(["f.txt", "sub"]);
    expect(entries.find((e) => e.name === "sub")!.type).toBe("dir");
    expect(entries.find((e) => e.name === "f.txt")!.type).toBe("file");
  });

  it("目录不存在 → 空数组", async () => {
    expect(await listRootEntries("/nonexistent/xyz")).toEqual([]);
  });
});

describe("buildReferenceBlock", () => {
  it("空列表 / 全部无 description → 空串（不注入）", () => {
    expect(buildReferenceBlock([])).toBe("");
    expect(buildReferenceBlock([{ alias: "a", path: "/x" }])).toBe("");
  });

  it("有 description 时注入 alias+path+description", () => {
    const block = buildReferenceBlock([
      { alias: "docs", path: "/repo/docs", description: "产品行为与术语文档" },
    ]);
    expect(block).toContain("## 外部知识源");
    expect(block).toContain("`docs`（/repo/docs）：产品行为与术语文档");
  });

  it("R9：被 builtInTools 裁剪的检索工具不出现在引导文案（词汇表级消失）", () => {
    const block = buildReferenceBlock(
      [{ alias: "docs", path: "/repo/docs", description: "产品行为与术语文档" }],
      { bashRunVisible: false, retrievalTools: ["fs_read"] }
    );
    expect(block).toContain("fs_read");
    expect(block).not.toContain("glob");
    expect(block).not.toContain("grep");
    expect(block).not.toContain("bash_run");
  });

  it("R9：三种检索工具全被裁 → 整块不注入（教模型用不存在的工具只会诱发无效调用）", () => {
    expect(
      buildReferenceBlock(
        [{ alias: "docs", path: "/repo/docs", description: "产品行为与术语文档" }],
        { bashRunVisible: false, retrievalTools: [] }
      )
    ).toBe("");
  });

  it("R9：缺省（未传可见集）与旧行为逐字节一致（golden 零扰动）", () => {
    const refs = [{ alias: "docs", path: "/repo/docs", description: "文档" }];
    expect(buildReferenceBlock(refs)).toBe(buildReferenceBlock(refs, {}));
    expect(buildReferenceBlock(refs)).toContain("优先用 glob/grep/fs_read 检索");
  });
});

describe("references 配置命名空间（TASK-096）", () => {
  const ns = CONFIG_SCHEMA.find((n) => n.id === "references")!;

  it("命名空间已注册且默认 declarations=[]", () => {
    expect(ns).toBeDefined();
    const values = resolveNamespaceValues(ns, null);
    expect(values.declarations).toBe("[]");
  });

  it("读路径容错：非字符串 declarations 回落默认", () => {
    const values = resolveNamespaceValues(ns, { declarations: 123 });
    expect(values.declarations).toBe("[]");
  });

  it("envLock：VUAGENT_REFERENCES 显式设置时 env 优先", () => {
    process.env.VUAGENT_REFERENCES = '[{"alias":"env","path":"../envdocs"}]';
    try {
      const values = resolveNamespaceValues(ns, { declarations: "[]" });
      expect(values.declarations).toContain("envdocs");
    } finally {
      delete process.env.VUAGENT_REFERENCES;
    }
  });

  it("评审 F1：env 锁定值超长按 maxLength 截断（与写路径同口径）", () => {
    const long = '{"alias":"env","path":"../x"}' + " ".repeat(10_100);
    process.env.VUAGENT_REFERENCES = long;
    try {
      const values = resolveNamespaceValues(ns, { declarations: "[]" });
      expect((values.declarations as string).length).toBe(10_000);
    } finally {
      delete process.env.VUAGENT_REFERENCES;
    }
  });
});
