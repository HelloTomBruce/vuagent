---
"@vuagent/server": patch
---

环境块时间按**传入时区**换算，不再随进程时区漂移

`formatLocalTime` 旧实现用进程本地时间取年月日时分秒、却打印 `env.timezone` 的时区名。
宿主正常配置下两者一致（`collectRuntimeEnv` 的 timezone 就取自进程 TZ），但容器 TZ 与
业务时区不同、或测试注入固定时区时，会输出「UTC 的小时 + Asia/Shanghai 的标签」——
等于给模型一条自相矛盾的时间；同时让 `buildSystemPrompt` 的 golden 快照绑上机器时区
（CI=UTC 下 11:56:42 变 03:56:42，导致 0.12.0 版本 PR 的 CI 失败）。

改为 `Intl.DateTimeFormat(timeZone)` 按目标时区取时间与偏移（`longOffset` 的
"GMT+08:00" 归一为 "UTC+8"，午夜 24 归 00）；时区不可解析时回退进程本地时间且不抛错，
不打断一轮对话。新增两条回归：同一时刻在 Asia/Shanghai 恒为 11:56:42（与进程 TZ 无关）、
非法时区名不抛错。系统提示其余字节不变。
