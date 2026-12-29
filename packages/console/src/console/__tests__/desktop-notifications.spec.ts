/**
 * useDesktopNotifications 单测（P0 桌面通知镜像）：
 * - mirror 四重门：环境支持 / 设置开启 / 权限 granted / 页面不可见——任一不满足静默跳过
 * - 通知构造带 tag 去重；onclick = 关闭 + 聚焦 + 宿主跳转；自动关闭定时器
 * - requestDesktopNotificationPermission：granted / denied / unsupported / 旧版回调签名兜底
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDesktopNotificationMirror,
  isDesktopNotificationAvailable,
  requestDesktopNotificationPermission,
  type DesktopNotificationCtor,
} from "../composables/useDesktopNotifications";
import { useInteractionSettings } from "../composables/useInteractionSettings";

/** 与真实 Notification 对齐的测试替身（记录实例与静态权限） */
function createNotificationStub(permission: "granted" | "denied" | "default") {
  const created: Array<{
    title: string;
    options: { body?: string; tag?: string };
    closed: boolean;
    onclick: (() => void) | null;
    onerror: (() => void) | null;
  }> = [];
  const Ctor = function (this: unknown, title: string, options: { body?: string; tag?: string } = {}) {
    const instance = {
      title,
      options,
      closed: false,
      onclick: null as (() => void) | null,
      onerror: null as (() => void) | null,
      close() {
        instance.closed = true;
      },
    };
    created.push(instance);
    return instance;
  } as unknown as DesktopNotificationCtor;
  (Ctor as unknown as { permission: string }).permission = permission;
  return { Ctor, created };
}

const ITEM = {
  id: "done-s1",
  title: "后台会话已完成",
  body: "重构发布冒烟链路",
  kind: "success" as const,
  createdAt: 1,
  unread: true,
};

/** settings.desktopNotifications 开关：走真实 useInteractionSettings 单例，测试里直接置位 */
function setSetting(on: boolean) {
  useInteractionSettings().updateSetting("desktopNotifications", on);
}

afterEach(() => {
  setSetting(false);
  vi.restoreAllMocks();
});

describe("createDesktopNotificationMirror.mirror", () => {
  it("四门全开：构造通知带 title/body/tag", () => {
    setSetting(true);
    const stub = createNotificationStub("granted");
    const onActivate = vi.fn();
    const mirror = createDesktopNotificationMirror({
      onActivate,
      isPageHidden: () => true,
      notificationCtor: stub.Ctor,
      permission: () => "granted",
    });

    mirror.mirror(ITEM);
    expect(stub.created).toHaveLength(1);
    expect(stub.created[0]!.title).toBe("后台会话已完成");
    expect(stub.created[0]!.options.body).toBe("重构发布冒烟链路");
    expect(stub.created[0]!.options.tag).toBe("done-s1");
  });

  it("设置关闭：静默跳过", () => {
    setSetting(false);
    const stub = createNotificationStub("granted");
    const mirror = createDesktopNotificationMirror({
      onActivate: vi.fn(),
      isPageHidden: () => true,
      notificationCtor: stub.Ctor,
      permission: () => "granted",
    });

    mirror.mirror(ITEM);
    expect(stub.created).toHaveLength(0);
  });

  it("权限未授予 / 页面可见：均静默跳过", () => {
    setSetting(true);
    const stub = createNotificationStub("default");
    const mirrorDenied = createDesktopNotificationMirror({
      onActivate: vi.fn(),
      isPageHidden: () => true,
      notificationCtor: stub.Ctor,
      permission: () => "default",
    });
    mirrorDenied.mirror(ITEM);
    expect(stub.created).toHaveLength(0);

    const mirrorVisible = createDesktopNotificationMirror({
      onActivate: vi.fn(),
      isPageHidden: () => false,
      notificationCtor: stub.Ctor,
      permission: () => "granted",
    });
    mirrorVisible.mirror(ITEM);
    expect(stub.created).toHaveLength(0);
  });

  it("onclick：关闭 + 聚焦窗口 + 宿主跳转携带原通知项", () => {
    setSetting(true);
    const stub = createNotificationStub("granted");
    const focusSpy = vi.spyOn(window, "focus").mockImplementation(() => {});
    const onActivate = vi.fn();
    const mirror = createDesktopNotificationMirror({
      onActivate,
      isPageHidden: () => true,
      notificationCtor: stub.Ctor,
      permission: () => "granted",
    });

    mirror.mirror(ITEM);
    const instance = stub.created[0]!;
    expect(instance.onclick).toBeTruthy();
    instance.onclick!();
    expect(instance.closed).toBe(true);
    expect(focusSpy).toHaveBeenCalledOnce();
    expect(onActivate).toHaveBeenCalledWith(ITEM);
  });

  it("自动关闭：AUTO_CLOSE 后调用 close（fake timers）", () => {
    vi.useFakeTimers();
    try {
      setSetting(true);
      const stub = createNotificationStub("granted");
      const mirror = createDesktopNotificationMirror({
        onActivate: vi.fn(),
        isPageHidden: () => true,
        notificationCtor: stub.Ctor,
        permission: () => "granted",
      });

      mirror.mirror(ITEM);
      expect(stub.created[0]!.closed).toBe(false);
      vi.advanceTimersByTime(8000);
      expect(stub.created[0]!.closed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("requestDesktopNotificationPermission", () => {
  it("granted / denied 按浏览器结果返回", async () => {
    vi.stubGlobal("Notification", {
      permission: "default",
      requestPermission: vi.fn().mockResolvedValue("granted"),
    });
    await expect(requestDesktopNotificationPermission()).resolves.toBe("granted");

    (globalThis as { Notification: unknown }).Notification = {
      permission: "default",
      requestPermission: vi.fn().mockResolvedValue("denied"),
    };
    await expect(requestDesktopNotificationPermission()).resolves.toBe("denied");
    vi.unstubAllGlobals();
  });

  it("旧版回调签名（requestPermission 返回 undefined）兜底读静态 permission", async () => {
    vi.stubGlobal("Notification", {
      permission: "granted",
      requestPermission: vi.fn().mockResolvedValue(undefined),
    });
    await expect(requestDesktopNotificationPermission()).resolves.toBe("granted");
    vi.unstubAllGlobals();
  });

  it("环境不支持：返回 unsupported 且不调用 API", async () => {
    const original = globalThis.Notification;
    delete (globalThis as { Notification?: unknown }).Notification;
    try {
      await expect(requestDesktopNotificationPermission()).resolves.toBe("unsupported");
      expect(isDesktopNotificationAvailable()).toBe(false);
    } finally {
      (globalThis as { Notification?: unknown }).Notification = original;
    }
  });
});
