---
"@vuagent/console": patch
---

fix(console): 流式输出中点「新建会话」后输入框无法输入

`isRunning` 曾是「当前正查看会话」的手工镜像 ref,进入查看态的三个入口中
`startNewChat()` 漏同步——上一会话流式期间点「新建会话」,残留的
`isRunning=true` 使欢迎页 Composer 被整体禁用无法输入;且后台流结束时镜像仅在
「目标=当前查看」时复位(此时 activeSessionId 已置空),永不复位,输入框锁死
直到手动切回某个会话。连带影响:handleSend 误入队、「压缩当前会话」菜单误禁用。

根治:删除镜像 ref,`isRunning` 改为从 `sessionRunningMap + activeSessionId`
computed 派生(registry 单一事实源),切换会话/新建会话/后台流收尾均自动跟随,
消灭「多入口镜像失同步」这一类问题;一并移除零读消费者的 `activeAbortController`
镜像(useTurnAbort 的 onStopped 回写钩子随之删除)。
