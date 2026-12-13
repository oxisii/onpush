import { and, eq } from "drizzle-orm"
import type { DrizzleD1Database } from "drizzle-orm/d1"
import type * as schema from "@/lib/db/schema"
import { endpoints, endpointChannels, Endpoint } from "@/lib/db/schema/endpoints"
import { channels, channelHoldQueue } from "@/lib/db/schema/channels"
import { safeInterpolate } from "@/lib/template"
import { CHANNEL_TYPES, getChannel, sendChannelMessage } from "@/lib/channels"
import {
  channelEventFromPayload,
  resolveChannelSendDecision,
  type ChannelEventType,
} from "@/lib/channels/events"
import { clearWeixinChannelContext, syncWeixinChannelRecord } from "@/lib/weixin/poll"
import { normalizeMessageForTemplates } from "@/lib/message-normalize"
import { recordPushHistory, type PushSourceMeta } from "@/lib/push-history"
import { generateId } from "@/lib/utils"
import { allowPushEntry } from "@/lib/rate-limit"
import { drainAndProcessInbox } from "@/lib/commands/inbox"
import { stashIfMuted } from "@/lib/commands/reply"
import { channelMuteActiveAt, getChannelMutes } from "@/lib/commands/store"
import { getTimezone } from "@/lib/timezone"

export type PushDb = DrizzleD1Database<typeof schema>
export type { PushSourceMeta }

export interface PushResult {
  ok: boolean
  status: number
  message: string
}

interface ChannelPushDetail {
  channelId: string
  channelName: string
  ok: boolean
  message: string
  status?: "send" | "skip" | "hold"
}

export interface DetailedPushResult extends PushResult {
  total: number
  successCount: number
  failedCount: number
  details: ChannelPushDetail[]
}

interface SendOptions {
  event?: ChannelEventType
}

const CHANNEL_ERROR_MAX_LENGTH = 200

function channelErrorMessage(error: unknown): string {
  const message = error instanceof Error && error.message ? error.message : "推送失败"
  return message.length > CHANNEL_ERROR_MAX_LENGTH
    ? `${message.slice(0, CHANNEL_ERROR_MAX_LENGTH)}…`
    : message
}

/** 公开能力入口（端点/Bark）对外只回固定错误，不透出上游文本 */
function isPublicEntrySource(source?: PushSourceMeta): boolean {
  return source?.type === "endpoint" || source?.type === "bark"
}

function sanitizePublicPushResult(result: DetailedPushResult): DetailedPushResult {
  if (result.ok) return result
  const details = result.details.map((d) =>
    d.ok || d.status === "skip" || d.status === "hold" ? d : { ...d, message: "推送失败" },
  )
  return {
    ...result,
    details,
    message:
      result.failedCount === result.total
        ? "推送失败"
        : `${result.successCount}/${result.total} 个渠道推送成功，失败：推送失败`,
  }
}

type ChannelRow = typeof channels.$inferSelect

export async function resolveEndpointChannels(
  db: PushDb,
  endpoint: Endpoint,
): Promise<ChannelRow[]> {
  const rows = await db.query.endpointChannels.findMany({
    where: eq(endpointChannels.endpointId, endpoint.id),
    with: { channel: true },
  })
  const list = rows
    .map((r) => r.channel)
    .filter(
      (c): c is ChannelRow =>
        Boolean(c) && c!.userId === endpoint.userId && c!.status === "active",
    )
  if (list.length > 0) return list
  if (endpoint.channelId) {
    const fallback = await db.query.channels.findFirst({
      where: and(eq(channels.id, endpoint.channelId), eq(channels.userId, endpoint.userId)),
    })
    if (fallback && fallback.status === "active") return [fallback]
  }
  return []
}

