import { and, desc, eq, gt, inArray } from "drizzle-orm"
import { channels } from "@/lib/db/schema/channels"
import { followings } from "@/lib/db/schema/followings"
import { incidents, monitors } from "@/lib/db/schema/monitors"
import { sendChannelMessage, type ChannelType } from "@/lib/channels"
import { buildChannelTestMessage } from "@/lib/channels/test-payload"
import type { PushDb } from "@/lib/push"
import { helpText, type CommandLang, type ParsedCommand } from "./parser"
import {
  clearChannelMute,
  clearMute,
  getConfirmedIncidents,
  markIncidentsConfirmed,
  setChannelMuteUntil,
  setMuteUntil,
} from "./store"
import { getTimezone, zoneParts } from "@/lib/timezone"
import type { RsshubConfig } from "@/lib/following/rsshub-config"
import { executeManagedCommand } from "./manage"

const LIST_LIMIT = 10

const MANAGED_COMMANDS: ReadonlySet<ParsedCommand["name"]> = new Set([
  "push",
  "history",
  "channels",
  "report_settings",
  "monitor_create",
  "monitor_update",
  "monitor_delete",
  "heartbeat_create",
  "heartbeat_update",
  "heartbeat_delete",
  "following_create",
  "following_update",
  "following_delete",
  "schedule_list",
  "schedule_create",
  "schedule_cancel",
  "schedule_delete",
  "channel_enable",
  "channel_disable",
])

function formatTime(timeZone: string, iso: string | null | undefined): string {
  if (!iso) return "未检查"
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return iso
  const parts = zoneParts(timeZone, new Date(time))
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${parts.month}/${parts.day} ${pad(parts.hour)}:${pad(parts.minute)}`
}

function formatDuration(minutes: number): string {
  if (minutes % 1440 === 0) return `${minutes / 1440} 天`
  if (minutes % 60 === 0) return `${minutes / 60} 小时`
  return `${minutes} 分钟`
}

function formatUntil(timeZone: string, until: number): string {
  const parts = zoneParts(timeZone, new Date(until))
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${parts.month}/${parts.day} ${pad(parts.hour)}:${pad(parts.minute)}`
}

async function buildStatusText(db: PushDb, userId: string, timeZone: string, now: Date): Promise<string> {
  const monitorList = await db.query.monitors.findMany({
    where: and(eq(monitors.isActive, true), eq(monitors.userId, userId)),
  })
  const up = monitorList.filter((m) => m.status === "up").length
  const down = monitorList.filter((m) => m.status === "down" || m.status === "pending").length
  const followingList = await db.query.followings.findMany({
    where: eq(followings.userId, userId),
  })
  const activeTracks = followingList.filter((f) => f.status === "active").length
  const monitorIds = monitorList.map((m) => m.id)
  const recentIncidents = monitorIds.length
    ? await db.query.incidents.findMany({
        where: and(
          gt(incidents.startedAt, new Date(now.getTime() - 24 * 3600_000).toISOString()),
          inArray(incidents.monitorId, monitorIds),
        ),
        orderBy: [desc(incidents.startedAt)],
        limit: 3,
      })
    : []
  const monitorNameById = new Map(monitorList.map((m) => [m.id, m.name]))
  const lines = [
    `监控 ${up} 正常 / ${down} 异常（共 ${monitorList.length} 个）`,
    `追踪 ${activeTracks} 个活跃（共 ${followingList.length} 个）`,
  ]
  if (recentIncidents.length > 0) {
    lines.push("最近 24 小时动态：")
    for (const inc of recentIncidents) {
      lines.push(`- ${monitorNameById.get(inc.monitorId) ?? "监控"} ${inc.status === "open" ? "故障中" : "已恢复"}（${formatTime(timeZone, inc.startedAt)}）`)
    }
  } else {
    lines.push("最近 24 小时无告警动态")
  }
  return lines.join("\n")
}

async function buildMonitorText(db: PushDb, userId: string, timeZone: string): Promise<string> {
  const list = await db.query.monitors.findMany({
    where: and(eq(monitors.isActive, true), eq(monitors.userId, userId)),
    orderBy: [desc(monitors.lastCheckAt)],
    limit: LIST_LIMIT,
  })
  if (list.length === 0) return "暂无启用的监控"
  const statusLabel: Record<string, string> = { up: "正常", down: "故障", pending: "待确认", unknown: "未知" }
  const lines = [`共 ${list.length} 个监控：`]
  for (const m of list) {
    lines.push(`- ${m.name}：${statusLabel[m.status] ?? m.status}（最近 ${formatTime(timeZone, m.lastCheckAt)}）`)
  }
  return lines.join("\n")
}

async function buildTrackText(db: PushDb, userId: string): Promise<string> {
  const list = await db.query.followings.findMany({
    where: eq(followings.userId, userId),
    orderBy: [desc(followings.lastPushedAt)],
    limit: LIST_LIMIT,
  })
  if (list.length === 0) return "暂无追踪关注"
  const statusLabel: Record<string, string> = { active: "活跃", paused: "已暂停", invalid: "失效" }
  const lines = [`共 ${list.length} 个追踪：`]
  for (const f of list) {
    const latest = f.latestItemTitle ? `，最近：${f.latestItemTitle}` : ""
    lines.push(`- ${f.name}（${f.type}）：${statusLabel[f.status] ?? f.status}${latest}`)
  }
  return lines.join("\n")
}

