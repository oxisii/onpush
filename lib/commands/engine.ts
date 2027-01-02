import { eq } from "drizzle-orm"
import type { PushDb } from "@/lib/push"
import { recordPushHistory } from "@/lib/push-history"
import { isOwnerUser } from "@/lib/owner"
import { mcpKeys } from "@/lib/db/schema/mcp-keys"
import type { McpKeyTier } from "@/lib/db/schema/mcp-keys"
import { ACCESS_TIER_SHORT_LABELS } from "@/lib/access/tiers"
import { classifyCommandWithAi, type AiLike } from "./ai"
import {
  clearBindFailures,
  clearBindPending,
  commandAllowedForTier,
  createChannelKeyBinding,
  DESTRUCTIVE_COMMANDS,
  getBindPending,
  getChannelKeyBinding,
  isBindLocked,
  isChannelBindLocked,
  parseBindRequest,
  redeemBindCode,
  reserveBindAttempt,
  startBindPending,
} from "./binding"
import { collectAiCommandContext } from "./context"
import { readRsshubConfig } from "@/lib/following/rsshub-config"
import {
  aiUnavailableText,
  executeCommand,
  muteDurationText,
  unknownCommandText,
} from "./execute"
import { getAiCommandModel } from "./model"
import {
  COMMAND_NAMES,
  commandDisplayName,
  commandLang,
  helpText,
  isPendingCancelText,
  isPendingConfirmText,
  parseCommand,
  type ParsedCommand,
} from "./parser"
import {
  claimUnknownHelpMenu,
  clearPendingConfirm,
  getAiCommandPrompt,
  getPendingConfirm,
  isAiCommandEnabled,
  isRateLimited,
  recordInbound,
  setPendingConfirm,
} from "./store"

interface InboundChannel {
  id: string
  name: string
  type: string
}

export interface InboundRequest {
  db: PushDb
  env?: CloudflareEnv
  channel: InboundChannel
  userId: string
  senderId: string
  senderChatId?: string
  boundRecipientId: string
  text: string
  languageCode?: string | null
  reply: (text: string) => Promise<void>
  now?: Date
}

export type CommandAccess = "owner" | "unbound" | McpKeyTier

export type InboundOutcome =
  | { handled: false; reason: "not_bound" }
  | {
      handled: true
      command: string | null
      reply: string
      menu?: string
      flushStash?: boolean
      access?: CommandAccess
    }

export function isBoundRecipient(senderId: string, boundRecipientId: string): boolean {
  const sender = senderId.trim()
  const bound = boundRecipientId.trim()
  return Boolean(sender) && Boolean(bound) && sender === bound
}

async function recordCommandHistory(
  db: PushDb,
  req: InboundRequest,
  commandName: string | null,
  replyText: string,
  ok: boolean,
): Promise<void> {
  await recordPushHistory(db, {
    source: {
      type: "command",
      label: `${req.channel.name} 指令`,
      userId: req.userId,
    },
    messageObj: {
      title: commandName
        ? `指令：${commandDisplayName(commandName as ParsedCommand["name"]) ?? commandName}`
        : "无法识别",
    },
    details: [
      {
        channelId: req.channel.id,
        channelName: req.channel.name,
        ok,
        message: replyText.slice(0, 100),
      },
    ],
    ok,
  })
}

async function replyNoticeWithMenu(
  req: InboundRequest,
  text: string,
  commandName: string | null,
  access: CommandAccess,
): Promise<InboundOutcome> {
  const menu = helpText(commandLang(req.languageCode))
  await req.reply(text).catch(() => {})
  await req.reply(menu).catch(() => {})
  await recordCommandHistory(req.db, req, commandName, text, true)
  return { handled: true, command: commandName, reply: text, menu, access }
}

async function replyUnrecognized(
  req: InboundRequest,
  text: string,
  access: CommandAccess,
  now: Date,
): Promise<InboundOutcome> {
  const withMenu = await claimUnknownHelpMenu(req.db, {
    channelId: req.channel.id,
    senderId: req.senderId,
    now,
  })
  const menu = withMenu ? helpText(commandLang(req.languageCode)) : undefined
  await req.reply(text).catch(() => {})
  if (menu) await req.reply(menu).catch(() => {})
  await recordCommandHistory(req.db, req, null, text, true)
  return { handled: true, command: null, reply: text, menu, access }
}

function needsAiClassification(command: ParsedCommand | null): boolean {
  if (!command) return true
  return command.name === "mute" && command.minutes === undefined
}