async function sendToChannel(
  db: PushDb,
  channel: ChannelRow,
  messageObj: any,
): Promise<void> {
  let channelConfig = channel.config
  let outboundMessage = messageObj

  try {
    outboundMessage = normalizeMessageForTemplates(
      getChannel(channel.type as any).config.templates,
      messageObj,
    )
  } catch {
    outboundMessage = messageObj
  }

  if (channel.type === CHANNEL_TYPES.WEIXIN) {
    try {
      const synced = await syncWeixinChannelRecord(db, channel)
      channelConfig = synced.config
    } catch (error) {
      console.warn("weixin pre-send poll failed", error)
    }
  }

  try {
    await sendChannelMessage(
      channel.type as any,
      outboundMessage,
      {
        channelId: channel.id,
        webhook: channel.webhook,
        secret: channel.secret,
        corpId: channel.corpId,
        agentId: channel.agentId,
        botToken: channel.botToken,
        chatId: channel.chatId,
        config: channelConfig,
      }
    )
  } catch (error) {
    if (
      channel.type === CHANNEL_TYPES.WEIXIN &&
      error instanceof Error &&
      (error.message.includes("会话已失效") || error.message.includes("会话尚未就绪"))
    ) {
      await clearWeixinChannelContext(db, {
        ...channel,
        config: channelConfig,
      })
    }
    throw error
  }

  if (channel.type === CHANNEL_TYPES.QQ || channel.type === CHANNEL_TYPES.CMCC) {
    try {
      await drainAndProcessInbox(db, channel, channel.userId)
    } catch (error) {
      console.warn("gateway inbox drain failed", channel.type, error)
    }
  }
}

/** 同一条消息逐个发给多个通道：Promise.allSettled，单个失败不拖垮其他；
 * 未订阅事件的通道跳过，静默时段内的通道暂存到补发队列 */
export async function sendToChannels(
  db: PushDb,
  channelList: ChannelRow[],
  messageObj: Record<string, any>,
  source?: PushSourceMeta,
  opts?: SendOptions,
): Promise<DetailedPushResult> {
  const event =
    opts?.event ??
    (source?.type === "channel_test"
      ? "endpoint_push"
      : channelEventFromPayload(source, messageObj))
  const isTest = source?.type === "channel_test"
  if (!isTest) {
    const stashUserId = source?.userId ?? channelList[0]?.userId ?? ""
    const stashed = await stashIfMuted(
      db,
      messageObj,
      source?.label ?? source?.type ?? "push",
      stashUserId
        ? {
            userId: stashUserId,
            eventType: event,
            channelIds: channelList.map((channel) => channel.id),
          }
        : undefined,
    )
    if (stashed) {
      const details = channelList.map((channel) => ({
        channelId: channel.id,
        channelName: channel.name,
        ok: true,
        message: "全局静默中，已暂存",
      }))
      const result: DetailedPushResult = {
        ok: true,
        status: 200,
        message: "全局静默中，已暂存待恢复后合并补发",
        total: details.length,
        successCount: details.length,
        failedCount: 0,
        details,
      }
      await recordPushHistory(db, { source, messageObj, details, ok: true, eventType: event })
      return result
    }
  }
  const now = new Date()
  const timeZone = await getTimezone(db)
  const channelMutes = await getChannelMutes(db)

  const attempted: Array<{ channel: ChannelRow; index: number }> = []
  const details: ChannelPushDetail[] = []

  for (const [index, channel] of channelList.entries()) {
    const decision = resolveChannelSendDecision(
      timeZone,
      {
        subscribedEvents: channel.subscribedEvents,
        silentEnabled: channel.silentEnabled,
        silentStart: channel.silentStart,
        silentEnd: channel.silentEnd,
      },
      event,
      now,
      { test: isTest },
    )
    if (!isTest && channelMuteActiveAt(channelMutes, channel.id, now.getTime())) {
      details[index] = {
        channelId: channel.id,
        channelName: channel.name,
        ok: false,
        message: "本通道静默中，已跳过",
        status: "skip",
      }
      continue
    }
    if (decision === "skip") {
      details[index] = {
        channelId: channel.id,
        channelName: channel.name,
        ok: false,
        message: "未订阅该事件，已跳过",
        status: "skip",
      }
      continue
    }
    if (decision === "hold") {
      try {
        await db.insert(channelHoldQueue).values({
          id: generateId(),
          channelId: channel.id,
          userId: channel.userId,
          eventType: event,
          payload: JSON.stringify(messageObj),
          source: source ? JSON.stringify(source) : null,
          createdAt: now.toISOString(),
        })
        details[index] = {
          channelId: channel.id,
          channelName: channel.name,
          ok: false,
          message: "静默时段，已暂存待补发",
          status: "hold",
        }
      } catch (error) {
        console.warn("[push] hold queue insert failed", error)
        details[index] = {
          channelId: channel.id,
          channelName: channel.name,
          ok: false,
          message: "静默时段，暂存失败",
          status: "hold",
        }
      }
      continue
    }
    attempted.push({ channel, index })
  }

  const results = await Promise.allSettled(
    attempted.map(({ channel }) => sendToChannel(db, channel, messageObj)),
  )

  for (const [i, { channel, index }] of attempted.entries()) {
    details[index] = {
      channelId: channel.id,
      channelName: channel.name,
      ok: results[i].status === "fulfilled",
      message: results[i].status === "fulfilled" ? "推送成功" : channelErrorMessage(results[i].reason),
      status: "send",
    }
  }

  const successCount = details.filter((d) => d.ok).length
  const failedCount = details.filter((d) => !d.ok && d.status !== "skip" && d.status !== "hold").length
  const total = details.length
  const firstError = details.find((d) => !d.ok && d.status === "send")?.message ?? "推送失败"

  const result: DetailedPushResult = failedCount === 0
    ? { ok: true, status: 200, message: "推送成功", total, successCount, failedCount, details }
    : {
        ok: false,
        status: 500,
        message: successCount === 0 ? firstError : `${successCount}/${total} 个渠道推送成功，失败：${firstError}`,
        total,
        successCount,
        failedCount,
        details,
      }
  await recordPushHistory(db, { source, messageObj, details, ok: result.ok, eventType: event })
  return isPublicEntrySource(source) ? sanitizePublicPushResult(result) : result
}

