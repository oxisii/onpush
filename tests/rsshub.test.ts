import { describe, expect, it } from "vitest"
import {
  buildRsshubUrl,
  normalizeRsshubBaseUrl,
  parseTelegramChannel,
  parseYouTubeInput,
  rsshubRoute,
} from "@/lib/following/rsshub"
import { isRsshubTargetUnavailable, selectableRsshubSources } from "@/lib/following/rsshub-sources"

const UC_ID = "UCXuqSBlHAE6Xw-yeJA0Tunw" // 24 位，UC 开头

describe("Telegram 路由", () => {
  it("频道名去 @ 后走 /telegram/channel", () => {
    expect(parseTelegramChannel("@durov")).toBe("/telegram/channel/durov")
    expect(parseTelegramChannel("durov")).toBe("/telegram/channel/durov")
  })
  it("非法频道名报错明示", () => {
    expect(() => parseTelegramChannel("ab")).toThrow(/Telegram 频道名/)
    expect(() => parseTelegramChannel("has space")).toThrow(/Telegram 频道名/)
    expect(() => parseTelegramChannel("")).toThrow(/Telegram 频道名/)
  })
})

describe("YouTube 路由按输入形态分流", () => {
  it("@handle 与用户名走 /youtube/user", () => {
    expect(parseYouTubeInput("@Google")).toBe("/youtube/user/Google")
    expect(parseYouTubeInput("LinusTechTips")).toBe("/youtube/user/LinusTechTips")
  })
  it("UC 开头 24 位频道 ID 走 /youtube/channel，不走 /youtube/user", () => {
    expect(parseYouTubeInput(UC_ID)).toBe(`/youtube/channel/${UC_ID}`)
  })
  it("UC 开头但不是 24 位：报错明示而不是误走 user 路由", () => {
    expect(() => parseYouTubeInput("UCabc")).toThrow(/24 位/)
  })
  it("频道链接识别", () => {
    expect(parseYouTubeInput("https://www.youtube.com/@Google")).toBe("/youtube/user/Google")
    expect(parseYouTubeInput(`https://www.youtube.com/channel/${UC_ID}`)).toBe(`/youtube/channel/${UC_ID}`)
    expect(parseYouTubeInput("https://www.youtube.com/c/SomeCustom")).toBe("/youtube/c/SomeCustom")
    expect(parseYouTubeInput("https://www.youtube.com/user/SomeUser")).toBe("/youtube/user/SomeUser")
    expect(parseYouTubeInput(`https://www.youtube.com/feeds/videos.xml?channel_id=${UC_ID}`)).toBe(
      `/youtube/channel/${UC_ID}`,
    )
  })
  it("无效输入报错明示", () => {
    expect(() => parseYouTubeInput("not a handle!!")).toThrow()
    expect(() => parseYouTubeInput("https://example.com/foo")).toThrow(/youtube\.com/)
    expect(() => parseYouTubeInput("")).toThrow()
  })
})

describe("rsshubRoute 分发", () => {
  it("按目标分发", () => {
    expect(rsshubRoute("telegram", "durov")).toBe("/telegram/channel/durov")
    expect(rsshubRoute("youtube", UC_ID)).toBe(`/youtube/channel/${UC_ID}`)
  })
})

describe("buildRsshubUrl 拼接", () => {
  it("无密钥时只有 base + 路由", () => {
    expect(buildRsshubUrl("https://rsshub.example.com", "/telegram/channel/durov")).toBe(
      "https://rsshub.example.com/telegram/channel/durov",
    )
  })
  it("有密钥时追加 ?key=，base 末尾斜杠被去掉", () => {
    expect(buildRsshubUrl("https://rsshub.example.com/", "/telegram/channel/durov", "s3cret")).toBe(
      "https://rsshub.example.com/telegram/channel/durov?key=s3cret",
    )
  })
  it("已有查询参数时用 &key=", () => {
    expect(buildRsshubUrl("https://r.example.com", "/youtube/user/x?filter=a", "k")).toBe(
      "https://r.example.com/youtube/user/x?filter=a&key=k",
    )
  })
  it("密钥做 URL 编码", () => {
    expect(buildRsshubUrl("https://r.example.com", "/x", "a b&c")).toBe(
      "https://r.example.com/x?key=a%20b%26c",
    )
  })
})

