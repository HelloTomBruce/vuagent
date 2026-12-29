/**
 * GitPanel 挂载行为复现（git 面板「读取 git 状态失败」零请求排查）：
 * 侧边栏 v-else-if 分支挂载时 immediate watch 应以当前 workspaceId 发起
 * git-status 请求——线上复现为「面板显示失败但零请求」，先证组件自身逻辑。
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";

const fetchGitStatus = vi.hoisted(() => vi.fn());
vi.mock("@vuagent/stream-domain", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@vuagent/stream-domain")>();
  return {
    ...actual,
    fetchWorkspaceGitStatus: fetchGitStatus,
    fetchWorkspaceGitLog: vi.fn().mockResolvedValue(null),
  };
});

import GitPanel from "../components/GitPanel.vue";

const flush = async () => {
  await nextTick();
  await new Promise((r) => setTimeout(r, 0));
};

describe("GitPanel 挂载与 workspaceId 变化", () => {
  beforeEach(() => {
    fetchGitStatus.mockReset();
    fetchGitStatus.mockResolvedValue({
      root: "/tmp/repo",
      supported: true,
      branch: "main",
      ahead: 0,
      behind: 0,
      entries: [],
      truncated: false,
    });
  });

  it("挂载（immediate）以当前 workspaceId 请求 git-status", async () => {
    mount(GitPanel, { props: { workspaceId: "ws-1" } });
    await flush();
    expect(fetchGitStatus).toHaveBeenCalledWith("ws-1");
  });

  it("workspaceId 为空字符串时不发请求，面板显示兜底文案", async () => {
    const wrapper = mount(GitPanel, { props: { workspaceId: "" } });
    await flush();
    expect(fetchGitStatus).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain("读取 git 状态失败");
  });

  it("workspaceId 空→有效：watch 触发请求并恢复展示", async () => {
    const wrapper = mount(GitPanel, { props: { workspaceId: "" } });
    await flush();
    expect(fetchGitStatus).not.toHaveBeenCalled();
    await wrapper.setProps({ workspaceId: "ws-2" });
    await flush();
    expect(fetchGitStatus).toHaveBeenCalledWith("ws-2");
    expect(wrapper.text()).not.toContain("读取 git 状态失败");
  });

  it("workspaceId 变化（A→B）：两次请求（切换工作区正常路径）", async () => {
    const wrapper = mount(GitPanel, { props: { workspaceId: "ws-a" } });
    await flush();
    await wrapper.setProps({ workspaceId: "ws-b" });
    await flush();
    expect(fetchGitStatus).toHaveBeenNthCalledWith(1, "ws-a");
    expect(fetchGitStatus).toHaveBeenNthCalledWith(2, "ws-b");
  });
});
