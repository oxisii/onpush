import { NextRequest, NextResponse } from "next/server"
import { and, eq, inArray } from "drizzle-orm"
import { getCloudflareContext } from "@opennextjs/cloudflare"
import { getDb } from "@/lib/db"
import {
  followings,
  followingItems,
  followingChannels,
  FOLLOWING_TYPES,
  RSSHUB_TARGETS,
  FOLLOWING_MIN_CHECK_INTERVAL_MINUTES,
  FOLLOWING_MAX_CHECK_INTERVAL_MINUTES,
  type FollowingType,
  type RssHubTarget,
} from "@/lib/db/schema/followings"
import { channels } from "@/lib/db/schema/channels"
import { attachFollowingChannels } from "@/lib/db/queries"
import { requireUser, zodErrorResponse } from "@/lib/api-auth"
import { z } from "zod"
import { FeedError } from "@/lib/following/feeds"
import { computeFollowingSource, fetchInitialItems, type FollowingSourceAddress } from "@/lib/following/source"
import { readRsshubConfig } from "@/lib/following/rsshub-config"
import { recordInitialItems } from "@/lib/following/run"
import { redactUrlCredentials } from "@/lib/url-redact"

const patchSchema = z.object({
  name: z.string().min(1, "名称不能为空").max(100).optional(),
  channelIds: z.array(z.string().min(1)).min(1, "至少选择一个推送通道").optional(),
  notify: z.boolean().optional(),
  includePrerelease: z.boolean().optional(),
  checkIntervalMinutes: z
    .number()
    .int()
    .min(FOLLOWING_MIN_CHECK_INTERVAL_MINUTES)
    .max(FOLLOWING_MAX_CHECK_INTERVAL_MINUTES)
    .optional(),
  /** 恢复已暂停/失效的关注 */
  resume: z.boolean().optional(),
  pause: z.boolean().optional(),
  /** 源字段：改源时按创建逻辑校验并重置已见记录（只记不推） */
  type: z.enum(FOLLOWING_TYPES).optional(),
  source: z.string().optional(),
  rsshubTarget: z.enum(RSSHUB_TARGETS).optional(),
})

async function ownedFollowing(userId: string, id: string) {
  const db = getDb()
  return db.query.followings.findFirst({
    where: and(eq(followings.id, id), eq(followings.userId, userId)),
  })
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await requireUser()
  if (userId instanceof NextResponse) return userId
  const { id } = await params
  const following = await ownedFollowing(userId, id)
  if (!following) return NextResponse.json({ error: "关注不存在" }, { status: 404 })
  return NextResponse.json((await attachFollowingChannels(getDb(), [following]))[0])
}

/**
 * 源是否变化：按存储字段比较（sourceUrl / rsshubTarget / rsshubIdentifier）。
 * 用户改个写法但指向同一源时视为没变，绝不碰已见记录。
 */
