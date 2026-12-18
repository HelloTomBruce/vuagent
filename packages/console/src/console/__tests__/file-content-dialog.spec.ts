// @vitest-environment happy-dom
/**
 * 文件内容查看弹窗（右栏文件树 → 只读预览）：
 * kind 分发渲染（markdown/image/text/binary）+ 截断/下载兜底 + 关闭语义
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import FileContentDialog from "../components/FileContentDialog.vue";
import type { WorkspaceFileContent } from "@vuagent/stream-domain";

vi.mock("@vuagent/stream-domain", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@vuagent/stream-domain")>();
  return {
    ...actual,
    fetchWorkspaceFileContent: vi.fn(),
    workspaceFileDownloadUrl: (id: string, path: string) =>
      `/api/workspaces/${id}/file-download?path=${encodeURIComponent(path)}`,
  };
});

const { fetchWorkspaceFileContent } = await import("@vuagent/stream-domain");
const mockedFetch = vi.mocked(fetchWorkspaceFileContent);

function makeFile(overrides: Partial<WorkspaceFileContent>): WorkspaceFileContent {
  return {
    supported: true,
    path: "src/main.ts",
    kind: "text",
    size: 13,
    truncated: false,
    ...overrides,
  };
}

function mountDialog(filePath: string | null) {
  return mount(FileContentDialog, {
    props: { workspaceId: "ws-1", filePath },
    // VaDialog 走 Teleport 渲染——stub 成受 open 控制的透传壳，聚焦本组件的 kind 分发逻辑
    global: { stubs: { VaDialog: { props: ["open"], template: "<div v-if=\"open\"><slot /></div>" } } },
  });
}

describe("FileContentDialog（文件内容查看弹窗）", () => {
  beforeEach(() => mockedFetch.mockClear());
  it("文本：行号等宽渲染 + meta（大小/下载链接）", async () => {
    mockedFetch.mockResolvedValue(makeFile({ kind: "text", content: "const a = 1;\nconst b = 2;" }));
    const wrapper = mountDialog("src/main.ts");
    await flushPromises();
    const pre = wrapper.find(".va-fileview__text");
    expect(pre.exists()).toBe(true);
    expect(pre.text()).toContain("1 │ const a = 1;");
    expect(pre.text()).toContain("2 │ const b = 2;");
    // 弹窗标题是 VaDialog 的 title prop（stub 丢弃，不在 text()）——断言 meta 与下载链接
    expect(wrapper.text()).toContain("大小：1 KB");
    const dl = wrapper.find(".va-fileview__download");
    expect(dl.attributes("href")).toContain("file-download?path=src%2Fmain.ts");
  });

  it("markdown：走 VaMarkdown 渲染", async () => {
    mockedFetch.mockResolvedValue(makeFile({ path: "README.md", kind: "markdown", content: "# 标题\n" }));
    const wrapper = mountDialog("README.md");
    await flushPromises();
    expect(wrapper.find(".va-fileview__markdown").exists()).toBe(true);
    expect(wrapper.text()).toContain("标题");
    expect(wrapper.find(".va-fileview__text").exists()).toBe(false);
  });

  it("image：data URL img 渲染（MIME 由服务端判定）", async () => {
    mockedFetch.mockResolvedValue(
      makeFile({ path: "logo.png", kind: "image", mime: "image/png", content: "aGk=", encoding: "base64" })
    );
    const wrapper = mountDialog("logo.png");
    await flushPromises();
    const img = wrapper.find(".va-fileview__image img");
    expect(img.exists()).toBe(true);
    expect(img.attributes("src")).toContain("data:image/png;base64,aGk=");
  });

  it("binary：提示条 + 下载直链，无内容渲染", async () => {
    mockedFetch.mockResolvedValue(
      makeFile({ path: "app.bin", kind: "binary", supported: false, reason: "二进制文件不支持预览，请下载后查看" })
    );
    const wrapper = mountDialog("app.bin");
    await flushPromises();
    expect(wrapper.text()).toContain("二进制文件不支持预览");
    expect(wrapper.find(".va-fileview__download").attributes("href")).toContain("file-download?path=app.bin");
    expect(wrapper.find(".va-fileview__text").exists()).toBe(false);
  });

  it("truncated：提示条展示", async () => {
    mockedFetch.mockResolvedValue(makeFile({ truncated: true, size: 600 * 1024 }));
    const wrapper = mountDialog("big.txt");
    await flushPromises();
    expect(wrapper.text()).toContain("512KB");
  });

  it("请求失败（null）：显示加载失败提示", async () => {
    mockedFetch.mockResolvedValue(null);
    const wrapper = mountDialog("x.txt");
    await flushPromises();
    expect(wrapper.text()).toContain("文件内容加载失败");
  });

  it("markdown 超 128KB：回落行号纯文本渲染（防大文件卡顿，评审 Optional 回归）", async () => {
    mockedFetch.mockResolvedValue(
      makeFile({ path: "big.md", kind: "markdown", size: 200 * 1024, content: "# 大文档\n" })
    );
    const wrapper = mountDialog("big.md");
    await flushPromises();
    // 富渲染不启用
    expect(wrapper.find(".va-fileview__markdown").exists()).toBe(false);
    // 回落行号纯文本
    expect(wrapper.find(".va-fileview__text").exists()).toBe(true);
    expect(wrapper.text()).toContain("大文档");
  });

  it("快速连续打开 A→B：过期的 A 响应不得覆盖 B 的内容（评审 Required 竞态回归）", async () => {
    // A 慢（手动 resolve），B 快
    let resolveA: (v: WorkspaceFileContent) => void = () => {};
    mockedFetch.mockImplementation((_id: string, path: string) => {
      if (path === "a.txt") {
        return new Promise<WorkspaceFileContent>((resolve) => {
          resolveA = resolve;
        });
      }
      return Promise.resolve(makeFile({ path: "b.txt", kind: "text", content: "B 内容" }));
    });

    const wrapper = mountDialog("a.txt");
    await flushPromises();
    // 切到 B（宿主置 filePath）
    await wrapper.setProps({ filePath: "b.txt" });
    await flushPromises();
    expect(wrapper.text()).toContain("B 内容");

    // A 的慢响应迟到：不得覆盖 B
    resolveA(makeFile({ path: "a.txt", kind: "text", content: "A 的过期内容" }));
    await flushPromises();
    expect(wrapper.text()).not.toContain("A 的过期内容");
    expect(wrapper.text()).toContain("B 内容");
  });

  it("关闭（filePath 置 null）：内容清空（open 收起的可观察结果）", async () => {
    mockedFetch.mockResolvedValue(makeFile({ kind: "text", content: "x" }));
    const wrapper = mountDialog("src/main.ts");
    await flushPromises();
    expect(wrapper.text()).toContain("x");
    await wrapper.setProps({ filePath: null });
    expect(wrapper.text()).toBe("");
    // 关闭不重复请求
    expect(mockedFetch).toHaveBeenCalledTimes(1);
  });
});
