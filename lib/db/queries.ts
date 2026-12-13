import { and, eq, inArray, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import type { PushDb } from "@/lib/push"
import { resolveEndpointChannels } from "@/lib/push"
import { redactUrlForDisplay } from "@/lib/url-redact"
import { getDb } from "@/lib/db"
import { endpoints, endpointChannels, EndpointWithChannels } from "@/lib/db/schema/endpoints"
import { channels } from "@/lib/db/schema/channels"
import {
  followings,
  followingChannels,
  followingItems,
  type Following,
  type FollowingChannelSummary,
  type FollowingWithChannels,
} from "@/lib/db/schema/followings"

export async function listEndpointsForUser(
  db: PushDb,
  userId: string,
): Promise<EndpointWithChannels[]> {
  const endpointList = await db.query.endpoints.findMany({
    where: eq(endpoints.userId, userId),
    orderBy: (endpoints, { desc }) => [desc(endpoints.createdAt)],
  })
  if (endpointList.length === 0) return []

  const relations = await db.query.endpointChannels.findMany({
    where: inArray(endpointChannels.endpointId, endpointList.map((e) => e.id)),
    with: { channel: true },
  })
  const channelList = await db.query.channels.findMany({
    where: eq(channels.userId, userId),
  })
  const channelById = new Map(channelList.map((c) => [c.id, c]))

  return endpointList.map((endpoint) => {
    const rels = relations.filter(
      (r) => r.endpointId === endpoint.id && channelById.has(r.channel?.id ?? ""),
    )
    let channelSummaries = rels.map((r) => ({
      id: r.channel!.id,
      name: r.channel!.name,
      type: r.channel!.type,
    }))
    if (channelSummaries.length === 0) {
      const fallback = channelById.get(endpoint.channelId)
      channelSummaries = fallback
        ? [{ id: fallback.id, name: fallback.name, type: fallback.type }]
        : []
    }
    return { ...endpoint, channels: channelSummaries }
  })
}

type ChannelRow = typeof channels.$inferSelect

export async function loadOwnedChannel(
  db: PushDb,
  channelId: string,
  userId: string,
  type?: string,
): Promise<ChannelRow | NextResponse> {
  const conditions = [eq(channels.id, channelId), eq(channels.userId, userId)]
  if (type !== undefined) conditions.push(eq(channels.type, type))
  const channel = await db.query.channels.findFirst({ where: and(...conditions) })
  if (!channel) return NextResponse.json({ ok: false, error: "channel_not_found" }, { status: 404 })
  return channel
}

export async function loadRequestChannel(
  request: Request,
  userId: string,
  options: { fromBody?: boolean; type?: string } = {},
): Promise<ChannelRow | NextResponse> {
  let channelId: string
  if (options.fromBody) {
    const body = (await request.json().catch(() => ({}))) as { channelId?: string }
    channelId = String(body.channelId || "").trim()
  } else {
    channelId = String(new URL(request.url).searchParams.get("channelId") || "").trim()
  }
  if (!channelId) {
    return NextResponse.json({ ok: false, error: "channel_id_missing" }, { status: 400 })
  }
  return loadOwnedChannel(getDb(), channelId, userId, options.type)
}

/** 关注直推所选通道；关联行为空且遗留 targetId 还挂着接口时，回退走该接口的通道（迁移前的老数据兜底） */
export async function resolveFollowingChannels(
  db: PushDb,
  following: Following,
): Promise<ChannelRow[]> {
  const rows = await db.query.followingChannels.findMany({
    where: eq(followingChannels.followingId, following.id),
    with: { channel: true },
  })
  const list = rows.map((r) => r.channel).filter((c): c is ChannelRow => Boolean(c))
  if (list.length > 0) return list
  if (!following.targetId) return []
  const endpoint = await db.query.endpoints.findFirst({
    where: and(eq(endpoints.id, following.targetId), eq(endpoints.userId, following.userId)),
  })
  if (!endpoint) return []
  return resolveEndpointChannels(db, endpoint)
}

/** 用户的关注列表（倒序）+ 每条所挂通道摘要（老关注走接口通道兜底） */
export async function listFollowingsForUser(
  db: PushDb,
  userId: string,
): Promise<FollowingWithChannels[]> {
  const followingList = await db.query.followings.findMany({
    where: eq(followings.userId, userId),
    orderBy: (followings, { desc }) => [desc(followings.createdAt)],
  })
  if (followingList.length === 0) return []
  return attachFollowingChannels(db, followingList)
}

export async function attachFollowingChannels(
  db: PushDb,
  followingList: Following[],
): Promise<FollowingWithChannels[]> {
  if (followingList.length === 0) return []
  const relations = await db.query.followingChannels.findMany({
    where: inArray(followingChannels.followingId, followingList.map((f) => f.id)),
    with: { channel: true },
  })
  const summariesByFollowing = new Map<string, FollowingChannelSummary[]>()
  for (const row of relations) {
    if (!row.channel) continue
    const list = summariesByFollowing.get(row.followingId) ?? []
    list.push({ id: row.channel.id, name: row.channel.name, type: row.channel.type })
    summariesByFollowing.set(row.followingId, list)
  }

  const result: FollowingWithChannels[] = []
  for (const following of followingList) {
    let summaries = summariesByFollowing.get(following.id) ?? []
    if (summaries.length === 0) {
      const rows = await resolveFollowingChannels(db, following)
      summaries = rows.map((c) => ({ id: c.id, name: c.name, type: c.type }))
    }
    // 最新条目（标题 + 链接 + 时间）：取已见记录里最近的一条，设置面板展示用
    const latestRows = await db.query.followingItems.findMany({
      where: eq(followingItems.followingId, following.id),
      columns: { title: true, url: true, publishedAt: true },
      orderBy: (items, { desc }) => [desc(sql`coalesce(${items.publishedAt}, ${items.seenAt})`)],
      limit: 1,
    })
    const latest = latestRows[0]
      ? {
          title: latestRows[0].title,
          url: latestRows[0].url ? redactUrlForDisplay(latestRows[0].url) : null,
          publishedAt: latestRows[0].publishedAt,
        }
      : null
    result.push({
      ...following,
      sourceUrl: redactUrlForDisplay(following.sourceUrl),
      sourceLabel: redactUrlForDisplay(following.sourceLabel),
      latestItemUrl: following.latestItemUrl ? redactUrlForDisplay(following.latestItemUrl) : null,
      channels: summaries,
      latestItem: latest,
    })
  }
  return result
}
