<script setup lang="ts">
import { computed, inject, reactive, watch } from "vue";
import { Clock, Database, GitBranch, RefreshCw, Search, Server } from "lucide-vue-next";
import { AGENT_ACTIVITY_KEY } from "../../composables/useAgentChat";

const emit = defineEmits<{ (e: "quick", prompt: string): void }>();

// Agent 活动下行（App.vue provide）：审批扩容完成后，本页数据随之演进——
// 「Copilot 说话，页面真的变」是场景画廊演示的主叙事
const activity = inject(AGENT_ACTIVITY_KEY, null);

interface ServiceRow {
  name: string;
  status: "healthy" | "degraded" | "scaling";
  version: string;
  replicas: string;
  qps: string;
  p99: string;
  errRate: string;
  mem: string;
}

const services = reactive<ServiceRow[]>([
  { name: "order-service", status: "degraded", version: "v2.14.0", replicas: "2/2", qps: "4,820", p99: "412ms", errRate: "0.42%", mem: "94%" },
  { name: "payment-service", status: "healthy", version: "v1.9.2", replicas: "4/4", qps: "1,250", p99: "186ms", errRate: "0.03%", mem: "45%" },
  { name: "auth-service", status: "healthy", version: "v3.1.0", replicas: "3/3", qps: "8,900", p99: "64ms", errRate: "0.01%", mem: "38%" },
  { name: "inventory-service", status: "healthy", version: "v2.5.1", replicas: "2/2", qps: "2,100", p99: "158ms", errRate: "0.08%", mem: "56%" },
  { name: "search-service", status: "healthy", version: "v1.4.7", replicas: "6/6", qps: "5,640", p99: "89ms", errRate: "0.05%", mem: "51%" },
  { name: "notify-service", status: "healthy", version: "v1.0.9", replicas: "2/2", qps: "640", p99: "132ms", errRate: "0.02%", mem: "29%" },
]);

const alerts = reactive([
  { id: "INC-2418", level: "P1", name: "order-service", title: "内存水位突破 90% 警戒线", time: "10:12", firing: true },
  { id: "INC-2417", level: "P2", name: "order-service", title: "P99 延迟超标（412ms > 300ms）", time: "09:47", firing: true },
  { id: "INC-2415", level: "P3", name: "auth-service", title: "配置变更完成 connectionPool 20→25", time: "08:30", firing: false },
]);

// 概览里的「活跃告警」不手工维护（此前 firing 字段与 alerts[].firing 各说各话：
// 初始写 3 而实际 2 条触发、恢复后写 1 而实际 0 条——同屏三处视图互相打架）。
// 单一事实源 = alerts 数组，全部派生。
const overview = reactive({ healthy: 21, budget: "82%" });
const firingCount = computed(() => alerts.filter((a) => a.firing).length);
const firingByLevel = (level: string) =>
  alerts.filter((a) => a.level === level && a.firing).length;

const deployments = [
  { service: "order-service", version: "v2.14.0", time: "今天 09:12", note: "滚动更新 · 已就绪" },
  { service: "auth-service", version: "v3.1.0", time: "昨天 16:40", note: "滚动更新 · 已就绪" },
  { service: "search-service", version: "v1.4.7", time: "昨天 10:05", note: "蓝绿切换 · 已回收" },
];

// ---- 联动编排：ops_scale_replicas 完成 → 扩容中（amber）→ 2s 后全页恢复 ----
watch(
  () => activity?.lastToolResult,
  (result) => {
    if (!result || result.name !== "ops_scale_replicas" || result.status !== "done") return;
    const serviceName = String(result.args.serviceName ?? "order-service");
    const target = Number(result.args.targetReplicas ?? 5);
    const row = services.find((s) => s.name === serviceName);
    if (!row || row.status === "scaling") return;

    // 第一幕：执行中（amber 徽标 + 副本 2/5 渐进形态）
    row.status = "scaling";
    row.replicas = `${row.replicas.split("/")[0]}/${target}`;
    // 第二幕：副本到位 → 状态恢复、指标回落、告警收口、概览联动
    setTimeout(() => {
      row.status = "healthy";
      row.replicas = `${target}/${target}`;
      row.qps = "4,610";
      row.p99 = "142ms";
      row.errRate = "0.05%";
      row.mem = "57%";
      for (const a of alerts) {
        if (a.name === serviceName && a.level !== "P3") a.firing = false;
      }
      overview.healthy += 1;
      overview.budget = "71%";
    }, 2000);
  },
  { deep: false }
);

function inspect(name: string) {
  emit("quick", `请调用 ops_inspect_cluster 工具巡检 ${name} 的生产集群健康度并展示状态卡片`);
}

function analyzeAlert(a: (typeof alerts)[number]) {
  emit("quick", `请调用 ops_list_incidents 工具查看 ${a.name} 的关联事件时间线，并分析告警 ${a.id}（${a.title}）的根因与影响面`);
}
</script>

