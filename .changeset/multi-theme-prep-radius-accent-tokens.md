---
"@vuagent/ui": minor
"@vuagent/console": patch
---

多主题前置收敛（4 主题换肤准备，圆角档位 + accent 换肤不变式）：

- **补圆角刻度缺口**：新增 `--va-radius-2xs`(2px) / `--va-radius-xs`(4px)——此前 2-5px 无档可依，组件只能裸写字面值。全仓 **83 处**字面圆角就近吸附至令牌（数据点/细杆/装饰 → 2xs，交互控件 → xs，6px→xs，12px→m；`0` 直角与 `50%` 圆形是几何意图不令牌化），亮暗渲染不变（吸附差 ≤2px）。
- **新增 accent 派生令牌**：`--va-accent-border`（accent 面 hairline，此前 VaEmptyHero 引用了未定义令牌恒走 fallback）、`--va-shadow-accent` / `--va-shadow-accent-hover`（accent 染色投影，原 VaEmptyHero 两条 Calm 橙字面阴影收敛为令牌，暗色随 accent 派生）。VaEmptyHero 徽标阴影随之令牌化。
- **console.css 审批徽章令牌化**：`.va-settings__approval-badge` 原浅橙三件套字面（#fff7ed/#c2410c/#ffedd5）暗色下不翻转，改为 accent-soft / accent / accent-border 三令牌（亮色近似原值，暗色翻转为深底浅字）。
- **tokens:check 新增两条门禁**：① 圆角字面量——border-radius 系长度必须经 `--va-radius-*`（var/calc 派生）给出，豁免 0/百分数/var fallback；② accent 家族字面色——accent 系令牌色值禁止在 var() fallback 之外出现，令牌定义文件与深色锁定面（终端 ANSI 色板）豁免。两规则均 fail-closed，行号经 lineAtRaw 精确回映射。
- **审计纠错**：VaTerminalLog 的 `#e8925e` 非泄漏——该组件是深色锁定面（终端惯例深底，ANSI 色板按深底校准），已以注释 + 门禁豁免显式化。

新增 7 例单测（圆角字面量命中/豁免/注释不误报、accent 字面色命中/fallback 豁免/大小写归一）。
