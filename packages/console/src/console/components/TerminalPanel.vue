<script setup lang="ts">
/**
 * 终端面板（右栏终端 tab）：node-pty 后端 + xterm.js 前端。
 * - 生命周期：挂载建终端（POST terminal）→ EventSource 订阅输出（base64 数据帧）
 *   → xterm onData 逐键回传（POST input）→ fit 后回传尺寸（POST resize）；
 * - 工作区切换 / 组件卸载：EventSource 关闭 + xterm dispose + DELETE 终端（404 视为已清）；
 * - pty 退出：面板展示退出码 + 重启按钮（不自动重启——退出多半是用户 exit 或 shell 崩了）；
 * - SSE 断连不杀后端终端：刷新页面后重建面板会拿到环形缓冲回放（服务端语义）。
 */
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useConsoleCopy } from "../locale";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

import {
  closeTerminal,
  createWorkspaceTerminal,
  resizeTerminal,
  terminalOutputUrl,
  writeTerminalInput,
} from "../api/client";

const props = defineProps<{ workspaceId: string }>();

const { t } = useConsoleCopy();

const hostEl = ref<HTMLElement | null>(null);
const exited = ref(false);
const exitCode = ref<number | null>(null);
const bootError = ref("");
const booting = ref(false);

let term: Terminal | null = null;
let fitAddon: FitAddon | null = null;
let source: EventSource | null = null;
let terminalId: string | null = null;
let resizeObserver: ResizeObserver | null = null;
/** 工作区切换标记：异步回调（EventSource 消息等）回来时校验，避免写到新面板的终端上 */
let epoch = 0;

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function cleanup() {
  epoch++;
  if (source) {
    source.close();
    source = null;
  }
  if (terminalId) {
    void closeTerminal(terminalId);
    terminalId = null;
  }
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
  if (term) {
    term.dispose();
    term = null;
  }
}

async function boot() {
  cleanup();
  const myEpoch = epoch;
  if (!props.workspaceId || !hostEl.value) return;
  booting.value = true;
  bootError.value = "";
  exited.value = false;
  exitCode.value = null;

  term = new Terminal({
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    fontSize: 12,
    cursorBlink: true,
    scrollback: 2000,
  });
  fitAddon = new FitAddon();
  term.loadAddon(fitAddon);
  term.open(hostEl.value);

  // 先 fit 得到真实 cols/rows 再建后端终端（pty 初始尺寸 = 前端视口）
  fitAddon.fit();
  const cols = term.cols;
  const rows = term.rows;

  const created = await createWorkspaceTerminal(props.workspaceId, cols, rows, t);
  if (myEpoch !== epoch) {
    // 面板已重建/卸载：本次创建的终端立即回收——否则孤儿 pty 占满服务端配额
    if (created.ok && created.id) void closeTerminal(created.id);
    return;
  }
  booting.value = false;

  if (!created.ok || !created.id) {
    bootError.value = created.error ?? (created.status === 404 ? t("console.terminalPanel.wsNotFound") : t("console.terminalPanel.createFailed"));
    return;
  }
  terminalId = created.id;

  // 键入回传
  term.onData((data) => {
    if (terminalId) void writeTerminalInput(terminalId, data);
  });
  // fit 回传尺寸
  term.onResize(({ cols: c, rows: r }) => {
    if (terminalId) void resizeTerminal(terminalId, c, r);
  });
  resizeObserver = new ResizeObserver(() => fitAddon?.fit());
  resizeObserver.observe(hostEl.value);

  // 输出订阅（回放在数据帧首包）
  const es = new EventSource(terminalOutputUrl(created.id));
  source = es;
  es.onmessage = (ev) => {
    if (myEpoch !== epoch) return;
    term?.write(base64ToBytes(ev.data));
  };
  es.addEventListener("exit", (ev) => {
    if (myEpoch !== epoch) return;
    try {
      exitCode.value = JSON.parse((ev as MessageEvent).data)?.exitCode ?? null;
    } catch {
      exitCode.value = null;
    }
    exited.value = true;
    es.close();
  });
  es.onerror = () => {
    // 断连由 EventSource 自动重连；终端已被服务端回收时 404 静默重试（v1 接受）
  };
}

function restart() {
  void boot();
}

onMounted(boot);
watch(() => props.workspaceId, boot);
onBeforeUnmount(cleanup);
</script>

<template>
  <div class="va-term">
    <div v-if="!workspaceId" class="va-console__rtab-empty">
      <p>{{ t('console.terminalPanel.pickWorkspaceFirst') }}</p>
    </div>
    <div v-else-if="bootError" class="va-console__rtab-empty">
      <p>{{ bootError }}</p>
      <button class="va-term__restart" type="button" @click="restart">{{ t('console.terminalPanel.retry') }}</button>
    </div>
    <div v-else-if="exited" class="va-console__rtab-empty">
      <p>{{ t('console.terminalPanel.exited') }}{{ exitCode != null ? t('console.terminalPanel.exitCode', { code: exitCode }) : "" }}</p>
      <button class="va-term__restart" type="button" @click="restart">{{ t('console.terminalPanel.reopen') }}</button>
    </div>
    <!-- 宿主容器：xterm.open 需要一个已挂载且有尺寸的元素 -->
    <div v-show="!bootError && !exited" ref="hostEl" class="va-term__host" :aria-label="t('console.terminalPanel.hostAria')"></div>
  </div>
</template>

<style>
.va-term {
  height: 100%;
  display: flex;
  flex-direction: column;
}
.va-term__host {
  flex: 1;
  min-height: 240px;
  padding: var(--va-s3h, 6px) var(--va-s3, 8px);
  background: #1a1917; /* 终端惯例深色底（亮暗主题一致），读数走暗色 token 值 */
  border-radius: var(--va-radius-s, 8px);
  overflow: hidden;
}
.va-term__restart {
  margin-top: var(--va-s3h, 6px);
  padding: var(--va-s2, 4px) var(--va-s4, 12px);
  border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  border-radius: var(--va-radius-s, 8px);
  background: var(--va-card, #ffffff);
  color: var(--va-ink-2, #43413c);
  font-size: var(--va-fs-sm, 12px);
  cursor: pointer;
  transition: border-color var(--va-dur-1, 120ms) var(--va-ease, cubic-bezier(0.22, 1, 0.36, 1)), color var(--va-dur-1, 120ms) var(--va-ease, cubic-bezier(0.22, 1, 0.36, 1));
}
.va-term__restart:hover { border-color: var(--va-accent, #c2410c); color: var(--va-accent, #c2410c); }
</style>
