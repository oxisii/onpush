import { and, desc, eq, gte, sql } from "drizzle-orm"
import { channels, type Channel } from "@/lib/db/schema/channels"
import { followings } from "@/lib/db/schema/followings"
import {
  heartbeats,
  incidents,
  monitors,
  monitorChecks,
  type Heartbeat,
  type Monitor,
} from "@/lib/db/schema/monitors"
import { buildChannelStatus, type ChannelStatusChip } from "@/lib/channel-status"
import {
  getChannelMutes,
  getLastInboundMap,
  getMuteUntil,
  lastInboundAtOf,
} from "@/lib/commands/store"
import { getLastPushMap } from "@/lib/push-history"
import { getTimezone } from "@/lib/timezone"
import { APP_COMMIT, APP_VERSION, DEPLOYED_AT } from "@/lib/version"
import type { PushDb } from "@/lib/push"

export type MonitorDetailLevel = "minimal" | "readonly" | "full"

export type HeartbeatState = "ok" | "missed" | "pending" | "paused"

export interface HeartbeatStatusItem {
  id: string
  name: string
  cron: string
  isActive: boolean
  status: HeartbeatState
  overdue: boolean
  overdueSeconds: number | null
  lastPingAt: string | null
  nextDueAt: string
  missedNotifiedAt: string | null
  createdAt: string
  updatedAt: string
  targetType?: "endpoint" | null
  targetId?: string | null
}

export interface HeartbeatsSummary {
  total: number
  active: number
  paused: number
  ok: number
  missed: number
  pending: number
}

export interface MonitorStatusItem {
  id: string
  name: string
  type: Monitor["type"]
  status: Monitor["status"]
  isActive: boolean
  intervalMinutes: number
  lastCheckAt: string | null
  lastLatencyMs: number | null
  lastDetail: string | null
  uptime24h: number | null
  openIncident: {
    id: string
    startedAt: string
    summary: string | null
  } | null
  targetType?: Monitor["targetType"]
  targetId?: Monitor["targetId"]
}

export interface ChannelStatusItem {
  id: string
  name: string
  type: string
  status: string
  bidirectional: boolean
  silent: boolean
  connection: {
    label: string
    tone: ChannelStatusChip["tone"]
  } | null
  lastPushAt: string | null
  lastInboundAt: string | null
  chips: Array<{
    key: ChannelStatusChip["key"]
    label: string
    tone: ChannelStatusChip["tone"]
  }>
}

export interface StatusSummary {
  generatedAt: string
  overall: "operational" | "degraded" | "unknown"
  globalMuted: boolean
  service: {
    ok: true
    version: string
    commit: string
    deployedAt: string | null
  }
  monitors: {
    summary: {
      total: number
      active: number
      paused: number
      up: number
      down: number
      pending: number
      unknown: number
      openIncidents: number
    }
    items: MonitorStatusItem[]
  }
  channels: {
    summary: {
      total: number
      active: number
      inactive: number
      silent: number
    }
    items: ChannelStatusItem[]
  }
  heartbeats: {
    summary: HeartbeatsSummary
    items: HeartbeatStatusItem[]
  }
  followings: {
    total: number
    active: number
    paused: number
    invalid: number
    failing: number
  }
}

async function computeMonitorUptime(db: PushDb, monitorId: string, sinceIso: string) {
  const rows = await db
    .select({
      total: sql<number>`count(*)`,
      ok: sql<number>`sum(case when ${monitorChecks.ok} then 1 else 0 end)`,
    })
    .from(monitorChecks)
    .where(and(eq(monitorChecks.monitorId, monitorId), gte(monitorChecks.checkedAt, sinceIso)))
  const total = Number(rows[0]?.total ?? 0)
  const okCount = Number(rows[0]?.ok ?? 0)
  return {
    total,
    ok: okCount,
    percent: total === 0 ? null : Math.round((okCount / total) * 10000) / 100,
  }
}

