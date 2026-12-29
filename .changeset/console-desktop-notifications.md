---
"@vuagent/console": minor
---

console 接入桌面通知（Web Notifications API，P0 基础面）：

- **设置中心「交互」新增「桌面通知」开关**：开启即在用户手势上下文申请浏览器通知权限；denied / unsupported 时 toast 引导且不翻转开关（权限被浏览器拒绝后程序无法恢复，需引导去站点设置）。默认关闭。
- **事件镜像走 pushNotification 单一咽喉**：审批到达与后台会话完成两类事件，在标签页隐藏/失焦（`document.hidden || !hasFocus()`）时镜像为系统通知——页面可见时应用内通知栈已覆盖，双发即噪音。
- **去重与交互**：`tag` 复用应用内通知 id（`approval-xx` / `done-xx`），重复事件替换不堆叠；点击通知 = 关闭 + 聚焦窗口 + 复用应用内通知跳转语义（审批开右栏 / 完成跳会话）；8s 自动关闭。
- **实现**：`useDesktopNotifications` 纯函数 + 注入式（Notification 构造器 / 可见性 / 权限均可注入），桌面自托管场景裸 API 不引入 Service Worker；`InteractionSettings` 增 `desktopNotifications` 字段（stream-domain 类型 + console 默认 false + workbench-ui 默认字面量同步）。

新增 9 例单测（四重门跳过 / 构造参数 / 点击行为 / 自动关闭 / 权限申请含旧版回调签名与不支持环境）。
