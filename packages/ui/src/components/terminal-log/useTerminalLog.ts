import { computed } from "vue";
import { parseAnsiLine } from "../../utils/ansi";
import type { AnsiSpan } from "../../utils/ansi";
import type { TerminalLine, TerminalLogProps } from "./types";

/**
 * VaTerminalLog 的行模型（渲染行 / ANSI 分段 / 复制文本）。
 *
 * 贴底滚动不在这里：由 `VaScrollFollow` 容器承担（阈值/平滑/上翻暂停/内容增长跟随
 * 与消息流共用同一状态机，避免第二套实现漂移）。
 */
export function useTerminalLog(props: TerminalLogProps) {
  /** 环形裁剪后的规范行（字符串行归一为对象） */
  const rows = computed<TerminalLine[]>(() => {
    const cap = props.maxLines ?? 1000;
    const norm = props.lines.map((l, i) =>
      typeof l === "string" ? { text: l, id: String(i) } : { id: String(i), ...l },
    );
    return norm.length > cap ? norm.slice(norm.length - cap) : norm;
  });

  /** 每行解析 ANSI（只有含 ESC 的行真正解析） */
  const spans = computed<AnsiSpan[][]>(() =>
    rows.value.map((r) => (r.text.includes("\u001b") ? parseAnsiLine(r.text) : [{ text: r.text }])),
  );

  /** 行纯文本（复制用） */
  const plainText = (i: number) => spans.value[i]!.map((s) => s.text).join("");

  return { rows, spans, plainText };
}