function monitorMinimalSummary(m: Monitor) {
  return {
    id: m.id,
    name: m.name,
    type: m.type,
    status: m.status,
    isActive: m.isActive,
    intervalMinutes: m.intervalMinutes,
  }
}

async function buildMonitorSummary(
  db: PushDb,
  m: Monitor,
  includeTarget: boolean,
  now = new Date(),
): Promise<MonitorStatusItem> {
  const latest = await db.query.monitorChecks.findFirst({
    where: eq(monitorChecks.monitorId, m.id),
    orderBy: [desc(monitorChecks.checkedAt)],
  })
  const openIncident = await db.query.incidents.findFirst({
    where: and(eq(incidents.monitorId, m.id), eq(incidents.status, "open")),
  })
  const u24 = await computeMonitorUptime(
    db,
    m.id,
    new Date(now.getTime() - 24 * 3600_000).toISOString(),
  )
  const base: MonitorStatusItem = {
    id: m.id,
    name: m.name,
    type: m.type,
    status: m.status,
    isActive: m.isActive,
    intervalMinutes: m.intervalMinutes,
    lastCheckAt: m.lastCheckAt,
    lastLatencyMs: latest?.latencyMs ?? null,
    lastDetail: latest?.detail ?? null,
    uptime24h: u24.percent,
    openIncident: openIncident
      ? { id: openIncident.id, startedAt: openIncident.startedAt, summary: openIncident.summary }
      : null,
  }
  if (includeTarget) {
    base.targetType = m.targetType
    base.targetId = m.targetId
  }
  return base
}

export async function queryMonitorsStatus(
  db: PushDb,
  userId: string,
  options: { detailLevel?: MonitorDetailLevel; now?: Date } = {},
) {
  const level = options.detailLevel ?? "readonly"
  const now = options.now ?? new Date()
  const list = await db.query.monitors.findMany({
    where: eq(monitors.userId, userId),
    orderBy: [desc(monitors.createdAt)],
  })
  if (level === "minimal") {
    return list.map((m) => monitorMinimalSummary(m))
  }
  return Promise.all(list.map((m) => buildMonitorSummary(db, m, level === "full", now)))
}

export async function queryMonitorDetail(
  db: PushDb,
  userId: string,
  monitorId: string,
  options: { includeTarget?: boolean; now?: Date } = {},
) {
  const m = await db.query.monitors.findFirst({
    where: and(eq(monitors.id, monitorId), eq(monitors.userId, userId)),
  })
  if (!m) return null
  const now = options.now ?? new Date()
  const u30 = await computeMonitorUptime(
    db,
    m.id,
    new Date(now.getTime() - 30 * 24 * 3600_000).toISOString(),
  )
  const recentChecks = await db.query.monitorChecks.findMany({
    where: eq(monitorChecks.monitorId, m.id),
    orderBy: [desc(monitorChecks.checkedAt)],
    limit: 10,
  })
  return {
    ...(await buildMonitorSummary(db, m, Boolean(options.includeTarget), now)),
    uptime30d: u30.percent,
    recentChecks: recentChecks.map((c) => ({
      checkedAt: c.checkedAt,
      kind: c.kind,
      ok: c.ok,
      latencyMs: c.latencyMs,
      statusCode: c.statusCode,
      detail: c.detail,
    })),
  }
}

export function deriveHeartbeatStatus(
  hb: Pick<Heartbeat, "isActive" | "nextDueAt" | "lastPingAt" | "missedNotifiedAt">,
  now = new Date(),
): { status: HeartbeatState; overdue: boolean; overdueSeconds: number | null } {
  if (!hb.isActive) {
    return { status: "paused", overdue: false, overdueSeconds: null }
  }
  const dueMs = Date.parse(hb.nextDueAt)
  const pingMs = hb.lastPingAt ? Date.parse(hb.lastPingAt) : Number.NaN
  const nowMs = now.getTime()
  if (Number.isFinite(pingMs) && Number.isFinite(dueMs) && pingMs >= dueMs) {
    return { status: "ok", overdue: false, overdueSeconds: null }
  }
  const isOverdue = Number.isFinite(dueMs) && nowMs >= dueMs
  if (hb.missedNotifiedAt || isOverdue) {
    return {
      status: "missed",
      overdue: isOverdue,
      overdueSeconds: isOverdue ? Math.max(0, Math.floor((nowMs - dueMs) / 1000)) : null,
    }
  }
  if (hb.lastPingAt) {
    return { status: "ok", overdue: false, overdueSeconds: null }
  }
  return { status: "pending", overdue: false, overdueSeconds: null }
}

