/**
 * 工作区数据域：列表 / 系统选目录创建 / 删除 / 展开折叠
 * 从原 Console.vue 工作区相关逻辑平移，行为保持一致
 */
import { computed, ref } from "vue";
import { identityCopy, type VaCopyFn } from "../locale.js";
import {
  createWorkspace,
  deleteWorkspaceById,
  listWorkspaces,
  pickDirectory,
} from "../api/client.js";
import type { ConfirmOptions, ToastInput } from "@vuagent/ui";
import type { WorkspaceItem } from "../types";

export interface WorkspacesOptions {
  /** 打开系统选目录前关闭下拉菜单（原 pickAndCreateWorkspace 首行 closeAllMenus） */
  closeMenus?: () => void;
  /** 删除工作区后刷新会话列表（原 deleteWorkspace 尾部 fetchSessions） */
  refreshSessions?: () => Promise<void>;
  /** 选中/创建工作区后回调（原 startNewChat） */
  onWorkspaceActivated?: () => void;
  /** 工作区下拉菜单收起（原 selectWorkspace 内 isWorkspaceMenuOpen=false） */
  closeWorkspaceMenu?: () => void;
  /**
   * 交互注入（P1-S6；原实现直用 @vuagent/ui 的弹层/提示/文本输入宿主交互）：
   * 缺省 no-op（inputText 恒 null = 取消、confirm 恒 false = 删除不执行，fail-closed）——
   * 宿主装配传入真实实现。
   */
  toaster?: { add(notification: ToastInput): void };
  confirm?: (options: ConfirmOptions) => Promise<boolean>;
  inputText?: (options: {
    title: string;
    description?: string;
    placeholder?: string;
    initialValue?: string;
    confirmText?: string;
    cancelText?: string;
  }) => Promise<string | null>;
}

