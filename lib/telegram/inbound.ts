import type { channels } from "@/lib/db/schema/channels"
import { appSettings } from "@/lib/db/schema/push-history"
import { processInboundText, type InboundOutcome } from "@/lib/commands/engine"
import { flushMutedStash } from "@/lib/commands/reply"
import type { PushDb } from "@/lib/push"
import { sendTelegramText } from "./api"
import { syncTelegramChatMenu } from "./menu"

type ChannelRow = typeof channels.$inferSelect

/** 同一渠道同一 update_id 的短期幂等：首次见到返回 true，重复投递返回 false */
export async function claimTelegramUpdate(
  db: PushDb,
  channelId: string,
  updateId: number,
  now = new Date(),
): Promise<boolean> {
  const inserted = await db
    .insert(appSettings)
    .values({
      key: `tgdedup:${channelId}:${updateId}`,
      value: now.toISOString(),
      updatedAt: now.toISOString(),
    })
    .onConflictDoNothing()
    .returning()
  return inserted.length > 0
}

interface TelegramChat {
  id: number | string
  type?: string
}

export interface TelegramMessage {
  message_id?: number
  text?: string
  chat?: TelegramChat
  from?: { id: number | string; language_code?: string }
}

export interface TelegramUpdate {
  update_id?: number
  message?: TelegramMessage
  edited_message?: TelegramMessage
}

interface TelegramInboundText {
  chatId: string
  fromId: string
  chatType: string | null
  languageCode: string | null
  text: string
}

export function extractTelegramText(update: TelegramUpdate | null | undefined): TelegramInboundText | null {
  const message = update?.message ?? update?.edited_message
  const text = String(message?.text ?? "").trim()
  const chatId = message?.chat?.id
  const fromId = message?.from?.id
  if (!text || chatId === undefined || chatId === null) return null
  if (fromId === undefined || fromId === null) return null
  return {
    chatId: String(chatId),
    fromId: String(fromId),
    chatType: typeof message?.chat?.type === "string" ? message.chat.type : null,
    languageCode:
      typeof message?.from?.language_code === "string" ? message.from.language_code : null,
    text,
  }
}

export async function handleTelegramUpdate(
  db: PushDb,
  env: CloudflareEnv,
  channel: ChannelRow,
  update: TelegramUpdate | null | undefined,
  now = new Date(),
): Promise<InboundOutcome | null> {
  const inbound = extractTelegramText(update)
  if (!inbound) return null
  const botToken = String(channel.botToken || "").trim()
  if (!botToken) return null
  const boundRecipientId = String(channel.chatId || "").trim()

  const outcome = await processInboundText({
    db,
    env,
    channel: { id: channel.id, name: channel.name, type: channel.type },
    userId: channel.userId,
    senderId: inbound.fromId,
    senderChatId: inbound.chatId,
    boundRecipientId,
    text: inbound.text,
    languageCode: inbound.languageCode,
    reply: (text) => sendTelegramText(botToken, inbound.chatId, text),
    now,
  })
  if (boundRecipientId) {
    await syncTelegramChatMenu(db, {
      botToken,
      channelId: channel.id,
      chatId: inbound.chatId,
      access: outcome.handled ? (outcome.access ?? "owner") : "unbound",
      languageCode: inbound.languageCode,
    })
  }
  if (outcome.handled && outcome.flushStash) {
    await flushMutedStash(db)
  }
  return outcome
}
