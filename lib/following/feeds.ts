/**
 * 追踪（Following）feed 拉取与解析：GitHub releases.atom 与 RSS/Atom 订阅。
 * 零依赖手写解析，只拉取用户提供的 feed 地址，支持条件请求（ETag/Last-Modified）。
 */

import { outboundFetch, OutboundError } from "@/lib/outbound"
import { readBodyLimited, HttpBodyLimitError, FEED_BODY_LIMIT_BYTES } from "@/lib/http-body"

export interface FeedItem {
  /** 条目唯一标识：GitHub 取 release entry id（含 tag），RSS 取 guid/link */
  id: string
  title: string
  url: string
  /** ISO 时间，解析不出为 null */
  publishedAt: string | null
  /** 纯文本摘要（已去 HTML、截断） */
  summary: string
}

export interface ParsedFeed {
  title: string
  items: FeedItem[]
}

export class FeedError extends Error {
  httpStatus: number | null
  code: "not-found" | "gone" | "fetch-failed" | "invalid-feed" | "no-feed-found"

  constructor(
    code: FeedError["code"],
    message: string,
    httpStatus: number | null = null,
  ) {
    super(message)
    this.code = code
    this.httpStatus = httpStatus
  }
}

const FETCH_TIMEOUT_MS = 15_000
const MAX_FEED_ITEMS = 200
const MAX_SUMMARY_LENGTH = 500

// ---------- 文本与 XML 基础工具 ----------

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
}

export function decodeXmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => safeFromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => safeFromCodePoint(parseInt(dec, 10)))
    .replace(/&(\w+);/g, (match, name: string) => NAMED_ENTITIES[name] ?? match)
}

function safeFromCodePoint(code: number): string {
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return ""
  try {
    return String.fromCodePoint(code)
  } catch {
    return ""
  }
}

/** 提取第一个 tag 的内部文本（含 CDATA、实体解码），找不到返回 null */
function extractTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"))
  if (!match) return null
  return decodeXmlEntities(
    match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim(),
  )
}

/** 提取 tag 的属性值，找不到返回 null */
function extractAttr(xml: string, tag: string, attr: string): string | null {
  const match = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>`, "i"))
  if (!match) return null
  const attrMatch = match[0].match(new RegExp(`${attr}\\s*=\\s*"([^"]*)"`, "i"))
    ?? match[0].match(new RegExp(`${attr}\\s*=\\s*'([^']*)'`, "i"))
  if (!attrMatch) return null
  return decodeXmlEntities(attrMatch[1])
}

export function stripHtml(html: string): string {
  return decodeXmlEntities(html)
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n\s*\n+/g, "\n")
    .trim()
}

export function truncate(text: string, maxLength = MAX_SUMMARY_LENGTH): string {
  if (text.length <= maxLength) return text
  return `${text.slice(0, maxLength)}…`
}

// ---------- GitHub ----------

const GITHUB_REPO_RE = /^([\w.-]+)\/([\w.-]+)$/

/** 解析用户输入的 GitHub 仓库：`owner/repo` 或 github.com 链接；非法返回 null */
export function parseGithubInput(input: string): { owner: string; repo: string } | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  if (GITHUB_REPO_RE.test(trimmed)) {
    const [owner, repo] = trimmed.split("/")
    return { owner, repo: repo.replace(/\.git$/, "") }
  }
  try {
    const url = new URL(trimmed)
    if (url.hostname !== "github.com" && url.hostname !== "www.github.com") return null
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent)
    if (parts.length < 2) return null
    const [owner, repoRaw] = parts
    // releases / releases.atom / tree / tags 等后缀忽略
    const repo = repoRaw?.replace(/\.git$/, "")
    if (!owner || !repo || !GITHUB_REPO_RE.test(`${owner}/${repo}`)) return null
    return { owner, repo }
  } catch {
    return null
  }
}

export function githubReleasesAtomUrl(owner: string, repo: string): string {
  return `https://github.com/${owner}/${repo}/releases.atom`
}

/**
 * GitHub releases.atom 不带 prerelease 标记，按 tag 里的语义化版本预发布段判断
 * （如 v1.2.3-rc.1、v1.2.3-beta、v16.6.0-canary.11）。
 */
const PRERELEASE_TAG_RE =
  /-\d*[a-zA-Z][\w.]*(?:\.\d+)*\s*$/

export function isPrereleaseTag(tag: string): boolean {
  return PRERELEASE_TAG_RE.test(tag.trim())
}

// ---------- RSS/Atom 解析 ----------

function atomEntryLink(entryXml: string): string {
  const linkTags = entryXml.match(/<link(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/link>)/gi) ?? []
  let fallback = ""
  for (const linkTag of linkTags) {
    const href = extractAttr(linkTag, "link", "href")
    if (!href) continue
    const rel = extractAttr(linkTag, "link", "rel")
    if (!rel || rel === "alternate") return href
    if (!fallback) fallback = href
  }
  return fallback
}

