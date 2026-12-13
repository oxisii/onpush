import { eq } from "drizzle-orm"
import { heartbeats } from "@/lib/db/schema/monitors"
import { pushToTarget, type PushDb } from "@/lib/push"
import { allowHeartbeatPing, allowUnknownHeartbeatPing } from "@/lib/rate-limit"
import { cronNextAfter } from "./cron"
import { iso } from "./notify"

/** 每分钟一轮：心跳到点未打卡则推送一次 */
export async function runHeartbeatSweep(db: PushDb, now = new Date()) {
  const active = await db.query.heartbeats.findMany({
    where: eq(heartbeats.isActive, true),
  })
  for (const hb of active) {
    try {
      const nextDue = new Date(hb.nextDueAt)
      // 打卡成功：重算下一次到期
      if (hb.lastPingAt && new Date(hb.lastPingAt) >= nextDue) {
        const next = cronNextAfter(hb.cron, new Date(hb.lastPingAt))
        if (next) {
          await db
            .update(heartbeats)
            .set({ nextDueAt: iso(next), missedNotifiedAt: null, updatedAt: iso(now) })
            .where(eq(heartbeats.id, hb.id))
          continue
        }
      }
      if (now >= nextDue && hb.missedNotifiedAt !== iso(nextDue)) {
        if (hb.targetType && hb.targetId) {
          await pushToTarget(db, hb.targetType, hb.targetId, {
            event: "heartbeat.missed",
            heartbeatId: hb.id,
            heartbeatName: hb.name,
            title: `【心跳超时】${hb.name}`,
            body: `${hb.name} 未按计划打卡（cron: ${hb.cron}），应于 ${iso(nextDue)} 前收到心跳。\n时间：${iso(now)}`,
            dueAt: iso(nextDue),
            time: iso(now),
          }, null, {
            type: "monitor",
            label: hb.name,
            userId: hb.userId,
          }, hb.userId)
        }
        // 下次到期推进到 now 之后，避免 next_due_at 远落后时逐分钟重复推送
        const next = cronNextAfter(hb.cron, nextDue > now ? nextDue : now)
        await db
          .update(heartbeats)
          .set({
            missedNotifiedAt: iso(nextDue),
            nextDueAt: iso(next ?? new Date(now.getTime() + 60_000)),
            updatedAt: iso(now),
          })
          .where(eq(heartbeats.id, hb.id))
      }
    } catch (error) {
      console.warn(`[heartbeats] sweep failed for ${hb.id}`, error)
    }
  }
}

/** 心跳打卡：GET /hb/:id 或 /api/heartbeat/:id */
export async function pingHeartbeat(db: PushDb, id: string, now = new Date()) {
  const hb = await db.query.heartbeats.findFirst({
    where: eq(heartbeats.id, id),
  })
  if (!hb) return false
  const next = cronNextAfter(hb.cron, now)
  await db
    .update(heartbeats)
    .set({
      lastPingAt: iso(now),
      missedNotifiedAt: null,
      nextDueAt: iso(next ?? new Date(now.getTime() + 60_000)),
      updatedAt: iso(now),
    })
    .where(eq(heartbeats.id, id))
  return true
}

export type HeartbeatPingOutcome = "ok" | "not_found" | "rate_limited"

/** 公开心跳入口：先确认心跳存在再计能力额度，未知 ID 走共享有界桶 */
export async function handleHeartbeatPing(
  db: PushDb,
  id: string,
  now = new Date(),
): Promise<HeartbeatPingOutcome> {
  const hb = await db.query.heartbeats.findFirst({
    where: eq(heartbeats.id, id),
  })
  if (!hb) {
    if (!(await allowUnknownHeartbeatPing(db, now.getTime()))) return "rate_limited"
    return "not_found"
  }
  if (!(await allowHeartbeatPing(db, id, now.getTime()))) return "rate_limited"
  const ok = await pingHeartbeat(db, id, now)
  return ok ? "ok" : "not_found"
}
