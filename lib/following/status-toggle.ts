import type { FollowingStatus } from "@/lib/db/schema/followings"

/** 菜单切换的下一个状态：运行中暂停，非运行中恢复为追踪中 */
export function followingToggleStatus(status: FollowingStatus): FollowingStatus {
  return status === "active" ? "paused" : "active"
}

export function followingPaused(status: FollowingStatus): boolean {
  return status !== "active"
}
