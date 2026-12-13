import { and, eq, sql } from "drizzle-orm"
import { scheduledPushes } from "@/lib/db/schema/schedules"
import { pushToTarget, type PushDb, type PushResult } from "@/lib/push"
import { addLocalDaysUtc, getTimezone } from "@/lib/timezone"

export const MAX_SCHEDULE_ATTEMPTS = 3
const CLAIM_LEASE_MS = 10 * 60_000
const MAX_CLAIM_PER_RUN = 50
const RETRY_BASE_MS = 5 * 60_000
const RETRY_MAX_MS = 60 * 60_000
const RETRY_JITTER_MS = 30_000

function iso(date: Date) {
  return date.toISOString()
}

function backoffDelayMs(attempts: number): number {
  const base = Math.min(RETRY_BASE_MS * 2 ** Math.max(0, attempts - 1), RETRY_MAX_MS)
  return base + Math.floor(Math.random() * RETRY_JITTER_MS)
}

export type ScheduledJob = typeof scheduledPushes.$inferSelect

/** 单条 UPDATE 原子认领：按到期时间与 id 排序、限量一批，租约以认领时的 updated_at 为令牌 */
export async function claimDueScheduledPushes(db: PushDb, now = new Date()): Promise<ScheduledJob[]> {
  return db.all<ScheduledJob>(sql`
    UPDATE scheduled_pushes
    SET status = 'sending',
        attempts = attempts + 1,
        updated_at = ${iso(now)}
    WHERE id IN (
      SELECT id FROM scheduled_pushes
      WHERE fire_at <= ${iso(now)}
        AND (
          status = 'pending'
          OR (status = 'sending' AND updated_at <= ${iso(new Date(now.getTime() - CLAIM_LEASE_MS))})
        )
      ORDER BY fire_at ASC, id ASC
      LIMIT ${MAX_CLAIM_PER_RUN}
    )
    RETURNING
      id,
      user_id AS "userId",
      target_type AS "targetType",
      target_id AS "targetId",
      title,
      content,
      fire_at AS "fireAt",
      repeat,
      status,
      sent_at AS "sentAt",
      attempts,
      created_at AS "createdAt",
      updated_at AS "updatedAt"
  `)
}

/** 回写带认领令牌：租约被他人重新认领后，旧执行者的回写不再生效 */
function ownedJob(db: PushDb, job: ScheduledJob) {
  return and(
    eq(scheduledPushes.id, job.id),
    eq(scheduledPushes.status, "sending"),
    eq(scheduledPushes.updatedAt, job.updatedAt ?? ""),
  )
}

export async function processClaimedJob(
  db: PushDb,
  job: ScheduledJob,
  timezone: string,
  now: Date,
) {
  if (job.attempts > MAX_SCHEDULE_ATTEMPTS) {
    await db
      .update(scheduledPushes)
      .set({ status: "failed", updatedAt: iso(now) })
      .where(ownedJob(db, job))
    return
  }

  let result: PushResult
  try {
    result = await pushToTarget(
      db,
      job.targetType,
      job.targetId,
      {
        event: "scheduled",
        scheduleId: job.id,
        title: job.title,
        body: job.content,
        time: iso(now),
      },
      null,
      {
        type: "schedule",
        label: job.title || job.id,
        userId: job.userId,
      },
      job.userId,
    )
  } catch (error) {
    console.warn(`[schedules] push failed for ${job.id}`, error)
    result = { ok: false, status: 500, message: "推送失败" }
  }

  if (result.ok) {
    if (job.repeat === "daily") {
      const nextFire = addLocalDaysUtc(timezone, new Date(job.fireAt), 1) ?? new Date(new Date(job.fireAt).getTime() + 24 * 60 * 60_000)
      await db
        .update(scheduledPushes)
        .set({
          status: "pending",
          fireAt: iso(nextFire),
          sentAt: iso(now),
          attempts: 0,
          updatedAt: iso(now),
        })
        .where(ownedJob(db, job))
    } else {
      await db
        .update(scheduledPushes)
        .set({ status: "sent", sentAt: iso(now), updatedAt: iso(now) })
        .where(ownedJob(db, job))
    }
    return
  }

  if (job.attempts >= MAX_SCHEDULE_ATTEMPTS) {
    console.warn(`[schedules] give up after ${job.attempts} attempts for ${job.id}`)
    await db
      .update(scheduledPushes)
      .set({ status: "failed", updatedAt: iso(now) })
      .where(ownedJob(db, job))
    return
  }

  await db
    .update(scheduledPushes)
    .set({
      status: "pending",
      fireAt: iso(new Date(now.getTime() + backoffDelayMs(job.attempts))),
      updatedAt: iso(now),
    })
    .where(ownedJob(db, job))
}

/** 每分钟一轮：认领语句内排序限量后发送，失败按尝试上限退避，超限标失败 */
export async function runScheduledPushes(db: PushDb, now = new Date()) {
  const timezone = await getTimezone(db)
  const claimed = await claimDueScheduledPushes(db, now)
  for (const job of claimed) {
    try {
      await processClaimedJob(db, job, timezone, now)
    } catch (error) {
      console.warn(`[schedules] process failed for ${job.id}`, error)
    }
  }
}
