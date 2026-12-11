/**
 * Composer 运行中排队状态机（TASK-076 F2，自 Console.vue 内联段抽离）：
 * composer busy 不拦截 send，宿主自排队；轮结束沿按队列顺序自动下发（400ms 缓冲）；
 * 「立即发送」= 中止当前运行并立即下发该条（空闲时等同直发；中止失败降级为插队语义）。
 * 队列项附件快照（随迁/释放）经 deps 注入 useAttachments 的存取器——本模块不持有附件状态。
 */
import { ref, watch, type Ref } from "vue";
import { useConsoleCopy } from "../../locale";
import { vaToaster } from "@vuagent/ui";
import type { QueueItem } from "@vuagent/ui";
import type { AttachmentSource } from "../attachments";

export interface MessageQueueDeps {
  isRunning: Ref<boolean>;
  isNewChat: Ref<boolean>;
  /** 下发一条（= handleSend；queueItemId 使附件快照随迁） */
  onSend: (text: string, queueItemId?: string) => void | Promise<void>;
  /** 中止当前运行（立即发送用） */
  onStop: () => Promise<void>;
  /** 取出并摘除队列项附件快照（移除队列项时释放对象 URL/缓存） */
  takeQueuedAttachments: (id: string) => AttachmentSource | undefined;
  /** 释放附件快照占用的对象 URL / 缓存 */
  disposeAttachments: (snap: AttachmentSource) => void;
}

export function useMessageQueue(deps: MessageQueueDeps) {
  const { t } = useConsoleCopy();
  const { isRunning, isNewChat, onSend, onStop, takeQueuedAttachments, disposeAttachments } = deps;

  const messageQueue = ref<QueueItem[]>([]);

  function enqueueMessage(text: string): QueueItem {
    const item: QueueItem = { id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text };
    messageQueue.value.push(item);
    vaToaster.add({
      title: t("console.messageQueue.enqueuedTitle"),
      description: t("console.messageQueue.enqueuedDesc"),
      kind: "info",
    });
    return item;
  }

  function onQueueRemove(index: number) {
    const [item] = messageQueue.value.splice(index, 1);
    // 随项保存的附件快照一并释放，对象 URL / 缓存不留孤儿
    const snap = item ? takeQueuedAttachments(item.id) : undefined;
    if (snap) disposeAttachments(snap);
  }

  /** 插队：移动到队首；会话空闲则立即下发 */
  function onQueueSendNow(index: number) {
    const [item] = messageQueue.value.splice(index, 1);
    if (!item) return;
    if (!isRunning.value) {
      void onSend(item.text, item.id);
      return;
    }
    messageQueue.value.unshift(item);
  }

  /**
   * 立即发送：中止当前运行并立即下发该条（空闲时等同直发）。
   * 编排：目标项插回队首 → stopExecution → 结束沿 watch 自动下发队首（=目标项）。
   * 下发完全复用既有结束沿机制，不手动补发——避免与 watch 双发的微任务竞态；
   * 中止失败（服务端未受理）时降级为插队语义，由当前 run 自然结束沿下发队首。
   */
  async function onQueueSendImmediately(index: number) {
    const [item] = messageQueue.value.splice(index, 1);
    if (!item) return;
    if (!isRunning.value) {
      void onSend(item.text, item.id);
      return;
    }
    messageQueue.value.unshift(item);
    try {
      await onStop();
    } catch {
      vaToaster.add({
        title: t("console.messageQueue.stopFailedTitle"),
        description: t("console.messageQueue.stopFailedDesc"),
        kind: "warning",
      });
      return;
    }
    vaToaster.add({
      title: t("console.messageQueue.stoppedTitle"),
      description: t("console.messageQueue.stoppedDesc"),
      kind: "info",
    });
  }

  function onQueueEdit(index: number, text: string) {
    if (messageQueue.value[index]) messageQueue.value[index].text = text;
  }

  /** 运行结束沿：按队列顺序自动下发（每轮 onSend 内部仍受 isRunning 保护） */
  watch(isRunning, (running, prev) => {
    if (prev === true && running === false && messageQueue.value.length > 0 && !isNewChat.value) {
      const next = messageQueue.value.shift();
      if (next) setTimeout(() => void onSend(next.text, next.id), 400);
    }
  });

  return {
    messageQueue,
    enqueueMessage,
    onQueueRemove,
    onQueueSendNow,
    onQueueSendImmediately,
    onQueueEdit,
  };
}
