/** 列表行三点菜单里启停切换项的文案：暂停态显示「恢复」，运行态显示「暂停」 */
export function pauseToggleLabel(paused: boolean): string {
  return paused ? "恢复" : "暂停"
}
