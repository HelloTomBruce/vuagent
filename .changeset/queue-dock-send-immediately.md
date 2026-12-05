---
"@vuagent/ui": minor
"@vuagent/console": minor
---

feat(ui,console): 排队列表新增「立即发送」——中止当前运行并立即下发该条

VaQueueDock 原有 Zap 按钮是插队语义(移到队首等 run 结束),但 aria-label 写作
「立即发送第 N 条」,语义拧巴易误导。本次:

- ui:归正插队按钮的 aria/title(明确「不打断当前运行」);新增 danger 变体的
  「立即发送」按钮(`sendImmediately` 事件,Send 图标,hover 用 `--va-danger`
  + `color-mix` 10%,对齐 va-act--danger 惯例)
- console:`onQueueSendImmediately` 编排——空闲时等同直发;运行中把目标项插回
  队首后 `stopExecution()`,下发复用既有 isRunning 结束沿 watch(队首=目标项
  自动发出),不手动补发以规避微任务竞态双发;服务端中止失败时降级为插队语义
  并 toast 说明
