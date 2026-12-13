import { beforeEach, describe, expect, it, vi } from "vitest"

const fetchAndParseFeedMock = vi.fn<(url: string, options?: unknown) => Promise<unknown>>()
vi.mock("@/lib/following/feeds", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/following/feeds")>()
  return {
    ...actual,
    fetchAndParseFeed: (url: string, options?: unknown) => fetchAndParseFeedMock(url, options) as never,
  }
})

vi.mock("@/lib/push", () => ({
  sendToChannels: vi.fn(async () => ({
    ok: true,
    total: 1,
    successCount: 1,
    failureCount: 0,
    message: "ok",
    details: [],
  })),
}))

vi.mock("@/lib/db/queries", () => ({
  resolveFollowingChannels: vi.fn(async () => []),
}))

import { checkFollowing, runFollowingSweep } from "@/lib/following/run"
import { followingItems, followings, type Following } from "@/lib/db/schema/followings"
import type { FeedItem } from "@/lib/following/feeds"

function makeDb(rows: Following[]) {
  const seen: Array<Record<string, any>> = []
  const updates: Array<{ table: unknown; set: Record<string, any> }> = []
  const whereArgs: unknown[] = []
  const db: any = {
    query: {
      followings: {
        findMany: async (arg: any) => {
          whereArgs.push(arg?.where)
          // 模拟 SQL：sweep 只应取回 status=active 的行
          return rows.filter((r) => r.status === "active")
        },
      },
      followingItems: {
        findMany: async () => seen.map((s) => ({ itemId: s.itemId })),
      },
    },
    insert: (table: unknown) => ({
      values: (v: Record<string, any>) => ({
        onConflictDoNothing: async () => {
          if (
            table === followingItems &&
            !seen.some((s) => s.followingId === v.followingId && s.itemId === v.itemId)
          ) {
            seen.push({ ...v })
          }
        },
      }),
    }),
    update: (table: unknown) => ({
      set: (u: Record<string, any>) => ({
        where: async () => {
          if (table === followings) updates.push({ table, set: u })
        },
      }),
    }),
  }
  return { db, seen, updates, whereArgs }
}

