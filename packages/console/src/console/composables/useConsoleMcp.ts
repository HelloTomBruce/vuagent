/**
 * MCP Server 设置面板数据域（Console MCP 设置页）：
 * - 拉取 /api/mcp（支持状态、configPath、各 server 实时连接态与工具列表）
 * - 添加 / 编辑 / 启停 / 重连 / 删除，并联动刷新「工具」页清单
 */
import { ref } from "vue";
import { useConsoleCopy } from "../locale";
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
  const { t } = useConsoleCopy();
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
      description: t("console.mcp.nullResponseDesc"),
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
        mcpError.value = t("console.mcp.loadFailed");
        return;
      }
      mcpSupported.value = res.supported;
      mcpConfigPath.value = res.configPath ?? "";
      mcpServers.value = res.servers ?? [];
      if (res.error) mcpError.value = res.error;
    } catch (e) {
      console.error("拉取 MCP 列表失败:", e);
      mcpError.value = e instanceof Error ? e.message : t("console.mcp.loadFailed");
    } finally {
      mcpLoading.value = false;
    }
  }

  async function addMcpServer(payload: McpServerPayload & { name: string }): Promise<boolean> {
    mcpSaving.value = true;
    try {
      const created = await createMcpServer(payload);
      if (!created) {
        failNull(t("console.mcp.addFailed"));
        return false;
      }
      replaceOrAppend(created);
      await options.onToolsChanged?.();
      if (created.state === "error") {
        vaToaster.add({
          title: t("console.mcp.savedButConnectFailed", { name: created.name }),
          description: created.error || t("console.mcp.checkCommandRetry"),
          kind: "warning",
        });
      } else {
        vaToaster.add({
          title: t("console.mcp.addedTitle", { name: created.name }),
          description:
            created.state === "connected"
              ? t("console.mcp.connectedTools", { count: created.tools.length })
              : t("console.mcp.addSavedConfig"),
          kind: "success",
        });
      }
      return true;
    } catch (e) {
      vaToaster.add({
        title: t("console.mcp.addFailed"),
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
        failNull(t("console.mcp.updateFailed"));
        return false;
      }
      replaceOrAppend(updated);
      await options.onToolsChanged?.();
      if (updated.state === "error") {
        vaToaster.add({
          title: t("console.mcp.updatedButReconnectFailed", { name: updated.name }),
          description: updated.error || t("console.mcp.checkCommandArgs"),
          kind: "warning",
        });
      } else {
        vaToaster.add({
          title: t("console.mcp.updatedTitle", { name: updated.name }),
          description:
            updated.state === "connected"
              ? t("console.mcp.reconnectedTools", { count: updated.tools.length })
              : t("console.mcp.configSaved"),
          kind: "success",
        });
      }
      return true;
    } catch (e) {
      vaToaster.add({
        title: t("console.mcp.updateFailed"),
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
          title: t("console.mcp.importAllTitle", { count: okCount }),
          kind: "success",
        });
      } else if (okCount > 0) {
        vaToaster.add({
          title: t("console.mcp.importPartialTitle", { ok: okCount, total: items.length }),
          description: lastErr || undefined,
          kind: "warning",
        });
      } else {
        vaToaster.add({
          title: t("console.mcp.importFailedTitle"),
          description: lastErr || t("console.mcp.importNothing"),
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
        failNull(t("console.mcp.toggleFailed"));
        return;
      }
      replaceOrAppend(updated);
      await options.onToolsChanged?.();
      vaToaster.add({
        title: updated.enabled
          ? t("console.mcp.enabledTitle", { name: updated.name })
          : t("console.mcp.disabledTitle", { name: updated.name }),
        description:
          updated.enabled && updated.state === "error"
            ? updated.error || t("console.mcp.connectFailed")
            : updated.enabled
              ? t("console.mcp.toolsAvailable", { count: updated.tools.length })
              : t("console.mcp.toolsOffline"),
        kind: updated.enabled && updated.state === "error" ? "warning" : "success",
      });
    } catch (e) {
      vaToaster.add({
        title: t("console.mcp.toggleFailed"),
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
        failNull(t("console.mcp.reconnectFailed"));
        return;
      }
      replaceOrAppend(view);
      await options.onToolsChanged?.();
      vaToaster.add({
        title:
          view.state === "connected"
            ? t("console.mcp.reconnectedWithTitle", { name: view.name, count: view.tools.length })
            : t("console.mcp.reconnectNotSuccess", { name: view.name }),
        description: view.error,
        kind: view.state === "connected" ? "success" : "warning",
      });
    } catch (e) {
      vaToaster.add({
        title: t("console.mcp.reconnectFailed"),
        description: e instanceof Error ? e.message : String(e),
        kind: "danger",
      });
    } finally {
      setBusy(server.name, false);
    }
  }

  async function removeMcpServer(server: McpServerItem) {
    const ok = await vaConfirm({
      title: t("console.mcp.deleteConfirmTitle"),
      description: t("console.mcp.deleteConfirmDesc", { name: server.name }),
      confirmText: t("console.common.delete"),
      cancelText: t("console.common.cancel"),
      tone: "danger",
      icon: true,
    });
    if (!ok) return;
    setBusy(server.name, true);
    try {
      const res = await deleteMcpServer(server.name);
      if (!res?.success) {
        failNull(t("console.mcp.deleteFailed"));
        return;
      }
      mcpServers.value = mcpServers.value.filter((s) => s.name !== server.name);
      await options.onToolsChanged?.();
      vaToaster.add({
        title: t("console.mcp.deletedTitle", { name: server.name }),
        kind: "success",
      });
    } catch (e) {
      vaToaster.add({
        title: t("console.mcp.deleteFailed"),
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
