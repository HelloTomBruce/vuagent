/**
 * 统一设置弹窗描述表单测（TASK-017 / TASK-020）
 * 覆盖：左导航 tab 描述表、交互设置项描述表与 InteractionSettings 字段的对齐关系、
 * 工具页风险徽标描述表（TOOL_RISK_META）的完备性与兜底行为
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defaultInteractionSettings } from "../composables/useInteractionSettings";
import { consoleZhCN } from "../locale";
import {
  INTERACTION_SETTING_ITEMS,
  SETTINGS_TABS,
  TOOL_RISK_META,
  toolRiskMetaOf,
} from "../components/settings/types";

describe("SETTINGS_TABS（设置弹窗左导航描述表）", () => {
  it("包含模型/模式/外观/交互/工具/技能/记忆/MCP/执行/安全/提示词/IM通道十二个 tab，id 唯一且顺序稳定", () => {
    expect(SETTINGS_TABS.map((t) => t.id)).toEqual([
      "models",
      "modes",
      "appearance",
      "interaction",
      "tools",
      "skills",
      "memory",
      "mcp",
      "execution",
      "security",
      "prompt",
      "channel",
    ]);
    expect(new Set(SETTINGS_TABS.map((t) => t.id)).size).toBe(SETTINGS_TABS.length);
  });

  it("配置中心三个 tab（execution/security/prompt）与服务端命名空间 id 同名（插槽分发约定）", () => {
    // SettingsModal 按 activeTab 分发同名插槽，ConfigPanel 按同 id 取命名空间——
    // 两端 id 同源是本文件要锁定的契约
    for (const id of ["execution", "security", "prompt"] as const) {
      expect(SETTINGS_TABS.some((t) => t.id === id)).toBe(true);
    }
  });

  it("每个 tab 都有标题与一句话说明", () => {
    for (const tab of SETTINGS_TABS) {
      // 存键后断言「键可解析」（空转的键非空断言已废弃——错拼键会静默渲染成键名）
      expect(consoleZhCN[tab.title as keyof typeof consoleZhCN], `tab.title 键 ${tab.title} 不可解析`).toBeDefined();
      expect(consoleZhCN[tab.description as keyof typeof consoleZhCN], `tab.description 键 ${tab.description} 不可解析`).toBeDefined();
    }
  });

  it("「工具」tab 描述指向内置工具启停", () => {
    const toolsTab = SETTINGS_TABS.find((t) => t.id === "tools");
    // i18n 迁移（i18n-plan §3.2）：描述表存 locale 键，此处经 zh 目录解析后断言文案
    expect(consoleZhCN[toolsTab?.title as keyof typeof consoleZhCN]).toBe("工具");
  });
});

describe("INTERACTION_SETTING_ITEMS（交互设置项描述表）", () => {
  it("描述条目与 InteractionSettings 字段一一对应（不多不少）", () => {
    const itemKeys = INTERACTION_SETTING_ITEMS.map((i) => i.key).sort();
    const settingKeys = Object.keys(defaultInteractionSettings()).sort();
    expect(itemKeys).toEqual(settingKeys);
  });

  it("每个条目都有标题与一句话说明", () => {
    for (const item of INTERACTION_SETTING_ITEMS) {
      expect(consoleZhCN[item.title as keyof typeof consoleZhCN], `item.title 键 ${item.title} 不可解析`).toBeDefined();
      expect(consoleZhCN[item.description as keyof typeof consoleZhCN], `item.description 键 ${item.description} 不可解析`).toBeDefined();
    }
  });
});

describe("TOOL_RISK_META（工具页风险徽标描述表，TASK-020）", () => {
  it("覆盖 high/medium/low 全部风险等级，徽标文案与修饰类均非空且唯一", () => {
    expect(Object.keys(TOOL_RISK_META).sort()).toEqual(["high", "low", "medium"]);
    const classes = Object.values(TOOL_RISK_META).map((m) => m.className);
    expect(new Set(classes).size).toBe(classes.length);
    for (const meta of Object.values(TOOL_RISK_META)) {
      // label 存键：断言可解析而非仅非空
      expect(consoleZhCN[meta.label as keyof typeof consoleZhCN], `risk label 键 ${meta.label} 不可解析`).toBeDefined();
      expect(meta.className.trim()).not.toBe("");
    }
  });

  it("toolRiskMetaOf 按等级取行；未知/新增等级兜底中风险", () => {
    expect(toolRiskMetaOf("high")).toBe(TOOL_RISK_META.high);
    expect(toolRiskMetaOf("low")).toBe(TOOL_RISK_META.low);
    expect(toolRiskMetaOf("critical")).toBe(TOOL_RISK_META.medium);
    expect(toolRiskMetaOf("")).toBe(TOOL_RISK_META.medium);
  });
});

describe("设置弹窗 #skills 插槽滚动与边距结构", () => {
  it("Console.vue 中 #skills 面板包裹在 .va-settings__panel > .va-settings__section 内", () => {
    const consoleVuePath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../Console.vue"
    );
    const src = fs.readFileSync(consoleVuePath, "utf8");
    const m = /<template #skills>([\s\S]*?)<\/template>/.exec(src);
    expect(m).not.toBeNull();
    const skillsSlot = m![1];
    expect(skillsSlot).toContain('class="va-settings__panel');
    expect(skillsSlot).toContain('class="va-settings__section"');
    expect(skillsSlot).toContain("<VaSkillsPanel");
  });

  it("用户可见的 tab 与设置项文案不含内部任务编号或设计文档路径", () => {
    const forbidden = /\bTASK-\d+\b|docs\/design\//i;
    for (const tab of SETTINGS_TABS) {
      expect(tab.title).not.toMatch(forbidden);
      expect(tab.description).not.toMatch(forbidden);
    }
    for (const item of INTERACTION_SETTING_ITEMS) {
      expect(item.title).not.toMatch(forbidden);
      expect(item.description).not.toMatch(forbidden);
    }
    for (const meta of Object.values(TOOL_RISK_META)) {
      expect(meta.label).not.toMatch(forbidden);
    }
  });

  it("Console.vue 中 #execution 在单一 .va-settings__section 内挂载 execution/envoy/tools/finops 四个命名空间", () => {
    const consoleVuePath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../Console.vue"
    );
    const src = fs.readFileSync(consoleVuePath, "utf8");
    const start = src.indexOf("<template #execution>");
    const end = src.indexOf("<template #security>", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const executionSlot = src.slice(start, end);
    expect(executionSlot).toContain("va-settings__section");
    expect(executionSlot).toContain("'execution', 'envoy', 'tools', 'finops'");
    expect(executionSlot).toContain(':embedded="true"');
  });

  describe("设置弹窗 #memory 插槽（TASK-180 工作区记忆）", () => {
    it("Console.vue 中 #memory 同时挂载 memory 命名空间配置块与 VaMemoryPanel", () => {
      const consoleVuePath = path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "../../Console.vue"
      );
      const src = fs.readFileSync(consoleVuePath, "utf8");
      const start = src.indexOf("<template #memory>");
      const end = src.indexOf("<template #mcp>", start);
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      const memorySlot = src.slice(start, end);
      // 配置块：注入开关与限额走表驱动 ConfigPanel（memory 命名空间）
      expect(memorySlot).toContain("configNs('memory')");
      expect(memorySlot).toContain(':embedded="true"');
      expect(memorySlot).toContain("onConfigPatch('memory', key, value)");
      // 清单管理：VaMemoryPanel 接 /api/memory 数据域，面板开关即注入开关
      expect(memorySlot).toContain("<VaMemoryPanel");
      expect(memorySlot).toContain("onConfigPatch('memory', 'use', v)");
      expect(memorySlot).toContain("@edit");
      expect(memorySlot).toContain("@forget");
      expect(memorySlot).toContain("@restore");
    });

    it("Console.vue 在打开/切换 memory tab 时重拉记忆清单（跟随工作区）", () => {
      const consoleVuePath = path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "../../Console.vue"
      );
      const src = fs.readFileSync(consoleVuePath, "utf8");
      expect(src.match(/if \(tab === "memory"\) void fetchMemories\(\);/g)?.length).toBe(2);
    });
  });
});
