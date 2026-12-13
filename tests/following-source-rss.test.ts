import { afterEach, describe, expect, it, vi } from "vitest"
import { computeFollowingSource, fetchInitialItems, type FollowingSourceAddress } from "@/lib/following/source"
import { fetchFeed } from "@/lib/following/feeds"
import { FeedError } from "@/lib/following/feeds"
import {
  joinSourceFields,
  rsshubSourceDef,
  splitSourceFields,
} from "@/lib/following/rsshub-sources"

const FEED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>示例博客</title>
<item><guid>1</guid><title>第一篇</title><link>https://example.com/posts/1</link></item>
</channel></rss>`

const PAGE_WITH_FEED = `<html><head>
<link rel="alternate" type="application/rss+xml" href="/feed.xml" title="RSS">
</head><body>hello</body></html>`

const PAGE_NO_FEED = `<html><head><title>没有订阅</title></head><body>hello</body></html>`

function mockFetch(handler: (url: string) => Response) {
  vi.stubGlobal("fetch", vi.fn((url: any) => Promise.resolve(handler(String(url)))))
}

function okXml(xml: string) {
  return new Response(xml, { status: 200, headers: { "content-type": "application/rss+xml" } })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("computeFollowingSource：rss 直接订阅地址", () => {
  it("地址本身是 feed 时直接存该地址，不做发现", async () => {
    const requested: string[] = []
    mockFetch((url) => {
      requested.push(url)
      return okXml(FEED_XML)
    })
    const address = await computeFollowingSource({
      type: "rss",
      source: "  https://example.com/feed.xml  ",
      rsshubTarget: null,
      rsshub: null,
    })
    expect(address.sourceUrl).toBe("https://example.com/feed.xml")
    expect(address.sourceLabel).toBe("https://example.com/feed.xml")
    expect(address.rsshubTarget).toBeNull()
    expect(address.rsshubIdentifier).toBeNull()
    expect(address.fetchUrl).toBeNull()
    expect(requested).toEqual(["https://example.com/feed.xml"])
  })

  it("贴站点首页时自动发现 <link rel=alternate> 里的相对订阅地址", async () => {
    const requested: string[] = []
    mockFetch((url) => {
      requested.push(url)
      if (url === "https://example.com/blog") return okXml(PAGE_WITH_FEED)
      if (url === "https://example.com/feed.xml") return okXml(FEED_XML)
      return new Response("not found", { status: 404 })
    })
    const address = await computeFollowingSource({
      type: "rss",
      source: "https://example.com/blog",
      rsshubTarget: null,
      rsshub: null,
    })
    expect(address.sourceUrl).toBe("https://example.com/feed.xml")
    expect(address.sourceLabel).toBe("https://example.com/blog")
    expect(requested).toEqual(["https://example.com/blog", "https://example.com/feed.xml"])
  })

  it("页面上找不到订阅地址时报 no-feed-found", async () => {
    mockFetch(() => okXml(PAGE_NO_FEED))
    await expect(
      computeFollowingSource({ type: "rss", source: "https://example.com/blog", rsshubTarget: null, rsshub: null }),
    ).rejects.toMatchObject({ code: "no-feed-found" })
  })

  it("发现的地址拉取 404 时按 not-found 透传", async () => {
    mockFetch((url) =>
      url === "https://example.com/blog"
        ? okXml(PAGE_WITH_FEED)
        : new Response("gone", { status: 404 }),
    )
    await expect(
      computeFollowingSource({ type: "rss", source: "https://example.com/blog", rsshubTarget: null, rsshub: null }),
    ).rejects.toMatchObject({ code: "not-found", httpStatus: 404 })
  })

  it("非 http/https 地址在校验阶段报错，不发起请求", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    await expect(
      computeFollowingSource({ type: "rss", source: "ftp://example.com/feed.xml", rsshubTarget: null, rsshub: null }),
    ).rejects.toBeInstanceOf(FeedError)
    await expect(
      computeFollowingSource({ type: "rss", source: "ftp://example.com/feed.xml", rsshubTarget: null, rsshub: null }),
    ).rejects.toMatchObject({ code: "invalid-feed" })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("RSSHub 三类来源字段拼接与拆分", () => {
  it("joinSourceFields 空格拼接并跳过空值，splitSourceFields 按字段位拆回", () => {
    const def = rsshubSourceDef("appstore")
    expect(def).toBeDefined()
    expect(joinSourceFields(def!, ["id310633997", "us"])).toBe("id310633997 us")
    expect(splitSourceFields(def!, "id310633997 us")).toEqual(["id310633997", "us"])
  })

  it("可选字段为空时拼接跳过，拆分按位置对齐（空位补空串）", () => {
    const def = rsshubSourceDef("reuters")!
    expect(joinSourceFields(def, ["world", ""])).toBe("world")
    expect(splitSourceFields(def, "world aerospace-defense")).toEqual(["world", "aerospace-defense"])
    expect(splitSourceFields(def, "world")).toEqual(["world", ""])
  })

  it("无字段来源拼拆都是空串", () => {
    const def = rsshubSourceDef("hko")!
    expect(def.fields).toHaveLength(0)
    expect(joinSourceFields(def, [])).toBe("")
    expect(splitSourceFields(def, "")).toEqual([])
  })
})

function rsshubAddress(route: string): FollowingSourceAddress {
  return {
    sourceUrl: route,
    sourceLabel: "示例频道",
    rsshubTarget: "telegram",
    rsshubIdentifier: "示例频道",
    fetchUrl: `https://rsshub.example.com${route}`,
  }
}