export async function sendToEndpoint(
  db: PushDb,
  endpoint: Endpoint,
  payload: Record<string, any>,
  ruleOverride?: string | null,
  source?: PushSourceMeta,
): Promise<DetailedPushResult> {
  const channelList = await resolveEndpointChannels(db, endpoint)
  if (channelList.length === 0) {
    return { ok: false, status: 404, message: "推送接口不存在", total: 0, successCount: 0, failedCount: 0, details: [] }
  }
  if (endpoint.status !== "active") {
    return { ok: false, status: 403, message: "推送接口已禁用", total: 0, successCount: 0, failedCount: 0, details: [] }
  }

  const rule = ruleOverride ?? endpoint.rule
  const processedTemplate = safeInterpolate(rule, { body: payload })
  const messageObj = JSON.parse(processedTemplate)

  const enriched: PushSourceMeta | undefined = source
    ? {
        ...source,
        userId: source.userId ?? endpoint.userId,
        label: source.label ?? (source.type === "endpoint" ? endpoint.name : source.label),
      }
    : undefined
  return sendToChannels(db, channelList, messageObj, enriched)
}

export async function pushToEndpointId(
  db: PushDb,
  endpointId: string,
  payload: Record<string, any>,
  ruleOverride?: string | null,
  source?: PushSourceMeta,
  expectedUserId?: string | null,
): Promise<PushResult> {
  const endpoint = await db.query.endpoints.findFirst({
    where: eq(endpoints.id, endpointId),
  })
  if (!endpoint) {
    return { ok: false, status: 404, message: "推送接口不存在" }
  }
  if (expectedUserId && endpoint.userId !== expectedUserId) {
    return { ok: false, status: 403, message: "推送目标不属于该用户" }
  }
  if ((source?.type === "endpoint" || source?.type === "bark") && !(await allowPushEntry(db, endpointId))) {
    return { ok: false, status: 429, message: "请求过于频繁" }
  }
  try {
    return await sendToEndpoint(db, endpoint, payload, ruleOverride, source)
  } catch (error) {
    return {
      ok: false,
      status: 500,
      message: isPublicEntrySource(source) ? "推送失败" : error instanceof Error ? error.message : "推送失败",
    }
  }
}

export async function pushToTarget(
  db: PushDb,
  targetType: "endpoint" | null | undefined,
  targetId: string | null | undefined,
  payload: Record<string, any>,
  ruleOverride?: string | null,
  source?: PushSourceMeta,
  expectedUserId?: string | null,
): Promise<PushResult> {
  if (targetId) {
    return pushToEndpointId(db, targetId, payload, ruleOverride, source, expectedUserId)
  }
  return { ok: false, status: 400, message: "未配置推送目标" }
}
