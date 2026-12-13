import { and, eq } from "drizzle-orm"
import {
  followings,
  followingItems,
  FOLLOWING_MAX_CONSECUTIVE_FAILURES,
  FOLLOWING_CHECK_INTERVAL_MS,
  type Following,
  type FollowingStatus,
} from "@/lib/db/schema/followings"
import { sendToChannels, type PushDb } from "@/lib/push"
import { resolveFollowingChannels } from "@/lib/db/queries"
import { generateId } from "@/lib/utils"
import { FeedError, fetchAndParseFeed, isPrereleaseTag, type FeedItem } from "./feeds"
import { buildRsshubUrl } from "./rsshub"
import { isRetiredRsshubTarget } from "./retired-sources"
import { redactUrlCredentials, redactUrlForDisplay } from "@/lib/url-redact"
import { stripPlatformSuffix } from "./name"
import type { RsshubConfig } from "./rsshub-config"

const MAX_ERROR_LENGTH = 300

function iso(date: Date) {
  return date.toISOString()
}

export interface CheckResult {
  ok: boolean
  status: FollowingStatus
  /** 条件请求命中，源未变更 */
  notModified: boolean
  /** 本次新发现的条目数（含跳过的预发布） */
  newItems: number
  /** 实际推送的条目数 */
  pushed: number
  /** 预发布被跳过的条目数 */
  skippedPrerelease: number
  error: string | null
}

type FollowingDeliveryMode = "mute" | "immediate"

export function followingDeliveryMode(
  following: Pick<Following, "notify">,
): FollowingDeliveryMode {
  return following.notify ? "immediate" : "mute"
}

function buildPushPayload(following: Following, item: FeedItem, now: Date, displayUrl: string) {
  // 推送文案里的名字与列表/设置面板一致：去掉末尾平台标记（库里的存值不动）
  const followingName = stripPlatformSuffix(following.name)
  const itemUrl = redactUrlForDisplay(item.url)
  if (following.type === "github") {
    const body = `${following.sourceLabel} 发布了新版本 ${item.title}`
      + (item.summary ? `\n${item.summary}` : "")
      + `\n链接：${itemUrl}`
    return {
      event: "following.new",
      type: following.type,
      followingId: following.id,
      followingName,
      source: redactUrlCredentials(following.sourceLabel),
      sourceUrl: displayUrl,
      title: `【新版本】${following.sourceLabel} ${item.title}`,
      body,
      text: body,
      itemTitle: item.title,
      url: itemUrl,
      summary: item.summary,
      publishedAt: item.publishedAt,
      time: iso(now),
    }
  }
  const body = `${followingName} 有新内容：${item.title}`
    + (item.summary ? `\n${item.summary}` : "")
    + `\n链接：${itemUrl}`
  return {
    event: "following.new",
    type: following.type,
    followingId: following.id,
    followingName,
    source: redactUrlCredentials(following.sourceLabel),
    sourceUrl: displayUrl,
    title: `【更新】${item.title}`,
    body,
    text: body,
    itemTitle: item.title,
    url: itemUrl,
    summary: item.summary,
    publishedAt: item.publishedAt,
    time: iso(now),
  }
}

async function insertSeenItem(
  db: PushDb,
  followingId: string,
  item: FeedItem,
  seenAt: string,
  pushedAt: string | null,
) {
  await db
    .insert(followingItems)
    .values({
      id: generateId(),
      followingId,
      itemId: item.id,
      title: item.title,
      url: item.url,
      publishedAt: item.publishedAt,
      seenAt,
      pushedAt,
    })
    .onConflictDoNothing()
}

/** 创建关注时记录当前已有条目（只记录、不推送） */
export async function recordInitialItems(
  db: PushDb,
  followingId: string,
  items: FeedItem[],
  now: Date,
) {
  const seenAt = iso(now)
  for (const item of items) {
    await insertSeenItem(db, followingId, item, seenAt, null)
  }
}

function sortItems(items: FeedItem[]): FeedItem[] {
  return [...items].sort((a, b) => {
    if (a.publishedAt && b.publishedAt) return a.publishedAt.localeCompare(b.publishedAt)
    if (a.publishedAt) return -1
    if (b.publishedAt) return 1
    return 0
  })
}

