import { and, desc, eq } from "drizzle-orm"
import { channels, type Channel } from "@/lib/db/schema/channels"
import { endpoints } from "@/lib/db/schema/endpoints"
import {
  followingChannels,
  followings,
  FOLLOWING_TYPES,
  FOLLOWING_DEFAULT_CHECK_INTERVAL_MINUTES,
} from "@/lib/db/schema/followings"
import { checkIntervalError, formatCheckInterval } from "@/lib/following/interval"
import { heartbeats, monitors, MONITOR_TYPES } from "@/lib/db/schema/monitors"
import { scheduledPushes, SCHEDULE_REPEATS } from "@/lib/db/schema/schedules"
import { CHANNEL_LABELS, sendChannelMessage, type ChannelType } from "@/lib/channels"
import { buildChannelTestMessage } from "@/lib/channels/test-payload"
import { computeFollowingSource, fetchInitialItems } from "@/lib/following/source"
import { recordInitialItems } from "@/lib/following/run"
import type { RsshubConfig } from "@/lib/following/rsshub-config"
import { FeedError } from "@/lib/following/feeds"
import { isValidCron, cronNextAfter } from "@/lib/monitors/cron"
import { sendToChannels, type PushDb } from "@/lib/push"
import { listPushHistory } from "@/lib/push-history"
import { getDailyReportConfig } from "@/lib/daily-report"
import { getWeeklyReportConfig, WEEKDAY_LABELS } from "@/lib/weekly-report"
import { getTimezone, zoneParts } from "@/lib/timezone"
import { generateId } from "@/lib/utils"
import type { CommandLang, ParsedCommand } from "./parser"
import { candidateNames, matchChannelsByName, matchRowsByName, type ChannelRow } from "./resolve"
import { setChannelMuteUntil } from "./store"

export interface ManageResult {
  text: string
  flushStash: boolean
}

export interface ManageContext {
  userId: string
  channelId?: string
  channelName?: string
  now?: Date
  lang?: CommandLang
  rsshub?: RsshubConfig | null
}

const MONITOR_INTERVALS = [1, 5, 15, 30, 60]

type ChannelResolution =
  | { kind: "ok"; channel: ChannelRow }
  | { kind: "ambiguous" | "none"; query: string; candidates: ChannelRow[] }

async function listUserChannels(db: PushDb, userId: string): Promise<ChannelRow[]> {
  return db.query.channels.findMany({
    where: eq(channels.userId, userId),
    orderBy: [desc(channels.createdAt)],
  })
}

async function resolveChannel(
  db: PushDb,
  ctx: ManageContext,
  query: string | undefined,
): Promise<ChannelResolution> {
  const rows = await listUserChannels(db, ctx.userId)
  if (!query) {
    const current = ctx.channelId ? rows.find((row) => row.id === ctx.channelId) : undefined
    if (current) return { kind: "ok", channel: current }
    return { kind: "none", query: "", candidates: rows }
  }
  const matched = matchChannelsByName(query, rows)
  if (matched.length === 1) return { kind: "ok", channel: matched[0] }
  return { kind: matched.length > 1 ? "ambiguous" : "none", query, candidates: rows }
}

function channelResolutionText(resolution: Exclude<ChannelResolution, { kind: "ok" }>): string {
  const names = candidateNames(resolution.candidates)
  if (resolution.kind === "ambiguous") {
    return `「${resolution.query}」匹配到多个渠道：${names}，请说得更具体些`
  }
  return `没找到渠道「${resolution.query}」，现有渠道：${names || "暂无渠道"}`
}

type TargetResolution<T> =
  | { kind: "ok"; row: T }
  | { kind: "ambiguous" | "none"; query: string; candidates: T[] }

function resolveTarget<T extends { id: string; name: string }>(
  query: string | undefined,
  rows: T[],
): TargetResolution<T> {
  const q = (query ?? "").trim()
  if (!q) return { kind: "none", query: q, candidates: rows }
  const matched = matchRowsByName(q, rows)
  if (matched.length === 1) return { kind: "ok", row: matched[0] }
  return { kind: matched.length > 1 ? "ambiguous" : "none", query: q, candidates: rows }
}

