/**
 * 桌面通知镜像（Web Notifications API）。
 *
 * 设计约定（P0 基础接入）：
 * - 镜像时机：仅页面不可见/失焦时——页面可见时应用内通知栈已覆盖，双发是噪音；
 * - 权限申请：只在设置开关开启（用户手势）时发起 requestPermission；
 *   浏览器拒绝（denied）后程序无法恢复，由设置面板 toast 引导去浏览器站点设置；
 * - API 选型：桌面自托管场景裸 Notification 即可（Service Worker 仅 Android Chrome 硬要求）；
 * - 去重：tag = 应用内通知 id（approval-xx / done-xx），同事件重复到达替换而非堆叠；
 * - 点击行为：关闭通知 → 聚焦窗口 → 交还宿主 onActivate（复用应用内通知的跳转语义）。
 *
 * 纯函数 + 注入式设计：Notification 构造器与页面可见性判断可注入（node 单测替身）。
 */
import type { NotificationItem } from "@vuagent/ui";
import { useInteractionSettings } from "./useInteractionSettings";

/** 桌面通知实例的最小形状（测试替身对齐用） */
export interface DesktopNotificationLike {
  close(): void;
  onclick: (() => void) | null;
  onerror: (() => void) | null;
}

export type DesktopNotificationCtor = new (
  title: string,
  options?: { body?: string; tag?: string }
) => DesktopNotificationLike;

/** 环境是否提供 Notifications API（SSR / 隐私内核守卫） */
export function isDesktopNotificationAvailable(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

/** 当前权限态；环境不支持时为 "unsupported" */
export function desktopNotificationPermission(): NotificationPermission | "unsupported" {
  if (!isDesktopNotificationAvailable()) return "unsupported";
  return Notification.permission;
}

/**
 * 申请通知权限（设置开关开启时调用，用户手势上下文）。
 * 兼容新旧两版 requestPermission 签名（旧版走回调返回 undefined）。
 */
export async function requestDesktopNotificationPermission(): Promise<
  "granted" | "denied" | "unsupported"
> {
  if (!isDesktopNotificationAvailable()) return "unsupported";
  try {
    const result = (await Notification.requestPermission()) ?? Notification.permission;
    return result === "granted" ? "granted" : "denied";
  } catch {
    return Notification.permission === "granted" ? "granted" : "denied";
  }
}

/** 默认可见性判断：标签页隐藏或窗口失焦都视为「看不到应用内通知」 */
function defaultIsPageHidden(): boolean {
  try {
    return document.hidden || !document.hasFocus();
  } catch {
    return document.hidden;
  }
}

/** 通知自动关闭时长（ms）：审批类后续可升级 requireInteraction，P0 统一自动消失 */
const AUTO_CLOSE_MS = 8000;

export interface DesktopNotificationMirrorOptions {
  /** 通知点击后的宿主跳转（复用应用内通知 onNotificationOpen 的语义） */
  onActivate: (item: NotificationItem) => void;
  /** 页面是否不可见（缺省 document.hidden || !hasFocus）；测试注入 */
  isPageHidden?: () => boolean;
  /** Notification 构造器（缺省 window.Notification）；测试注入替身 */
  notificationCtor?: DesktopNotificationCtor;
  /** 当前权限态（缺省读全局 Notification.permission）；测试注入 */
  permission?: () => "granted" | "denied" | "default";
}

export interface DesktopNotificationMirror {
  /** pushNotification 咽喉处调用：条件不满足时静默跳过 */
  mirror(item: NotificationItem): void;
}

/**
 * 创建桌面通知镜像器（Console 装配一次，pushNotification 内调用 mirror）。
 * 设置项关闭 / 权限未授予 / 页面可见时均静默跳过，绝不打扰。
 */
export function createDesktopNotificationMirror(
  options: DesktopNotificationMirrorOptions
): DesktopNotificationMirror {
  const { settings } = useInteractionSettings();
  const isPageHidden = options.isPageHidden ?? defaultIsPageHidden;
  const hasGlobal = isDesktopNotificationAvailable();
  const Ctor = options.notificationCtor ?? (hasGlobal ? Notification : undefined);
  const permission = options.permission ?? (hasGlobal ? () => Notification.permission : () => "denied");

  function mirror(item: NotificationItem): void {
    if (!Ctor) return;
    if (!settings.value.desktopNotifications) return;
    if (permission() !== "granted") return;
    if (!isPageHidden()) return;

    const notification = new Ctor(item.title, { body: item.body ?? "", tag: item.id });
    let timer: number | undefined;
    const close = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
      notification.close();
    };
    notification.onclick = () => {
      close();
      try {
        window.focus();
      } catch {
        /* 聚焦策略失败不阻断跳转 */
      }
      options.onActivate(item);
    };
    notification.onerror = () => close();
    timer = window.setTimeout(close, AUTO_CLOSE_MS);
  }

  return { mirror };
}
