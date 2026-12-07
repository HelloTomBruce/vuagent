/**
 * 可见 composer 元素定位（hero/chat 两场景同一时刻仅一个可见；@与/浮层共用锚点）。
 * 独立模块：useMentions / useSlashSkills 共用的 DOM 工具。
 */
export function findVisibleComposerEl(): HTMLElement | null {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(".va-console__main .va-cmp"))) {
    if (el.offsetParent !== null) return el;
  }
  return null;
}