export function useWorkspaces(options: WorkspacesOptions = {}, copy: VaCopyFn = identityCopy) {
  const t = copy;
  const workspaces = ref<WorkspaceItem[]>([]);
  const activeWorkspaceId = ref("");

  const currentWorkspace = computed(() => {
    return (
      workspaces.value.find((w) => w.id === activeWorkspaceId.value) ||
      workspaces.value[0] ||
      null
    );
  });

  async function fetchWorkspaces() {
    try {
      const data = await listWorkspaces();
      if (data) {
        workspaces.value = data;
        if (workspaces.value.length > 0 && !activeWorkspaceId.value) {
          activeWorkspaceId.value = workspaces.value[0].id;
        }
      }
    } catch (e) {
      console.error("加载工作区失败:", e);
    }
  }

  function activateWorkspace(wsId: string) {
    activeWorkspaceId.value = wsId;
    options.onWorkspaceActivated?.();
  }

  /**
   * 调起系统原生文件夹选择器。
   * - 取消：静默返回（0.7.1 之前会把取消当失败，进而弹出「手动输入路径」）；
   * - 忙碌：提示先完成已打开的选择框；
   * - 不可用：给出原因 + 可执行提示，手动输入作为**显式兜底**（并在描述里带上原因）。
   */
  async function pickAndCreateWorkspace() {
    options.closeMenus?.();
    const outcome = await pickDirectory(t);

    if (outcome.kind === "cancelled") return;
    if (outcome.kind === "busy") {
      options.toaster?.add({ title: t("console.workspaces.pickerBusyTitle"), description: outcome.error, kind: "warning" });
      return;
    }
    if (outcome.kind === "picked") {
      await fetchWorkspaces();
      if (outcome.workspace.id) activateWorkspace(outcome.workspace.id);
      // 目录去重命中（服务端返回既有工作区）：提示「已为你选中」而非静默切换
      if (outcome.existed) {
        const name =
          workspaces.value.find((w) => w.id === outcome.workspace.id)?.name ??
          outcome.workspace.name ??
          t("console.workspaces.untitledWorkspace");
        options.toaster?.add({
          title: t("console.workspaces.duplicateSelectedTitle"),
          description: t("console.workspaces.duplicateSelectedDesc", { name }),
          kind: "info",
        });
      }
      return;
    }

    console.warn("系统文件夹选择框不可用:", outcome.error);
    options.toaster?.add({
      title: t("console.workspaces.pickerUnavailableTitle"),
      description: outcome.hint ? `${outcome.error}——${outcome.hint}` : outcome.error,
      kind: "warning",
    });
    // 手动输入兜底：把「为什么退到这里」写清楚，不让它看起来像默认交互
    const manualPath = await (options.inputText ?? (async () => null))(
      {
        title: t("console.workspaces.manualPathTitle"),
        description: t("console.workspaces.manualPathDesc", {
          error: outcome.error,
          hint: outcome.hint ? `（${outcome.hint}）` : "",
        }),
        placeholder: "/Users/username/project",
        confirmText: t("console.common.create"),
      }
    );
    if (!manualPath?.trim()) return;

    // 目录去重（客户端预检）：同一路径已注册过工作区时直接选中既有项，不重复建卡
    // （服务端 pick-directory 与 POST /api/workspaces 亦有规范化去重兜底）
    // 预检只做「字符串明显相同」快路径（大小写敏感，防 Linux 上误杀仅大小写
    // 不同的真实目录）；语义判定交服务端 path.resolve 去重兜底
    const normalize = (p: string) => p.trim().replace(/\/+$/, "");
    const duplicate = workspaces.value.find(
      (w) => normalize(w.rootPath) === normalize(manualPath.trim()),
    );
    if (duplicate) {
      activateWorkspace(duplicate.id);
      options.toaster?.add({
        title: t("console.workspaces.duplicateSelectedTitle"),
        description: t("console.workspaces.duplicateSelectedDesc", { name: duplicate.name }),
        kind: "info",
      });
      return;
    }

    try {
      const newWs = await createWorkspace({
        // 跨平台取目录名：POSIX 的 / 与 Windows 的 \ 都要能切
        name: manualPath.trim().split(/[\\/]/).filter(Boolean).pop() || "workspace",
        rootPath: manualPath.trim(),
        permission: "read-write",
      });
      if (newWs) {
        await fetchWorkspaces();
        activateWorkspace(newWs.id);
      }
    } catch (e) {
      options.toaster?.add({
        title: t("console.workspaces.createFailedTitle"),
        description: String(e),
        kind: "danger",
      });
    }
  }

  function selectWorkspace(wsId: string) {
    activeWorkspaceId.value = wsId;
    options.closeWorkspaceMenu?.();
  }

  /** 删除工作区：模态确认（danger tone，confirm 注入），确认后才发删除请求（工作区内全部会话随之删除） */
  async function askDeleteWorkspace(wsId: string) {
    const target = workspaces.value.find((w) => w.id === wsId);
    const ok = await (options.confirm ?? (async () => false))({
      title: t("console.workspaces.deleteConfirmTitle"),
      description: t("console.workspaces.deleteConfirmDesc", {
        name: target?.name || t("console.workspaces.untitledWorkspace"),
      }),
      confirmText: t("console.common.delete"),
      tone: "danger",
      icon: true,
    });
    if (ok) await deleteWorkspace(wsId);
  }

  async function deleteWorkspace(wsId: string) {
    try {
      const res = await deleteWorkspaceById(wsId);
      if (res) {
        workspaces.value = workspaces.value.filter((w) => w.id !== wsId);
        if (activeWorkspaceId.value === wsId) {
          activeWorkspaceId.value = workspaces.value[0]?.id || "";
        }
        await options.refreshSessions?.();
      }
    } catch (e) {
      console.error("删除工作区失败:", e);
    }
  }

  /**
   * handleSend 前置校验：确保有可用工作区，无则引导创建（原 handleSend 首段）。
   * 引导结束仍无工作区（用户取消选目录 / 选择框不可用后放弃）→ 显式告知
   * 「任务未发送」——此前此路径完全静默，composer 内容还在却毫无反馈（0.9 实测缺陷）。
   */
  async function ensureActiveWorkspace(): Promise<boolean> {
    if (!activeWorkspaceId.value) {
      if (workspaces.value.length > 0) {
        activeWorkspaceId.value = workspaces.value[0].id;
      } else {
        await pickAndCreateWorkspace();
        if (!activeWorkspaceId.value) {
          options.toaster?.add({
            title: t("console.workspaces.taskNotSentTitle"),
            description: t("console.workspaces.taskNotSentDesc"),
            kind: "info",
          });
          return false;
        }
      }
    }
    return true;
  }

  return {
    workspaces,
    activeWorkspaceId,
    currentWorkspace,
    fetchWorkspaces,
    pickAndCreateWorkspace,
    /** 激活工作区并触发新会话（空态引导卡/侧栏共用） */
    activateWorkspace,
    selectWorkspace,
    askDeleteWorkspace,
    deleteWorkspace,
    ensureActiveWorkspace,
  };
}
