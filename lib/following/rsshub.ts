/**
 * RSSHub 目标路由拼接：按目标（Telegram 频道 / YouTube 频道 / 三类来源）
 * 与输入形态拼出 RSSHub 路由路径；拉取时再拼上当前实例地址与密钥。密钥只
 * 用于出站请求，不写进任何返回、日志或存储。
 */

import type { RssHubTarget } from "@/lib/db/schema/followings"
import { outboundFetch } from "@/lib/outbound"
import { rsshubSourceDef, splitSourceFields } from "./rsshub-sources"

const TELEGRAM_USERNAME_RE = /^[A-Za-z0-9_]{5,32}$/
const YOUTUBE_CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{22}$/
const YOUTUBE_HANDLE_RE = /^[A-Za-z0-9_.-]{3,30}$/
const YOUTUBE_CUSTOM_SLUG_RE = /^[A-Za-z0-9_.-]{3,30}$/

function fail(message: string): never {
  throw new Error(message)
}

/** Telegram 频道名（去掉 @ 前缀）→ /telegram/channel/:username */
export function parseTelegramChannel(input: string): string {
  const username = input.trim().replace(/^@/, "")
  if (!TELEGRAM_USERNAME_RE.test(username)) {
    fail("请输入有效的 Telegram 频道名（5-32 位字母、数字或下划线，可带 @）")
  }
  return `/telegram/channel/${username}`
}

/**
 * YouTube 输入按形态选路由：
 * - @handle 或用户名 → /youtube/user/:username
 * - UC 开头的 24 位频道 ID（或 youtube.com/channel/UC... 链接）→ /youtube/channel/:id
 * - 自定义网址（youtube.com/c/:slug）→ /youtube/c/:slug
 * 选不出来时报错明示。
 */
export function parseYouTubeInput(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) fail("请输入 YouTube 频道的 @handle、用户名、频道 ID 或频道链接")

  // 链接形态
  if (/^https?:\/\//i.test(trimmed)) {
    let url: URL
    try {
      url = new URL(trimmed)
    } catch {
      fail("请输入有效的 YouTube 链接")
    }
    const host = url.hostname.replace(/^www\./, "")
    if (host !== "youtube.com" && host !== "m.youtube.com" && host !== "youtu.be") {
      fail("请输入 youtube.com 的频道链接")
    }
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent)
    if (parts[0]?.startsWith("@")) {
      const handle = parts[0].slice(1)
      if (!YOUTUBE_HANDLE_RE.test(handle)) fail("链接里的 @handle 无效")
      return `/youtube/user/${handle}`
    }
    if (parts[0] === "channel" && parts[1]) {
      if (!YOUTUBE_CHANNEL_ID_RE.test(parts[1])) fail("链接里的频道 ID 无效（应为 UC 开头的 24 位）")
      return `/youtube/channel/${parts[1]}`
    }
    if (parts[0] === "c" && parts[1]) {
      if (!YOUTUBE_CUSTOM_SLUG_RE.test(parts[1])) fail("链接里的自定义网址无效")
      return `/youtube/c/${parts[1]}`
    }
    if (parts[0] === "user" && parts[1]) {
      if (!YOUTUBE_HANDLE_RE.test(parts[1])) fail("链接里的用户名无效")
      return `/youtube/user/${parts[1]}`
    }
    if (parts[0] === "feeds" && parts[1] === "videos.xml") {
      const channelId = url.searchParams.get("channel_id") ?? ""
      if (!YOUTUBE_CHANNEL_ID_RE.test(channelId)) fail("链接里的 channel_id 无效（应为 UC 开头的 24 位）")
      return `/youtube/channel/${channelId}`
    }
    fail("识别不出这是 YouTube 频道链接（支持 /@handle、/channel/UC...、/c/自定义网址、/user/用户名）")
  }

  // 裸输入形态
  if (trimmed.startsWith("@")) {
    const handle = trimmed.slice(1)
    if (!YOUTUBE_HANDLE_RE.test(handle)) fail("请输入有效的 @handle（3-30 位字母、数字、点、下划线或中划线）")
    return `/youtube/user/${handle}`
  }
  if (YOUTUBE_CHANNEL_ID_RE.test(trimmed)) {
    return `/youtube/channel/${trimmed}`
  }
  if (/^UC[A-Za-z0-9_-]+$/.test(trimmed)) {
    fail("频道 ID 应为 UC 开头的 24 位字符，或改用 @handle / 用户名 / 频道链接")
  }
  if (YOUTUBE_HANDLE_RE.test(trimmed)) {
    return `/youtube/user/${trimmed}`
  }
  fail("请输入 YouTube 的 @handle、用户名、UC 开头的 24 位频道 ID 或频道链接")
}

