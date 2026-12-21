/**
 * 工具描述双语化守卫（i18n 补齐）：
 * - zh 镜像漂移守卫：目录 s.tools.<name>.description 必须与注册表工具描述逐字一致
 *   （定义处 zh 是模型词汇表单一事实来源，目录镜像过期即报红）；
 * - EN 覆盖守卫：每个 zh 镜像键必有非空 EN 对应；
 * - /api/tools 展示层：Accept-Language 命中 en → 已迁移工具返回 EN 描述；
 *   缺省/zh → 原文。MCP 等未迁移工具两态都回原文。
 */
import { describe, it, expect } from "vitest";
import { serverZhCN, serverEnUS } from "../src/locale/index.js";
import { createHarnessServer } from "../src/server.js";
import type { HarnessTool } from "../src/core/types.js";
import { Type } from "@sinclair/typebox";

const zhTable = serverZhCN as unknown as Record<string, string>;
const enTable = serverEnUS as unknown as Record<string, string>;

const H = { "Content-Type": "application/json", Origin: "http://localhost:5173" };

describe("工具描述双语化守卫", () => {
  const zhToolKeys = Object.keys(zhTable).filter((k) => k.startsWith("s.tools.") && k.endsWith(".description"));

  it("zh 镜像与注册表工具描述逐字一致（漂移即报红）", () => {
    const { toolRegistry } = createHarnessServer({ dbPath: ":memory:" });
    expect(zhToolKeys.length).toBeGreaterThan(0);
    const drifted: string[] = [];
    for (const key of zhToolKeys) {
      const name = key.slice("s.tools.".length, -".description".length);
      const tool = toolRegistry.get(name);
      if (!tool) {
        drifted.push(`${name}: 目录有键但注册表无此工具（工具被删除/改名后目录未同步）`);
        continue;
      }
      if (tool.description !== zhTable[key]) drifted.push(`${name}: 目录镜像与定义处描述不一致`);
    }
    expect(drifted, `漂移清单:\n${drifted.join("\n")}`).toEqual([]);
  });

  it("EN 覆盖：每个 zh 镜像键必有非空 EN 对应", () => {
    const missing = zhToolKeys.filter((k) => {
      const v = enTable[k];
      return typeof v !== "string" || v.trim() === "";
    });
    expect(missing, `EN 缺失键:\n${missing.join("\n")}`).toEqual([]);
  });

  it("/api/tools：Accept-Language en → 已迁移工具返回 EN 描述；缺省 → zh 原文；未迁移工具（customTools 夹具）严格回原文", async () => {
    // 未迁移夹具（无 s.tools 镜像键）：EN 模式下必须严格等于夹具原文（消灭
    // 「desc ?? desc」恒真式——回退分支此前无测试保护）
    const legacyProbe: HarnessTool = {
      name: "custom_legacy_probe",
      description: "Legacy custom probe with no locale mirror key (fixture).",
      parameters: Type.Object({}),
      riskLevel: "low",
      async execute() {
        return { ok: true };
      },
    };
    const { app } = createHarnessServer({ dbPath: ":memory:", customTools: [legacyProbe] });

    const en = await (await app.request("/api/tools", { headers: { ...H, "Accept-Language": "en-US" } })).json();
    const enTools = en as Array<{ name: string; description: string; source: string }>;
    const enBash = enTools.find((t) => t.name === "bash_run")!;
    expect(enBash.description).not.toContain("工作区");
    expect(enBash.description).toContain("workspace");

    // 回退分支严格相等：未迁移 custom 工具 = 夹具原文（非恒真式）
    const enLegacy = enTools.find((t) => t.name === "custom_legacy_probe")!;
    expect(enLegacy.description).toBe("Legacy custom probe with no locale mirror key (fixture).");

    // 反向覆盖：所有第一方工具（builtin/ui_component）必有镜像键（新增内置工具
    // 忘记补目录时 EN 模式静默回退中文——此处报红）
    const reverseMissing = enTools
      .filter((t) => t.source === "builtin" || t.source === "ui_component")
      .filter((t) => {
        const v = enTable[`s.tools.${t.name}.description`];
        return typeof v !== "string" || v.trim() === "";
      })
      .map((t) => t.name);
    expect(reverseMissing, `第一方工具缺 EN 镜像键:\n${reverseMissing.join("\n")}`).toEqual([]);

    const zh = await (await app.request("/api/tools", { headers: H })).json();
    const zhBash = (zh as Array<{ name: string; description: string }>).find((t) => t.name === "bash_run")!;
    expect(zhBash.description).toBe(zhTable["s.tools.bash_run.description"]);
    expect(zhBash.description).toContain("工作区");
    const zhLegacy = (zh as Array<{ name: string; description: string }>).find((t) => t.name === "custom_legacy_probe")!;
    expect(zhLegacy.description).toBe("Legacy custom probe with no locale mirror key (fixture).");
  });
});