function sanitizePendingCommand(payload: unknown): ParsedCommand | null {
  if (!payload || typeof payload !== "object") return null
  const candidate = payload as ParsedCommand
  if (typeof candidate.name !== "string" || !COMMAND_NAMES.includes(candidate.name as ParsedCommand["name"])) {
    return null
  }
  return candidate
}

function destructiveConfirmText(command: ParsedCommand): string {
  const object = command.target ?? command.channelName ?? ""
  return `确认${commandDisplayName(command.name)}${object ? `「${object}」` : ""}？回复「确认」执行，回复「取消」放弃`
}

function tierLabel(tier: McpKeyTier): string {
  return ACCESS_TIER_SHORT_LABELS[tier] ?? tier
}

async function processBindFlow(
  req: InboundRequest,
  now: Date,
  access: CommandAccess,
): Promise<InboundOutcome> {
  const channelId = req.channel.id
  const senderId = req.senderId
  const nowMs = now.getTime()
  const bindRequest = parseBindRequest(req.text)
  const pending = await getBindPending(req.db, channelId, senderId, nowMs)

  if (bindRequest?.kind === "start") {
    if (
      (await isBindLocked(req.db, channelId, senderId, nowMs)) ||
      (await isChannelBindLocked(req.db, channelId, nowMs))
    ) {
      const reply = "绑定尝试过于频繁，已锁定 10 分钟"
      await req.reply(reply).catch(() => {})
      return { handled: true, command: "bind", reply, access }
    }
    await startBindPending(req.db, channelId, senderId, nowMs)
    const reply = "已开始绑定，请在 5 分钟内发送绑定码完成绑定"
    await req.reply(reply).catch(() => {})
    await recordCommandHistory(req.db, req, "bind", reply, true)
    return { handled: true, command: "bind", reply, access }
  }

  const codeText = bindRequest?.kind === "key" ? bindRequest.key : pending ? req.text.trim() : null
  if (!codeText) {
    return { handled: false, reason: "not_bound" }
  }

  const reserved = await reserveBindAttempt(req.db, channelId, senderId, nowMs)
  if (reserved.locked) {
    const reply = "绑定码错误次数过多，绑定已锁定 10 分钟"
    await req.reply(reply).catch(() => {})
    return { handled: true, command: "bind", reply, access }
  }

  const redeemed = await redeemBindCode(req.db, codeText, nowMs)
  if (!redeemed) {
    const reply = `绑定码无效，还可尝试 ${reserved.remaining} 次`
    await req.reply(reply).catch(() => {})
    await recordCommandHistory(req.db, req, "bind", reply, false)
    return { handled: true, command: "bind", reply, access }
  }

  const key = await req.db.query.mcpKeys.findFirst({ where: eq(mcpKeys.id, redeemed.mcpKeyId) })
  if (!key || !key.enabled) {
    const reply = `绑定码无效，还可尝试 ${reserved.remaining} 次`
    await req.reply(reply).catch(() => {})
    await recordCommandHistory(req.db, req, "bind", reply, false)
    return { handled: true, command: "bind", reply, access }
  }

  await createChannelKeyBinding(req.db, channelId, senderId, key.id)
  await clearBindPending(req.db, channelId, senderId)
  await clearBindFailures(req.db, channelId, senderId)
  const text = `绑定成功，已获得「${key.name}」${tierLabel(key.tier)}档能力`
  const menu = helpText(commandLang(req.languageCode))
  await req.reply(text).catch(() => {})
  await req.reply(menu).catch(() => {})
  await recordCommandHistory(req.db, req, "bind", text, true)
  return { handled: true, command: "bind", reply: text, menu, access: key.tier }
}