/** 检查单个关注：拉取 feed → 对比已见集合 → 推送新条目；404/410 标记失效，其余失败计数 */
export async function checkFollowing(
  db: PushDb,
  following: Following,
  now: Date = new Date(),
  rsshub: RsshubConfig | null = null,
): Promise<CheckResult> {
  const baseResult: CheckResult = {
    ok: true,
    status: following.status,
    notModified: false,
    newItems: 0,
    pushed: 0,
    skippedPrerelease: 0,
    error: null,
  }

  if (isRetiredRsshubTarget(following.rsshubTarget)) {
    return { ...baseResult, ok: false, error: "来源已下线，不再拉取" }
  }

  try {
    // rsshub 关注只存路由路径，按注入的实例配置现场拼完整地址（带密钥拉取、不带密钥展示）
    let fetchUrl = following.sourceUrl
    let displayUrl = redactUrlCredentials(following.sourceUrl)
    if (following.type === "rsshub") {
      if (!rsshub) {
        throw new FeedError(
          "fetch-failed",
          "未配置 RSSHub 实例，暂无法拉取（请配置仓库机密 RSSHUB_BASE_URL / RSSHUB_ACCESS_KEY 并重新部署）",
        )
      }
      fetchUrl = buildRsshubUrl(rsshub.baseUrl, following.sourceUrl, rsshub.accessKey)
      displayUrl = buildRsshubUrl(rsshub.baseUrl, following.sourceUrl, null)
    }

    const { feed, notModified, etag, lastModified } = await fetchAndParseFeed(fetchUrl, {
      etag: following.etag,
      lastModified: following.lastModified,
    })

    const updates: Partial<typeof followings.$inferInsert> = {
      lastCheckedAt: iso(now),
      updatedAt: iso(now),
      consecutiveFailures: 0,
      lastError: null,
    }
    if (etag !== null) updates.etag = etag
    if (lastModified !== null) updates.lastModified = lastModified

    if (notModified) {
      await db.update(followings).set(updates).where(eq(followings.id, following.id))
      return { ...baseResult, notModified: true }
    }

    const seen = await db.query.followingItems.findMany({
      where: eq(followingItems.followingId, following.id),
      columns: { itemId: true },
    })
    const seenIds = new Set(seen.map((row) => row.itemId))
    const fresh = feed.items.filter((item) => !seenIds.has(item.id))
    const result: CheckResult = { ...baseResult, newItems: fresh.length }

    const seenAt = iso(now)
    const deliveryMode = followingDeliveryMode(following)
    // 直推通道：关注所挂的通道一次性解析，多个通道逐条目并发直发
    const channelRows =
      deliveryMode === "immediate" && fresh.length > 0 ? await resolveFollowingChannels(db, following) : []
    if (deliveryMode === "immediate" && fresh.length > 0 && channelRows.length === 0) {
      console.warn(`[following] no channels for ${following.id}`)
    }
    for (const item of sortItems(fresh)) {
      // 预发布默认不推：记录为已见，之后也不再推
      if (following.type === "github" && !following.includePrerelease && isPrereleaseTag(item.title)) {
        await insertSeenItem(db, following.id, item, seenAt, null)
        result.skippedPrerelease += 1
        continue
      }

      // 先记已见再推送：同一条目绝不重复推
      await insertSeenItem(db, following.id, item, seenAt, null)

      if (deliveryMode === "mute") continue
      try {
        const pushResult = await sendToChannels(
          db,
          channelRows,
          buildPushPayload(following, item, now, displayUrl),
          { type: "following", label: following.name, userId: following.userId },
        )
        // 多通道逐个 allSettled：只要有一个通道成功就视为已推送，单个失败不影响其他通道
        const anyOk = pushResult.successCount > 0
        if (anyOk) {
          await db
            .update(followingItems)
            .set({ pushedAt: seenAt })
            .where(
              and(eq(followingItems.followingId, following.id), eq(followingItems.itemId, item.id)),
            )
        }
        result.pushed += anyOk ? 1 : 0
        if (!anyOk) {
          console.warn(`[following] push failed for ${following.id}`, pushResult.message)
        }
      } catch (error) {
        console.warn(`[following] push failed for ${following.id}`, error)
      }
    }

    if (feed.items.length > 0) {
      updates.latestItemTitle = feed.items[0].title
      updates.latestItemUrl = feed.items[0].url
    }
    if (result.pushed > 0) updates.lastPushedAt = iso(now)
    await db.update(followings).set(updates).where(eq(followings.id, following.id))
    return result
  } catch (error) {
    const message =
      error instanceof FeedError
        ? error.httpStatus === 403
          ? "RSSHub 实例返回 403：密钥无效或无权访问该路由"
          : error.message
        : error instanceof Error
          ? error.message
          : String(error)
    const updates: Partial<typeof followings.$inferInsert> = {
      lastCheckedAt: iso(now),
      updatedAt: iso(now),
      lastError: message.slice(0, MAX_ERROR_LENGTH),
    }

    if (error instanceof FeedError && (error.code === "not-found" || error.code === "gone")) {
      // 404/410：源失效，直接停止拉取
      updates.status = "invalid"
      await db.update(followings).set(updates).where(eq(followings.id, following.id))
      return {
        ...baseResult,
        ok: false,
        status: "invalid",
        error: message,
      }
    }

    // 其余失败：计数，连续 5 次自动暂停
    const failures = following.consecutiveFailures + 1
    updates.consecutiveFailures = failures
    if (failures >= FOLLOWING_MAX_CONSECUTIVE_FAILURES) {
      updates.status = "paused"
    }
    await db.update(followings).set(updates).where(eq(followings.id, following.id))
    return {
      ...baseResult,
      ok: false,
      status: failures >= FOLLOWING_MAX_CONSECUTIVE_FAILURES ? "paused" : following.status,
      error: message,
    }
  }
}

/** 每 5 分钟一轮：检查到期的关注（每个关注最多每 30 分钟一次，按 lastCheckedAt 错峰） */
export async function runFollowingSweep(
  db: PushDb,
  now: Date = new Date(),
  rsshub: RsshubConfig | null = null,
) {
  const active = await db.query.followings.findMany({
    where: eq(followings.status, "active"),
  })
  const results: Array<{ followingId: string; result: CheckResult }> = []
  for (const following of active) {
    if (isRetiredRsshubTarget(following.rsshubTarget)) continue
    const due =
      !following.lastCheckedAt ||
      now.getTime() - new Date(following.lastCheckedAt).getTime() >= FOLLOWING_CHECK_INTERVAL_MS
    if (!due) continue
    try {
      const result = await checkFollowing(db, following, now, rsshub)
      results.push({ followingId: following.id, result })
    } catch (error) {
      console.warn(`[following] sweep failed for ${following.id}`, error)
    }
  }
  return results
}