function formatHeartbeatStatus(
  hb: Heartbeat,
  includeTarget: boolean,
  now: Date,
): HeartbeatStatusItem {
  const derived = deriveHeartbeatStatus(hb, now)
  const base: HeartbeatStatusItem = {
    id: hb.id,
    name: hb.name,
    cron: hb.cron,
    isActive: hb.isActive,
    status: derived.status,
    overdue: derived.overdue,
    overdueSeconds: derived.overdueSeconds,
    lastPingAt: hb.lastPingAt,
    nextDueAt: hb.nextDueAt,
    missedNotifiedAt: hb.missedNotifiedAt,
    createdAt: hb.createdAt,
    updatedAt: hb.updatedAt,
  }
  if (includeTarget) {
    base.targetType = hb.targetType
    base.targetId = hb.targetId
  }
  return base
}

export function summarizeHeartbeats(items: HeartbeatStatusItem[]): HeartbeatsSummary {
  return {
    total: items.length,
    active: items.filter((h) => h.isActive).length,
    paused: items.filter((h) => !h.isActive).length,
    ok: items.filter((h) => h.status === "ok").length,
    missed: items.filter((h) => h.status === "missed").length,
    pending: items.filter((h) => h.status === "pending").length,
  }
}

export async function queryHeartbeatsStatus(
  db: PushDb,
  userId: string,
  options: { includeTarget?: boolean; now?: Date } = {},
): Promise<HeartbeatStatusItem[]> {
  const now = options.now ?? new Date()
  const list = await db.query.heartbeats.findMany({
    where: eq(heartbeats.userId, userId),
    orderBy: [desc(heartbeats.createdAt)],
  })
  return list.map((hb) => formatHeartbeatStatus(hb, Boolean(options.includeTarget), now))
}

export async function queryHeartbeatStatus(
  db: PushDb,
  userId: string,
  heartbeatId: string,
  options: { includeTarget?: boolean; now?: Date } = {},
): Promise<HeartbeatStatusItem | null> {
  const now = options.now ?? new Date()
  const hb = await db.query.heartbeats.findFirst({
    where: and(eq(heartbeats.id, heartbeatId), eq(heartbeats.userId, userId)),
  })
  if (!hb) return null
  return formatHeartbeatStatus(hb, Boolean(options.includeTarget), now)
}

export async function queryChannelsStatus(
  db: PushDb,
  userId: string,
  options: { now?: Date } = {},
): Promise<ChannelStatusItem[]> {
  const now = options.now ?? new Date()
  const [channelList, timezone, channelMutes, globalMuteUntil, lastPushMap, lastInboundMap] =
    await Promise.all([
      db.query.channels.findMany({
        where: eq(channels.userId, userId),
        orderBy: [desc(channels.createdAt)],
      }),
      getTimezone(db),
      getChannelMutes(db),
      getMuteUntil(db),
      getLastPushMap(db, userId),
      getLastInboundMap(db),
    ])

  return channelList.map((ch: Channel) => {
    const channelMuteIso = channelMutes[ch.id]
    const channelMuteMs = channelMuteIso ? Date.parse(channelMuteIso) : Number.NaN
    const effectiveMutedUntil = Math.max(
      Number.isFinite(channelMuteMs) ? channelMuteMs : 0,
      globalMuteUntil ?? 0,
    )
    const lastInboundAt = lastInboundAtOf(lastInboundMap, ch.id)
    const computed = buildChannelStatus(
      {
        ...ch,
        commandMutedUntil: effectiveMutedUntil > 0 ? effectiveMutedUntil : null,
      },
      { timezone, now, lastInboundAt },
    )
    const connectionChip = computed.chips.find((c) => c.key === "connection")
    const silent = computed.chips.some((c) => c.key === "silent")
    return {
      id: ch.id,
      name: ch.name,
      type: ch.type,
      status: ch.status,
      bidirectional: computed.bidirectional,
      silent,
      connection: connectionChip
        ? { label: connectionChip.label, tone: connectionChip.tone }
        : null,
      lastPushAt: lastPushMap[ch.id] ?? null,
      lastInboundAt,
      chips: computed.chips.map(({ key, label, tone }) => ({ key, label, tone })),
    }
  })
}