export async function processInboundText(req: InboundRequest): Promise<InboundOutcome> {
  const now = req.now ?? new Date()
  await recordInbound(req.db, { channelId: req.channel.id, senderId: req.senderId, now })
  let tier: McpKeyTier | null = null
  let access: CommandAccess = "owner"
  if (
    !isBoundRecipient(req.senderId, req.boundRecipientId) ||
    (req.senderChatId != null && !isBoundRecipient(req.senderChatId, req.boundRecipientId))
  ) {
    const existing = await getChannelKeyBinding(req.db, req.channel.id, req.senderId)
    if (!existing) {
      return processBindFlow(req, now, "unbound")
    }
    tier = existing.key.tier
    access = tier
  }

  const bindOutcome = await processBindFlow(req, now, access)
  if (bindOutcome.handled) return bindOutcome

  if (await isRateLimited(req.db, req.channel.id, now.getTime())) {
    const reply = "指令过于频繁，请稍后再试"
    await req.reply(reply).catch(() => {})
    return { handled: true, command: null, reply, access }
  }

  let command: ParsedCommand | null = null
  let viaAi = false
  let confirmedFromPending = false

  const pending = await getPendingConfirm(req.db, req.channel.id, req.senderId, now.getTime())
  if (pending && isPendingConfirmText(req.text)) {
    await clearPendingConfirm(req.db, req.channel.id, req.senderId)
    command = sanitizePendingCommand(pending.payload)
    confirmedFromPending = Boolean(command)
    if (!command) {
      const reply = "待确认的操作已失效，请重新发送指令"
      await req.reply(reply).catch(() => {})
      await recordCommandHistory(req.db, req, pending.command as ParsedCommand["name"], reply, false)
      return { handled: true, command: pending.command, reply, access }
    }
  } else if (pending && isPendingCancelText(req.text)) {
    await clearPendingConfirm(req.db, req.channel.id, req.senderId)
    const reply = "已取消上一步操作"
    await req.reply(reply).catch(() => {})
    await recordCommandHistory(req.db, req, pending.command as ParsedCommand["name"], reply, true)
    return { handled: true, command: pending.command, reply, access }
  } else {
    const exact = parseCommand(req.text)
    if (exact && tier && !commandAllowedForTier(exact.name, tier)) {
      const reply = `当前绑定密钥为${tierLabel(tier)}档，无权限执行「${commandDisplayName(exact.name)}」`
      await req.reply(reply).catch(() => {})
      await recordCommandHistory(req.db, req, exact.name, reply, false)
      return { handled: true, command: exact.name, reply, access }
    }
    command = exact

    if (needsAiClassification(exact)) {
      const aiEnabled = await isAiCommandEnabled(req.db)
      const ai = aiEnabled ? (req.env?.AI as AiLike | undefined) : undefined
      if (ai) {
        const context = await collectAiCommandContext(req.db, {
          channel: req.channel,
          userId: req.userId,
          now,
          includeMonitors: tier === null || tier === "full" || tier === "readonly",
        })
        const model = await getAiCommandModel(req.db)
        const customPrompt = await getAiCommandPrompt(req.db)
        const result = await classifyCommandWithAi(ai, req.text, { now, context, customPrompt, model })
        if (result.kind === "command") {
          command = result.command
          viaAi = true
        } else if (exact) {
          return replyNoticeWithMenu(req, muteDurationText(), exact.name, access)
        } else {
          const text = result.kind === "error" ? aiUnavailableText() : unknownCommandText()
          return replyUnrecognized(req, text, access, now)
        }
      } else {
        if (exact) return replyNoticeWithMenu(req, muteDurationText(), exact.name, access)
        return replyUnrecognized(req, unknownCommandText(), access, now)
      }
    }
  }

  const resolved = command as ParsedCommand
  if (tier && !commandAllowedForTier(resolved.name, tier)) {
    const reply = `当前绑定密钥为${tierLabel(tier)}档，无权限执行「${commandDisplayName(resolved.name)}」`
    await req.reply(reply).catch(() => {})
    await recordCommandHistory(req.db, req, resolved.name, reply, false)
    return { handled: true, command: resolved.name, reply, access }
  }
  if (DESTRUCTIVE_COMMANDS.has(resolved.name) && !confirmedFromPending) {
    await setPendingConfirm(req.db, req.channel.id, req.senderId, resolved.name, resolved, now.getTime())
    const reply = destructiveConfirmText(resolved)
    await req.reply(reply).catch(() => {})
    await recordCommandHistory(req.db, req, resolved.name, reply, true)
    return { handled: true, command: resolved.name, reply, access }
  }
  try {
    const globalMuteAllowed =
      tier === "full" || (tier === null && (await isOwnerUser(req.db, req.userId)))
    const result = await executeCommand(req.db, resolved, {
      userId: req.userId,
      channelId: req.channel.id,
      channelName: req.channel.name,
      now,
      globalMuteAllowed,
      lang: commandLang(req.languageCode),
      rsshub: readRsshubConfig(req.env ?? {}),
    })
    await req.reply(result.text).catch(() => {})
    await recordCommandHistory(req.db, req, resolved.name, result.text, true)
    return {
      handled: true,
      command: viaAi ? `${resolved.name}(ai)` : resolved.name,
      reply: result.text,
      flushStash: result.flushStash,
      access,
    }
  } catch (error) {
    console.warn(`[commands] execute ${resolved.name} failed`, error)
    const reply = "指令执行失败，请稍后再试或回复 /help"
    await req.reply(reply).catch(() => {})
    await recordCommandHistory(req.db, req, resolved.name, reply, false)
    return { handled: true, command: resolved.name, reply, access }
  }
}
