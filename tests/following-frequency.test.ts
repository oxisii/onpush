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

import { runFollowingSweep } from "@/lib/following/run"
import {
  checkIntervalError,
  formatCheckInterval,
  isFollowingDue,
  resolveCheckIntervalMinutes,
} from "@/lib/following/interval"
import {
  FOLLOWING_DEFAULT_CHECK_INTERVAL_MINUTES,
  FOLLOWING_MAX_CHECK_INTERVAL_MINUTES,
  FOLLOWING_MIN_CHECK_INTERVAL_MINUTES,
  followingItems,
  followings,
  type Following,
} from "@/lib/db/schema/followings"
import type { FeedItem } from "@/lib/following/feeds"

const NOW = new Date("2026-12-14T12:00:00.000Z")
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString()

describe("频率校验", () => {
  it("默认 15 分钟，上下限为 5 分钟与 7 天", () => {
    expect(FOLLOWING_DEFAULT_CHECK_INTERVAL_MINUTES).toBe(15)
    expect(FOLLOWING_MIN_CHECK_INTERVAL_MINUTES).toBe(5)
    expect(FOLLOWING_MAX_CHECK_INTERVAL_MINUTES).toBe(7 * 24 * 60)
    expect(checkIntervalError(15)).toBeNull()
    expect(checkIntervalError(5)).toBeNull()
    expect(checkIntervalError(7 * 24 * 60)).toBeNull()
  })

  it("越界与非整数被拒", () => {
    expect(checkIntervalError(4)).toMatch(/不能低于 5 分钟/)
    expect(checkIntervalError(7 * 24 * 60 + 1)).toMatch(/不能超过 7 天/)
    expect(checkIntervalError(15.5)).toMatch(/整数分钟/)
    expect(checkIntervalError(Number.NaN)).toMatch(/整数分钟/)
  })

  it("非法输入回落到默认 15", () => {
    expect(resolveCheckIntervalMinutes(undefined)).toBe(15)
    expect(resolveCheckIntervalMinutes("30")).toBe(15)
    expect(resolveCheckIntervalMinutes(3)).toBe(15)
    expect(resolveCheckIntervalMinutes(99999)).toBe(15)
    expect(resolveCheckIntervalMinutes(30)).toBe(30)
  })

  it("展示文案：分钟 / 小时 / 天", () => {
    expect(formatCheckInterval(5)).toBe("5 分钟")
    expect(formatCheckInterval(15)).toBe("15 分钟")
    expect(formatCheckInterval(60)).toBe("1 小时")
    expect(formatCheckInterval(360)).toBe("6 小时")
    expect(formatCheckInterval(1440)).toBe("1 天")
    expect(formatCheckInterval(7 * 1440)).toBe("7 天")
  })
})

describe("到期判断", () => {
  const base = { lastCheckedAt: null as string | null, checkIntervalMinutes: 15 }

  it("从未检查一律到期", () => {
    expect(isFollowingDue({ ...base, lastCheckedAt: null }, NOW)).toBe(true)
  })

  it("默认 15 分钟：10 分钟前未到期，15 分钟整到期", () => {
    expect(isFollowingDue({ ...base, lastCheckedAt: ago(10) }, NOW)).toBe(false)
    expect(isFollowingDue({ ...base, lastCheckedAt: ago(15) }, NOW)).toBe(true)
    expect(isFollowingDue({ ...base, lastCheckedAt: ago(40) }, NOW)).toBe(true)
  })

  it("自定义频率按各自条目判断：5 分钟的 6 分钟前到期，7 天的 1 天前未到期", () => {
    expect(
      isFollowingDue({ lastCheckedAt: ago(6), checkIntervalMinutes: 5 }, NOW),
    ).toBe(true)
    expect(
      isFollowingDue({ lastCheckedAt: ago(60), checkIntervalMinutes: 5 }, NOW),
    ).toBe(true)
    expect(
      isFollowingDue({ lastCheckedAt: ago(24 * 60), checkIntervalMinutes: 7 * 24 * 60 }, NOW),
    ).toBe(false)
    expect(
      isFollowingDue({ lastCheckedAt: ago(8 * 24 * 60), checkIntervalMinutes: 7 * 24 * 60 }, NOW),
    ).toBe(true)
  })

  it("lastCheckedAt 非法时视为到期", () => {
    expect(isFollowingDue({ ...base, lastCheckedAt: "not-a-date" }, NOW)).toBe(true)
  })
})

function makeDb(rows: Following[]) {
  const seen: Array<Record<string, any>> = []
  const updates: Array<{ table: unknown; set: Record<string, any> }> = []
  const db: any = {
    query: {
      followings: {
        findMany: async () => rows.filter((r) => r.status === "active"),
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
  return { db, seen, updates }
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
    checkIntervalMinutes: 15,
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

beforeEach(() => {
  fetchAndParseFeedMock.mockReset()
  fetchAndParseFeedMock.mockResolvedValue({
    feed: { title: "t", items: [item("a")] },
    notModified: false,
    etag: null,
    lastModified: null,
  })
})

describe("巡检按条目频率到期判断", () => {
  it("同一轮里 5 分钟条目已到期、15 分钟条目未到期", async () => {
    const rows = [
      followingRow({ id: "fast", checkIntervalMinutes: 5, lastCheckedAt: ago(10) }),
      followingRow({ id: "normal", checkIntervalMinutes: 15, lastCheckedAt: ago(10) }),
    ]
    const { db } = makeDb(rows)
    const results = await runFollowingSweep(db, NOW, null)
    expect(results.map((r) => r.followingId)).toEqual(["fast"])
  })

  it("存量默认 15 分钟：30 分钟前到期、10 分钟前跳过", async () => {
    const rows = [
      followingRow({ id: "due", checkIntervalMinutes: 15, lastCheckedAt: ago(30) }),
      followingRow({ id: "skip", checkIntervalMinutes: 15, lastCheckedAt: ago(10) }),
    ]
    const { db } = makeDb(rows)
    const results = await runFollowingSweep(db, NOW, null)
    expect(results.map((r) => r.followingId)).toEqual(["due"])
  })

  it("自定义 7 天频率的条目一天前仍跳过", async () => {
    const rows = [
      followingRow({ id: "weekly", checkIntervalMinutes: 7 * 24 * 60, lastCheckedAt: ago(24 * 60) }),
    ]
    const { db } = makeDb(rows)
    const results = await runFollowingSweep(db, NOW, null)
    expect(results).toEqual([])
    expect(fetchAndParseFeedMock).not.toHaveBeenCalled()
  })

  it("自定义 1 小时频率的条目到期即查", async () => {
    const rows = [
      followingRow({ id: "hourly", checkIntervalMinutes: 60, lastCheckedAt: ago(61) }),
    ]
    const { db, updates } = makeDb(rows)
    const results = await runFollowingSweep(db, NOW, null)
    expect(results.map((r) => r.followingId)).toEqual(["hourly"])
    expect(updates.find((u) => u.set.lastCheckedAt)?.set.lastCheckedAt).toBe(NOW.toISOString())
  })
})
