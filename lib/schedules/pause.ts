import type { ScheduledPush } from "@/lib/db/schema/schedules"

export type ScheduleToggleAction = "pause" | "resume"

const TOGGLE_MAP: Record<string, Partial<Record<ScheduleToggleAction, ScheduledPush["status"]>>> = {
  pending: { pause: "paused" },
  paused: { resume: "pending" },
}

/** 暂停/恢复的合法目标状态，非法组合返回 null 由调用方忽略 */
export function scheduleToggleStatus(
  status: ScheduledPush["status"],
  action: ScheduleToggleAction,
): ScheduledPush["status"] | null {
  return TOGGLE_MAP[status]?.[action] ?? null
}