async function buildRecentText(db: PushDb, userId: string, timeZone: string, now: Date): Promise<string> {
  const monitorList = await db.query.monitors.findMany({
    where: eq(monitors.userId, userId),
    columns: { id: true, name: true },
  })
  const monitorIds = monitorList.map((m) => m.id)
  if (monitorIds.length === 0) return "暂无告警记录"
  const recent = await db.query.incidents.findMany({
    where: inArray(incidents.monitorId, monitorIds),
    orderBy: [desc(incidents.startedAt)],
    limit: LIST_LIMIT,
  })
  if (recent.length === 0) return "暂无告警记录"
  const confirmed = await getConfirmedIncidents(db)
  const monitorNameById = new Map(monitorList.map((m) => [m.id, m.name]))
  const lines = ["最近告警："]
  for (const inc of recent) {
    const state = confirmed[inc.id]
      ? "已确认"
      : inc.status === "open"
        ? "故障中未确认"
        : "已恢复未确认"
    lines.push(`- ${monitorNameById.get(inc.monitorId) ?? "监控"}（${formatTime(timeZone, inc.startedAt)}）：${state}`)
  }
  const newestUnconfirmed = recent.find((inc) => !confirmed[inc.id])
  if (newestUnconfirmed) {
    await markIncidentsConfirmed(db, [newestUnconfirmed.id], now)
    lines.push(
      `已确认最近一条：${monitorNameById.get(newestUnconfirmed.monitorId) ?? "监控"}（${formatTime(timeZone, newestUnconfirmed.startedAt)}）`,
    )
  } else {
    lines.push("最近告警都已确认")
  }
  return lines.join("\n")
}

async function sendTestPush(
  db: PushDb,
  channelId: string,
  userId: string,
  timeZone: string,
): Promise<string> {
  const channel = await db.query.channels.findFirst({
    where: and(eq(channels.id, channelId), eq(channels.userId, userId)),
  })
  if (!channel) return "没找到本通道，测试推送未发送"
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
    return "测试推送已发出"
  } catch (error) {
    const reason = (error instanceof Error ? error.message : "请稍后重试").replace(/。\s*$/, "")
    return `测试推送发送失败：${reason}`
  }
}

interface ExecuteResult {
  text: string
  flushStash: boolean
}

interface ExecuteContext {
  userId: string
  channelId?: string
  channelName?: string
  now?: Date
  globalMuteAllowed?: boolean
  lang?: CommandLang
  rsshub?: RsshubConfig | null
}

const GLOBAL_MUTE_DENIED_TEXT = "全局静默需要实例所有者或全部档密钥"

const MUTE_DURATION_HINT = "请带上时长，如「静默 30 分钟」「静默此通道十分钟」"

export async function executeCommand(db: PushDb, command: ParsedCommand, ctx: ExecuteContext): Promise<ExecuteResult> {
  const now = ctx.now ?? new Date()
  const timeZone = await getTimezone(db)
  switch (command.name) {
    case "help":
      return { text: helpText(ctx.lang ?? "en"), flushStash: false }
    case "status":
      return { text: await buildStatusText(db, ctx.userId, timeZone, now), flushStash: false }
    case "monitor":
      return { text: await buildMonitorText(db, ctx.userId, timeZone), flushStash: false }
    case "track":
      return { text: await buildTrackText(db, ctx.userId), flushStash: false }
    case "confirm":
      return { text: await buildRecentText(db, ctx.userId, timeZone, now), flushStash: false }
    case "mute": {
      if (typeof command.minutes !== "number") {
        return { text: MUTE_DURATION_HINT, flushStash: false }
      }
      if (command.channelName) {
        return executeManagedCommand(db, command, ctx)
      }
      const until = now.getTime() + command.minutes * 60_000
      const duration = formatDuration(command.minutes)
      const at = formatUntil(timeZone, until)
      if (command.scope === "channel") {
        if (!ctx.channelId) {
          return { text: "本通道静默需要在渠道里使用", flushStash: false }
        }
        await setChannelMuteUntil(db, ctx.channelId, until)
        return {
          text: `已静默本通道 ${duration}，截至 ${at} 自动恢复，期间本通道推送不发送`,
          flushStash: false,
        }
      }
      if (!ctx.globalMuteAllowed) {
        return { text: GLOBAL_MUTE_DENIED_TEXT, flushStash: false }
      }
      await setMuteUntil(db, until)
      return {
        text: `已全局静默 ${duration}，截至 ${at} 自动恢复，期间推送暂存补发`,
        flushStash: false,
      }
    }
    case "resume": {
      if (command.scope === "channel") {
        if (!ctx.channelId) {
          return { text: "本通道恢复需要在渠道里使用", flushStash: false }
        }
        await clearChannelMute(db, ctx.channelId)
        return { text: "已恢复本通道推送", flushStash: false }
      }
      if (!ctx.globalMuteAllowed) {
        return { text: GLOBAL_MUTE_DENIED_TEXT, flushStash: false }
      }
      await clearMute(db)
      return { text: "已解除静默，暂存的推送会立即合并补发", flushStash: true }
    }
    case "test": {
      if (command.channelName) {
        return executeManagedCommand(db, command, ctx)
      }
      if (!ctx.channelId) {
        return { text: "本通道测试需要在渠道里使用", flushStash: false }
      }
      return {
        text: await sendTestPush(db, ctx.channelId, ctx.userId, timeZone),
        flushStash: false,
      }
    }
    default: {
      if (MANAGED_COMMANDS.has(command.name)) {
        return executeManagedCommand(db, command, ctx)
      }
      return { text: unknownCommandText(), flushStash: false }
    }
  }
}

export function unknownCommandText(): string {
  return "没有识别到指令，回复 /help 查看全部指令"
}

export function aiUnavailableText(): string {
  return "识别服务暂时不可用，回复 /help 查看全部指令"
}

export function muteDurationText(): string {
  return MUTE_DURATION_HINT
}
