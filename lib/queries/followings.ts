import { and, desc, eq, inArray, isNotNull, lt, or, sql } from "drizzle-orm"
import {
  followings,
  followingItems,
  type Following,
  type FollowingChannelSummary,
  type FollowingStatus,
  type FollowingType,
  type RssHubTarget,
} from "@/lib/db/schema/followings"
import { attachFollowingChannels, listFollowingsForUser } from "@/lib/db/queries"
import { followingCheckIntervalMs } from "@/lib/following/interval"
import { sanitizeFollowingRow, sanitizeFollowingSourceUrl } from "@/lib/mcp/sanitize"
import { redactUrlForDisplay } from "@/lib/url-redact"
import type { PushDb } from "@/lib/push"
import { decodeCursor, encodeCursor } from "./cursor"

export type FollowingLastResult = "ok" | "error" | "never"

export interface FollowingReadItem {
  id: string
  name: string
  type: FollowingType
  sourceUrl: string
  sourceLabel: string
  rsshubTarget: RssHubTarget | null
  rsshubIdentifier: string | null
  status: FollowingStatus
  notify: boolean
  includePrerelease: boolean
  checkIntervalMinutes: number
  lastCheckedAt: string | null
  nextCheckAt: string | null
  lastResult: FollowingLastResult
  consecutiveFailures: number
  lastError: string | null
  lastPushedAt: string | null
  latestItemTitle: string | null
  latestItemUrl: string | null
  latestItem: {
    title: string | null
    url: string | null
    publishedAt: string | null
  } | null
  channels: FollowingChannelSummary[]
}

export interface FollowingDetailItem extends ReturnType<typeof sanitizeFollowingRow> {
  lastResult: FollowingLastResult
  nextCheckAt: string | null
  channels: FollowingChannelSummary[]
  latestItem: {
    title: string | null
    url: string | null
    publishedAt: string | null
  } | null
}

export interface FollowingHistoryEntry {
  id: string
  followingId: string
  followingName: string
  followingType: FollowingType
  itemId: string
  title: string | null
  url: string | null
  publishedAt: string | null
  seenAt: string
  pushedAt: string | null
  pushed: boolean
}

export interface FollowingItemsPage {
  items: FollowingHistoryEntry[]
  nextCursor: string | null
  hasMore: boolean
}

export interface QueryFollowingsOptions {
  status?: FollowingStatus
  now?: Date
}

export interface QueryFollowingItemsOptions {
  followingId?: string
  pushedOnly?: boolean
  limit?: number
  cursor?: string
}

const DEFAULT_FOLLOWING_ITEMS_LIMIT = 20
const MAX_FOLLOWING_ITEMS_LIMIT = 100

type FollowingItemCursor = {
  sortAt: string
  seenAt: string
  id: string
}

export function deriveFollowingLastResult(
  following: Pick<Following, "status" | "lastCheckedAt" | "lastError" | "consecutiveFailures">,
): FollowingLastResult {
  if (following.status === "invalid" || following.lastError || following.consecutiveFailures > 0) {
    return "error"
  }
  if (following.lastCheckedAt) return "ok"
  return "never"
}

export function computeNextFollowingCheckAt(
  following: Pick<Following, "status" | "lastCheckedAt" | "checkIntervalMinutes">,
  now = new Date(),
): string | null {
  if (following.status !== "active") return null
  if (!following.lastCheckedAt) return now.toISOString()
  const lastMs = Date.parse(following.lastCheckedAt)
  if (!Number.isFinite(lastMs)) return now.toISOString()
  return new Date(lastMs + followingCheckIntervalMs(following)).toISOString()
}

export async function queryFollowings(
  db: PushDb,
  userId: string,
  options: QueryFollowingsOptions = {},
): Promise<FollowingReadItem[]> {
  const now = options.now ?? new Date()
  const list = await listFollowingsForUser(db, userId)
  const filtered = options.status ? list.filter((f) => f.status === options.status) : list
  return filtered.map((f) => ({
    id: f.id,
    name: f.name,
    type: f.type,
    sourceUrl: sanitizeFollowingSourceUrl(f.sourceUrl),
    sourceLabel: sanitizeFollowingSourceUrl(f.sourceLabel),
    rsshubTarget: f.rsshubTarget,
    rsshubIdentifier: f.rsshubIdentifier,
    status: f.status,
    notify: f.notify,
    includePrerelease: f.includePrerelease,
    checkIntervalMinutes: f.checkIntervalMinutes,
    lastCheckedAt: f.lastCheckedAt,
    nextCheckAt: computeNextFollowingCheckAt(f, now),
    lastResult: deriveFollowingLastResult(f),
    consecutiveFailures: f.consecutiveFailures,
    lastError: f.lastError,
    lastPushedAt: f.lastPushedAt,
    latestItemTitle: f.latestItemTitle,
    latestItemUrl: f.latestItemUrl ? sanitizeFollowingSourceUrl(f.latestItemUrl) : null,
    latestItem: f.latestItem ?? null,
    channels: f.channels,
  }))
}

