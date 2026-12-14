import { NextRequest, NextResponse } from "next/server"
import { and, eq, inArray } from "drizzle-orm"
import { getCloudflareContext } from "@opennextjs/cloudflare"
import { getDb } from "@/lib/db"
import {
  followings,
  followingChannels,
  FOLLOWING_TYPES,
  RSSHUB_TARGETS,
  FOLLOWING_DEFAULT_CHECK_INTERVAL_MINUTES,
  FOLLOWING_MIN_CHECK_INTERVAL_MINUTES,
  FOLLOWING_MAX_CHECK_INTERVAL_MINUTES,
} from "@/lib/db/schema/followings"
import { channels } from "@/lib/db/schema/channels"
import { listFollowingsForUser } from "@/lib/db/queries"
import { requireUser, zodErrorResponse } from "@/lib/api-auth"
import { generateId } from "@/lib/utils"
import { z } from "zod"
import { FeedError } from "@/lib/following/feeds"
import { computeFollowingSource, fetchInitialItems } from "@/lib/following/source"
import { readRsshubConfig } from "@/lib/following/rsshub-config"
import { recordInitialItems } from "@/lib/following/run"
import { stripPlatformSuffix } from "@/lib/following/name"
import { redactUrlForDisplay } from "@/lib/url-redact"

const createSchema = z.object({
  type: z.enum(FOLLOWING_TYPES),
  // 三类来源里无字段的目标（如香港天文台）允许空 source，由 computeFollowingSource 按类型校验
  source: z.string(),
  /** type=rsshub 时必填：telegram / youtube / 三类来源之一 */
  rsshubTarget: z.enum(RSSHUB_TARGETS).optional(),
  name: z.string().max(100).optional(),
  channelIds: z.array(z.string().min(1)).min(1, "至少选择一个推送通道"),
  notify: z.boolean().optional(),
  includePrerelease: z.boolean().optional(),
  checkIntervalMinutes: z
    .number()
    .int()
    .min(FOLLOWING_MIN_CHECK_INTERVAL_MINUTES)
    .max(FOLLOWING_MAX_CHECK_INTERVAL_MINUTES)
    .optional(),
})

export async function GET() {
  const userId = await requireUser()
  if (userId instanceof NextResponse) return userId
  const db = getDb()
  const list = await listFollowingsForUser(db, userId)
  return NextResponse.json(list)
}

export async function POST(request: NextRequest) {
  const userId = await requireUser()
  if (userId instanceof NextResponse) return userId
  try {
    const parsed = createSchema.parse(await request.json())
    const db = getDb()
    const rsshub = readRsshubConfig(getCloudflareContext().env)

    // 推送通道：至少一个，且都必须是本用户自己的通道
    const uniqueChannelIds = [...new Set(parsed.channelIds)]
    const channelRows = await db.query.channels.findMany({
      where: and(inArray(channels.id, uniqueChannelIds), eq(channels.userId, userId)),
    })
    if (channelRows.length !== uniqueChannelIds.length) {
      return NextResponse.json({ error: "推送通道不存在" }, { status: 400 })
    }

    // 解析源（校验与 RSSHub 实例检查在这里），创建时先拉一次：
    // 校验源可用，并把当前已有条目记为已见（不推送）
    const address = await computeFollowingSource({
      type: parsed.type,
      source: parsed.source,
      rsshubTarget: parsed.rsshubTarget ?? null,
      rsshub,
    })
    const initial = await fetchInitialItems(address, parsed.type)

    const now = new Date().toISOString()
    // 没填名字时用订阅标题派生：RSSHub 标题带「 - Telegram Channel」这类平台标记，
    // 类型列已经显示平台，派生时先去掉（与展示、推送文案同一套处理）
    const name =
      parsed.name?.trim() ||
      (parsed.type === "github"
        ? address.sourceLabel
        : stripPlatformSuffix(initial.feedTitle) ||
          safeHostname(address.fetchUrl ?? address.sourceUrl) ||
          address.sourceLabel)

    const row = {
      id: generateId(),
      userId,
      name,
      type: parsed.type,
      sourceUrl: address.sourceUrl,
      sourceLabel: address.sourceLabel,
      rsshubTarget: address.rsshubTarget,
      rsshubIdentifier: address.rsshubIdentifier,
      // 遗留列保留（回滚用），新关注写空串，推送走 following_channels
      targetId: "",
      notify: parsed.notify ?? true,
      includePrerelease: parsed.includePrerelease ?? false,
      checkIntervalMinutes: parsed.checkIntervalMinutes ?? FOLLOWING_DEFAULT_CHECK_INTERVAL_MINUTES,
      status: "active" as const,
      createdAt: now,
      updatedAt: now,
    }
    await db.insert(followings).values(row)
    await db.insert(followingChannels).values(
      channelRows.map((channel) => ({
        followingId: row.id,
        channelId: channel.id,
      })),
    )
    await recordInitialItems(getDb(), row.id, initial.items, new Date())

    return NextResponse.json(
      {
        ...row,
        sourceUrl: redactUrlForDisplay(row.sourceUrl),
        sourceLabel: redactUrlForDisplay(row.sourceLabel),
        channels: channelRows.map((c) => ({ id: c.id, name: c.name, type: c.type })),
        initialItemCount: initial.items.length,
      },
      { status: 201 },
    )
  } catch (error) {
    if (error instanceof z.ZodError) return zodErrorResponse(error)
    if (error instanceof FeedError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    console.error("[FOLLOWINGS_POST] error:", error instanceof Error ? error.message : error)
    return NextResponse.json({ error: "创建失败" }, { status: 500 })
  }
}

function safeHostname(url: string) {
  try {
    return new URL(url).hostname
  } catch {
    return ""
  }
}
