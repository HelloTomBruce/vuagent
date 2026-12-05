import { computed, ref, type Ref } from "vue";
import { formFieldErrors, useAgentChat as useRuntimeChat } from "@vuagent/ui";
import type { AgentSuspension, ChatMessage } from "@vuagent/ui";

/**
 * 场景画廊聊天引擎（v0.14 起为官方 runtime 薄封装）：
 * 此前本文件手写了 292 行 SSE 消费/挂起处理/表单回填——与 @vuagent/ui 的
 * useAgentChat 流式状态机构成双实现，接入方看着画廊学到的是「你得自己写一套」。
 * 迁移后：事件消费 / 卡片生命周期 / HITL 信封回传 / 422 fieldErrors 回显
 * 全部由官方 runtime 承担，本文件只剩场景语义（多场景会话隔离 + 演练编排）。
 * ——这正是画廊作为「接入证明书」的验收口径：接入方照抄本文件即可获得
 * 官方 runtime 的全部能力（渐进卡片 / 思考链 / 信封预校验 / 在途去重）。
 */

/** 组件块落定的卡片（componentName 来自 tool_call_result 的 render 结果） */
export interface GalleryCard {
  id: string;
  component: string;
  props: Record<string, any>;
}

export interface GalleryTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  thought: string;
  cards: GalleryCard[];
}

export interface GalleryChatOptions {
  /** 切换场景后的初始欢迎语 */
  greeting?: string;
}

type MessageBlockOf = NonNullable<ChatMessage["blocks"]>[number];

export function useGalleryChat(options: GalleryChatOptions = {}) {
  const sceneId = ref<string>("cloudops");
  const sessionId = ref(`gallery-${sceneId.value}-${Date.now()}`);
  const composerText = ref("");

  // 官方 runtime：流式状态机 / 卡片四态 / 挂起面 / 信封回传全部内建
  const chat = useRuntimeChat();

  function seedGreeting(text?: string) {
    if (!text) return;
    chat.setMessages([
      {
        id: "asst-greeting",
        role: "assistant",
        blocks: [{ id: "blk-greeting", kind: "text", content: text }],
        createdAt: Date.now(),
      },
    ]);
  }
  seedGreeting(options.greeting);

  /** 视图模型：官方 blocks → 画廊 turn（文本/思考链拼接 + 落定卡片） */
  const turns = computed<GalleryTurn[]>(() =>
    chat.messages.value.map((m) => {
      const blocks = m.blocks ?? [];
      return {
        id: m.id,
        role: m.role === "user" ? "user" : "assistant",
        // 用户消息：runtime 在 content 上携带原文（无 blocks）；
        // 助手消息：正文以 text 块承载——两条路径都要取，缺一即气泡空白
        text:
          m.role === "user"
            ? (m.content ?? "")
            : blocks
                .filter((b): b is Extract<MessageBlockOf, { kind: "text" }> => b.kind === "text")
                .map((b) => b.content)
                .join(""),
        thought: blocks
          .filter((b): b is Extract<MessageBlockOf, { kind: "thought" }> => b.kind === "thought")
          .map((b) => b.content)
          .join(""),
        cards: blocks
          .filter(
            (b): b is Extract<MessageBlockOf, { kind: "component" }> =>
              b.kind === "component" && b.status === "done"
          )
          .map((b) => ({
            id: b.toolCallId,
            component: b.componentName,
            props: (b.result ?? {}) as Record<string, any>,
          })),
      };
    })
  );

  /** 发送：permission "review" 开启高危操作阻断审批（HITL 演示的前置） */
  async function send(customPrompt?: string) {
    const prompt = (customPrompt || composerText.value).trim();
    if (!prompt || chat.isStreaming.value) return;
    composerText.value = "";
    try {
      await chat.sendMessage(prompt, { sessionId: sessionId.value, permission: "review" });
    } catch (err) {
      pushAssistant(`⚠️ 执行异常: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** 切换场景：会话与消息流整体重置（sessionId 按场景前缀隔离，避免上下文串味） */
  function switchScene(nextId: string, greeting?: string) {
    if (sceneId.value === nextId) return;
    sceneId.value = nextId;
    sessionId.value = `gallery-${nextId}-${Date.now()}`;
    chat.clearMessages();
    seedGreeting(greeting);
  }

  /** 追加一条助手提示（错误兜底 / 提交回执等纯文本面） */
  function pushAssistant(text: string) {
    chat.messages.value.push({
      id: `asst-note-${Date.now()}`,
      role: "assistant",
      blocks: [{ id: `blk-${Date.now()}`, kind: "text", content: text }],
      createdAt: Date.now(),
    });
  }

  /** 表单提交（L2 submit 信封）：422 fieldErrors 由 runtime 落 store，模板直读 formFieldErrors */
  async function submitForm(actionId: string, values: Record<string, unknown>, editedFields: string[]) {
    try {
      await chat.submitAction(actionId, {
        kind: "submit",
        values,
        meta: { editedFields },
      });
    } catch (err) {
      if ((err as { name?: string })?.name !== "UIActionLocalValidationError") {
        pushAssistant(`⚠️ 表单提交失败，请重试。`);
      }
    }
  }

  /** 放弃表单：cancel 信封（放弃 ≠ 失败，模型按用户意图继续） */
  async function cancelForm(actionId: string) {
    try {
      await chat.submitAction(actionId, { kind: "cancel", reason: "用户放弃填写" });
    } catch {
      pushAssistant(`⚠️ 放弃操作提交失败，请重试。`);
    }
  }

  /** 审批决策：approve/deny → submit 信封（server 将 values.approved 归一为审批语义） */
  async function decide(actionId: string, approved: boolean, reason?: string) {
    try {
      await chat.submitAction(actionId, {
        kind: "submit",
        values: {
          approved,
          reason: reason || (approved ? "人工审批确认放行" : "高危操作已驳回"),
        },
      });
      if (approved) {
        pushAssistant("✅ 已批准，agent 正在继续执行，结果会以卡片形式挂到本轮消息下方。");
      }
    } catch {
      pushAssistant(`⚠️ 审批决策提交失败，请重试。`);
    }
  }

  return {
    sceneId,
    sessionId,
    composerText,
    /** 官方 runtime 的挂起面（suspended/resumed；审批/表单卡渲染数据源） */
    suspensions: chat.suspensions as Ref<AgentSuspension[]>,
    isStreaming: chat.isStreaming,
    turns,
    /** runtime form-errors store（422 就地回显；按 actionId 读取） */
    formFieldErrors,
    send,
    switchScene,
    submitForm,
    cancelForm,
    decide,
  };
}
