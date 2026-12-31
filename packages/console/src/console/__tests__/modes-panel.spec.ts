// @vitest-environment happy-dom
/**
 * 模式编辑器穿梭框：MCP 工具从工具面迁到 MCP 面（树形：server 父节点 → 工具子节点）。
 * - 工具面不再出现 MCP 工具
 * - MCP 面按 server 分组展示 MCP 工具
 * - 旧数据兼容：tools 里混有 mcp__ 工具时编辑期迁到 MCP 面，保存写回 mcp 面
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import type { ToolItem } from "../api/client";

vi.mock("../api/client", () => ({
  listModes: vi.fn(),
  listTools: vi.fn(),
  listSkills: vi.fn(),
  createModeApi: vi.fn(),
  patchModeApi: vi.fn(),
  deleteModeApi: vi.fn(),
}));

import ModesPanel from "../components/settings/ModesPanel.vue";
import * as api from "../api/client";

const tool = (name: string, source: ToolItem["source"]): ToolItem => ({
  name,
  description: "",
  riskLevel: "medium",
  writesWorkspace: false,
  requiresApproval: false,
  enabled: true,
  source,
});

const tools: ToolItem[] = [
  tool("bash_run", "builtin"),
  tool("mcp__github__get_issue", "mcp"),
  tool("mcp__github__list_issues", "mcp"),
  tool("mcp__docs__search", "mcp"),
];

function mountPanel() {
  return mount(ModesPanel, {
    global: {
      stubs: {
        VaDialog: { props: ["open"], template: '<div v-if="open"><slot /></div>' },
      },
    },
  });
}

function clickButton(wrapper: ReturnType<typeof mountPanel>, text: string): Promise<void> {
  const btn = wrapper.findAll("button").find((b) => b.text().trim() === text);
  expect(btn, `按钮「${text}」不存在`).toBeTruthy();
  return btn!.trigger("click").then(() => undefined);
}

beforeEach(() => {
  vi.mocked(api.listModes).mockResolvedValue([]);
  vi.mocked(api.listTools).mockResolvedValue(tools);
  vi.mocked(api.listSkills).mockResolvedValue([]);
  vi.mocked(api.createModeApi).mockReset();
  vi.mocked(api.patchModeApi).mockReset();
});

describe("ModesPanel MCP 树形穿梭框", () => {
  it("工具面排除 MCP 工具；MCP 面按 server 分组树形展示 MCP 工具", async () => {
    const wrapper = mountPanel();
    await flushPromises();

    await clickButton(wrapper, "新建模式");
    const fields = wrapper.findAll(".va-modes__field");
    // 字段顺序：名称、描述、[工具面, 技能面, MCP 面]、附加指令
    for (const idx of [2, 3, 4]) {
      await fields[idx].find('input.va-rg__radio[value="restricted"]').trigger("change");
    }

    const transfers = wrapper.findAll(".va-transfer");
    expect(transfers).toHaveLength(3);

    const toolsText = transfers[0].text();
    expect(toolsText).toContain("bash_run");
    expect(toolsText).not.toContain("mcp__");

    const mcpText = transfers[2].text();
    expect(mcpText).toContain("mcp__github__get_issue");
    expect(mcpText).toContain("mcp__github__list_issues");
    expect(mcpText).toContain("mcp__docs__search");
    // 树形：server 作为父节点分组
    const groupNames = transfers[2]
      .findAll(".va-transfer__group-name")
      .map((n) => n.text());
    expect(groupNames).toContain("github");
    expect(groupNames).toContain("docs");
  });

  it("全局禁用的技能不列入模式可选（模式只能收紧），并提示去设置页启用", async () => {
    vi.mocked(api.listSkills).mockResolvedValue([
      { name: "enabled-skill", description: "", source: "user", fileDisabled: false, enabled: true },
      { name: "claude-data", description: "", source: "user", fileDisabled: false, enabled: false },
    ] as never);
    const wrapper = mountPanel();
    await flushPromises();

    await clickButton(wrapper, "新建模式");
    const skillsField = wrapper.findAll(".va-modes__field")[3];
    await skillsField.find('input.va-rg__radio[value="restricted"]').trigger("change");

    const transfer = skillsField.find(".va-transfer");
    expect(transfer.text()).toContain("enabled-skill");
    expect(transfer.text()).not.toContain("claude-data");
    expect(skillsField.text()).toContain("全局已禁用的技能未列入可选");
  });

  it("旧版把 MCP 工具放在 tools 里：编辑期迁到 MCP 面，保存写回 mcp 引用", async () => {
    vi.mocked(api.listModes).mockResolvedValue([
      {
        id: "m1",
        name: "旧模式",
        tools: { enabled: ["bash_run", "mcp__github__get_issue"] },
        createdAt: 1,
        updatedAt: 1,
      } as never,
    ]);
    vi.mocked(api.patchModeApi).mockResolvedValue({} as never);

    const wrapper = mountPanel();
    await flushPromises();
    await clickButton(wrapper, "编辑");

    const mcpTransfer = wrapper.findAll(".va-modes__field")[4].find(".va-transfer");
    expect(mcpTransfer.exists()).toBe(true);
    const target = mcpTransfer.findAll(".va-transfer__panel")[1];
    expect(target.text()).toContain("mcp__github__get_issue");

    await clickButton(wrapper, "保存");
    await flushPromises();

    expect(api.patchModeApi).toHaveBeenCalledTimes(1);
    const [id, body] = vi.mocked(api.patchModeApi).mock.calls[0] as [string, Record<string, unknown>];
    expect(id).toBe("m1");
    expect(body.tools).toEqual({ enabled: ["bash_run"] });
    expect(body.mcp).toEqual({ enabled: ["mcp__github__get_issue"] });
    expect(body.mcpToolRefs).toBe(true);
  });

  it("新模式（mcpToolRefs）：离线/未连接 server 的 MCP 工具引用编辑保存后仍在", async () => {
    // 只有 docs 的工具有注册；github server 离线 → mcp__github__* 不在 /api/tools
    vi.mocked(api.listTools).mockResolvedValue([tool("mcp__docs__search", "mcp")]);
    vi.mocked(api.listModes).mockResolvedValue([
      {
        id: "m3",
        name: "离线引用模式",
        mcpToolRefs: true,
        mcp: { enabled: ["mcp__github__get_issue", "mcp__docs__search"] },
        createdAt: 1,
        updatedAt: 1,
      } as never,
    ]);
    vi.mocked(api.patchModeApi).mockResolvedValue({} as never);

    const wrapper = mountPanel();
    await flushPromises();
    await clickButton(wrapper, "编辑");
    await clickButton(wrapper, "保存");
    await flushPromises();

    const [, body] = vi.mocked(api.patchModeApi).mock.calls[0] as [string, Record<string, unknown>];
    expect(body.mcp).toEqual({ enabled: ["mcp__github__get_issue", "mcp__docs__search"] });
    expect(body.mcpToolRefs).toBe(true);
  });

  it("旧 server 名引用在 server 离线时不被展开丢失，保存后仍在", async () => {
    vi.mocked(api.listTools).mockResolvedValue([tool("mcp__docs__search", "mcp")]);
    vi.mocked(api.listModes).mockResolvedValue([
      {
        id: "m4",
        name: "旧 server 名离线模式",
        mcp: { enabled: ["github"] },
        createdAt: 1,
        updatedAt: 1,
      } as never,
    ]);
    vi.mocked(api.patchModeApi).mockResolvedValue({} as never);

    const wrapper = mountPanel();
    await flushPromises();
    await clickButton(wrapper, "编辑");
    await clickButton(wrapper, "保存");
    await flushPromises();

    const [, body] = vi.mocked(api.patchModeApi).mock.calls[0] as [string, Record<string, unknown>];
    expect(body.mcp).toEqual({ enabled: ["github"] });
    expect(body.mcpToolRefs).toBe(true);
  });

  it("编辑保存保留 tools.stewardToolset", async () => {
    vi.mocked(api.listModes).mockResolvedValue([
      {
        id: "m5",
        name: "带 stewardToolset 的自定义模式",
        tools: { stewardToolset: true },
        createdAt: 1,
        updatedAt: 1,
      } as never,
    ]);
    vi.mocked(api.patchModeApi).mockResolvedValue({} as never);

    const wrapper = mountPanel();
    await flushPromises();
    await clickButton(wrapper, "编辑");
    await clickButton(wrapper, "保存");
    await flushPromises();

    const [, body] = vi.mocked(api.patchModeApi).mock.calls[0] as [string, Record<string, unknown>];
    expect(body.tools).toEqual({ stewardToolset: true });
  });

  it("旧版 mcp server 名（如 github）展开为该 server 的 MCP 工具", async () => {
    vi.mocked(api.listModes).mockResolvedValue([
      {
        id: "m2",
        name: "server 名模式",
        mcp: { enabled: ["github"] },
        createdAt: 1,
        updatedAt: 1,
      } as never,
    ]);
    vi.mocked(api.patchModeApi).mockResolvedValue({} as never);

    const wrapper = mountPanel();
    await flushPromises();
    await clickButton(wrapper, "编辑");

    const mcpTransfer = wrapper.findAll(".va-modes__field")[4].find(".va-transfer");
    expect(mcpTransfer.exists()).toBe(true);
    const target = mcpTransfer.findAll(".va-transfer__panel")[1];
    expect(target.text()).toContain("mcp__github__get_issue");
    expect(target.text()).toContain("mcp__github__list_issues");
    expect(target.text()).not.toContain("mcp__docs__search");

    await clickButton(wrapper, "保存");
    await flushPromises();
    const [, body] = vi.mocked(api.patchModeApi).mock.calls[0] as [string, Record<string, unknown>];
    expect(body.mcp).toEqual({
      enabled: ["mcp__github__get_issue", "mcp__github__list_issues"],
    });
    expect(body.mcpToolRefs).toBe(true);
  });
});