function parseAtom(xml: string): ParsedFeed {
  const firstEntry = xml.search(/<entry[\s>]/i)
  const head = firstEntry === -1 ? xml : xml.slice(0, firstEntry)
  const feedTitle = extractTag(head, "title") ?? ""
  const items: FeedItem[] = []
  const entryRe = /<entry[\s>][\s\S]*?<\/entry>/gi
  let match: RegExpExecArray | null
  while ((match = entryRe.exec(xml)) !== null) {
    const entry = match[0]
    const url = atomEntryLink(entry)
    const id = extractTag(entry, "id") ?? url
    if (!id) continue
    const title = stripHtml(extractTag(entry, "title") ?? "")
    const publishedAt = extractTag(entry, "published") ?? extractTag(entry, "updated")
    const content = extractTag(entry, "content") ?? extractTag(entry, "summary") ?? ""
    items.push({
      id,
      title,
      url,
      publishedAt: toIsoOrNull(publishedAt),
      summary: truncate(stripHtml(content)),
    })
    if (items.length >= MAX_FEED_ITEMS) break
  }
  return { title: feedTitle, items }
}

function parseRss(xml: string): ParsedFeed {
  const firstItem = xml.search(/<item[\s>]/i)
  const head = firstItem === -1 ? xml : xml.slice(0, firstItem)
  const feedTitle = extractTag(head, "title") ?? ""
  const items: FeedItem[] = []
  const itemRe = /<item[\s>][\s\S]*?<\/item>/gi
  let match: RegExpExecArray | null
  while ((match = itemRe.exec(xml)) !== null) {
    const item = match[0]
    const guid = extractTag(item, "guid")
    const link = extractTag(item, "link") ?? ""
    const id = guid || link
    if (!id) continue
    const title = stripHtml(extractTag(item, "title") ?? "")
    const description = extractTag(item, "description") ?? extractTag(item, "content:encoded") ?? ""
    const pubDate = extractTag(item, "pubDate") ?? extractTag(item, "dc:date") ?? extractTag(item, "published")
    items.push({
      id,
      title,
      url: link,
      publishedAt: toIsoOrNull(pubDate),
      summary: truncate(stripHtml(description)),
    })
    if (items.length >= MAX_FEED_ITEMS) break
  }
  return { title: feedTitle, items }
}

function toIsoOrNull(value: string | null): string | null {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

export function parseFeed(xml: string): ParsedFeed {
  const trimmed = xml.replace(/^[\uFEFF\s]*/, "").replace(/<!--[\s\S]*?-->/g, "").trim()
  if (!trimmed.startsWith("<")) {
    throw new FeedError("invalid-feed", "内容不是有效的 RSS/Atom 订阅")
  }
  if (/<feed[\s>]/i.test(trimmed) && /<entry[\s>]/i.test(trimmed)) return parseAtom(trimmed)
  if (/<rss[\s>]/i.test(trimmed) || /<item[\s>]/i.test(trimmed)) return parseRss(trimmed)
  if (/<rdf:RDF[\s>]/i.test(trimmed)) return parseRss(trimmed)
  throw new FeedError("invalid-feed", "内容不是有效的 RSS/Atom 订阅")
}

// ---------- RSS 地址发现（贴站点首页时） ----------

/** 从 HTML 里找 <link rel="alternate" type="application/rss+xml|atom+xml">，找不到返回 null */
export function discoverFeedUrl(html: string, pageUrl: string): string | null {
  const linkRe = /<link\b[^>]*>/gi
  let match: RegExpExecArray | null
  while ((match = linkRe.exec(html)) !== null) {
    const tag = match[0]
    const rel = (extractAttr(tag, "link", "rel") ?? "").toLowerCase()
    const type = (extractAttr(tag, "link", "type") ?? "").toLowerCase()
    if (!rel.split(/\s+/).includes("alternate")) continue
    if (!/(rss|atom)\+xml/.test(type)) continue
    const href = extractAttr(tag, "link", "href")
    if (!href) continue
    try {
      return new URL(href, pageUrl).toString()
    } catch {
      continue
    }
  }
  return null
}

// ---------- 拉取 ----------

interface FetchFeedOptions {
  etag?: string | null
  lastModified?: string | null
}

const RETRYABLE_STATUSES = new Set([502, 503, 504])
const ERROR_DETAIL_LIMIT_BYTES = 2048

/** 失败响应里取一小段上游原因（JSON 的 message 或去标签后的正文），拿不到返回空串 */
async function upstreamErrorDetail(response: Response): Promise<string> {
  try {
    const text = await readBodyLimited(response, ERROR_DETAIL_LIMIT_BYTES)
    const message = text.match(/"message"\s*:\s*"([^"]{1,200})"/)
    if (message) return message[1]
    return truncate(stripHtml(text).replace(/\s+/g, " ").trim(), 160)
  } catch {
    return ""
  }
}