export async function queryFollowingDetail(
  db: PushDb,
  userId: string,
  followingId: string,
  options: { now?: Date } = {},
): Promise<FollowingDetailItem | null> {
  const now = options.now ?? new Date()
  const following = await db.query.followings.findFirst({
    where: and(eq(followings.id, followingId), eq(followings.userId, userId)),
  })
  if (!following) return null
  const [detail] = await attachFollowingChannels(db, [following])
  return {
    ...sanitizeFollowingRow(detail),
    lastResult: deriveFollowingLastResult(detail),
    nextCheckAt: computeNextFollowingCheckAt(detail, now),
    channels: detail.channels,
    latestItem: detail.latestItem ?? null,
  }
}

function itemSortAt(item: { publishedAt: string | null; seenAt: string }): string {
  return item.publishedAt ?? item.seenAt
}

function compareItemDesc(
  a: { publishedAt: string | null; seenAt: string; id: string },
  b: { publishedAt: string | null; seenAt: string; id: string },
): number {
  const sortCmp = itemSortAt(b).localeCompare(itemSortAt(a))
  if (sortCmp !== 0) return sortCmp
  const seenCmp = b.seenAt.localeCompare(a.seenAt)
  if (seenCmp !== 0) return seenCmp
  return b.id.localeCompare(a.id)
}

function isAfterCursor(
  item: { publishedAt: string | null; seenAt: string; id: string },
  cursor: FollowingItemCursor,
): boolean {
  const sortAt = itemSortAt(item)
  if (sortAt !== cursor.sortAt) return sortAt < cursor.sortAt
  if (item.seenAt !== cursor.seenAt) return item.seenAt < cursor.seenAt
  return item.id < cursor.id
}

export async function queryFollowingItems(
  db: PushDb,
  userId: string,
  options: QueryFollowingItemsOptions = {},
): Promise<FollowingItemsPage | null> {
  const limit = Math.min(
    Math.max(Math.trunc(options.limit ?? DEFAULT_FOLLOWING_ITEMS_LIMIT), 1),
    MAX_FOLLOWING_ITEMS_LIMIT,
  )
  const decodedCursor = options.cursor
    ? decodeCursor<FollowingItemCursor>(options.cursor, ["sortAt", "seenAt", "id"])
    : null

  let ownedFollowings: Following[]
  if (options.followingId) {
    const found = await db.query.followings.findFirst({
      where: and(eq(followings.id, options.followingId), eq(followings.userId, userId)),
    })
    if (!found) return null
    ownedFollowings = [found]
  } else {
    ownedFollowings = await db.query.followings.findMany({
      where: eq(followings.userId, userId),
    })
    if (ownedFollowings.length === 0) {
      return { items: [], nextCursor: null, hasMore: false }
    }
  }

  const followingById = new Map(ownedFollowings.map((f) => [f.id, f]))
  const followingIds = ownedFollowings.map((f) => f.id)
  const sortExpr = sql<string>`coalesce(${followingItems.publishedAt}, ${followingItems.seenAt})`
  const conditions = [inArray(followingItems.followingId, followingIds)]
  if (options.pushedOnly) {
    conditions.push(isNotNull(followingItems.pushedAt))
  }
  if (decodedCursor) {
    conditions.push(
      or(
        lt(sortExpr, decodedCursor.sortAt),
        and(eq(sortExpr, decodedCursor.sortAt), lt(followingItems.seenAt, decodedCursor.seenAt)),
        and(
          eq(sortExpr, decodedCursor.sortAt),
          eq(followingItems.seenAt, decodedCursor.seenAt),
          lt(followingItems.id, decodedCursor.id),
        ),
      )!,
    )
  }

  const rows = await db.query.followingItems.findMany({
    where: and(...conditions),
    orderBy: [desc(sortExpr), desc(followingItems.seenAt), desc(followingItems.id)],
    limit: limit + 1,
  })

  const filtered = rows
    .filter((row) => followingById.has(row.followingId))
    .filter((row) => !options.pushedOnly || Boolean(row.pushedAt))
    .filter((row) => !decodedCursor || isAfterCursor(row, decodedCursor))
    .sort(compareItemDesc)

  const hasMore = filtered.length > limit
  const pageRows = filtered.slice(0, limit)
  const last = pageRows[pageRows.length - 1]
  const nextCursor =
    hasMore && last
      ? encodeCursor<FollowingItemCursor>({
          sortAt: itemSortAt(last),
          seenAt: last.seenAt,
          id: last.id,
        })
      : null

  return {
    items: pageRows.map((row) => {
      const parent = followingById.get(row.followingId)!
      return {
        id: row.id,
        followingId: row.followingId,
        followingName: parent.name,
        followingType: parent.type,
        itemId: row.itemId,
        title: row.title,
        url: row.url ? redactUrlForDisplay(row.url) : null,
        publishedAt: row.publishedAt,
        seenAt: row.seenAt,
        pushedAt: row.pushedAt,
        pushed: Boolean(row.pushedAt),
      }
    }),
    nextCursor,
    hasMore,
  }
}
