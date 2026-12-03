---
"@vuagent/ui": minor
---

`VaTurnRail` 视觉打磨 + 多轮次高度上限（新增 `maxHeight` prop）

多轮次能力：

- 新增 `maxHeight`（默认 `min(52vh, 320px)`）：轮次过多时列表封顶、轨内上下滚动；
- 上下缘渐隐遮罩提示「这一侧还有轮次」（不拦截点击）；
- 当前轮滚出视野时轨自动跟随回来；手动滚轨后 1.2s 冷却内不抢控制权，
  冷却结束由 trailing 定时器补一次跟随；
- 胶囊受父级高度约束时列表经 flex 同步收缩，标记不再溢出胶囊外；
- 挂载期用 ResizeObserver 校正可滚状态（CSS 未应用时的首帧误判）。

视觉打磨（无 API 变更）：

- 整条轨收进卡片胶囊容器（描边 + 阴影 + hover 浮起）；
- 进度轨填充改为 accent → info 渐变；
- 标记点常态色弱化为 muted 混卡片色，hover 光环底 + 弹性放大（`--va-ease-spring`），
  按压回缩反馈，命中区域扩大至 20px；
- 当前轮 accent 竖条外增加 `--va-accent-soft` 柔和光晕；streaming 呼吸点改用 accent 色；
- 预览卡：序号改为 accent 软底胶囊 chip（等宽数字）、圆角升至 `--va-radius-m`、
  新增指向轨道的尾巴、入场对齐浮层协议；
- `prefers-reduced-motion` 下新增的 transform 交互一并降级。