function sourceChanged(
  address: FollowingSourceAddress,
  following: { sourceUrl: string; rsshubTarget: string | null; rsshubIdentifier: string | null },
): boolean {
  return (
    address.sourceUrl !== following.sourceUrl ||
    (address.rsshubTarget ?? null) !== (following.rsshubTarget ?? null) ||
    (address.rsshubIdentifier ?? null) !== (following.rsshubIdentifier ?? null)
  )
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await requireUser()
  if (userId instanceof NextResponse) return userId
  const { id } = await params
  const following = await ownedFollowing(userId, id)
  if (!following) return NextResponse.json({ error: "关注不存在" }, { status: 404 })
  try {
    const parsed = patchSchema.parse(await request.json())
    const db = getDb()
    const updates: Record<string, any> = { updatedAt: new Date().toISOString() }

    if (parsed.name !== undefined) updates.name = parsed.name
    if (parsed.channelIds !== undefined) {
      const uniqueChannelIds = [...new Set(parsed.channelIds)]
      const channelRows = await db.query.channels.findMany({
        where: and(inArray(channels.id, uniqueChannelIds), eq(channels.userId, userId)),
      })
      if (channelRows.length !== uniqueChannelIds.length) {
        return NextResponse.json({ error: "推送通道不存在" }, { status: 400 })
      }
      await db.delete(followingChannels).where(eq(followingChannels.followingId, id))
      await db.insert(followingChannels).values(
        channelRows.map((channel) => ({ followingId: id, channelId: channel.id })),
      )
    }
    if (parsed.notify !== undefined) updates.notify = parsed.notify
    if (parsed.includePrerelease !== undefined) updates.includePrerelease = parsed.includePrerelease
    if (parsed.checkIntervalMinutes !== undefined) updates.checkIntervalMinutes = parsed.checkIntervalMinutes

    // 改源：与新建同一套校验；源变化时删已见记录并按创建逻辑重新记现状（只记不推）
    const sourceTouched =
      parsed.type !== undefined || parsed.source !== undefined || parsed.rsshubTarget !== undefined
    if (sourceTouched) {
      const effectiveType = (parsed.type ?? following.type) as FollowingType
      const effectiveTarget: RssHubTarget | null | undefined =
        parsed.rsshubTarget ?? (effectiveType === "rsshub" ? (following.rsshubTarget as RssHubTarget | null) : null)
      let effectiveSource = parsed.source
      if (
        effectiveSource !== undefined &&
        effectiveSource !== following.sourceUrl &&
        effectiveSource === redactUrlCredentials(following.sourceUrl)
      ) {
        effectiveSource = following.sourceUrl
      }
      if (effectiveSource === undefined) {
        // 只改了类型/目标没给源：用当前存储的源继续
        if (effectiveType === "github") effectiveSource = following.sourceLabel
        else if (effectiveType === "rss") effectiveSource = following.sourceUrl
        else effectiveSource = following.rsshubIdentifier ?? ""
      }
      const address = await computeFollowingSource({
        type: effectiveType,
        source: effectiveSource,
        rsshubTarget: effectiveTarget,
        rsshub: readRsshubConfig(getCloudflareContext().env),
      })

      if (sourceChanged(address, following)) {
        // 先拉新源：校验失败明示，成功才落库
        const initial = await fetchInitialItems(address, effectiveType)
        const now = new Date()
        await db.delete(followingItems).where(eq(followingItems.followingId, id))
        await recordInitialItems(db, id, initial.items, now)
        Object.assign(updates, {
          type: effectiveType,
          sourceUrl: address.sourceUrl,
          sourceLabel: address.sourceLabel,
          rsshubTarget: address.rsshubTarget,
          rsshubIdentifier: address.rsshubIdentifier,
          // 换源后恢复追踪：清失败计数与错误，etag/lastModified 属于旧源一并清掉
          status: "active",
          consecutiveFailures: 0,
          lastError: null,
          etag: null,
          lastModified: null,
          lastCheckedAt: now.toISOString(),
          latestItemTitle: initial.items[0]?.title ?? null,
          latestItemUrl: initial.items[0]?.url ?? null,
        })
      }
      // 源没变（改了写法但指向同一源）：不碰已见记录
    }

    if (parsed.pause) {
      updates.status = "paused"
    }
    if (parsed.resume) {
      updates.status = "active"
      updates.consecutiveFailures = 0
      updates.lastError = null
    }
    await db.update(followings).set(updates).where(eq(followings.id, id))
    const updated = await ownedFollowing(userId, id)
    return NextResponse.json((await attachFollowingChannels(db, [updated!]))[0])
  } catch (error) {
    if (error instanceof z.ZodError) return zodErrorResponse(error)
    if (error instanceof FeedError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    console.error("[FOLLOWINGS_PATCH] error:", error instanceof Error ? error.message : error)
    return NextResponse.json({ error: "更新失败" }, { status: 500 })
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await requireUser()
  if (userId instanceof NextResponse) return userId
  const { id } = await params
  const following = await ownedFollowing(userId, id)
  if (!following) return NextResponse.json({ error: "关注不存在" }, { status: 404 })
  const db = getDb()
  await db.delete(followings).where(eq(followings.id, id))
  return NextResponse.json({ ok: true })
}
