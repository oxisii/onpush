/**
 * 已下线的 RSSHub 来源：只用于识别存量追踪（可查看、可删除，不再拉取），
 * 不参与新建，表单、枚举、MCP 与指令里都没有这些选项。
 */
export const RETIRED_RSSHUB_TARGETS = [
  "apkpure",
  "ipsw",
  "miui",
  "typhoon121",
  "outagereport",
] as const

const RETIRED = new Set<string>(RETIRED_RSSHUB_TARGETS)

export function isRetiredRsshubTarget(target: string | null | undefined): boolean {
  return !!target && RETIRED.has(target)
}
