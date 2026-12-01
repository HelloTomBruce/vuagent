/**
 * 工具结果剪枝（TASK-094）：head+tail 确定性剪枝纯函数。
 *
 * 与 ContextCompactor.compact 的"早期历史超长工具结果截断"互补：
 * - compact 在**压缩时**截断保留窗外的历史工具输出；
 * - 本函数在**工具结果即时喂回上下文**时剪枝（tool-step-executor 的
 *   finalizeAndEmit），超长结果不再全文进入下一轮模型请求。
 *
 * 二者都实现"保留头部结论 + 尾部关键行、中段替换为截断标记"的 head+tail
 * 语义（缓解 Lost-in-the-Middle）。本函数按「maxChars 扣除标记后对半」分配
 * head/tail（评审 N3：结果恒 ≤ maxChars）；compact 的历史截断沿用既有 800/400
 * 固定口径（逐字节不变，暂不统一以避免回归——见 context-compactor.ts 注释）。
 */

export interface ToolResultPrune {
  /** 剪枝后的文本 */
  content: string;
  /** 剪枝前字符数（UTF-16 code unit 口径，与 content.length 一致） */
  charsBefore: number;
  /** 剪枝后字符数 */
  charsAfter: number;
}

/**
 * 边界安全切片：head 不以孤立高代理（high surrogate）结尾——
 * 避免 UTF-16 code unit 切分把一个 surrogate pair 劈成两半（emoji/CJK 扩展）。
 * @param text 原文
 * @param end 期望的结束下标（code unit）
 */
function sliceHead(text: string, end: number): string {
  let s = text.slice(0, end);
  const last = s.charCodeAt(s.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) s = s.slice(0, -1); // 孤立高代理 → 回退一码元
  return s;
}

/**
 * 边界安全切片：tail 不以孤立低代理（low surrogate）开头。
 */
function sliceTail(text: string, start: number): string {
  let s = text.slice(start);
  const first = s.charCodeAt(0);
  if (first >= 0xdc00 && first <= 0xdfff) s = s.slice(1); // 孤立低代理 → 前跳一码元
  return s;
}

/**
 * 对超预算的工具结果做 head+tail 剪枝。
 *
 * - 预算内（content.length <= maxChars）返回 null：调用方原样使用，零开销；
 * - 超预算：head/tail 各占「maxChars 扣除标记后」的一半（评审 N3：剪枝结果
 *   恒 ≤ maxChars，不再有标记开销导致的越界），标记内注明原长度，
 *   供模型感知"结果不完整、可收窄后重取"；
 * - head/tail 边界做 surrogate pair 修复，不产生孤立代理字符；
 * - 非字符串输入（评审 R1）：工具 execute 返回 undefined 时调用方的
 *   JSON.stringify 兜底产出 undefined（非字符串）——保持既有 content:undefined
 *   行为不变，剪枝静默跳过，绝不抛异常。
 */
export function pruneToolResult(content: string, maxChars: number): ToolResultPrune | null {
  if (typeof content !== "string" || content.length <= maxChars) return null;
  const marker = `\n\n... [Harness 截断超长工具结果 (原长度 ${content.length} 字符)] ...\n\n`;
  const budget = maxChars - marker.length;
  if (budget < 2) {
    // 极小阈值防御（配置下限 200 远大于标记长度，此分支理论不可达）：保底纯截断
    const clipped = content.slice(0, maxChars);
    return { content: clipped, charsBefore: content.length, charsAfter: clipped.length };
  }
  const headLen = Math.floor(budget / 2);
  const tailLen = Math.floor(budget / 2);
  const head = sliceHead(content, headLen);
  const tail = sliceTail(content, content.length - tailLen);
  const pruned = `${head}${marker}${tail}`;
  return { content: pruned, charsBefore: content.length, charsAfter: pruned.length };
}
