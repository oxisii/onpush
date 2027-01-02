import { and, desc, eq, lt, or } from "drizzle-orm"
import { pushHistory, type PushSourceType } from "@/lib/db/schema/push-history"
import type { PushDb } from "@/lib/push"
import { SUMMARY_LENGTH } from "@/lib/push-history"
import { decodeCursor, encodeCursor } from "./cursor"

export const DEFAULT_PUSH_HISTORY_LIMIT = 50
export const MAX_PUSH_HISTORY_LIMIT = 200
export const MAX_SUMMARY_LENGTH = 200
const CHANNEL_SCAN_MAX_BATCHES = 5

export interface PushHistoryChannelItem {
  channelId: string
  channelName: string
  ok: boolean
  status: string
  message: string
}

export interface PushHistoryReadItem {
  id: string
  createdAt: string
  sourceType: PushSourceType
  sourceLabel: string
  sourceOwner: string | null
  title: string | null
  summary: string
  ok: boolean
  status: "success" | "failed"
  channels: PushHistoryChannelItem[]
  ip?: string | null
  userAgent?: string | null
}

export interface PushHistoryPage {
  items: PushHistoryReadItem[]
  nextCursor: string | null
  hasMore: boolean
}

export interface QueryPushHistoryOptions {
  sourceType?: PushSourceType
  channel?: string
  ok?: boolean
  limit?: number
  cursor?: string
  summaryLength?: number
  includeClientMeta?: boolean
}

type PushHistoryCursor = {
  createdAt: string
  id: string
}

export function truncatePushSummary(value: string | null | undefined, maxLength = SUMMARY_LENGTH): string {
  const normalized = String(value ?? "").replace(/\s+/g, " ").trim()
  const cap = Math.min(Math.max(Math.trunc(maxLength), 1), MAX_SUMMARY_LENGTH)
  if (normalized.length <= cap) return normalized
  if (cap <= 1) return normalized.slice(0, cap)
  return `${normalized.slice(0, cap - 1)}…`
}

function parseChannels(raw: string | null | undefined): PushHistoryChannelItem[] {
  try {
    const parsed = JSON.parse(raw || "[]") as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
      .map((entry) => {
        const ok = Boolean(entry.ok)
        return {
          channelId: typeof entry.channelId === "string" ? entry.channelId : "",
          channelName: typeof entry.channelName === "string" ? entry.channelName : "",
          ok,
          status: typeof entry.status === "string" && entry.status ? entry.status : ok ? "send" : "failed",
          message: typeof entry.message === "string" ? entry.message : "",
        }
      })
  } catch {
    return []
  }
}

function matchesChannel(channels: PushHistoryChannelItem[], filter: string): boolean {
  const needle = filter.trim()
  if (!needle) return true
  return channels.some((c) => c.channelId === needle || c.channelName === needle)
}

function compareHistoryDesc(
  a: { createdAt: string; id: string },
  b: { createdAt: string; id: string },
): number {
  const timeCmp = b.createdAt.localeCompare(a.createdAt)
  if (timeCmp !== 0) return timeCmp
  return b.id.localeCompare(a.id)
}

function isAfterHistoryCursor(
  row: { createdAt: string; id: string },
  cursor: PushHistoryCursor,
): boolean {
  if (row.createdAt !== cursor.createdAt) return row.createdAt < cursor.createdAt
  return row.id < cursor.id
}

export async function queryPushHistory(
  db: PushDb,
  userId: string,
  options: QueryPushHistoryOptions = {},
): Promise<PushHistoryPage> {
  const limit = Math.min(
    Math.max(Math.trunc(options.limit ?? DEFAULT_PUSH_HISTORY_LIMIT), 1),
    MAX_PUSH_HISTORY_LIMIT,
  )
  const summaryLength = Math.min(
    Math.max(Math.trunc(options.summaryLength ?? SUMMARY_LENGTH), 1),
    MAX_SUMMARY_LENGTH,
  )
  const initialCursor = options.cursor
    ? decodeCursor<PushHistoryCursor>(options.cursor, ["createdAt", "id"])
    : null
  const channelFilter = options.channel?.trim() || ""

  const fetchBatch = async (cursor: PushHistoryCursor | null, batchLimit: number) => {
    const conditions = [eq(pushHistory.userId, userId)]
    if (options.sourceType) conditions.push(eq(pushHistory.sourceType, options.sourceType))
    if (options.ok !== undefined) conditions.push(eq(pushHistory.ok, options.ok))
    if (cursor) {
      conditions.push(
        or(
          lt(pushHistory.createdAt, cursor.createdAt),
          and(eq(pushHistory.createdAt, cursor.createdAt), lt(pushHistory.id, cursor.id)),
        )!,
      )
    }
    return db.query.pushHistory.findMany({
      where: and(...conditions),
      orderBy: [desc(pushHistory.createdAt), desc(pushHistory.id)],
      limit: batchLimit,
    })
  }

  const matched: Array<typeof pushHistory.$inferSelect & { parsedChannels: PushHistoryChannelItem[] }> = []
  const seenIds = new Set<string>()
  let scanCursor = initialCursor
  const maxBatches = channelFilter ? CHANNEL_SCAN_MAX_BATCHES : 1
  const batchLimit = channelFilter ? Math.min(Math.max(limit * 4, 100), 500) : limit + 1

  for (let batchIndex = 0; batchIndex < maxBatches; batchIndex++) {
    const rawRows = await fetchBatch(scanCursor, batchLimit)
    const sorted = [...rawRows].sort(compareHistoryDesc)
    const eligible = sorted.filter((row) => {
      if (row.userId !== userId) return false
      if (seenIds.has(row.id)) return false
      if (scanCursor && !isAfterHistoryCursor(row, scanCursor)) return false
      return true
    })
    for (const row of eligible) seenIds.add(row.id)

    for (const row of eligible) {
      if (options.sourceType && row.sourceType !== options.sourceType) continue
      if (options.ok !== undefined && row.ok !== options.ok) continue
      const parsedChannels = parseChannels(row.channels)
      if (channelFilter && !matchesChannel(parsedChannels, channelFilter)) continue
      matched.push({ ...row, parsedChannels })
      if (matched.length > limit) break
    }

    if (matched.length > limit) break
    if (rawRows.length < batchLimit) break
    const tail = eligible[eligible.length - 1]
    if (!tail) break
    scanCursor = { createdAt: tail.createdAt, id: tail.id }
  }

  const hasMore = matched.length > limit
  const pageRows = matched.slice(0, limit)
  const last = pageRows[pageRows.length - 1]
  const nextCursor =
    hasMore && last
      ? encodeCursor<PushHistoryCursor>({ createdAt: last.createdAt, id: last.id })
      : null

  return {
    items: pageRows.map((row) => {
      const base: PushHistoryReadItem = {
        id: row.id,
        createdAt: row.createdAt,
        sourceType: row.sourceType,
        sourceLabel: row.sourceLabel,
        sourceOwner: row.sourceOwner ?? null,
        title: row.title,
        summary: truncatePushSummary(row.summary, summaryLength),
        ok: row.ok,
        status: row.ok ? "success" : "failed",
        channels: row.parsedChannels,
      }
      if (options.includeClientMeta) {
        base.ip = row.ip
        base.userAgent = row.userAgent
      }
      return base
    }),
    nextCursor,
    hasMore,
  }
}
