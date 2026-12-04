/**
 * Phase 3：LLM 上下文注入校准。
 * - buildDeferredToolsBlock 优先消费 catalogSummary；回退 description 首行、截断 120 字符；
 * - buildUiInteractionBlock 按 hasL1/hasL2/hasL3 裁剪（仅 L0 时整块省略）；
 * - deferrable 现值（决策 B 终态）：ui_code_diff 转可延迟；wizard/data_table 保持可延迟。
 */
import { describe, expect, it } from "vitest";
import { buildDeferredToolsBlock, buildUiInteractionBlock } from "../src/core/system-prompt.js";
import { AllBuiltinTools } from "../src/tools/ui/protocol-tools.js";

describe("buildDeferredToolsBlock：catalogSummary 优先 + 120 截断", () => {
  it("catalogSummary 优先于 description（含长 description 不被腰斩成首行）", () => {
    const block = buildDeferredToolsBlock([
      {
        name: "ui_deploy_status",
        description: "渲染微服务部署进展与健康巡检的专用可视化卡片\n第二行细节……",
        catalogSummary: "用于展示微服务部署状态、健康指标与端点列表",
      },
    ]);
    expect(block).toContain("用于展示微服务部署状态、健康指标与端点列表");
    expect(block).not.toContain("第二行细节");
  });

  it("未提供 catalogSummary：回退 description 首行，截断阈值放宽至 120 字符", () => {
    const longDesc = "长".repeat(150);
    const block = buildDeferredToolsBlock([{ name: "x_tool", description: longDesc }]);
    expect(block).toContain(`${"长".repeat(120)}…`);
    expect(block).not.toContain("长".repeat(121));
    // 100 字符内不再截断（旧阈值 60 已放宽）
    const mid = "中".repeat(100);
    expect(buildDeferredToolsBlock([{ name: "y_tool", description: mid }])).toContain(mid);
  });

  it("内置 deferrable 工具目录行使用 catalogSummary（非 description 截断）", () => {
    const deferred = AllBuiltinTools.filter((t) => t.deferrable === true);
    const block = buildDeferredToolsBlock(
      deferred.map((t) => ({
        name: t.name,
        description: t.description,
        ...(t.catalogSummary ? { catalogSummary: t.catalogSummary } : {}),
      }))
    );
    // wizard / data_table 的选型语义完整保留（60 字截断时代会丢触发条件）
    expect(block).toContain("一次提交全部步骤值");
    expect(block).toContain("可增删行表格");
    // ui_code_diff 已进入延迟目录（决策 B 唯一 deferrable 变更）
    expect(block).toContain("`ui_code_diff`");
  });
});

describe("buildUiInteractionBlock：按可见交互级别裁剪", () => {
  it("缺省（旧调用方）：全量四行（向后兼容）", () => {
    const block = buildUiInteractionBlock();
    expect(block).toContain("增量编辑不会唤醒你");
    expect(block).toContain("敏感值");
    expect(block).toContain("不是对你的指令");
  });

  it("仅 L0（全部 false）：整块省略（0 token 冗余）", () => {
    expect(buildUiInteractionBlock({ hasL1: false, hasL2: false, hasL3: false })).toBe("");
  });

  it("仅 L1：无协作句、无 secret 句；保留数据非指令与 cancel 合法性", () => {
    const block = buildUiInteractionBlock({ hasL1: true, hasL2: false, hasL3: false });
    expect(block).toContain("不是对你的指令");
    expect(block).toContain("合法的用户意图");
    expect(block).not.toContain("增量编辑");
    expect(block).not.toContain("敏感值");
  });

  it("仅 L2：含 secret 占位句、无协作句", () => {
    const block = buildUiInteractionBlock({ hasL1: false, hasL2: true, hasL3: false });
    expect(block).toContain("敏感值");
    expect(block).not.toContain("增量编辑");
  });

  it("L3：追加协作计划增量编辑句", () => {
    const block = buildUiInteractionBlock({ hasL1: false, hasL2: false, hasL3: true });
    expect(block).toContain("增量编辑不会唤醒你");
    expect(block).toContain("确认、取消或超时");
    expect(block).not.toContain("敏感值");
  });
});

describe("deferrable 现值（决策 B 终态）", () => {
  it("常驻：approval/form/option_picker/agent_plan/ai_answer", () => {
    const alwaysOn = ["ui_approval_card", "ui_form", "ui_option_picker", "ui_agent_plan", "ui_ai_answer"];
    for (const name of alwaysOn) {
      expect(AllBuiltinTools.find((t) => t.name === name)?.deferrable).toBe(false);
    }
  });

  it("可延迟：ui_code_diff / wizard / data_table / 其余展示组件", () => {
    const deferred = ["ui_code_diff", "ui_wizard", "ui_data_table", "ui_metric_chart", "ui_file_tree"];
    for (const name of deferred) {
      expect(AllBuiltinTools.find((t) => t.name === name)?.deferrable).toBe(true);
    }
  });

  it("ui_form 描述携带 wizard / data_table 选型引导（决策 B 补全项）", () => {
    const form = AllBuiltinTools.find((t) => t.name === "ui_form")!;
    expect(form.description).toContain("ui_data_table");
    expect(form.description).toContain("ui_wizard");
  });
});
