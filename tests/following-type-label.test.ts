import { describe, expect, it } from "vitest"
import { followingTypeLabel } from "@/lib/following/type-label"
import { rsshubRoute } from "@/lib/following/rsshub"
import {
  RSSHUB_SOURCE_CATEGORIES,
  RSSHUB_SOURCES,
  rsshubCategoryOf,
} from "@/lib/following/rsshub-sources"
import { RETIRED_RSSHUB_TARGETS } from "@/lib/following/retired-sources"
import { RSSHUB_TARGETS } from "@/lib/db/schema/followings"
import type { FollowingType, RssHubTarget } from "@/lib/db/schema/followings"

function item(
  type: FollowingType,
  rsshubTarget: RssHubTarget | null = null,
  sourceUrl = "https://example.com/feed.xml",
) {
  return { type, rsshubTarget, sourceUrl }
}

const CATEGORY_LABELS = new Map(RSSHUB_SOURCE_CATEGORIES.map((c) => [c.key, c.label]))

function categoryLabelOf(target: RssHubTarget): string | null {
  const category = rsshubCategoryOf(target)
  return category ? (CATEGORY_LABELS.get(category) ?? null) : null
}

describe("followingTypeLabel：按存储的类型显示", () => {
  it("type=github 显示 GitHub", () => {
    expect(followingTypeLabel(item("github"))).toBe("GitHub")
    expect(
      followingTypeLabel(item("github", null, "https://github.com/vercel/next.js/releases.atom")),
    ).toBe("GitHub")
  })

  it("type=rss 显示 RSS，不看源地址", () => {
    expect(followingTypeLabel(item("rss", null, "https://sspai.com/feed"))).toBe("RSS")
    expect(followingTypeLabel(item("rss", null, "https://example.com/index.xml"))).toBe("RSS")
    expect(
      followingTypeLabel(
        item("rss", null, "https://www.youtube.com/feeds/videos.xml?channel_id=UC_x"),
      ),
    ).toBe("RSS")
    expect(followingTypeLabel(item("rss"))).toBe("RSS")
  })

  it("生产里的两条老 RSS 关注显示 RSS，不再显示 Telegram", () => {
    expect(
      followingTypeLabel(
        item("rss", null, "https://rsshub.example.com/telegram/channel/landiansub"),
      ),
    ).toBe("RSS")
    expect(
      followingTypeLabel(
        item("rss", null, "https://rsshub.example.com/telegram/channel/resetnowai"),
      ),
    ).toBe("RSS")
    expect(followingTypeLabel(item("rss", null, "/telegram/channel/landiansub"))).toBe("RSS")
    expect(followingTypeLabel(item("rss", null, "/youtube/user/@LinusTechTips"))).toBe("RSS")
  })
})

describe("followingTypeLabel：type=rsshub 按目标显示", () => {
  it("Telegram 与 YouTube 显示精简名", () => {
    expect(
      followingTypeLabel(item("rsshub", "telegram", rsshubRoute("telegram", "@landiansub"))),
    ).toBe("Telegram")
    expect(
      followingTypeLabel(
        item("rsshub", "youtube", rsshubRoute("youtube", "UC_x5XG1OV2P6uZZ5FSM9Ttw")),
      ),
    ).toBe("YouTube")
  })

  it("三类来源显示分类名", () => {
    expect(followingTypeLabel(item("rsshub", "appstore", rsshubRoute("appstore", "id310633997 us")))).toBe(
      "应用更新",
    )
    expect(followingTypeLabel(item("rsshub", "hko", ""))).toBe("天气预警")
    expect(followingTypeLabel(item("rsshub", "bbc", rsshubRoute("bbc", "world-asia")))).toBe("新闻")
  })

  it("所有来源按元数据归类，仅 Telegram / YouTube 显示平台名", () => {
    for (const target of RSSHUB_TARGETS) {
      expect(followingTypeLabel(item("rsshub", target))).toBe(
        categoryLabelOf(target) ?? (target === "telegram" ? "Telegram" : "YouTube"),
      )
    }
    for (const source of RSSHUB_SOURCES) {
      const label = categoryLabelOf(source.target)
      expect(label).not.toBeNull()
      expect(followingTypeLabel(item("rsshub", source.target))).toBe(label)
    }
  })

  it("已下线来源显示「已下线来源」", () => {
    for (const target of RETIRED_RSSHUB_TARGETS) {
      expect(followingTypeLabel(item("rsshub", target as RssHubTarget))).toBe("已下线来源")
    }
  })

  it("目标缺失时退回 RSSHub", () => {
    expect(followingTypeLabel(item("rsshub", null, "/unknown/route"))).toBe("RSSHub")
  })
})

describe("followingTypeLabel：桌面端与移动端共用", () => {
  it("同一入参取值一致", () => {
    const legacy = item("rss", null, "https://rsshub.example.com/telegram/channel/landiansub")
    const telegram = item("rsshub", "telegram", rsshubRoute("telegram", "@landiansub"))
    expect(followingTypeLabel(legacy)).toBe("RSS")
    expect(followingTypeLabel(telegram)).toBe("Telegram")
  })
})
