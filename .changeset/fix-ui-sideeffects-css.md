---
"@vuagent/ui": patch
"@vuagent/console": patch
---

修复 `@vuagent/ui` 的共享样式在消费方构建产物中被消除（按钮无样式）

`packages/ui/package.json` 只声明了 `"sideEffects": ["**/*.css"]`，而 `src/index.ts` 用裸
import 引入了三份**全库共享**样式（`styles/button.css` / `motion.css` / `surface.css`）。
Rollup 判定入口文件本身「无副作用」，于是**消费方构建**把这些 import 整体消掉：dev
（Vite 不 tree-shake）一切正常，构建产物里 `.va-act--primary/--ghost/--danger/--sm/--lg`
与 `.va-spotlight`、`.va-glass` 全部缺失——包能装、服务能起、页面能开，只有按钮退化成
浏览器默认样式。0.9.0 起四个版本的 CLI console 都受影响（`pnpm console` 看不出来）。

- `sideEffects` 增补入口文件：`["**/*.css", "./src/index.ts"]`（其余模块仍参与 tree-shaking）
- 新增门禁 `pnpm check:console-css`（CI 构建后执行）与发布后冒烟同口径：逐条比对 console
  产物 CSS 里的真实规则（令牌 / shell / 按钮变体 / 动效类 / 表面类），缺失即失败并指向
  本根因；`scripts/lib/console-css-markers.mjs` 为两处共用的单一标记表
- 实测：修复前 `apps/console` 产物 CSS 234KB 且无 `.va-act--*`，修复后 241KB 且全命中；
  同一探针元素的 computed style 从「浏览器默认」恢复为 accent 底 + 8px 圆角 + 6px 间距

同一轮审查还补掉了 registry 单文件拷贝通道的同类缺口（`shadcn-vue add` 拷出去的组件同样是
「dev 正常、拷走没样式」）：

- `data-table` 的 SFC 是 `<style scoped>`（既无 `src` 也无裸 `<style>`），生成器的两条正则都
  匹配不上，`.va-act` 基类与变体从未被内联——拷进宿主后「加一行」按钮是无样式裸按钮；
- 生成器改为**追加独立非 scoped `<style>` 块**（兼容 `<style scoped>` / 带属性 / 无 style 块），
  并补上此前完全缺失的 surface 族（`.va-glass` / `.va-noise`）；
- 共享族检测保持**全文件扫描**（不缩小到模板）：`spotlight-card` 的 `.va-spotlight` 由
  `useSpotlight` 运行期拼出，模板里没有——缩到模板会静默漏掉；
- `pnpm registry:check` 增加 CSS 覆盖断言（模板真实使用共享类 → 拷贝必须有定义），
  反向验证：裁掉补块即 exit 1；
- 重生成 50 个 registry 条目，逐条比对选择器集合**零丢失**。