describe("fetchInitialItems：拉不到时按类型给明示错误", () => {
  it("rsshub 404 报路由不存在，不带密钥地址", async () => {
    mockFetch(() => new Response("not found", { status: 404 }))
    const error = await fetchInitialItems(rsshubAddress("/telegram/channel/nobody"), "rsshub").catch((e) => e)
    expect(error).toBeInstanceOf(FeedError)
    expect(error.message).toBe("RSSHub 实例返回 404：路由不存在或该内容不可订阅")
    expect(error.message).not.toContain("key=")
  })

  it("rsshub 403 报密钥无效", async () => {
    mockFetch(() => new Response("forbidden", { status: 403 }))
    const error = await fetchInitialItems(rsshubAddress("/telegram/channel/durov"), "rsshub").catch((e) => e)
    expect(error.message).toBe("RSSHub 实例返回 403：密钥无效或无权访问该路由")
  })

  it("rsshub 503 报路由拉取失败并带上路由路径", async () => {
    mockFetch(() => new Response("upstream error", { status: 503 }))
    const error = await fetchInitialItems(rsshubAddress("/apple/apps/update/us/id1534690075"), "rsshub").catch((e) => e)
    expect(error).toBeInstanceOf(FeedError)
    expect(error.message).toContain("RSSHub 路由 /apple/apps/update/us/id1534690075 拉取失败")
    expect(error.message).toContain("HTTP 503")
  })

  it("rsshub 返回 200 的 HTML 报实例缺配置或上游下线", async () => {
    mockFetch(() => okXml("<html><body>error page</body></html>"))
    const error = await fetchInitialItems(rsshubAddress("/tqyb/sncsyjxh"), "rsshub").catch((e) => e)
    expect(error).toBeInstanceOf(FeedError)
    expect(error.message).toBe("RSSHub 返回的内容不是有效订阅：实例可能缺该路由配置，或上游已下线")
  })

  it("rss 403 不再误报成 RSSHub 密钥问题", async () => {
    mockFetch(() => new Response("forbidden", { status: 403 }))
    const address: FollowingSourceAddress = {
      sourceUrl: "https://example.com/feed.xml",
      sourceLabel: "https://example.com/feed.xml",
      rsshubTarget: null,
      rsshubIdentifier: null,
      fetchUrl: null,
    }
    const error = await fetchInitialItems(address, "rss").catch((e) => e)
    expect(error).toBeInstanceOf(FeedError)
    expect(error.message).toBe("订阅源返回 403：无权访问或被拒绝")
  })
})

describe("fetchFeed：抖动重试与上游原因", () => {
  it("首次 503 隔 1 秒重试一次，重试成功不报错", async () => {
    let calls = 0
    mockFetch(() => {
      calls += 1
      return calls === 1 ? new Response("busy", { status: 503 }) : okXml(FEED_XML)
    })
    const result = await fetchFeed("https://example.com/feed.xml")
    expect(result.notModified).toBe(false)
    expect(calls).toBe(2)
  })

  it("重试仍 503 时失败，错误带 HTTP 状态与上游原因", async () => {
    mockFetch(() => new Response('{"message":"No firmware information returned"}', { status: 503 }))
    const error = await fetchFeed("https://example.com/feed.xml").catch((e) => e)
    expect(error).toBeInstanceOf(FeedError)
    expect(error.message).toContain("HTTP 503")
    expect(error.message).toContain("No firmware information returned")
  })

  it("4xx 失败不重试", async () => {
    let calls = 0
    mockFetch(() => {
      calls += 1
      return new Response("nope", { status: 429 })
    })
    await expect(fetchFeed("https://example.com/feed.xml")).rejects.toBeInstanceOf(FeedError)
    expect(calls).toBe(1)
  })
})
