/**
 * 回复聚合器（design §3 交互设计）：IM 不适合真流式——按阈值节流合并
 * agent 输出，段落/句边界优先断开，凑不出边界才硬切。
 *
 * 用法：add(chunk) 命中阈值时返回「本次应推送的文本」（调用方负责发 IM 消息
 * 或编辑既有消息），流结束后 flush() 取走余量。
 */

const CHAR_THRESHOLD = 200;

/** 找最后一个「安全断点」（段落 > 句号/问叹号 > 分号顿号），返回其后的下标 */
function lastBoundary(text: string, minPos: number): number {
  const para = Math.max(text.lastIndexOf("\n\n"), text.lastIndexOf("\n"));
  if (para >= minPos) return para + 1;
  const puncts = ["。", "！", "？", ".", "!", "?", "；", ";"];
  let best = -1;
  for (const p of puncts) {
    const i = text.lastIndexOf(p);
    if (i > best) best = i;
  }
  return best >= 0 ? best + 1 : -1;
}

export class ReplyDigester {
  private buf = "";

  constructor(private charThreshold = CHAR_THRESHOLD) {}

  /** 追加一段输出；凑满阈值则返回截至安全断点的文本，余量留待下次 */
  add(chunk: string): string | null {
    if (!chunk) return null;
    this.buf += chunk;
    if (this.buf.length < this.charThreshold) return null;
    const cut = lastBoundary(this.buf, Math.floor(this.charThreshold / 2));
    if (cut <= 0) {
      // 无任何断点且已明显超阈：硬切防无界增长
      if (this.buf.length >= this.charThreshold * 2) {
        const out = this.buf;
        this.buf = "";
        return out;
      }
      return null;
    }
    const out = this.buf.slice(0, cut).trimEnd();
    this.buf = this.buf.slice(cut);
    return out.length > 0 ? out : null;
  }

  /** 流结束：取走余量（可为空） */
  flush(): string | null {
    const out = this.buf.trim();
    this.buf = "";
    return out.length > 0 ? out : null;
  }

  get pending(): string {
    return this.buf;
  }
}
