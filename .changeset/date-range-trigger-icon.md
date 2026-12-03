---
"@vuagent/ui": patch
---

`VaDateRangePicker` 触发按钮图标替换：裸文本字形 `▤` → lucide `Calendar`

`▤` 字形墨迹在字身框内偏沉、基线不居中，与文案（等宽字体日期区间）视觉错位，
且语义上不像日历。换成库内既有的 lucide `Calendar`（`size=14`），按钮本就是
inline-flex + gap，图标与文案严格居中对齐。
