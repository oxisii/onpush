import { describe, expect, it } from "vitest"
import {
  decodeXmlEntities,
  discoverFeedUrl,
  isPrereleaseTag,
  parseFeed,
  parseGithubInput,
  stripHtml,
  FeedError,
} from "@/lib/following/feeds"

const GITHUB_ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en-US">
  <id>tag:github.com,2008:https://github.com/vercel/next.js/releases</id>
  <link type="text/html" rel="alternate" href="https://github.com/vercel/next.js/releases"/>
  <title>Release notes from next.js</title>
  <updated>2026-12-09T23:18:05Z</updated>
  <entry>
    <id>tag:github.com,2008:Repository/70107786/v16.6.0-canary.11</id>
    <updated>2026-12-09T23:44:44Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/vercel/next.js/releases/tag/v16.6.0-canary.11"/>
    <title>v16.6.0-canary.11</title>
    <content type="html">&lt;p&gt;Core &amp;amp; more&lt;/p&gt;</content>
    <author><name>next-js-bot[bot]</name></author>
  </entry>
  <entry>
    <id>tag:github.com,2008:Repository/70107786/v16.5.2</id>
    <updated>2026-12-01T10:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/vercel/next.js/releases/tag/v16.5.2"/>
    <title>v16.5.2</title>
    <content type="html">&lt;p&gt;Stable release&lt;/p&gt;</content>
  </entry>
</feed>`

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
  <title>示例博客</title>
  <link>https://example.com/</link>
  <item>
    <title><![CDATA[第一篇 & 更多]]></title>
    <link>https://example.com/posts/1</link>
    <guid isPermaLink="false">post-1</guid>
    <pubDate>Wed, 10 Dec 2026 08:00:00 GMT</pubDate>
    <description><![CDATA[<p>正文 &quot;引用&quot;</p>]]></description>
  </item>
  <item>
    <title>第二篇</title>
    <link>https://example.com/posts/2</link>
    <pubDate>Thu, 11 Dec 2026 09:00:00 GMT</pubDate>
  </item>
</channel>
</rss>`

describe("parseFeed: GitHub releases atom", () => {
  it("解析 entry 的 id/title/link/时间", () => {
    const feed = parseFeed(GITHUB_ATOM)
    expect(feed.title).toBe("Release notes from next.js")
    expect(feed.items).toHaveLength(2)
    expect(feed.items[0]).toEqual({
      id: "tag:github.com,2008:Repository/70107786/v16.6.0-canary.11",
      title: "v16.6.0-canary.11",
      url: "https://github.com/vercel/next.js/releases/tag/v16.6.0-canary.11",
      publishedAt: "2026-12-09T23:44:44.000Z",
      summary: "Core & more",
    })
    expect(feed.items[1].title).toBe("v16.5.2")
  })

  it("非 XML 内容抛 invalid-feed", () => {
    expect(() => parseFeed("<html><body>not a feed</body></html>")).toThrow(FeedError)
  })

  it("带 BOM 或首部空白的 feed 能解析", () => {
    const feed = parseFeed(`\uFEFF\n${RSS}`)
    expect(feed.title).toBe("示例博客")
    expect(feed.items).toHaveLength(2)
  })

  it("非法数字实体不再使整个解析崩溃", () => {
    const xml = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>实体测试</title>
<item><guid>e1</guid><title>标题 &#xFFFFFFFF; 继续</title><link>https://example.com/e1</link></item>
</channel></rss>`
    const feed = parseFeed(xml)
    expect(feed.items[0].title).toBe("标题 继续")
  })
})

describe("parseFeed: RSS 2.0", () => {
  it("解析 guid/link 降级与 CDATA", () => {
    const feed = parseFeed(RSS)
    expect(feed.title).toBe("示例博客")
    expect(feed.items).toHaveLength(2)
    expect(feed.items[0]).toEqual({
      id: "post-1",
      title: "第一篇 & 更多",
      url: "https://example.com/posts/1",
      publishedAt: "2026-12-10T08:00:00.000Z",
      summary: '正文 "引用"',
    })
    // 无 guid 时用 link 作为唯一标识
    expect(feed.items[1].id).toBe("https://example.com/posts/2")
  })
})

describe("预发布 tag 判断", () => {
  it.each([
    ["v16.6.0-canary.11", true],
    ["v1.2.3-rc.1", true],
    ["v1.2.3-beta", true],
    ["1.2.0-alpha.3", true],
    ["v1.2.3", false],
    ["v2026.1.0", false],
    ["2026.12.11", false],
  ])("%s -> %s", (tag, expected) => {
    expect(isPrereleaseTag(tag)).toBe(expected)
  })
})

describe("GitHub 输入解析", () => {
  it.each([
    ["vercel/next.js", { owner: "vercel", repo: "next.js" }],
    ["https://github.com/vercel/next.js", { owner: "vercel", repo: "next.js" }],
    ["https://github.com/vercel/next.js/releases", { owner: "vercel", repo: "next.js" }],
    ["https://github.com/vercel/next.js/releases.atom", { owner: "vercel", repo: "next.js" }],
  ])("%s", (input, expected) => {
    expect(parseGithubInput(input)).toEqual(expected)
  })

  it("非法输入返回 null", () => {
    expect(parseGithubInput("not a repo")).toBeNull()
    expect(parseGithubInput("https://example.com/foo/bar")).toBeNull()
    expect(parseGithubInput("")).toBeNull()
  })
})

describe("RSS 自动发现", () => {
  it("相对地址基于页面地址解析", () => {
    const html = `<html><head><link rel="alternate" type="application/rss+xml" title="Feed" href="/feed.xml"></head><body></body></html>`
    expect(discoverFeedUrl(html, "https://example.com/blog/")).toBe("https://example.com/feed.xml")
  })

  it("绝对地址直接返回", () => {
    const html = `<html><head><link rel="alternate" type="application/atom+xml" href="https://cdn.example.com/atom.xml"></head></html>`
    expect(discoverFeedUrl(html, "https://example.com/")).toBe("https://cdn.example.com/atom.xml")
  })

  it("找不到返回 null", () => {
    expect(discoverFeedUrl("<html><head></head></html>", "https://example.com/")).toBeNull()
  })
})

describe("文本工具", () => {
  it("decodeXmlEntities 处理命名与数字实体", () => {
    expect(decodeXmlEntities("&amp;&lt;&gt;&quot;&apos;&#65;&#x42;")).toBe('&<>"\'AB')
  })

  it("stripHtml 去标签、保留换行", () => {
    expect(stripHtml("<p>第一段</p><p>第二段</p>")).toBe("第一段\n第二段")
  })
})
