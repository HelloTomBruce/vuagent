---
"@vuagent/ui": minor
"@vuagent/server": patch
---

fix(ui): 消息流 ref 收口 / StreamAnswer content 别名 / 发布守卫升级 / sqlite 惰性加载

- VaMessageStream：滚动跟随容器改函数 ref + 局部接口，避免 .d.ts
  泄露子组件 GlobalComponents（skipLibCheck:false 宿主编译报错）。
- VaStreamAnswer：`source` 改可选并新增 `content` 别名（source
  优先），对齐 VaMarkdown 的 :content 习惯；向后兼容。
- VaApprovalCard 标题溢出省略 + 倒计时 nowrap；VaTaskBoard 列宽
  最小值提取为 `--va-board-col-min` 组件令牌。
- check-pack 守卫三项收紧：入口扫描覆盖全部子路径导出；sideEffects
  必须含 **/*.css 且不得标记 JS 入口（保护消费方 tree-shaking）；
  打包 .d.ts 扫描 GlobalComponents 泄露。
- @vuagent/server：node:sqlite 惰性加载，Memory / Redis 形态不再
  打印实验性告警。
