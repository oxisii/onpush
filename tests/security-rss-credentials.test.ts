import { describe, expect, it, vi } from "vitest"
import { listFollowingsForUser } from "@/lib/db/queries"
import { checkFollowing } from "@/lib/following/run"
import type { PushDb } from "@/lib/push"
import type { Following } from "@/lib/db/schema/followings"

vi.mock("@/lib/push", () => ({
  sendToChannels: vi.fn(async () => ({
    ok: true,
    status: 200,
    message: "推送成功",
    total: 1,
    successCount: 1,
    failedCount: 0,
    details: [],
  })),
}))

const { sendToChannels } = (await import("@/lib/push")) as any

function collectParams(node: any, out: unknown[] = []): unknown[] {
  if (node == null) return out
  if (Array.isArray(node)) {
    for (const item of node) collectParams(item, out)
    return out
  }
  if (typeof node === "string" || typeof node === "number" || typeof node === "boolean") {
    out.push(node)
    return out
  }
  if (typeof node !== "object") return out
  if (node.constructor?.name === "Param") {
    out.push(node.value)
    return out
  }
  if (Array.isArray(node.value)) return out
  const chunks = node.queryChunks
  if (Array.isArray(chunks)) {
    for (const chunk of chunks) collectParams(chunk, out)
  }
  return out
}

function following(overrides: Record<string, any> = {}): Following {
  return {
    id: "f1",
    userId: "u1",
    name: "示例订阅",
    type: "rss",
    sourceUrl: "https://example.com/feed.xml?token=secret-token-abc&user=roye",
    sourceLabel: "https://example.com/feed.xml?token=secret-token-abc&user=roye",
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
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  }
}

function queriesDb(rows: any[], latest: any[] = []) {
  const updated: any[] = []
  const inserts: any[] = []
  const db = {
    query: {
      followings: {
        findMany: async ({ where }: any) => {
          const params = collectParams(where)
          return rows.filter((r) => params.includes(r.userId))
        },
      },
      followingChannels: {
        findMany: async ({ where }: any) => {
          const params = collectParams(where)
          return rows
            .filter((r) => params.includes(r.id))
            .map((r) => ({
              followingId: r.id,
              channelId: "ch1",
              channel: { id: "ch1", name: "通道", type: "webhook", userId: r.userId },
            }))
        },
      },
      followingItems: {
        findMany: async ({ where }: any) => {
          const params = collectParams(where)
          return latest.filter((i) => params.includes(i.followingId))
        },
      },
      endpoints: { findFirst: async () => undefined },
      channels: { findMany: async () => [] },
    },
    update: () => ({
      set: (v: any) => ({
        where: async (condition: any) => {
          const params = collectParams(condition)
          const row = rows.find((r) => params.includes(r.id))
          if (row) {
            Object.assign(row, v)
            updated.push({ id: row.id, ...v })
          }
        },
      }),
    }),
    insert: () => ({
      values: (v: any) => {
        inserts.push(v)
        return {
          onConflictDoNothing: async () => {},
          onConflictDoUpdate: async () => {},
        }
      },
    }),
  } as unknown as PushDb
  return { db, updated, inserts }
}

describe("F12 订阅响应与最新条目脱敏", () => {
  it("列表响应的 sourceUrl、sourceLabel 与最新条目链接不带查询凭据", async () => {
    const { db } = queriesDb(
      [following()],
      [
        {
          followingId: "f1",
          title: "文章",
          url: "https://example.com/post?share_token=x99",
          publishedAt: null,
        },
      ],
    )
    const list = await listFollowingsForUser(db, "u1")
    expect(list).toHaveLength(1)
    const json = JSON.stringify(list[0])
    expect(list[0].sourceUrl).toBe("https://example.com/feed.xml")
    expect(list[0].sourceLabel).toBe("https://example.com/feed.xml")
    expect(list[0].latestItem?.url).toBe("https://example.com/post")
    expect(json).not.toContain("secret-token-abc")
    expect(json).not.toContain("x99")
  })
})

const RSS_XML = `<?xml version="1.0"?><rss version="2.0"><channel><title>示例</title>
<item><guid>g1</guid><link>https://example.com/a?sig=inner-token</link><title>新文章</title><pubDate>Thu, 11 Dec 2026 00:00:00 GMT</pubDate></item>
</channel></rss>`