<template>
  <div>
    <!-- 工具栏 -->
    <div class="h-toolbar">
      <span class="h-toolbar__title"><Server :size="14" style="vertical-align: -2px" /> 服务目录</span>
      <span class="h-pill">环境 <b>Production · us-east-1</b></span>
      <span class="h-pill"><Clock :size="11" /> 近 1 小时</span>
      <span class="h-pill"><RefreshCw :size="11" /> 自动刷新 30s</span>
      <span class="h-spacer" />
      <span class="h-pill">最近更新 <b>12s 前</b></span>
    </div>

    <!-- 概览指标 -->
    <div class="h-strip">
      <div class="h-strip__item"><span class="h-strip__label">受监控服务</span><span class="h-strip__val">24</span><span class="h-strip__sub">跨 3 个命名空间</span></div>
      <div class="h-strip__item"><span class="h-strip__label">运行正常</span><span class="h-strip__val">{{ overview.healthy }}</span><span class="h-strip__sub">较昨日 +1</span></div>
      <div class="h-strip__item"><span class="h-strip__label">活跃告警</span><span class="h-strip__val" :style="firingCount > 0 ? 'color: #dc2626' : 'color: #16a34a'">{{ firingCount }}</span><span class="h-strip__sub">P1 ×{{ firingByLevel("P1") }} · P2 ×{{ firingByLevel("P2") }} · P3 ×{{ firingByLevel("P3") }}</span></div>
      <div class="h-strip__item"><span class="h-strip__label">错误预算消耗</span><span class="h-strip__val" style="color: #b45309">{{ overview.budget }}</span><span class="h-strip__sub">7 天窗口 · order-service 主导</span></div>
      <div class="h-strip__item"><span class="h-strip__label">今日发布</span><span class="h-strip__val">2</span><span class="h-strip__sub">滚动更新 全部就绪</span></div>
    </div>

    <div class="h-grid2">
      <!-- 服务目录表 -->
      <div class="h-panel">
        <div class="h-panel__head">
          <span><Search :size="12" style="vertical-align: -1px" /> 服务实例</span>
          <span class="h-panel__count">24 个服务 · 按负载排序</span>
        </div>
        <div style="overflow-x: auto">
          <table class="h-table">
            <thead>
              <tr><th>服务</th><th>状态</th><th>版本</th><th>副本</th><th>QPS</th><th>P99</th><th>错误率</th><th>内存</th><th></th></tr>
            </thead>
            <tbody>
              <tr
                v-for="s in services"
                :key="s.name"
                :style="s.status !== 'healthy' ? 'background:#fffafa' : ''"
                @click="inspect(s.name)"
              >
                <td>{{ s.name }}</td>
                <td>
                  <span class="bdg" :class="s.status === 'degraded' ? 'bdg--err' : s.status === 'scaling' ? 'bdg--warn' : 'bdg--ok'">
                    {{ s.status === "degraded" ? "Degraded" : s.status === "scaling" ? "扩容中…" : "Healthy" }}
                  </span>
                </td>
                <td>{{ s.version }}</td>
                <td>{{ s.replicas }}</td>
                <td>{{ s.qps }}</td>
                <td :style="s.status !== 'healthy' && s.p99.startsWith('4') ? 'color:#dc2626;font-weight:600' : ''">{{ s.p99 }}</td>
                <td>{{ s.errRate }}</td>
                <td :style="s.status !== 'healthy' && s.mem === '94%' ? 'color:#dc2626;font-weight:600' : ''">{{ s.mem }}</td>
                <td><span style="color: var(--gv-accent); font-weight: 600">巡检 →</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- 右列：活跃告警 + 最近发布 -->
      <div style="display: flex; flex-direction: column; gap: 12px">
        <div class="h-panel">
          <div class="h-panel__head">
            <span>活跃告警</span>
            <span class="h-panel__count">{{ alerts.filter(a => a.firing).length }} 条触发中</span>
          </div>
          <div class="h-panel__body" style="display: flex; flex-direction: column; gap: 8px; padding-top: 12px">
            <div
              v-for="a in alerts"
              :key="a.id"
              style="border: 1px solid var(--gv-border); border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; gap: 5px"
            >
              <div style="display: flex; align-items: center; gap: 6px">
                <span class="bdg" :class="a.level === 'P1' ? 'bdg--err' : a.level === 'P2' ? 'bdg--warn' : 'bdg--muted'">{{ a.level }}</span>
                <span style="font-size: 12px; font-weight: 600">{{ a.title }}</span>
              </div>
              <div style="display: flex; align-items: center; gap: 8px; font-size: 10px; color: var(--gv-muted); font-family: var(--va-font-mono, monospace)">
                <span>{{ a.id }}</span><span>{{ a.name }}</span><span>{{ a.time }}</span>
                <span v-if="a.firing" class="bdg bdg--err">触发中</span><span v-else class="bdg bdg--muted">已恢复</span>
              </div>
              <button class="h-btn" style="width: fit-content" @click="analyzeAlert(a)">Copilot 分析此告警</button>
            </div>
          </div>
        </div>

        <div class="h-panel">
          <div class="h-panel__head">
            <span><GitBranch :size="12" style="vertical-align: -1px" /> 最近发布</span>
            <span class="h-panel__count">近 7 天</span>
          </div>
          <div class="h-panel__body" style="display: flex; flex-direction: column; gap: 8px">
            <div v-for="d in deployments" :key="d.service + d.version" style="display: flex; align-items: center; gap: 8px; font-size: 11px">
              <Database :size="12" style="color: var(--gv-muted)" />
              <span style="font-family: var(--va-font-mono, monospace); font-weight: 600">{{ d.service }}</span>
              <span class="bdg bdg--info">{{ d.version }}</span>
              <span style="color: var(--gv-muted); margin-left: auto; font-size: 10px">{{ d.time }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
