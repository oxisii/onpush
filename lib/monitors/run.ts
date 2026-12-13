import { and, desc, eq, isNotNull, lte } from "drizzle-orm"
import { monitors, monitorChecks, incidents, type Monitor } from "@/lib/db/schema/monitors"
import { runCheck } from "./checks"
import { checkMonitorExpiry } from "./expiry"
import { runHeartbeatSweep } from "./heartbeats"
import { iso, notify } from "./notify"
import { runScheduledPushes } from "@/lib/schedules/run"
import type { PushDb } from "@/lib/push"
import { generateId } from "@/lib/utils"

const RECHECK_DELAY_MS = 60_000
const MAX_SWEEP_PER_RUN = 50

function formatDuration(seconds: number) {
  if (seconds < 60) return `${seconds} 秒`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时 ${Math.floor((seconds % 3600) / 60)} 分钟`
  return `${Math.floor(seconds / 86400)} 天 ${Math.floor((seconds % 86400) / 3600)} 小时`
}

type MonitorTransition = {
  from: Monitor["status"]
  result: "ok" | "fail"
  to: Monitor["status"]
  clearPendingRecheck?: boolean
  delayRecheck?: boolean
  openIncident?: boolean
  resolveIncident?: boolean
  notify?: "up" | "down"
}

const MONITOR_TRANSITIONS: readonly MonitorTransition[] = [
  { from: "pending", result: "ok", to: "up", clearPendingRecheck: true },
  { from: "down", result: "ok", to: "up", clearPendingRecheck: true, resolveIncident: true, notify: "up" },
  { from: "up", result: "ok", to: "up" },
  { from: "unknown", result: "ok", to: "up" },
  { from: "pending", result: "fail", to: "down", clearPendingRecheck: true, openIncident: true, notify: "down" },
  { from: "down", result: "fail", to: "down" },
  { from: "up", result: "fail", to: "pending", delayRecheck: true },
  { from: "unknown", result: "fail", to: "pending", delayRecheck: true },
]

function lookupMonitorTransition(status: Monitor["status"], result: "ok" | "fail") {
  const transition = MONITOR_TRANSITIONS.find(
    (t) => t.from === status && t.result === result,
  )
  if (!transition) {
    throw new Error(`[monitors] no transition from ${status} on ${result}`)
  }
  return transition
}

export async function recordCheck(
  db: PushDb,
  monitor: Monitor,
  result: { ok: boolean; latencyMs: number | null; statusCode: number | null; detail: string | null },
  kind: "check" | "recheck",
  now: Date,
) {
  await db.insert(monitorChecks).values({
    id: generateId(),
    monitorId: monitor.id,
    checkedAt: iso(now),
    kind,
    ok: result.ok,
    latencyMs: result.latencyMs,
    statusCode: result.statusCode,
    detail: result.detail,
  })

  const transition = lookupMonitorTransition(monitor.status, result.ok ? "ok" : "fail")
  const updates: Partial<typeof monitors.$inferInsert> = {
    lastCheckAt: iso(now),
    updatedAt: iso(now),
    status: transition.to,
  }
  if (transition.from !== transition.to) updates.lastStatusChangeAt = iso(now)
  if (transition.clearPendingRecheck) updates.pendingRecheckAt = null
  if (transition.delayRecheck) {
    updates.pendingRecheckAt = iso(new Date(now.getTime() + RECHECK_DELAY_MS))
  }

  let durationSeconds: number | null = null
  if (transition.resolveIncident) {
    const incident = await db.query.incidents.findFirst({
      where: and(eq(incidents.monitorId, monitor.id), eq(incidents.status, "open")),
      orderBy: [desc(incidents.startedAt)],
    })
    durationSeconds = incident
      ? Math.max(0, Math.floor((now.getTime() - new Date(incident.startedAt).getTime()) / 1000))
      : null
    if (incident) {
      await db
        .update(incidents)
        .set({
          status: "resolved",
          endedAt: iso(now),
          upNotifiedAt: iso(now),
          durationSeconds,
        })
        .where(eq(incidents.id, incident.id))
    }
  }

  if (transition.openIncident) {
    await db.insert(incidents).values({
      id: generateId(),
      monitorId: monitor.id,
      startedAt: iso(now),
      status: "open",
      summary: result.detail || "检查失败",
      downNotifiedAt: iso(now),
    })
  }

  if (transition.notify === "up") {
    await notify(db, monitor, {
      event: "monitor.up",
      status: "up",
      monitorId: monitor.id,
      monitorName: monitor.name,
      title: `【恢复】${monitor.name}`,
      body: `${monitor.name} 已恢复正常${durationSeconds !== null ? `，故障持续 ${formatDuration(durationSeconds)}` : ""}。\n时间：${iso(now)}`,
      durationSeconds,
      time: iso(now),
    })
  } else if (transition.notify === "down") {
    await notify(db, monitor, {
      event: "monitor.down",
      status: "down",
      monitorId: monitor.id,
      monitorName: monitor.name,
      title: `【故障】${monitor.name}`,
      body: `${monitor.name} 检查失败（已复查确认）。\n原因：${result.detail || "未知"}\n时间：${iso(now)}`,
      detail: result.detail,
      time: iso(now),
    })
  }

  await db.update(monitors).set(updates).where(eq(monitors.id, monitor.id))
}

/** 每 5 分钟一轮：跑到期的监控检查 + 证书/域名到期检查，单轮限量 */
export async function runMonitorSweep(db: PushDb, now = new Date()) {
  const active = (await db.query.monitors.findMany({
    where: eq(monitors.isActive, true),
  })).slice(0, MAX_SWEEP_PER_RUN)
  for (const monitor of active) {
    try {
      const due =
        !monitor.lastCheckAt ||
        now.getTime() - new Date(monitor.lastCheckAt).getTime() >=
          monitor.intervalMinutes * 60_000
      if (!due || (monitor.status === "pending" && monitor.pendingRecheckAt)) continue
      const result = await runCheck(monitor)
      await recordCheck(db, monitor, result, "check", now)
    } catch (error) {
      console.warn(`[monitors] check failed for ${monitor.id}`, error)
    }

    try {
      await checkMonitorExpiry(db, monitor, now)
    } catch (error) {
      console.warn(`[monitors] expiry check failed for ${monitor.id}`, error)
    }
  }
}

/** 每分钟一轮：复查 pending 监控，单轮限量 */
export async function runPendingRechecks(db: PushDb, now = new Date()) {
  const pending = (await db.query.monitors.findMany({
    where: and(
      eq(monitors.isActive, true),
      eq(monitors.status, "pending"),
      isNotNull(monitors.pendingRecheckAt),
      lte(monitors.pendingRecheckAt, iso(now)),
    ),
  })).slice(0, MAX_SWEEP_PER_RUN)
  for (const monitor of pending) {
    try {
      const result = await runCheck(monitor)
      await recordCheck(db, monitor, result, "recheck", now)
    } catch (error) {
      console.warn(`[monitors] recheck failed for ${monitor.id}`, error)
    }
  }
}

/** 每分钟 cron 总入口 */
export async function runMinuteSweep(db: PushDb, now = new Date()) {
  await runPendingRechecks(db, now)
  await runHeartbeatSweep(db, now)
  await runScheduledPushes(db, now)
}