export async function queryStatusSummary(
  db: PushDb,
  userId: string,
  options: { includeTarget?: boolean; now?: Date } = {},
): Promise<StatusSummary> {
  const now = options.now ?? new Date()
  const includeTarget = Boolean(options.includeTarget)
  const [monitorItems, channelItems, heartbeatItems, followingRows, globalMuteUntil] =
    await Promise.all([
      queryMonitorsStatus(db, userId, {
        detailLevel: includeTarget ? "full" : "readonly",
        now,
      }) as Promise<MonitorStatusItem[]>,
      queryChannelsStatus(db, userId, { now }),
      queryHeartbeatsStatus(db, userId, { includeTarget, now }),
      db.query.followings.findMany({ where: eq(followings.userId, userId) }),
      getMuteUntil(db),
    ])

  const activeMonitors = monitorItems.filter((m) => m.isActive)
  const heartbeatSummary = summarizeHeartbeats(heartbeatItems)
  const anyDegraded =
    activeMonitors.some((m) => m.status === "down" || m.status === "pending") ||
    heartbeatSummary.missed > 0
  const hasOperationalSignal =
    (activeMonitors.length > 0 && activeMonitors.every((m) => m.status === "up")) ||
    (heartbeatSummary.active > 0 && heartbeatSummary.ok > 0) ||
    (activeMonitors.length === 0 &&
      heartbeatSummary.active === 0 &&
      channelItems.some((c) => c.status === "active"))

  const overall: StatusSummary["overall"] = anyDegraded
    ? "degraded"
    : hasOperationalSignal
      ? "operational"
      : "unknown"

  return {
    generatedAt: now.toISOString(),
    overall,
    globalMuted: globalMuteUntil !== null && globalMuteUntil > now.getTime(),
    service: {
      ok: true,
      version: APP_VERSION,
      commit: APP_COMMIT,
      deployedAt: DEPLOYED_AT,
    },
    monitors: {
      summary: {
        total: monitorItems.length,
        active: activeMonitors.length,
        paused: monitorItems.length - activeMonitors.length,
        up: activeMonitors.filter((m) => m.status === "up").length,
        down: activeMonitors.filter((m) => m.status === "down").length,
        pending: activeMonitors.filter((m) => m.status === "pending").length,
        unknown: activeMonitors.filter((m) => m.status === "unknown").length,
        openIncidents: monitorItems.filter((m) => m.openIncident !== null).length,
      },
      items: monitorItems,
    },
    channels: {
      summary: {
        total: channelItems.length,
        active: channelItems.filter((c) => c.status === "active").length,
        inactive: channelItems.filter((c) => c.status !== "active").length,
        silent: channelItems.filter((c) => c.silent).length,
      },
      items: channelItems,
    },
    heartbeats: {
      summary: heartbeatSummary,
      items: heartbeatItems,
    },
    followings: {
      total: followingRows.length,
      active: followingRows.filter((f) => f.status === "active").length,
      paused: followingRows.filter((f) => f.status === "paused").length,
      invalid: followingRows.filter((f) => f.status === "invalid").length,
      failing: followingRows.filter(
        (f) => f.status === "invalid" || Boolean(f.lastError) || f.consecutiveFailures > 0,
      ).length,
    },
  }
}
