// @vitest-environment happy-dom
/**
 * ToolsPanel 记忆分组（TASK-180 评审拍板：分组 + 真值投影）：
 * - memory 三件从内置分组剥离，独立分区内不渲染 per-tool 开关（收编标注）
 * - 组级开关直接映射 memory.generate / memory.use，点击 emit toggle-memory
 *   （写入路径由宿主 onConfigPatch('memory', key, value) 承接——单一真理源）
 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import ToolsPanel from "../components/settings/ToolsPanel.vue";
import type { ToolItem } from "../api/client";

const tool = (name: string, over: Partial<ToolItem> = {}): ToolItem => ({
  name,
  description: `${name} 描述文本`,
  riskLevel: "low",
  writesWorkspace: false,
  requiresApproval: false,
  enabled: true,
  timeoutMs: null,
  source: "builtin",
  ...over,
});

const sampleTools = (): ToolItem[] => [
  tool("memory_save"),
  tool("memory_recall"),
  tool("memory_forget"),
  tool("fs_read"),
];

function mountPanel(props: Record<string, unknown> = {}) {
  return mount(ToolsPanel, {
    props: {
      tools: sampleTools(),
      loading: false,
      loadError: "",
      memoryGenerate: true,
      memoryUse: false,
      ...props,
    },
  });
}

describe("ToolsPanel 记忆分组（TASK-180 分组 + 真值投影）", () => {
  it("渲染记忆分组：组级开关两个（写入/检索），三件工具行以受管徽标标识且无独立开关", () => {
    const wrapper = mountPanel();
    const text = wrapper.text();
    expect(text).toContain("工作区记忆工具");
    expect(text).toContain("memory_save");
    expect(text).toContain("设置 → 记忆");

    // 开关总数：组级 2（写入/检索）+ 常规工具 fs_read 1 = 3（memory 三件没有独立开关）
    const switches = wrapper.findAll(".va-settings__switch");
    expect(switches).toHaveLength(3);
    // 工具行的受管标识是标题行 nowrap 徽标（设置 → 记忆），不是右列文本——右列槽窄会逐字换行
    const saveRow = wrapper
      .findAll(".va-settings__toggle-row")
      .find((r) => r.text().includes("memory_save") && r.text().includes("低风险"))!;
    expect(saveRow.findAll(".va-settings__switch")).toHaveLength(0);
    expect(saveRow.find(".va-settings__tool-badge").text()).toContain("低风险");
    expect(saveRow.text()).toContain("设置 → 记忆");
  });

  it("内置分组剥离 memory 三件：切到「系统基础」筛选后无记忆内容", async () => {
    const wrapper = mountPanel();
    const builtinChip = wrapper
      .findAll("button")
      .find((b) => b.text().includes("系统基础"))!;
    await builtinChip.trigger("click");
    expect(wrapper.text()).toContain("fs_read");
    expect(wrapper.text()).not.toContain("memory_save");
    expect(wrapper.text()).not.toContain("工作区记忆工具");
  });

  it("组级开关点击 emit toggle-memory（键值直传，宿主写 memory 配置）", async () => {
    const wrapper = mountPanel({ memoryGenerate: true, memoryUse: false });
    const writeSwitch = wrapper.find('[role="switch"][aria-label="切换记忆写入"]');
    await writeSwitch.trigger("click");
    expect(wrapper.emitted("toggle-memory")?.[0]).toEqual(["generate", false]);

    const recallSwitch = wrapper.find('[role="switch"][aria-label="切换记忆检索"]');
    await recallSwitch.trigger("click");
    expect(wrapper.emitted("toggle-memory")?.[1]).toEqual(["use", true]);
  });

  it("开关状态由 props 驱动（真值投影）：memoryGenerate=false 时写入开关呈关闭态", () => {
    const wrapper = mountPanel({ memoryGenerate: false, memoryUse: true });
    const writeSwitch = wrapper.find('[role="switch"][aria-label="切换记忆写入"]');
    expect(writeSwitch.attributes("aria-checked")).toBe("false");
    const recallSwitch = wrapper.find('[role="switch"][aria-label="切换记忆检索"]');
    expect(recallSwitch.attributes("aria-checked")).toBe("true");
  });
});
