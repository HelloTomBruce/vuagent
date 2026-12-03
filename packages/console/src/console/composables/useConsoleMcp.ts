/**
 * MCP Server 设置面板数据域（Console MCP 设置页）：
 * - 拉取 /api/mcp（支持状态、configPath、各 server 实时连接态与工具列表）
 * - 添加 / 编辑 / 启停 / 重连 / 删除，并联动刷新「工具」页清单
 */
import { ref } from "vue";
import {
  createMcpServer,
  deleteMcpServer,
  listMcpServers,
  reconnectMcpServer,
  updateMcpServer,
  type McpServerItem,
  type McpServerPayload,
} from "../api/client";
import { vaConfirm, vaToaster } from "@vuagent/ui";

export interface UseConsoleMcpOptions {
  /** MCP 变更（增删改/启停/重连）后通知刷新 /api/tools 清单 */
  onToolsChanged?: () => Promise<void> | void;
}

export function useConsoleMcp(options: UseConsoleMcpOptions = {}) {
  const mcpSupported = ref(true);
  const mcpConfigPath = ref("");
  const mcpServers = ref<McpServerItem[]>([]);
  const mcpLoading = ref(false);
  const mcpSaving = ref(false);
  const mcpError = ref("");
  /** 正在执行行级操作（启停/重连/删除）的 server 名集合 */
  const mcpBusyMap = ref<Record<string, boolean>>({});

  function setBusy(name: string, busy: boolean) {
    if (busy) {
      mcpBusyMap.value = { ...mcpBusyMap.value, [name]: true };
    } else {
      const next = { ...mcpBusyMap.value };
      delete next[name];
      mcpBusyMap.value = next;
    }
  }

  function failNull(title: string) {
    vaToaster.add({
      title,
      description: "服务端返回异常响应，请检查连接或服务日志",
      kind: "danger",
    });
  }

  function replaceOrAppend(item: McpServerItem) {
    const idx = mcpServers.value.findIndex((s) => s.name === item.name);
    if (idx >= 0) {
      const next = [...mcpServers.value];
      next[idx] = item;
      mcpServers.value = next;
    } else {
      mcpServers.value = [...mcpServers.value, item];
    }
  }

  async function fetchMcpServers() {
    mcpLoading.value = true;
    mcpError.value = "";
    try {
      const res = await listMcpServers();
      if (res === null) {
        mcpError.value = "MCP 列表加载失败，请检查服务端连接后重试";
        return;
      }
      mcpSupported.value = res.supported;
      mcpConfigPath.value = res.configPath ?? "";
      mcpServers.value = res.servers ?? [];
      if (res.error) mcpError.value = res.error;
    } catch (e) {
      console.error("拉取 MCP 列表失败:", e);
      mcpError.value = e instanceof Error ? e.message : "MCP 列表加载失败，请检查服务端连接后重试";
    } finally {
      mcpLoading.value = false;
    }
  }

  async function addMcpServer(payload: McpServerPayload & { name: string }): Promise<boolean> {
    mcpSaving.value = true;
    try {
      const created = await createMcpServer(payload);
      if (!created) {
        failNull("添加 MCP Server 失败");
        return false;
      }
      replaceOrAppend(created);
      await options.onToolsChanged?.();
      if (created.state === "error") {
        vaToaster.add({
          title: `已保存 ${created.name}，但连接失败`,
          description: created.error || "请检查启动命令与参数后重试",
          kind: "warning",
        });
      } else {
        vaToaster.add({
          title: `已添加 MCP Server：${created.name}`,
          description:
            created.state === "connected"
              ? `已连接，暴露 ${created.tools.length} 个工具`
              : "已保存配置",
          kind: "success",
        });
      }
      return true;
    } catch (e) {
      vaToaster.add({
        title: "添加 MCP Server 失败",
        description: e instanceof Error ? e.message : String(e),
        kind: "danger",
      });
      return false;
    } finally {
      mcpSaving.value = false;
    }
  }

  async function editMcpServer(
    name: string,
    patch: Partial<McpServerPayload>
  ): Promise<boolean> {
    mcpSaving.value = true;
    try {
      const updated = await updateMcpServer(name, patch);
      if (!updated) {
        failNull("更新 MCP Server 失败");
        return false;
      }
      replaceOrAppend(updated);
      await options.onToolsChanged?.();
      if (updated.state === "error") {
        vaToaster.add({
          title: `已更新 ${updated.name}，但重连失败`,
          description: updated.error || "请检查启动命令与参数",
          kind: "warning",
        });
      } else {
        vaToaster.add({
          title: `已更新 MCP Server：${updated.name}`,
          description:
            updated.state === "connected"
              ? `已重连，当前 ${updated.tools.length} 个工具`
              : "配置已保存",
          kind: "success",
        });
      }
      return true;
    } catch (e) {
      vaToaster.add({
        title: "更新 MCP Server 失败",
        description: e instanceof Error ? e.message : String(e),
        kind: "danger",
      });
      return false;
    } finally {
      mcpSaving.value = false;
    }
  }

  async function importMcpServers(items: Array<McpServerPayload & { name: string }>): Promise<number> {
    mcpSaving.value = true;
    let okCount = 0;
    let lastErr = "";
    try {
      for (const item of items) {
        try {
          const exists = mcpServers.value.some((s) => s.name === item.name);
          const saved = exists
            ? await updateMcpServer(item.name, item)
            : await createMcpServer(item);
          if (saved) {
            replaceOrAppend(saved);
            okCount += 1;
          }
        } catch (e) {
          lastErr = e instanceof Error ? e.message : String(e);
        }
      }
      if (okCount > 0) await options.onToolsChanged?.();
      if (okCount === items.length) {
        vaToaster.add({
          title: `成功导入 ${okCount} 个 MCP Server`,
          kind: "success",
        });
      } else if (okCount > 0) {
        vaToaster.add({
          title: `部分导入完成（成功 ${okCount}/${items.length}）`,
          description: lastErr || undefined,
          kind: "warning",
        });
      } else {
        vaToaster.add({
          title: "导入 MCP 配置失败",
          description: lastErr || "未写入任何条目",
          kind: "danger",
        });
      }
      return okCount;
    } finally {
      mcpSaving.value = false;
    }
  }

  async function toggleMcpServer(server: McpServerItem) {
    const nextEnabled = !server.enabled;
    setBusy(server.name, true);
    try {
      const updated = await updateMcpServer(server.name, { enabled: nextEnabled });
      if (!updated) {
        failNull("切换 MCP Server 状态失败");
        return;
      }
      replaceOrAppend(updated);
      await options.onToolsChanged?.();
      vaToaster.add({
        title: updated.enabled ? `已启用 ${updated.name}` : `已停用 ${updated.name}`,
        description:
          updated.enabled && updated.state === "error"
            ? updated.error || "连接失败"
            : updated.enabled
              ? `当前 ${updated.tools.length} 个工具可用`
              : "工具已下架",
        kind: updated.enabled && updated.state === "error" ? "warning" : "success",
      });
    } catch (e) {
      vaToaster.add({
        title: "切换 MCP Server 状态失败",
        description: e instanceof Error ? e.message : String(e),
        kind: "danger",
      });
    } finally {
      setBusy(server.name, false);
    }
  }

  async function reconnectMcp(server: McpServerItem) {
    setBusy(server.name, true);
    try {
      const view = await reconnectMcpServer(server.name);
      if (!view) {
        failNull("重连 MCP Server 失败");
        return;
      }
      replaceOrAppend(view);
      await options.onToolsChanged?.();
      vaToaster.add({
        title:
          view.state === "connected"
            ? `${view.name} 已重连（${view.tools.length} 个工具）`
            : `${view.name} 重连未成功`,
        description: view.error,
        kind: view.state === "connected" ? "success" : "warning",
      });
    } catch (e) {
      vaToaster.add({
        title: "重连 MCP Server 失败",
        description: e instanceof Error ? e.message : String(e),
        kind: "danger",
      });
    } finally {
      setBusy(server.name, false);
    }
  }

  async function removeMcpServer(server: McpServerItem) {
    const ok = await vaConfirm({
      title: "删除 MCP Server",
      description: `确认删除「${server.name}」？删除后将立即断开连接并下架其暴露的全部工具。`,
      confirmText: "删除",
      cancelText: "取消",
      tone: "danger",
      icon: true,
    });
    if (!ok) return;
    setBusy(server.name, true);
    try {
      const res = await deleteMcpServer(server.name);
      if (!res?.success) {
        failNull("删除 MCP Server 失败");
        return;
      }
      mcpServers.value = mcpServers.value.filter((s) => s.name !== server.name);
      await options.onToolsChanged?.();
      vaToaster.add({
        title: `已删除 MCP Server：${server.name}`,
        kind: "success",
      });
    } catch (e) {
      vaToaster.add({
        title: "删除 MCP Server 失败",
        description: e instanceof Error ? e.message : String(e),
        kind: "danger",
      });
    } finally {
      setBusy(server.name, false);
    }
  }

  return {
    mcpSupported,
    mcpConfigPath,
    mcpServers,
    mcpLoading,
    mcpSaving,
    mcpError,
    mcpBusyMap,
    fetchMcpServers,
    addMcpServer,
    editMcpServer,
    importMcpServers,
    toggleMcpServer,
    reconnectMcp,
    removeMcpServer,
  };
}
