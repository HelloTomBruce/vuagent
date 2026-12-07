<script setup lang="ts">
import { Activity, CircleDot, Cpu, HardDrive, Play, ScrollText } from "lucide-vue-next";

const emit = defineEmits<{ (e: "quick", prompt: string): void }>();

const jobs = [
  { id: "JOB-1042", name: "orders_2025 历史订单回填", type: "backfill", status: "running", progress: 62, eta: "剩余 ~4m12s", duration: "—" },
  { id: "JOB-1041", name: "orders_v2 倒排索引重建", type: "index", status: "done", progress: 100, eta: "已完成", duration: "3m03s" },
  { id: "JOB-1039", name: "每日对账快照（T+1）", type: "audit", status: "done", progress: 100, eta: "已完成", duration: "42s" },
  { id: "JOB-1037", name: "过期会话数据清理（retention 90d）", type: "cleanup", status: "queued", progress: 0, eta: "排队中 · 前置 JOB-1042", duration: "—" },
];

const workers = [
  { name: "worker-1", cpu: 36, mem: "412 MB", state: "busy" },
  { name: "worker-2", cpu: 18, mem: "388 MB", state: "idle" },
  { name: "worker-3", cpu: 52, mem: "501 MB", state: "busy" },
];

function tailLog() {
  emit("quick", "请调用 task_tail_log 工具查看回填集群的最新日志与进度");
}

function newBackfill() {
  emit("quick", "请调用 task_start_backfill 工具启动 orders_2025 历史订单数据回填任务集群");
}
</script>

<template>
  <div>
    <!-- 工具栏 -->
    <div class="h-toolbar">
      <span class="h-toolbar__title"><Activity :size="14" style="vertical-align: -2px" /> 任务调度中心</span>
      <span class="h-pill">集群 <b>prod-tools</b></span>
      <span class="h-pill"><CircleDot :size="11" /> 运行中 <b>1</b> · 排队 <b>1</b></span>
      <span class="h-pill">调度策略 <b>容量优先</b></span>
      <span class="h-spacer" />
      <button class="h-btn" @click="tailLog"><ScrollText :size="12" /> 跟踪实时日志</button>
      <button class="h-btn h-btn--primary" @click="newBackfill"><Play :size="12" /> 新建回填任务</button>
    </div>

    <!-- 概览指标 -->
    <div class="h-strip">
      <div class="h-strip__item"><span class="h-strip__label">今日任务</span><span class="h-strip__val">18</span><span class="h-strip__sub">回填 ×1 · 索引 ×4 · 审计 ×12 · 清理 ×1</span></div>
      <div class="h-strip__item"><span class="h-strip__label">运行中</span><span class="h-strip__val" style="color: var(--gv-accent)">1</span><span class="h-strip__sub">JOB-1042 · 62%</span></div>
      <div class="h-strip__item"><span class="h-strip__label">失败待处理</span><span class="h-strip__val" style="color: #dc2626">1</span><span class="h-strip__sub">枚举越界 · 已隔离 reject 表</span></div>
      <div class="h-strip__item"><span class="h-strip__label">7 日成功率</span><span class="h-strip__val">96.4%</span><span class="h-strip__sub">176 / 182</span></div>
    </div>

    <div class="h-grid2">
      <!-- 任务队列 -->
      <div class="h-panel">
        <div class="h-panel__head">
          <span>任务队列</span>
          <span class="h-panel__count">4 个任务 · 1 运行 / 1 排队 / 2 完成</span>
        </div>
        <div style="overflow-x: auto">
          <table class="h-table">
            <thead>
              <tr><th>任务</th><th>类型</th><th>状态</th><th>进度</th><th>耗时 / ETA</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-for="j in jobs" :key="j.id">
                <td>
                  <div>{{ j.name }}</div>
                  <div style="font-size: 10px; color: var(--gv-muted); margin-top: 1px">{{ j.id }}</div>
                </td>
                <td>{{ j.type }}</td>
                <td>
                  <span class="bdg" :class="j.status === 'running' ? 'bdg--info' : j.status === 'done' ? 'bdg--ok' : 'bdg--muted'">
                    {{ j.status === "running" ? "运行中" : j.status === "done" ? "已完成" : "排队中" }}
                  </span>
                </td>
                <td><div class="prog"><div class="prog__bar"><div class="prog__fill" :style="{ width: j.progress + '%' }" /></div><span class="prog__pct">{{ j.progress }}%</span></div></td>
                <td>{{ j.status === "running" ? j.eta : j.duration }}</td>
                <td><span style="color: var(--gv-accent); font-weight: 600; cursor: pointer" @click="tailLog()">日志 →</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- 右列：Worker 池 + 资源水位 -->
      <div style="display: flex; flex-direction: column; gap: 12px">
        <div class="h-panel">
          <div class="h-panel__head">
            <span>Worker 池</span>
            <span class="h-panel__count">3 节点 · 2 busy</span>
          </div>
          <div class="h-panel__body" style="display: flex; flex-direction: column; gap: 8px">
            <div
              v-for="w in workers"
              :key="w.name"
              style="display: flex; align-items: center; gap: 10px; font-size: 11px; border: 1px solid var(--gv-border); border-radius: 8px; padding: 7px 10px"
            >
              <Cpu :size="13" style="color: var(--gv-muted)" />
              <span style="font-family: var(--va-font-mono, monospace); font-weight: 600">{{ w.name }}</span>
              <div class="prog" style="flex: 1"><div class="prog__bar"><div class="prog__fill" :style="{ width: w.cpu + '%', background: w.cpu > 50 ? '#f59e0b' : 'var(--gv-accent)' }" /></div><span class="prog__pct">CPU {{ w.cpu }}%</span></div>
              <span class="bdg" :class="w.state === 'busy' ? 'bdg--info' : 'bdg--muted'">{{ w.state === "busy" ? "busy" : "idle" }}</span>
            </div>
          </div>
        </div>

        <div class="h-panel">
          <div class="h-panel__head">
            <span>集群资源水位</span>
            <span class="h-panel__count">prod-tools · 3 节点均值</span>
          </div>
          <div class="h-panel__body">
            <div class="meter">
              <div class="meter__row"><span class="meter__label">CPU</span><div class="meter__bar"><div class="meter__fill" style="width: 38%" /></div><span class="meter__val">38%</span></div>
              <div class="meter__row"><span class="meter__label">内存</span><div class="meter__bar"><div class="meter__fill" style="width: 61%" /></div><span class="meter__val">61%</span></div>
              <div class="meter__row"><span class="meter__label">磁盘 IO</span><div class="meter__bar"><div class="meter__fill" style="width: 24%" /></div><span class="meter__val">24%</span></div>
              <div class="meter__row"><span class="meter__label">网络出带宽</span><div class="meter__bar"><div class="meter__fill" style="width: 47%" /></div><span class="meter__val">470 Mbps</span></div>
            </div>
            <p style="font-size: 10px; color: var(--gv-muted); margin: 10px 0 0; display: flex; align-items: center; gap: 5px">
              <HardDrive :size="11" /> 暂存盘剩余 1.2 TB · 回填产物预计占用 84 GB
            </p>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
