---
"@vuagent/console-app": patch
"@vuagent/server": patch
---

移除模型温度（temperature）配置：
- 新建/编辑模型不再展示温度滑块，也不再有默认 `0.2`——请求不带 `temperature`，由各模型使用官方默认采样参数（部分推理模型如 Kimi K3 固定温度，传入其他值会报错）；
- 供应商默认参数不再预填 `temperature`；无档案时的服务端兜底档案同样不再携带默认温度。
