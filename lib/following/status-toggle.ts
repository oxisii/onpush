import type { FollowingStatus } from "@/lib/db/schema/followings"

export function followingToggleStatus(status: FollowingStatus): FollowingStatus {
  return status === "active" ? "paused" : "active"
}

export function followingPaused(status: FollowingStatus): boolean {
  return status !== "active"
}