describe("normalizeRsshubBaseUrl", () => {
  it("补 https 协议并去掉末尾斜杠", () => {
    expect(normalizeRsshubBaseUrl("rsshub.example.com/")).toBe("https://rsshub.example.com")
    expect(normalizeRsshubBaseUrl("http://localhost:1888/")).toBe("http://localhost:1888")
  })
  it("非法地址报错", () => {
    expect(() => normalizeRsshubBaseUrl("")).toThrow(/实例地址/)
    expect(() => normalizeRsshubBaseUrl("ftp://x.com")).toThrow(/http\/https/)
  })
})

describe("三类来源路由拼接", () => {
  it("App Store：手动国家 + App ID，纯数字 ID 补 id 前缀", () => {
    expect(rsshubRoute("appstore", "id310633997 us")).toBe("/apple/apps/update/us/id310633997")
    expect(rsshubRoute("appstore", "310633997 cn")).toBe("/apple/apps/update/cn/id310633997")
    expect(rsshubRoute("appstore", "id310633997")).toBe("/apple/apps/update/us/id310633997")
  })
  it("App Store：粘贴应用链接自动解析国家 + ID，手动国家可覆盖", () => {
    expect(rsshubRoute("appstore", "https://apps.apple.com/us/app/whatsapp-messenger/id310633997")).toBe(
      "/apple/apps/update/us/id310633997",
    )
    expect(
      rsshubRoute("appstore", "https://apps.apple.com/us/app/id310633997 hk"),
    ).toBe("/apple/apps/update/hk/id310633997")
    expect(() => rsshubRoute("appstore", "https://example.com/app/id123")).toThrow(/App Store 链接/)
    expect(() => rsshubRoute("appstore", "abc us")).toThrow(/App ID/)
    expect(() => rsshubRoute("appstore", "id123 usa")).toThrow(/国家\/地区/)
  })
  it("APKPure：包名 + 地区默认 en", () => {
    expect(rsshubRoute("apkpure", "com.tencent.mm")).toBe("/apkpure/versions/com.tencent.mm/en")
    expect(rsshubRoute("apkpure", "com.tencent.mm jp")).toBe("/apkpure/versions/com.tencent.mm/jp")
    expect(() => rsshubRoute("apkpure", "")).toThrow(/包名/)
    expect(() => rsshubRoute("apkpure", "bad.pkg!")).toThrow(/包名/)
  })
  it("Firefox：平台默认 desktop，非法平台报错", () => {
    expect(rsshubRoute("firefox", "")).toBe("/firefox/release/desktop")
    expect(rsshubRoute("firefox", "android")).toBe("/firefox/release/android")
    expect(() => rsshubRoute("firefox", "ios")).toThrow(/平台/)
  })
  it("IPSW.me：固件类型 + 设备型号", () => {
    expect(rsshubRoute("ipsw", "ipsws iPhone11,8")).toBe("/ipsw/index/ipsws/iPhone11,8")
    expect(rsshubRoute("ipsw", "otas iPad8,11")).toBe("/ipsw/index/otas/iPad8,11")
    expect(() => rsshubRoute("ipsw", "xxx iPhone11,8")).toThrow(/固件类型/)
    expect(() => rsshubRoute("ipsw", "ipsws")).toThrow(/设备型号/)
  })
  it("MIUI：设备代号 + 版本类型 + 地区默认 release/cn", () => {
    expect(rsshubRoute("miui", "aries")).toBe("/miui/firmware/aries/release/cn")
    expect(rsshubRoute("miui", "aries dev global")).toBe("/miui/firmware/aries/dev/global")
    expect(() => rsshubRoute("miui", "")).toThrow(/设备代号/)
  })
  it("无字段来源：固定路由", () => {
    expect(rsshubRoute("androidsdk", "")).toBe("/android/platform-tools-releases")
    expect(rsshubRoute("hko", "")).toBe("/hko/earthquake")
    expect(rsshubRoute("tqyb", "")).toBe("/tqyb/sncsyjxh")
    expect(rsshubRoute("typhoon121", "")).toBe("/121/weatherLive")
    expect(rsshubRoute("engadget", "")).toBe("/engadget")
  })
  it("日本气象厅：daily / monthly，默认 daily", () => {
    expect(rsshubRoute("jma", "")).toBe("/jma/wxchart/daily")
    expect(rsshubRoute("jma", "monthly")).toBe("/jma/wxchart/monthly")
    expect(() => rsshubRoute("jma", "yearly")).toThrow(/天气图/)
  })
  it("Outage.Report：服务名 + 可选阈值", () => {
    expect(rsshubRoute("outagereport", "verizon-wireless")).toBe("/outagereport/verizon-wireless")
    expect(rsshubRoute("outagereport", "verizon-wireless 5")).toBe("/outagereport/verizon-wireless/5")
    expect(() => rsshubRoute("outagereport", "bad_name!")).toThrow(/服务名/)
    expect(() => rsshubRoute("outagereport", "verizon-wireless abc")).toThrow(/阈值/)
  })
  it("BBC：栏目，top 还原为空走 /bbc", () => {
    expect(rsshubRoute("bbc", "top")).toBe("/bbc")
    expect(rsshubRoute("bbc", "")).toBe("/bbc")
    expect(rsshubRoute("bbc", "world-asia")).toBe("/bbc/world-asia")
    expect(() => rsshubRoute("bbc", "bad_site!")).toThrow(/栏目/)
  })
  it("路透：分类必填 + 子专题可选", () => {
    expect(rsshubRoute("reuters", "world")).toBe("/reuters/world")
    expect(rsshubRoute("reuters", "business aerospace-defense")).toBe("/reuters/business/aerospace-defense")
    expect(() => rsshubRoute("reuters", "")).toThrow(/分类/)
    expect(() => rsshubRoute("reuters", "sports")).toThrow(/分类/)
  })
  it("9To5：子站必填 + 标签可选", () => {
    expect(rsshubRoute("9to5", "mac")).toBe("/9to5/mac")
    expect(rsshubRoute("9to5", "toys aapl")).toBe("/9to5/toys/aapl")
    expect(() => rsshubRoute("9to5", "windows")).toThrow(/子站/)
  })
  it("NHK：语言默认 en", () => {
    expect(rsshubRoute("nhk", "")).toBe("/nhk/news/en")
    expect(rsshubRoute("nhk", "zh")).toBe("/nhk/news/zh")
    expect(() => rsshubRoute("nhk", "xx")).toThrow(/语言/)
  })
})

describe("实测不可用来源", () => {
  it("上游反爬/下线/无数据的来源标记不可用", () => {
    for (const target of ["apkpure", "ipsw", "miui", "typhoon121", "outagereport"] as const) {
      expect(isRsshubTargetUnavailable(target)).toBe(true)
    }
    expect(isRsshubTargetUnavailable("appstore")).toBe(false)
    expect(isRsshubTargetUnavailable("bbc")).toBe(false)
  })

  it("可新建列表里没有不可用来源", () => {
    expect(selectableRsshubSources("app-update").map((s) => s.target)).toEqual([
      "appstore",
      "firefox",
      "androidsdk",
    ])
    expect(selectableRsshubSources("weather").map((s) => s.target)).toEqual(["hko", "jma", "tqyb"])
    expect(selectableRsshubSources("news").map((s) => s.target)).toEqual([
      "bbc",
      "reuters",
      "engadget",
      "9to5",
      "nhk",
    ])
  })
})
