import {
  FOLLOWING_DEFAULT_CHECK_INTERVAL_MINUTES,
  FOLLOWING_MAX_CHECK_INTERVAL_MINUTES,
  FOLLOWING_MIN_CHECK_INTERVAL_MINUTES,
  type Following,
} from "@/lib/db/schema/followings"

export const FOLLOWING_INTERVAL_PRESET_MINUTES = [
  5,
  15,
  30,
  60,
  6 * 60,
  12 * 60,
  24 * 60,
  7 * 24 * 60,
] as const

export function checkIntervalError(value: number): string | null {
  if (!Number.isInteger(value)) return "刷新频率需为整数分钟"
  if (value < FOLLOWING_MIN_CHECK_INTERVAL_MINUTES) {
    return `刷新频率不能低于 ${FOLLOWING_MIN_CHECK_INTERVAL_MINUTES} 分钟`
  }
  if (value > FOLLOWING_MAX_CHECK_INTERVAL_MINUTES) {
    return "刷新频率不能超过 7 天"
  }
  return null
}

export function resolveCheckIntervalMinutes(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return FOLLOWING_DEFAULT_CHECK_INTERVAL_MINUTES
  if (checkIntervalError(value) !== null) return FOLLOWING_DEFAULT_CHECK_INTERVAL_MINUTES
  return value
}

export function followingCheckIntervalMs(
  following: Pick<Following, "checkIntervalMinutes">,
): number {
  return resolveCheckIntervalMinutes(following.checkIntervalMinutes) * 60_000
}

export function isFollowingDue(
  following: Pick<Following, "lastCheckedAt" | "checkIntervalMinutes">,
  now: Date,
): boolean {
  if (!following.lastCheckedAt) return true
  const last = new Date(following.lastCheckedAt).getTime()
  if (!Number.isFinite(last)) return true
  return now.getTime() - last >= followingCheckIntervalMs(following)
}

export function formatCheckInterval(minutes: number): string {
  const m = resolveCheckIntervalMinutes(minutes)
  if (m % (24 * 60) === 0) return `${m / (24 * 60)} 天`
  if (m % 60 === 0) return `${m / 60} 小时`
  return `${m} 分钟`
}