const APP_STORE_LINK_RE = /^https?:\/\/(?:apps|itunes)\.apple\.com\/([a-z]{2})\/app\/(?:[^/?#]+\/)?(id\d+|\d+)[^\s]*$/i
const APP_ID_RE = /^(?:id)?\d+$/i
const COUNTRY_RE = /^[a-z]{2}$/i
const PKG_RE = /^[a-z0-9][a-z0-9._-]*$/i
const SLUG_RE = /^[a-z0-9][a-z0-9._-]*$/i
const BBC_SITE_RE = /^[a-z0-9-]*$/i
const FIREFOX_PLATFORMS = ["desktop", "android", "beta", "nightly"] as const
const IPSW_PTYPES = ["ipsws", "otas"] as const
const MIUI_TYPES = ["release", "dev"] as const
const MIUI_REGIONS = ["cn", "global"] as const
const JMA_TYPES = ["daily", "monthly"] as const
const REUTERS_CATEGORIES = ["world", "business", "markets", "technology", "legal", "breakingviews", "graphics"] as const
const NINE_TO_FIVE_SUBSITES = ["mac", "google", "toys"] as const
const NHK_LANGS = ["en", "zh", "zt", "ar", "bn", "my", "fr", "hi", "id", "ko", "fa", "pt", "ru", "es", "sw", "th", "tr", "uk", "ur", "vi"] as const

function requireValue(value: string | undefined, message: string): string {
  const v = (value ?? "").trim()
  if (!v) fail(message)
  return v
}

/** App Store：App ID 或应用链接（链接自动解析国家 + ID），国家可手动覆盖 */
function parseAppStore(parts: string[]): string {
  const app = requireValue(parts[0], "请填写 App ID 或 App Store 应用链接")
  const countryInput = (parts[1] ?? "").trim()
  let country = countryInput
  let id = app
  if (/^https?:\/\//i.test(app)) {
    const m = app.match(APP_STORE_LINK_RE)
    if (!m) fail("识别不出这是 App Store 链接（应为 apps.apple.com/:国家/app/.../id数字）")
    if (!country) country = m[1]
    id = m[2]
  }
  if (!APP_ID_RE.test(id)) fail("App ID 应为数字或 id数字（可从应用链接复制）")
  if (!id.toLowerCase().startsWith("id")) id = `id${id}`
  const finalCountry = (country || "us").toLowerCase()
  if (!COUNTRY_RE.test(finalCountry)) fail("国家/地区应为 2 位字母代码（如 cn、us、hk、jp）")
  return `/apple/apps/update/${finalCountry}/${id}`
}

/** APKPure：包名 + 地区（默认 en） */
function parseApkpure(parts: string[]): string {
  const pkg = requireValue(parts[0], "请填写应用包名（如 com.tencent.mm）")
  if (!PKG_RE.test(pkg)) fail("包名格式无效（字母、数字、点、下划线、中划线）")
  const region = (parts[1] ?? "").trim() || "en"
  if (!/^[a-z]{2}(-[a-z]{2})?$/i.test(region)) fail("地区应为 2 位字母代码（如 en、jp）")
  return `/apkpure/versions/${pkg}/${region.toLowerCase()}`
}

/** Firefox：平台（默认 desktop） */
function parseFirefox(parts: string[]): string {
  const platform = (parts[0] ?? "").trim() || "desktop"
  if (!(FIREFOX_PLATFORMS as readonly string[]).includes(platform)) {
    fail(`平台应为 ${FIREFOX_PLATFORMS.join(" / ")}`)
  }
  return `/firefox/release/${platform}`
}

/** IPSW.me：固件类型 + 设备型号 */
function parseIpsw(parts: string[]): string {
  const ptype = requireValue(parts[0], "请选择固件类型")
  if (!(IPSW_PTYPES as readonly string[]).includes(ptype)) fail("固件类型应为 ipsws 或 otas")
  const pname = requireValue(parts[1], "请填写设备型号（如 iPhone11,8）")
  if (!/^[A-Za-z0-9,._-]+$/.test(pname)) fail("设备型号格式无效")
  return `/ipsw/index/${ptype}/${pname}`
}

/** MIUI：设备代号 + 版本类型（默认稳定版）+ 地区（默认 cn） */
function parseMiui(parts: string[]): string {
  const device = requireValue(parts[0], "请填写设备代号（如 aries）")
  if (!SLUG_RE.test(device)) fail("设备代号格式无效（字母、数字、下划线、中划线）")
  const type = (parts[1] ?? "").trim() || "release"
  if (!(MIUI_TYPES as readonly string[]).includes(type)) fail("版本类型应为 release（稳定版）或 dev（开发版）")
  const region = (parts[2] ?? "").trim() || "cn"
  if (!(MIUI_REGIONS as readonly string[]).includes(region)) fail("地区应为 cn 或 global")
  return `/miui/firmware/${device}/${type}/${region}`
}

/** Outage.Report：服务名 + 阈值（可选） */
function parseOutageReport(parts: string[]): string {
  const name = requireValue(parts[0], "请填写服务名（与 outage.report 网址上的拼写一致，如 verizon-wireless）")
  if (!SLUG_RE.test(name)) fail("服务名格式无效（小写字母、数字、中划线）")
  let route = `/outagereport/${name}`
  const count = (parts[1] ?? "").trim()
  if (count) {
    if (!/^\d+$/.test(count)) fail("阈值应为数字")
    route += `/${count}`
  }
  return route
}

/** BBC：栏目（top / 留空为头条） */
function parseBbc(parts: string[]): string {
  let site = (parts[0] ?? "").trim().toLowerCase()
  if (site === "top") site = ""
  if (site && !BBC_SITE_RE.test(site)) fail("栏目格式无效（小写字母、数字、中划线，如 world-asia）")
  return site ? `/bbc/${site}` : "/bbc"
}

/** 路透：分类 + 子专题（可选） */
function parseReuters(parts: string[]): string {
  const category = requireValue(parts[0], "请选择分类")
  if (!(REUTERS_CATEGORIES as readonly string[]).includes(category)) {
    fail(`分类应为 ${REUTERS_CATEGORIES.join(" / ")}`)
  }
  let route = `/reuters/${category}`
  const topic = (parts[1] ?? "").trim()
  if (topic) {
    if (!SLUG_RE.test(topic)) fail("子专题格式无效（小写字母、数字、中划线）")
    route += `/${topic}`
  }
  return route
}

/** 9To5：子站 + 标签（可选） */
function parse9to5(parts: string[]): string {
  const subsite = requireValue(parts[0], "请选择子站")
  if (!(NINE_TO_FIVE_SUBSITES as readonly string[]).includes(subsite)) fail("子站应为 mac / google / toys")
  let route = `/9to5/${subsite}`
  const tag = (parts[1] ?? "").trim()
  if (tag) {
    if (!SLUG_RE.test(tag)) fail("标签格式无效（小写字母、数字、中划线）")
    route += `/${tag}`
  }
  return route
}

/** NHK：语言（默认 en） */
function parseNhk(parts: string[]): string {
  const lang = (parts[0] ?? "").trim().toLowerCase() || "en"
  if (!(NHK_LANGS as readonly string[]).includes(lang)) fail("语言代码无效（如 en、zh、zt）")
  return `/nhk/news/${lang}`
}

/** JMA：天气图类型（默认 daily） */
function parseJma(parts: string[]): string {
  const type = (parts[0] ?? "").trim() || "daily"
  if (!(JMA_TYPES as readonly string[]).includes(type)) fail("天气图类型应为 daily（实时）或 monthly（月报）")
  return `/jma/wxchart/${type}`
}

const SIMPLE_ROUTES: Partial<Record<RssHubTarget, string>> = {
  androidsdk: "/android/platform-tools-releases",
  hko: "/hko/earthquake",
  tqyb: "/tqyb/sncsyjxh",
  typhoon121: "/121/weatherLive",
  engadget: "/engadget",
}

const SOURCE_PARSERS: Partial<Record<RssHubTarget, (parts: string[]) => string>> = {
  appstore: parseAppStore,
  apkpure: parseApkpure,
  firefox: parseFirefox,
  ipsw: parseIpsw,
  miui: parseMiui,
  jma: parseJma,
  outagereport: parseOutageReport,
  bbc: parseBbc,
  reuters: parseReuters,
  "9to5": parse9to5,
  nhk: parseNhk,
}

/** 按目标把用户输入拼成 RSSHub 路由路径；输入无效时抛出带明示的错误 */
export function rsshubRoute(target: RssHubTarget, input: string): string {
  switch (target) {
    case "telegram":
      return parseTelegramChannel(input)
    case "youtube":
      return parseYouTubeInput(input)
  }
  const simple = SIMPLE_ROUTES[target]
  if (simple) return simple
  const parser = SOURCE_PARSERS[target]
  const def = rsshubSourceDef(target)
  if (!parser || !def) fail("未知的 RSSHub 追踪目标")
  return parser(splitSourceFields(def, input))
}

/** 规范化实例地址：允许不带协议（默认 https），必须是 http/https 的有效 URL，去掉末尾斜杠 */
export function normalizeRsshubBaseUrl(input: string): string {
  let trimmed = input.trim()
  if (!trimmed) fail("请填写 RSSHub 实例地址")
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    fail("RSSHub 实例地址仅支持 http/https")
  }
  if (!/^https?:\/\//i.test(trimmed)) trimmed = `https://${trimmed}`
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    fail("RSSHub 实例地址无效（如 https://rsshub.example.com）")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    fail("RSSHub 实例地址仅支持 http/https")
  }
  if (!url.hostname) fail("RSSHub 实例地址无效（如 https://rsshub.example.com）")
  return url.toString().replace(/\/+$/, "")
}

/**
 * 拼完整拉取地址：<base><路由>，配了密钥则追加 ?key=（已有查询参数时用 &key=）。
 * base 统一走 normalizeRsshubBaseUrl 归一化（去首尾空格、去尾部斜杠、补协议头），
 * 保证 base 与路由之间只有一个斜杠。拉取与健康检查都走这条路径。
 * 密钥只出现在出站请求里，调用方不得把返回值写进日志或接口返回。
 */
export function buildRsshubUrl(baseUrl: string, route: string, accessKey?: string | null): string {
  const base = normalizeRsshubBaseUrl(baseUrl)
  const path = route.startsWith("/") ? route : `/${route}`
  let url = `${base}${path}`
  if (accessKey) {
    url += `${url.includes("?") ? "&" : "?"}key=${encodeURIComponent(accessKey)}`
  }
  return url
}

interface RsshubTestResult {
  ok: boolean
  /** HTTP 状态码（连不上时为 null） */
  status: number | null
  message: string
}

const HEALTHZ_TIMEOUT_MS = 10_000

/** 测试连接：GET <base>/healthz（带密钥）。返回信息不含密钥与带密钥的完整地址 */
export async function testRsshubInstance(baseUrl: string, accessKey?: string | null): Promise<RsshubTestResult> {
  const base = normalizeRsshubBaseUrl(baseUrl)
  const healthz = buildRsshubUrl(base, "/healthz", accessKey)
  let response: Response
  try {
    response = await outboundFetch(healthz, {
      headers: { "user-agent": "OnPush-Following/1.0 (+https://push.outtw.com)" },
      signal: AbortSignal.timeout(HEALTHZ_TIMEOUT_MS),
    })
  } catch (error) {
    const reason = error instanceof Error && error.name === "TimeoutError" ? "连接超时" : "无法连接到该实例"
    return { ok: false, status: null, message: `${reason}（${base}/healthz）` }
  }
  if (response.ok) {
    return { ok: true, status: response.status, message: "连接成功" }
  }
  if (response.status === 401 || response.status === 403) {
    return { ok: false, status: response.status, message: `实例返回 ${response.status}：密钥无效或该路由需要密钥` }
  }
  return { ok: false, status: response.status, message: `实例返回 HTTP ${response.status}` }
}
