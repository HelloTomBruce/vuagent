// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import McpPanel from "../components/settings/McpPanel.vue";
import type { McpServerItem, ToolItem } from "../api/client";

describe("McpPanel MCP 服务管理面板", () => {
  const sampleServers: McpServerItem[] = [
    {
      name: "filesystem",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
      env: { ROOT_TOKEN: "abc-123" },
      trust: "confirm",
      enabled: true,
      defer: true,
      state: "connected",
      tools: ["mcp__filesystem__read_file", "mcp__filesystem__list_directory"],
    },
    {
      name: "broken",
      command: "missing-bin",
      args: [],
      env: {},
      trust: "trusted",
      enabled: true,
      defer: false,
      state: "error",
      tools: [],
      error: "ENOENT missing-bin",
    },
  ];

  function mountPanel(overrides: Partial<InstanceType<typeof McpPanel>["$props"]> = {}) {
    return mount(McpPanel, {
      props: {
        supported: true,
        configPath: "/tmp/.vuagent/config/mcp.json",
        servers: sampleServers,
        loading: false,
        saving: false,
        loadError: "",
        busyMap: {},
        ...overrides,
      },
    });
  }

  it("渲染 server 列表、状态徽标、错误摘要与可展开工具清单", async () => {
    const wrapper = mountPanel();
    expect(wrapper.text()).toContain("filesystem");
    expect(wrapper.text()).toContain("已连接 · 2 个工具");
    expect(wrapper.text()).toContain("ROOT_TOKEN");
    expect(wrapper.text()).toContain("broken");
    expect(wrapper.text()).toContain("连接失败");
    expect(wrapper.text()).toContain("ENOENT missing-bin");

    // 展开工具清单
    await wrapper.find(".va-settings__mcp-tools-toggle").trigger("click");
    expect(wrapper.text()).toContain("mcp__filesystem__read_file");
  });

  it("点击添加表单提交 emit add 载荷，编辑表单回显明文 env 并 emit edit", async () => {
    const wrapper = mountPanel();

    // 打开添加表单
    await wrapper.find(".va-settings__mcp-toolbar .va-settings__mcp-btn--primary").trigger("click");
    const inputs = wrapper.findAll(".va-settings__mcp-form input.va-console__input");
    await inputs[0].setValue("github");
    await inputs[1].setValue("npx");
    await wrapper.find(".va-settings__mcp-textarea").setValue("-y\n@modelcontextprotocol/server-github");
    const actionBtns = wrapper.findAll(".va-settings__mcp-form-actions button");
    await actionBtns[1].trigger("click");

    const addEmitted = wrapper.emitted("add");
    expect(addEmitted).toHaveLength(1);
    expect(addEmitted![0][0]).toMatchObject({
      name: "github",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      trust: "confirm",
      enabled: true,
      defer: true,
    });

    // 模拟 done(true) 关闭表单后打开编辑表单，验证明文 env 回显
    (addEmitted![0][1] as (ok: boolean) => void)(true);
    await wrapper.vm.$nextTick();

    await wrapper.find('button[aria-label="编辑 filesystem"]').trigger("click");
    const envInputs = wrapper.findAll(".va-settings__mcp-env-row input");
    expect((envInputs[0].element as HTMLInputElement).value).toBe("ROOT_TOKEN");
    expect((envInputs[1].element as HTMLInputElement).value).toBe("abc-123");
    await envInputs[1].setValue("xyz-999");

    const editBtns = wrapper.findAll(".va-settings__mcp-form-actions button");
    await editBtns[1].trigger("click");
    const editEmitted = wrapper.emitted("edit");
    expect(editEmitted).toHaveLength(1);
    expect(editEmitted![0][0]).toBe("filesystem");
    expect(editEmitted![0][1]).toMatchObject({
      env: { ROOT_TOKEN: "xyz-999" },
    });
  });

  it("支持导入 mcpServers JSON 与派发启停/重连/删除事件", async () => {
    const wrapper = mountPanel({ servers: [sampleServers[0]] });

    await wrapper.find('button[aria-label="启用 filesystem"]').trigger("click");
    expect(wrapper.emitted("toggle")).toHaveLength(1);

    await wrapper.find('button[aria-label="重连 filesystem"]').trigger("click");
    expect(wrapper.emitted("reconnect")).toHaveLength(1);

    await wrapper.find('button[aria-label="删除 filesystem"]').trigger("click");
    expect(wrapper.emitted("remove")).toHaveLength(1);

    // 打开导入 JSON
    const toolbarBtns = wrapper.findAll(".va-settings__mcp-toolbar button");
    await toolbarBtns[1].trigger("click");
    await wrapper
      .find(".va-settings__mcp-textarea")
      .setValue(
        JSON.stringify({
          mcpServers: {
            sqlite: { command: "uvx", args: ["mcp-server-sqlite"], trust: "trusted" },
          },
        })
      );
    const importActions = wrapper.findAll(".va-settings__mcp-form-actions button");
    await importActions[1].trigger("click");
    const imported = wrapper.emitted("import");
    expect(imported).toHaveLength(1);
    expect(imported![0][0]).toEqual([
      {
        name: "sqlite",
        command: "uvx",
        args: ["mcp-server-sqlite"],
        trust: "trusted",
        enabled: true,
        defer: true,
      },
    ]);
  });

  it("展开后按 server 暴露的工具渲染工具行：风险/审批徽标 + 启停开关，点击 emit toggle-tool", async () => {
    const tools: ToolItem[] = [
      {
        name: "mcp__filesystem__read_file",
        description: "读取文件内容",
        riskLevel: "medium",
        writesWorkspace: false,
        requiresApproval: true,
        enabled: true,
        source: "mcp",
      },
      {
        name: "mcp__filesystem__list_directory",
        description: "列出目录",
        riskLevel: "low",
        writesWorkspace: false,
        requiresApproval: false,
        enabled: false,
        source: "mcp",
      },
    ];
    const wrapper = mountPanel({ servers: [sampleServers[0]], tools });

    await wrapper.find(".va-settings__mcp-tools-toggle").trigger("click");
    const box = wrapper.find(".va-settings__mcp-tools-box");
    expect(box.text()).toContain("中风险");
    expect(box.text()).toContain("人工审批");
    expect(box.text()).toContain("低风险");
    expect(box.findAll(".va-settings__switch")).toHaveLength(2);

    await box.find('button[aria-label="启用 mcp__filesystem__list_directory"]').trigger("click");
    const emitted = wrapper.emitted("toggle-tool");
    expect(emitted).toHaveLength(1);
    expect(emitted![0][0]).toEqual(tools[1]);
  });

  it("工具清单缺失时展开仍退化为只读名称行（不丢信息）", async () => {
    const wrapper = mountPanel({ servers: [sampleServers[0]] });
    await wrapper.find(".va-settings__mcp-tools-toggle").trigger("click");
    expect(wrapper.text()).toContain("mcp__filesystem__read_file");
    expect(wrapper.find(".va-settings__mcp-tools-box").findAll(".va-settings__switch")).toHaveLength(0);
  });

  it("编辑态从列表滤掉正在编辑的行（其他 server 保持可见），取消后恢复（用户反馈交互）", async () => {
    const wrapper = mountPanel();
    expect(wrapper.text()).toContain("filesystem");
    expect(wrapper.text()).toContain("broken");

    // 进入编辑 filesystem：列表只剩 broken，filesystem 不再重复出现
    await wrapper.find('button[aria-label="编辑 filesystem"]').trigger("click");
    expect(wrapper.find(".va-settings__mcp-form").exists()).toBe(true);
    const rows = wrapper.findAll(".va-settings__mcp-row");
    expect(rows).toHaveLength(1);
    expect(rows[0].text()).toContain("broken");
    expect(wrapper.text()).not.toContain("已连接 · 2 个工具"); // filesystem 行已隐藏

    // 取消编辑：列表恢复完整
    await wrapper.find(".va-settings__mcp-form-actions button").trigger("click");
    expect(wrapper.findAll(".va-settings__mcp-row")).toHaveLength(2);
    expect(wrapper.text()).toContain("已连接 · 2 个工具");
  });

  it("编辑态过滤后列表为空（单 server 编辑自身）时不渲染列表区", async () => {
    const wrapper = mountPanel({ servers: [sampleServers[0]] });
    await wrapper.find('button[aria-label="编辑 filesystem"]').trigger("click");
    expect(wrapper.find(".va-settings__toggle-list").exists()).toBe(false);
    // footer 统计仍为全量口径（服务清单整体）
    expect(wrapper.text()).toContain("1");
  });
});
