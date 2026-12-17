---
"@vuagent/stream-domain": patch
"@vuagent/console-app": patch
---

修复刷新页面/服务重启后的会话状态恢复：
- 数据库残留 `status: "running"` 但服务端无活跃轮次时，诚实呈现「此轮执行已中断」，不再误报为「已完成」，并恢复「服务重启中断」徽标与重发入口；
- 服务重启导致的中断错误轮次展示专属提示（`process_restart`），明确已完成的步骤与产物已保留；
- 修复历史轮次恢复中止徽标时误读取词函数导致 `abortedReason` 丢失的问题；
- `selectSession` 增加请求序号守卫，防止快速切换会话时旧会话迟到的详情响应覆盖当前视图。