function targetResolutionText<T extends { name: string }>(
  resolution: Exclude<TargetResolution<T>, { kind: "ok" }>,
  label: string,
): string {
  const names = candidateNames(resolution.candidates)
  if (resolution.kind === "ambiguous") {
    return `「${resolution.query}」匹配到多个${label}：${names}，请说得更具体些`
  }
  return `没找到${label}「${resolution.query}」，现有${label}：${names || "暂无"}`
}

function strParam(params: Record<string, unknown> | undefined, key: string): string {
  const value = params?.[key]
  return typeof value === "string" ? value.trim() : ""
}

function boolParam(params: Record<string, unknown> | undefined, key: string): boolean | undefined {
  const value = params?.[key]
  return typeof value === "boolean" ? value : undefined
}

function numParam(params: Record<string, unknown> | undefined, key: string): number | undefined {
  const value = params?.[key]
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

async function sendTestToChannel(db: PushDb, channel: ChannelRow, timeZone: string): Promise<string> {
  if (channel.status !== "active") return `渠道「${channel.name}」已停用，测试推送未发送`
  try {
    await sendChannelMessage(
      channel.type as ChannelType,
      buildChannelTestMessage(channel.type as ChannelType, channel.name, timeZone),
      {
        channelId: channel.id,
        webhook: channel.webhook,
        secret: channel.secret,
        corpId: channel.corpId,
        agentId: channel.agentId,
        botToken: channel.botToken,
        chatId: channel.chatId,
        config: channel.config,
      },
    )
    return `测试推送已发往「${channel.name}」`
  } catch (error) {
    const reason = (error instanceof Error ? error.message : "请稍后重试").replace(/。\s*$/, "")
    return `测试推送发送失败：${reason}`
  }
}

async function execPush(db: PushDb, command: ParsedCommand, ctx: ManageContext, timeZone: string): Promise<ManageResult> {
  const text = (command.text ?? "").trim()
  if (!text) return { text: "推送内容不能为空，请带上要发送的消息正文", flushStash: false }
  const resolution = await resolveChannel(db, ctx, command.channelName)
  if (resolution.kind !== "ok") return { text: channelResolutionText(resolution), flushStash: false }
  const channel = resolution.channel
  if (channel.status !== "active") {
    return { text: `渠道「${channel.name}」已停用，推送未发送`, flushStash: false }
  }
  try {
    const result = await sendToChannels(
      db,
      [channel as Channel],
      { title: "OnPush 推送", text },
      { type: "command", label: `${ctx.channelName ?? "指令"} 指令`, userId: ctx.userId },
    )
    if (result.ok) return { text: `已推送到「${channel.name}」：${text}`, flushStash: false }
    return { text: `推送到「${channel.name}」失败：${result.message}`, flushStash: false }
  } catch (error) {
    const reason = (error instanceof Error ? error.message : "请稍后重试").replace(/。\s*$/, "")
    return { text: `推送到「${channel.name}」失败：${reason}`, flushStash: false }
  }
}

async function execTest(db: PushDb, command: ParsedCommand, ctx: ManageContext, timeZone: string): Promise<ManageResult> {
  const resolution = await resolveChannel(db, ctx, command.channelName)
  if (resolution.kind !== "ok") return { text: channelResolutionText(resolution), flushStash: false }
  return { text: await sendTestToChannel(db, resolution.channel, timeZone), flushStash: false }
}

function formatHistoryTime(timeZone: string, iso: string): string {
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return iso
  const parts = zoneParts(timeZone, new Date(time))
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${parts.month}/${parts.day} ${pad(parts.hour)}:${pad(parts.minute)}`
}

async function execHistory(db: PushDb, command: ParsedCommand, ctx: ManageContext, timeZone: string): Promise<ManageResult> {
  const sourceType = strParam(command.params, "sourceType")
  const okRaw = command.params?.ok
  const rows = await listPushHistory(db, ctx.userId, {
    sourceType: (sourceType || undefined) as never,
    ok: typeof okRaw === "boolean" ? okRaw : undefined,
    limit: Math.min(Math.max(numParam(command.params, "limit") ?? 10, 1), 50),
  })
  if (rows.length === 0) return { text: "最近没有推送记录", flushStash: false }
  const lines = ["最近推送记录："]
  for (const row of rows) {
    let channelNames = ""
    try {
      const details = JSON.parse(row.channels || "[]") as Array<{ channelName?: string }>
      channelNames = details.map((d) => d.channelName).filter(Boolean).join("、")
    } catch {
      channelNames = ""
    }
    const title = row.title || row.summary || ""
    lines.push(
      `- ${formatHistoryTime(timeZone, row.createdAt)} ${title}（${row.ok ? "成功" : "失败"}${channelNames ? `｜${channelNames}` : ""}）`,
    )
  }
  return { text: lines.join("\n"), flushStash: false }
}

async function execChannels(db: PushDb, ctx: ManageContext): Promise<ManageResult> {
  const rows = await listUserChannels(db, ctx.userId)
  if (rows.length === 0) return { text: "还没有任何渠道", flushStash: false }
  const lines = [`共 ${rows.length} 个渠道：`]
  for (const row of rows) {
    const label = CHANNEL_LABELS[row.type as ChannelType] ?? row.type
    lines.push(`- ${row.name}（${label}）：${row.status === "active" ? "启用" : "已停用"}`)
  }
  return { text: lines.join("\n"), flushStash: false }
}

async function execReportSettings(db: PushDb, ctx: ManageContext): Promise<ManageResult> {
  const [daily, weekly, channelRows] = await Promise.all([
    getDailyReportConfig(db),
    getWeeklyReportConfig(db),
    listUserChannels(db, ctx.userId),
  ])
  const channelName = (id: string) => channelRows.find((c) => c.id === id)?.name ?? id
  const dailyChannels = daily.channelIds.length > 0 ? daily.channelIds.map(channelName).join("、") : "未指定渠道"
  const weeklyChannels = weekly.channelIds.length > 0 ? weekly.channelIds.map(channelName).join("、") : "未指定渠道"
  const lines = [
    `系统日报：${daily.enabled ? `每天 ${daily.time} 发送` : "未开启"}，渠道：${dailyChannels}`,
    `每周报告：${weekly.enabled ? `每${WEEKDAY_LABELS[weekly.weekday]} ${weekly.time} 发送` : "未开启"}，渠道：${weeklyChannels}`,
  ]
  return { text: lines.join("\n"), flushStash: false }
}

async function execMonitorCreate(db: PushDb, command: ParsedCommand, ctx: ManageContext): Promise<ManageResult> {
  const name = strParam(command.params, "name") || command.target || ""
  if (!name) return { text: "新建监控需要名称，如「帮我盯一下 https://example.com」", flushStash: false }
  const typeRaw = strParam(command.params, "type") || "http"
  if (!MONITOR_TYPES.includes(typeRaw as (typeof MONITOR_TYPES)[number])) {
    return { text: `监控类型只能是 ${MONITOR_TYPES.join("/")}`, flushStash: false }
  }
  const type = typeRaw as (typeof MONITOR_TYPES)[number]
  const interval = numParam(command.params, "intervalMinutes") ?? 5
  if (!MONITOR_INTERVALS.includes(interval)) {
    return { text: "检查间隔仅支持 1/5/15/30/60 分钟", flushStash: false }
  }
  const url = strParam(command.params, "url")
  if (type === "http" && !url) return { text: "http 监控需要目标地址 url", flushStash: false }
  const now = new Date().toISOString()
  const config =
    type === "http"
      ? { url, method: "GET", expectedStatus: 200 }
      : type === "tcp"
        ? { host: url, port: numParam(command.params, "port") ?? 443 }
        : type === "dns"
          ? { domain: url }
          : { steps: [] }
  const row = {
    id: generateId(),
    userId: ctx.userId,
    name,
    type,
    config: JSON.stringify(config),
    intervalMinutes: interval,
    targetType: null,
    targetId: null,
    isActive: boolParam(command.params, "isActive") ?? true,
    createdAt: now,
    updatedAt: now,
  }
  await db.insert(monitors).values(row as any)
  return { text: `已新建监控「${name}」（${type}，每 ${interval} 分钟检查一次）`, flushStash: false }
}

async function execMonitorUpdate(db: PushDb, command: ParsedCommand, ctx: ManageContext): Promise<ManageResult> {
  const rows = await db.query.monitors.findMany({ where: eq(monitors.userId, ctx.userId) })
  const resolution = resolveTarget(command.target, rows)
  if (resolution.kind !== "ok") return { text: targetResolutionText(resolution, "监控"), flushStash: false }
  const updates: Record<string, any> = { updatedAt: new Date().toISOString() }
  const name = strParam(command.params, "name")
  const interval = numParam(command.params, "intervalMinutes")
  const isActive = boolParam(command.params, "isActive")
  if (name) updates.name = name
  if (interval !== undefined) {
    if (!MONITOR_INTERVALS.includes(interval)) {
      return { text: "检查间隔仅支持 1/5/15/30/60 分钟", flushStash: false }
    }
    updates.intervalMinutes = interval
  }
  if (isActive !== undefined) updates.isActive = isActive
  if (Object.keys(updates).length === 1) {
    return { text: `没有要修改的内容，可改名称、检查间隔、启停`, flushStash: false }
  }
  await db.update(monitors).set(updates).where(eq(monitors.id, resolution.row.id))
  return { text: `已更新监控「${resolution.row.name}」`, flushStash: false }
}

async function execMonitorDelete(db: PushDb, command: ParsedCommand, ctx: ManageContext): Promise<ManageResult> {
  const rows = await db.query.monitors.findMany({ where: eq(monitors.userId, ctx.userId) })
  const resolution = resolveTarget(command.target, rows)
  if (resolution.kind !== "ok") return { text: targetResolutionText(resolution, "监控"), flushStash: false }
  await db.delete(monitors).where(eq(monitors.id, resolution.row.id))
  return { text: `已删除监控「${resolution.row.name}」`, flushStash: false }
}

async function execHeartbeatCreate(db: PushDb, command: ParsedCommand, ctx: ManageContext): Promise<ManageResult> {
  const name = strParam(command.params, "name") || command.target || ""
  const cron = strParam(command.params, "cron")
  if (!name) return { text: "新建心跳需要名称", flushStash: false }
  if (!cron) return { text: "新建心跳需要 cron 表达式，如「0 9 * * *」表示每天 9 点", flushStash: false }
  if (!isValidCron(cron)) return { text: "cron 表达式非法（需 5 段：分 时 日 月 周）", flushStash: false }
  const next = cronNextAfter(cron, new Date())
  if (!next) return { text: "cron 表达式无法计算下次触发时间", flushStash: false }
  const now = new Date().toISOString()
  await db.insert(heartbeats).values({
    id: generateId(),
    userId: ctx.userId,
    name,
    cron: cron.trim(),
    nextDueAt: next.toISOString(),
    targetType: null,
    targetId: null,
    isActive: boolParam(command.params, "isActive") ?? true,
    createdAt: now,
    updatedAt: now,
  } as any)
  return { text: `已新建心跳「${name}」（cron：${cron.trim()}）`, flushStash: false }
}

async function execHeartbeatUpdate(db: PushDb, command: ParsedCommand, ctx: ManageContext): Promise<ManageResult> {
  const rows = await db.query.heartbeats.findMany({ where: eq(heartbeats.userId, ctx.userId) })
  const resolution = resolveTarget(command.target, rows)
  if (resolution.kind !== "ok") return { text: targetResolutionText(resolution, "心跳"), flushStash: false }
  const updates: Record<string, any> = { updatedAt: new Date().toISOString() }
  const name = strParam(command.params, "name")
  const cron = strParam(command.params, "cron")
  const isActive = boolParam(command.params, "isActive")
  if (name) updates.name = name
  if (isActive !== undefined) updates.isActive = isActive
  if (cron) {
    if (!isValidCron(cron)) return { text: "cron 表达式非法（需 5 段：分 时 日 月 周）", flushStash: false }
    const next = cronNextAfter(cron, new Date())
    updates.cron = cron.trim()
    if (next) updates.nextDueAt = next.toISOString()
  }
  if (Object.keys(updates).length === 1) {
    return { text: "没有要修改的内容，可改名称、cron、启停", flushStash: false }
  }
  await db.update(heartbeats).set(updates).where(eq(heartbeats.id, resolution.row.id))
  return { text: `已更新心跳「${resolution.row.name}」`, flushStash: false }
}

async function execHeartbeatDelete(db: PushDb, command: ParsedCommand, ctx: ManageContext): Promise<ManageResult> {
  const rows = await db.query.heartbeats.findMany({ where: eq(heartbeats.userId, ctx.userId) })
  const resolution = resolveTarget(command.target, rows)
  if (resolution.kind !== "ok") return { text: targetResolutionText(resolution, "心跳"), flushStash: false }
  await db.delete(heartbeats).where(eq(heartbeats.id, resolution.row.id))
  return { text: `已删除心跳「${resolution.row.name}」`, flushStash: false }
}

async function execFollowingCreate(db: PushDb, command: ParsedCommand, ctx: ManageContext): Promise<ManageResult> {
  const type = strParam(command.params, "type") || "github"
  if (!FOLLOWING_TYPES.includes(type as (typeof FOLLOWING_TYPES)[number])) {
    return { text: `追踪类型只能是 ${FOLLOWING_TYPES.join("/")}`, flushStash: false }
  }
  const source = strParam(command.params, "source")
  if (!source) return { text: "新建追踪需要来源，如 github 仓库 owner/repo 或 RSS 地址", flushStash: false }
  const rsshubTargetParam = strParam(command.params, "rsshubTarget")
  const channelResolution = await resolveChannel(db, ctx, command.channelName)
  const channelRows =
    channelResolution.kind === "ok"
      ? [channelResolution.channel]
      : channelResolution.kind === "ambiguous"
        ? []
        : await listUserChannels(db, ctx.userId)
  if (channelResolution.kind === "ambiguous") {
    return { text: channelResolutionText(channelResolution), flushStash: false }
  }
  if (channelRows.length === 0) return { text: "没有可用的推送渠道，请先创建渠道", flushStash: false }
  let address
  try {
    address = await computeFollowingSource({
      type: type as (typeof FOLLOWING_TYPES)[number],
      source,
      rsshubTarget: (rsshubTargetParam || null) as any,
      rsshub: ctx.rsshub ?? null,
    })
  } catch (error) {
    const reason = error instanceof FeedError ? error.message : error instanceof Error ? error.message : "来源解析失败"
    return { text: `追踪来源无效：${reason}`, flushStash: false }
  }
  let initial
  try {
    initial = await fetchInitialItems(address, type as (typeof FOLLOWING_TYPES)[number])
  } catch (error) {
    const reason = error instanceof FeedError ? error.message : error instanceof Error ? error.message : "拉取失败"
    return { text: `拉取不到该来源，未创建：${reason}`, flushStash: false }
  }
  const intervalMinutes = numParam(command.params, "intervalMinutes") ?? FOLLOWING_DEFAULT_CHECK_INTERVAL_MINUTES
  const intervalError = checkIntervalError(intervalMinutes)
  if (intervalError) return { text: `刷新频率无效：${intervalError}`, flushStash: false }
  const now = new Date().toISOString()
  const row = {
    id: generateId(),
    userId: ctx.userId,
    name: strParam(command.params, "name") || address.sourceLabel || source,
    type,
    sourceUrl: address.sourceUrl,
    sourceLabel: address.sourceLabel,
    rsshubTarget: address.rsshubTarget,
    rsshubIdentifier: address.rsshubIdentifier,
    targetId: "",
    notify: boolParam(command.params, "notify") ?? true,
    includePrerelease: boolParam(command.params, "includePrerelease") ?? false,
    checkIntervalMinutes: intervalMinutes,
    status: "active" as const,
    createdAt: now,
    updatedAt: now,
  }
  await db.insert(followings).values(row as any)
  await db.insert(followingChannels).values(
    channelRows.map((channel) => ({ followingId: row.id, channelId: channel.id })),
  )
  await recordInitialItems(db, row.id, initial.items, new Date())
  return {
    text: `已新建追踪「${row.name}」，每 ${formatCheckInterval(intervalMinutes)} 检查一次，推送到 ${channelRows.map((c) => `「${c.name}」`).join("、")}`,
    flushStash: false,
  }
}

async function execFollowingUpdate(db: PushDb, command: ParsedCommand, ctx: ManageContext): Promise<ManageResult> {
  const rows = await db.query.followings.findMany({ where: eq(followings.userId, ctx.userId) })
  const resolution = resolveTarget(command.target, rows)
  if (resolution.kind !== "ok") return { text: targetResolutionText(resolution, "追踪"), flushStash: false }
  const updates: Record<string, any> = { updatedAt: new Date().toISOString() }
  const name = strParam(command.params, "name")
  const notify = boolParam(command.params, "notify")
  const resume = boolParam(command.params, "resume")
  const intervalMinutes = numParam(command.params, "intervalMinutes")
  if (name) updates.name = name
  if (notify !== undefined) updates.notify = notify
  if (intervalMinutes !== undefined) {
    const intervalError = checkIntervalError(intervalMinutes)
    if (intervalError) return { text: `刷新频率无效：${intervalError}`, flushStash: false }
    updates.checkIntervalMinutes = intervalMinutes
  }
  if (resume === true) {
    updates.status = "active"
    updates.consecutiveFailures = 0
    updates.lastError = null
  }
  if (Object.keys(updates).length === 1) {
    return { text: "没有要修改的内容，可改名称、推送开关 notify、刷新频率 intervalMinutes、恢复 resume", flushStash: false }
  }
  await db.update(followings).set(updates).where(eq(followings.id, resolution.row.id))
  return { text: `已更新追踪「${resolution.row.name}」`, flushStash: false }
}

async function execFollowingDelete(db: PushDb, command: ParsedCommand, ctx: ManageContext): Promise<ManageResult> {
  const rows = await db.query.followings.findMany({ where: eq(followings.userId, ctx.userId) })
  const resolution = resolveTarget(command.target, rows)
  if (resolution.kind !== "ok") return { text: targetResolutionText(resolution, "追踪"), flushStash: false }
  await db.delete(followings).where(eq(followings.id, resolution.row.id))
  return { text: `已删除追踪「${resolution.row.name}」`, flushStash: false }
}

async function execScheduleList(db: PushDb, ctx: ManageContext, timeZone: string): Promise<ManageResult> {
  const rows = await db.query.scheduledPushes.findMany({
    where: eq(scheduledPushes.userId, ctx.userId),
    orderBy: [desc(scheduledPushes.createdAt)],
    limit: 10,
  })
  if (rows.length === 0) return { text: "暂无定时推送", flushStash: false }
  const statusLabel: Record<string, string> = {
    pending: "待执行",
    sending: "发送中",
    sent: "已发送",
    cancelled: "已取消",
    failed: "失败",
  }
  const lines = [`共 ${rows.length} 条定时推送：`]
  for (const row of rows) {
    const fire = formatHistoryTime(timeZone, row.fireAt)
    const repeat = row.repeat === "daily" ? "，每天重复" : ""
    lines.push(`- ${row.title || row.content.slice(0, 20) || row.id}：${fire}${repeat}（${statusLabel[row.status] ?? row.status}）`)
  }
  return { text: lines.join("\n"), flushStash: false }
}

async function resolveScheduleTarget(db: PushDb, ctx: ManageContext, query: string | undefined) {
  const rows = await db.query.scheduledPushes.findMany({ where: eq(scheduledPushes.userId, ctx.userId) })
  const q = (query ?? "").trim()
  if (!q) return { kind: "none" as const, query: q, candidates: rows }
  const exact = rows.filter((row) => row.id === q)
  if (exact.length === 1) return { kind: "ok" as const, row: exact[0] }
  const matched = matchRowsByName(q, rows.map((row) => ({ id: row.id, name: row.title || row.content.slice(0, 30) || row.id })))
  if (matched.length === 1) {
    const row = rows.find((r) => r.id === matched[0].id)
    if (row) return { kind: "ok" as const, row }
  }
  return { kind: matched.length > 1 ? ("ambiguous" as const) : ("none" as const), query: q, candidates: rows }
}

async function execScheduleCreate(db: PushDb, command: ParsedCommand, ctx: ManageContext): Promise<ManageResult> {
  const fireAtRaw = strParam(command.params, "fireAt")
  const content = strParam(command.params, "content") || command.text || ""
  if (!fireAtRaw) return { text: "新建定时推送需要触发时间，如「明天早上 9 点」", flushStash: false }
  if (!content) return { text: "新建定时推送需要消息内容", flushStash: false }
  const fireAt = new Date(fireAtRaw)
  if (Number.isNaN(fireAt.getTime())) return { text: "触发时间格式无法识别，请换一种说法", flushStash: false }
  const repeatRaw = strParam(command.params, "repeat") || "none"
  if (!SCHEDULE_REPEATS.includes(repeatRaw as (typeof SCHEDULE_REPEATS)[number])) {
    return { text: `重复方式只能是 ${SCHEDULE_REPEATS.join("/")}`, flushStash: false }
  }
  const targetQuery = command.target ?? command.channelName
  let targetId: string | null = null
  if (targetQuery) {
    const endpointRows = await db.query.endpoints.findMany({ where: eq(endpoints.userId, ctx.userId) })
    const byName = matchRowsByName(targetQuery, endpointRows)
    if (byName.length === 1) {
      targetId = byName[0].id
    } else {
      const channelResolution = await resolveChannel(db, ctx, targetQuery)
      if (channelResolution.kind === "ok") {
        const endpoint = endpointRows.find((e) => e.channelId === channelResolution.channel.id)
        if (endpoint) targetId = endpoint.id
      }
      if (!targetId) {
        if (channelResolution.kind !== "ok") return { text: channelResolutionText(channelResolution), flushStash: false }
        return { text: `渠道「${channelResolution.channel.name}」还没有绑定推送接口，无法定时推送`, flushStash: false }
      }
    }
  } else {
    const endpointRows = await db.query.endpoints.findMany({
      where: and(eq(endpoints.userId, ctx.userId), eq(endpoints.status, "active")),
    })
    if (endpointRows.length === 0) return { text: "还没有可用的推送接口，无法定时推送", flushStash: false }
    targetId = endpointRows[0].id
  }
  await db.insert(scheduledPushes).values({
    id: generateId(),
    userId: ctx.userId,
    targetType: "endpoint",
    targetId,
    title: strParam(command.params, "title"),
    content,
    fireAt: fireAt.toISOString(),
    repeat: repeatRaw as (typeof SCHEDULE_REPEATS)[number],
    status: "pending",
    createdAt: new Date().toISOString(),
  } as any)
  return { text: `已新建定时推送：${content.slice(0, 30)}，${fireAtRaw} 触发`, flushStash: false }
}

async function execScheduleCancel(db: PushDb, command: ParsedCommand, ctx: ManageContext): Promise<ManageResult> {
  const resolution = await resolveScheduleTarget(db, ctx, command.target)
  if (resolution.kind !== "ok") {
    return { text: targetResolutionText(resolution as any, "定时推送"), flushStash: false }
  }
  if (resolution.row.status !== "pending") {
    return { text: `该定时推送当前状态为${resolution.row.status}，无需取消`, flushStash: false }
  }
  await db
    .update(scheduledPushes)
    .set({ status: "cancelled" })
    .where(eq(scheduledPushes.id, resolution.row.id))
  return { text: `已取消定时推送「${resolution.row.title || resolution.row.content.slice(0, 20)}」`, flushStash: false }
}

async function execScheduleDelete(db: PushDb, command: ParsedCommand, ctx: ManageContext): Promise<ManageResult> {
  const resolution = await resolveScheduleTarget(db, ctx, command.target)
  if (resolution.kind !== "ok") {
    return { text: targetResolutionText(resolution as any, "定时推送"), flushStash: false }
  }
  await db.delete(scheduledPushes).where(eq(scheduledPushes.id, resolution.row.id))
  return { text: `已删除定时推送「${resolution.row.title || resolution.row.content.slice(0, 20)}」`, flushStash: false }
}

async function execChannelEnable(db: PushDb, command: ParsedCommand, ctx: ManageContext): Promise<ManageResult> {
  const resolution = await resolveChannel(db, ctx, command.channelName ?? command.target)
  if (resolution.kind !== "ok") return { text: channelResolutionText(resolution), flushStash: false }
  await db.update(channels).set({ status: "active" }).where(eq(channels.id, resolution.channel.id))
  return { text: `已启用渠道「${resolution.channel.name}」`, flushStash: false }
}

async function execChannelDisable(db: PushDb, command: ParsedCommand, ctx: ManageContext): Promise<ManageResult> {
  const resolution = await resolveChannel(db, ctx, command.channelName ?? command.target)
  if (resolution.kind !== "ok") return { text: channelResolutionText(resolution), flushStash: false }
  await db.update(channels).set({ status: "inactive" }).where(eq(channels.id, resolution.channel.id))
  return { text: `已停用渠道「${resolution.channel.name}」`, flushStash: false }
}

async function execMuteNamedChannel(
  db: PushDb,
  command: ParsedCommand,
  ctx: ManageContext,
  timeZone: string,
): Promise<ManageResult> {
  if (typeof command.minutes !== "number") {
    return { text: "请带上时长，如「静默飞书渠道 30 分钟」", flushStash: false }
  }
  const resolution = await resolveChannel(db, ctx, command.channelName)
  if (resolution.kind !== "ok") return { text: channelResolutionText(resolution), flushStash: false }
  const now = ctx.now ?? new Date()
  const until = now.getTime() + command.minutes * 60_000
  await setChannelMuteUntil(db, resolution.channel.id, until)
  const parts = zoneParts(timeZone, new Date(until))
  const pad = (n: number) => String(n).padStart(2, "0")
  return {
    text: `已静默渠道「${resolution.channel.name}」${command.minutes} 分钟，截至 ${parts.month}/${parts.day} ${pad(parts.hour)}:${pad(parts.minute)} 自动恢复`,
    flushStash: false,
  }
}

export async function executeManagedCommand(
  db: PushDb,
  command: ParsedCommand,
  ctx: ManageContext,
): Promise<ManageResult> {
  const timeZone = await getTimezone(db)
  switch (command.name) {
    case "push":
      return execPush(db, command, ctx, timeZone)
    case "test":
      return execTest(db, command, ctx, timeZone)
    case "history":
      return execHistory(db, command, ctx, timeZone)
    case "channels":
      return execChannels(db, ctx)
    case "report_settings":
      return execReportSettings(db, ctx)
    case "monitor_create":
      return execMonitorCreate(db, command, ctx)
    case "monitor_update":
      return execMonitorUpdate(db, command, ctx)
    case "monitor_delete":
      return execMonitorDelete(db, command, ctx)
    case "heartbeat_create":
      return execHeartbeatCreate(db, command, ctx)
    case "heartbeat_update":
      return execHeartbeatUpdate(db, command, ctx)
    case "heartbeat_delete":
      return execHeartbeatDelete(db, command, ctx)
    case "following_create":
      return execFollowingCreate(db, command, ctx)
    case "following_update":
      return execFollowingUpdate(db, command, ctx)
    case "following_delete":
      return execFollowingDelete(db, command, ctx)
    case "schedule_list":
      return execScheduleList(db, ctx, timeZone)
    case "schedule_create":
      return execScheduleCreate(db, command, ctx)
    case "schedule_cancel":
      return execScheduleCancel(db, command, ctx)
    case "schedule_delete":
      return execScheduleDelete(db, command, ctx)
    case "channel_enable":
      return execChannelEnable(db, command, ctx)
    case "channel_disable":
      return execChannelDisable(db, command, ctx)
    case "mute":
      return execMuteNamedChannel(db, command, ctx, timeZone)
    default:
      return { text: "该指令暂未支持", flushStash: false }
  }
}