function followingRow(overrides: Record<string, any> = {}): Following {
  return {
    id: "f1",
    userId: "u1",
    name: "示例关注",
    type: "rss",
    sourceUrl: "https://example.com/feed.xml",
    sourceLabel: "https://example.com/feed.xml",
    rsshubTarget: null,
    rsshubIdentifier: null,
    targetId: "",
    notify: true,
    includePrerelease: false,
    status: "active",
    consecutiveFailures: 0,
    lastError: null,
    etag: null,
    lastModified: null,
    lastCheckedAt: null,
    lastPushedAt: null,
    latestItemTitle: null,
    latestItemUrl: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as unknown as Following
}

function item(id: string): FeedItem {
  return {
    id,
    title: `条目${id}`,
    url: `https://example.com/posts/${id}`,
    publishedAt: "2026-12-10T00:00:00.000Z",
    summary: "",
  }
}

const NOW = new Date("2026-12-14T01:00:00.000Z")
const FORTY_ONE_HOURS_AGO = "2026-12-12T12:00:00.000Z"
const TEN_MINUTES_AGO = "2026-12-14T00:50:00.000Z"

function deepContains(value: unknown, needle: string, seen = new WeakSet<object>()): boolean {
  if (typeof value === "string") return value.includes(needle)
  if (value === null || typeof value !== "object") return false
  if (seen.has(value as object)) return false
  seen.add(value as object)
  if (Array.isArray(value)) return value.some((v) => deepContains(v, needle, seen))
  return Object.values(value).some((v) => deepContains(v, needle, seen))
}

beforeEach(() => {
  fetchAndParseFeedMock.mockReset()
})

describe("检查调度：谁被检查、谁被跳过", () => {
  it("查询带 status=active 过滤，paused/invalid 不进入本轮检查", async () => {
    const rows = [
      followingRow({ id: "due-active", lastCheckedAt: "2026-12-14T00:20:00.000Z" }),
      followingRow({ id: "paused", status: "paused", lastCheckedAt: FORTY_ONE_HOURS_AGO }),
      followingRow({ id: "invalid", status: "invalid", lastCheckedAt: FORTY_ONE_HOURS_AGO }),
    ]
    const { db, whereArgs } = makeDb(rows)
    fetchAndParseFeedMock.mockResolvedValue({ feed: { title: "t", items: [item("a")] }, notModified: false, etag: null, lastModified: null })

    const results = await runFollowingSweep(db, NOW, null)
    expect(results.map((r) => r.followingId)).toEqual(["due-active"])
    expect(deepContains(whereArgs[0], "active")).toBe(true)
  })

  it("恢复（active）后 lastChecked 明显滞后也会在下一轮立即补查", async () => {
    const rows = [
      followingRow({ id: "resumed", lastCheckedAt: FORTY_ONE_HOURS_AGO, consecutiveFailures: 0, lastError: null }),
    ]
    const { db, updates } = makeDb(rows)
    fetchAndParseFeedMock.mockResolvedValue({ feed: { title: "t", items: [] }, notModified: false, etag: null, lastModified: null })

    const results = await runFollowingSweep(db, NOW, null)
    expect(results.map((r) => r.followingId)).toEqual(["resumed"])
    const update = updates.find((u) => u.set.lastCheckedAt)
    expect(update?.set.lastCheckedAt).toBe(NOW.toISOString())
  })

  it("30 分钟内刚检查过的 active 关注本轮跳过", async () => {
    const rows = [followingRow({ id: "fresh-active", lastCheckedAt: TEN_MINUTES_AGO })]
    const { db } = makeDb(rows)
    fetchAndParseFeedMock.mockResolvedValue({ feed: { title: "t", items: [] }, notModified: false, etag: null, lastModified: null })
    const results = await runFollowingSweep(db, NOW, null)
    expect(results.map((r) => r.followingId)).toEqual([])
  })

  it("已下线来源的存量关注不再拉取", async () => {
    const row = followingRow({
      id: "retired",
      type: "rsshub",
      rsshubTarget: "apkpure",
      sourceUrl: "/apkpure/versions/com.tencent.mm/en",
    })
    const { db, updates } = makeDb([row])
    fetchAndParseFeedMock.mockResolvedValue({ feed: { title: "t", items: [] }, notModified: false, etag: null, lastModified: null })

    const results = await runFollowingSweep(db, NOW, null)
    expect(results).toEqual([])
    expect(fetchAndParseFeedMock).not.toHaveBeenCalled()
    expect(updates).toHaveLength(0)
  })

  it("手动检查已下线来源明示不再拉取，不发请求也不算失败", async () => {
    const row = followingRow({ id: "retired", type: "rsshub", rsshubTarget: "typhoon121", sourceUrl: "/121/weatherLive" })
    const { db, updates } = makeDb([row])

    const result = await checkFollowing(db, row, NOW, null)
    expect(result.ok).toBe(false)
    expect(result.error).toBe("来源已下线，不再拉取")
    expect(result.status).toBe("active")
    expect(fetchAndParseFeedMock).not.toHaveBeenCalled()
    expect(updates).toHaveLength(0)
  })

  it("从未检查过的关注首轮即检查", async () => {
    const rows = [followingRow({ id: "never-checked", lastCheckedAt: null })]
    const { db } = makeDb(rows)
    fetchAndParseFeedMock.mockResolvedValue({ feed: { title: "t", items: [] }, notModified: false, etag: null, lastModified: null })
    const results = await runFollowingSweep(db, NOW, null)
    expect(results.map((r) => r.followingId)).toEqual(["never-checked"])
  })
})
