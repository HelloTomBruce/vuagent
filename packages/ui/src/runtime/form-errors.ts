/**
 * @vuagent/ui - 表单 fieldErrors 通道（TASK-092，设计文档 §4.2）
 *
 * 校验失败不是终态而是新的输入：本地预校验失败与 server 422（ENVELOPE_VALUES_INVALID
 * 携带 fieldErrors）都不唤醒 agent——错误就地回显在表单卡片上，用户修正后重提。
 *
 * 为什么用模块级 reactive Map 而不是挂到 MessageBlock：MessageBlock 是同步卡口
 * （check-protocol-sync）语料内的契约类型，交互期错误是纯前端瞬时状态，不应进
 * 契约面。propAdapter 在 VaAgentRenderer 的 activeProps computed 内执行，读取本
 * Map 即注册响应依赖——set/clear 自动驱动表单错误回显重渲染。
 *
 * 生命周期：提交前 clear（清上次错误）→ 校验失败 set → 提交成功/取消 clear；
 * clearMessages 整体清空防泄漏。
 */

import { reactive } from "vue";

export interface EnvelopeFieldErrorItem {
  path: string;
  message: string;
}

const UNSAFE_KEYS = /^(?:__proto__|constructor|prototype)$/;

/**
 * 将服务端 422 返回的 fieldErrors（Array<{path,message}> 或 Record<string,string>）
 * 统一归一为表单组件所需的字段键值映射 Record<string, string>（根路径 / 映射为 _root）。
 */
export function toFieldErrorRecord(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const rec = item as { path?: unknown; message?: unknown };
      if (typeof rec.message !== "string" || !rec.message) continue;
      const rawPath = typeof rec.path === "string" ? rec.path.trim() : "";
      const key = rawPath.replace(/^\/+/, "") || "_root";
      if (UNSAFE_KEYS.test(key)) continue;
      out[key] = out[key] ? `${out[key]}；${rec.message}` : rec.message;
    }
    return out;
  }
  if (raw && typeof raw === "object") {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (UNSAFE_KEYS.test(key)) continue;
      if (typeof value === "string" && value) out[key] = value;
    }
  }
  return out;
}

/**
 * 将 fieldErrors 归一为 EnvelopeFieldErrorItem[]（供 VaOptionPicker / VaDataTable 等数组口径组件消费）。
 */
export function toFieldErrorArray(raw: unknown): EnvelopeFieldErrorItem[] {
  if (Array.isArray(raw)) {
    return raw
      .filter(
        (item): item is EnvelopeFieldErrorItem =>
          Boolean(item) &&
          typeof item === "object" &&
          typeof (item as EnvelopeFieldErrorItem).path === "string" &&
          typeof (item as EnvelopeFieldErrorItem).message === "string"
      )
      .map((item) => ({ path: item.path || "/", message: item.message }));
  }
  if (raw && typeof raw === "object") {
    return Object.entries(raw as Record<string, unknown>)
      .filter(([key, value]) => !UNSAFE_KEYS.test(key) && typeof value === "string" && Boolean(value))
      .map(([key, value]) => ({
        path: key === "_root" ? "/" : key.startsWith("/") ? key : `/${key}`,
        message: value as string,
      }));
  }
  return [];
}

export const formFieldErrors = reactive(new Map<string, Record<string, string>>());

export function setFormFieldErrors(toolCallId: string, fieldErrors: Record<string, string>): void {
  formFieldErrors.set(toolCallId, { ...fieldErrors });
}

export function clearFormFieldErrors(toolCallId: string): void {
  formFieldErrors.delete(toolCallId);
}

export function clearAllFormFieldErrors(): void {
  formFieldErrors.clear();
}
