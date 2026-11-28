/** 让出事件循环，等待中的界面更新才有机会绘制。 */
export function nextTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