describe("F12 推送载荷的源地址脱敏", () => {
  it("推送载荷 sourceUrl 不带查询凭据", async () => {
    const row = following()
    const { db } = queriesDb([row])
    const fetchMock = vi.fn(async () =>
      new Response(RSS_XML, { status: 200, headers: { "content-type": "text/xml" } }),
    )
    const original = globalThis.fetch
    globalThis.fetch = fetchMock as typeof fetch
    try {
      const result = await checkFollowing(db, row, new Date("2026-12-12T12:00:00.000Z"))
      expect(result.pushed).toBe(1)
      const fetched = String((fetchMock as any).mock.calls[0][0])
      expect(fetched).toBe("https://example.com/feed.xml?token=secret-token-abc&user=roye")
      expect(sendToChannels).toHaveBeenCalled()
      const payload = (sendToChannels as any).mock.calls[0][2]
      expect(payload.sourceUrl).toBe("https://example.com/feed.xml")
      const payloadJson = JSON.stringify(payload)
      expect(payloadJson).not.toContain("secret-token-abc")
    } finally {
      globalThis.fetch = original
    }
  })
})

const RSS_XML_CREDS = `<?xml version="1.0"?><rss version="2.0"><channel><title>示例</title>
<item><guid>g1</guid><link>https://example.com/a?sig=inner-token&amp;user=roye#access_token=frag-token</link><title>新文章</title><pubDate>Thu, 11 Dec 2026 00:00:00 GMT</pubDate></item>
</channel></rss>`

describe("R14 条目链接凭据脱敏", () => {
  it("推送载荷的条目 URL 去查询凭据与片段", async () => {
    const row = following()
    const { db, updated } = queriesDb([row])
    const fetchMock = vi.fn(async () =>
      new Response(RSS_XML_CREDS, { status: 200, headers: { "content-type": "text/xml" } }),
    )
    const original = globalThis.fetch
    globalThis.fetch = fetchMock as typeof fetch
    try {
      const result = await checkFollowing(db, row, new Date("2026-12-12T12:00:00.000Z"))
      expect(result.pushed).toBe(1)
      const payload = (sendToChannels as any).mock.calls[0][2]
      expect(payload.url).toBe("https://example.com/a")
      expect(payload.body).toContain("链接：https://example.com/a")
      expect(payload.body).not.toContain("inner-token")
      expect(payload.body).not.toContain("frag-token")
      const payloadJson = JSON.stringify(payload)
      expect(payloadJson).not.toContain("inner-token")
      expect(payloadJson).not.toContain("frag-token")
      const latestUpdate = updated.find((u: any) => u.latestItemUrl !== undefined)
      expect(latestUpdate.latestItemUrl).toBe(
        "https://example.com/a?sig=inner-token&user=roye#access_token=frag-token",
      )
    } finally {
      globalThis.fetch = original
    }
  })

  it("非 http(s) 协议条目链接展示为空", async () => {
    const row = following()
    const { db } = queriesDb([row])
    const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>示例</title>
<item><guid>g1</guid><link>javascript:alert(1)</link><title>新文章</title><pubDate>Thu, 11 Dec 2026 00:00:00 GMT</pubDate></item>
</channel></rss>`
    const fetchMock = vi.fn(async () =>
      new Response(xml, { status: 200, headers: { "content-type": "text/xml" } }),
    )
    const original = globalThis.fetch
    globalThis.fetch = fetchMock as typeof fetch
    try {
      await checkFollowing(db, row, new Date("2026-12-12T12:00:00.000Z"))
      const payload = (sendToChannels as any).mock.calls[0][2]
      expect(payload.url).toBe("")
      expect(payloadJson(payload)).not.toContain("javascript")
    } finally {
      globalThis.fetch = original
    }
  })

  function payloadJson(payload: any): string {
    return JSON.stringify(payload)
  }

  it("列表返回覆盖 latestItemUrl，存值凭据不外泄", async () => {
    const { db } = queriesDb(
      [
        following({
          latestItemUrl: "https://example.com/post?share_token=x99#frag-token",
        }),
      ],
      [],
    )
    const list = await listFollowingsForUser(db, "u1")
    expect(list).toHaveLength(1)
    expect(list[0].latestItemUrl).toBe("https://example.com/post")
    const json = JSON.stringify(list[0])
    expect(json).not.toContain("x99")
    expect(json).not.toContain("frag-token")
  })
})