interface FetchFeedResult {
  /** 200 = 有内容；304 = 未变更（条件请求生效） */
  notModified: boolean
  etag: string | null
  lastModified: string | null
  xml: string
}

export async function fetchFeed(url: string, options: FetchFeedOptions = {}): Promise<FetchFeedResult> {
  const headers: Record<string, string> = {
    "user-agent": "OnPush-Following/1.0 (+https://push.outtw.com)",
    accept: "application/atom+xml, application/rss+xml, application/xml, text/xml, */*",
  }
  if (options.etag) headers["if-none-match"] = options.etag
  if (options.lastModified) headers["if-modified-since"] = options.lastModified
  const timeoutSignal = AbortSignal.timeout(FETCH_TIMEOUT_MS)

  const doFetch = async (): Promise<Response> => {
    try {
      return await outboundFetch(url, {
        headers,
        signal: timeoutSignal,
      })
    } catch (error) {
      if (error instanceof OutboundError) {
        throw new FeedError("fetch-failed", `拉取订阅失败：${error.message}`)
      }
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new FeedError("fetch-failed", `拉取订阅超时（${FETCH_TIMEOUT_MS / 1000} 秒无响应）`)
      }
      const message = error instanceof Error ? error.message : String(error)
      throw new FeedError("fetch-failed", `拉取订阅失败：${message}`)
    }
  }

  let response = await doFetch()
  // 5xx 多为实例限额或上游抖动，隔 1 秒重试一次再判定
  if (RETRYABLE_STATUSES.has(response.status)) {
    await response.body?.cancel().catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 1000))
    response = await doFetch()
  }

  if (response.status === 304) {
    return {
      notModified: true,
      etag: response.headers.get("etag"),
      lastModified: response.headers.get("last-modified"),
      xml: "",
    }
  }

  if (response.status === 404) {
    throw new FeedError("not-found", "订阅源不存在（404）", 404)
  }
  if (response.status === 410) {
    throw new FeedError("gone", "订阅源已失效（410）", 410)
  }
  if (!response.ok) {
    const detail = await upstreamErrorDetail(response)
    throw new FeedError(
      "fetch-failed",
      detail ? `拉取订阅失败（HTTP ${response.status}）：${detail}` : `拉取订阅失败（HTTP ${response.status}）`,
      response.status,
    )
  }

  let xml: string
  try {
    xml = await readBodyLimited(response, FEED_BODY_LIMIT_BYTES)
  } catch (error) {
    if (error instanceof HttpBodyLimitError) {
      throw new FeedError("fetch-failed", "订阅内容超过大小限制")
    }
    throw error
  }
  return {
    notModified: false,
    etag: response.headers.get("etag"),
    lastModified: response.headers.get("last-modified"),
    xml,
  }
}

/** 拉取并解析一个 feed，404/410 会抛 FeedError */
export async function fetchAndParseFeed(
  url: string,
  options: FetchFeedOptions = {},
): Promise<{ feed: ParsedFeed; notModified: boolean; etag: string | null; lastModified: string | null }> {
  const result = await fetchFeed(url, options)
  if (result.notModified) {
    return { feed: { title: "", items: [] }, notModified: true, etag: result.etag, lastModified: result.lastModified }
  }
  return {
    feed: parseFeed(result.xml),
    notModified: false,
    etag: result.etag,
    lastModified: result.lastModified,
  }
}

/**
 * RSS 源地址解析：地址本身是 feed 则直接用；是 HTML 页面则尝试
 * <link rel="alternate"> 自动发现订阅地址；找不到报错让用户贴直接地址。
 */
export async function resolveRssSourceUrl(input: string): Promise<string> {
  let pageUrl: URL
  try {
    pageUrl = new URL(input.trim())
  } catch {
    throw new FeedError("invalid-feed", "请输入有效的订阅源地址")
  }
  if (pageUrl.protocol !== "http:" && pageUrl.protocol !== "https:") {
    throw new FeedError("invalid-feed", "仅支持 http/https 订阅地址")
  }

  const result = await fetchFeed(pageUrl.toString())
  let isFeed = false
  try {
    parseFeed(result.xml)
    isFeed = true
  } catch {
    isFeed = false
  }
  if (isFeed) return pageUrl.toString()

  const discovered = discoverFeedUrl(result.xml, pageUrl.toString())
  if (!discovered) {
    throw new FeedError("no-feed-found", "页面上找不到 RSS/Atom 订阅地址，请直接粘贴订阅源地址")
  }
  // 校验发现的地址确实是 feed
  await fetchAndParseFeed(discovered)
  return discovered
}
