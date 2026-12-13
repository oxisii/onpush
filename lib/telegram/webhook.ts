import type { channels } from "@/lib/db/schema/channels"
import { trustedOrigin } from "@/lib/trusted-origin"
import {
  getTelegramWebhookInfo,
  setTelegramCommands,
  setTelegramWebhook,
  type TelegramCommandEntry,
  type TelegramWebhookInfo,
} from "./api"
import { UNBOUND_TELEGRAM_MENU } from "./menu"

export const TELEGRAM_SECRET_HEADER = "x-telegram-bot-api-secret-token"
const SECRET_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-"
const SECRET_LENGTH = 32
const SECRET_MIN_LENGTH = 32

type ChannelRow = typeof channels.$inferSelect

export function generateWebhookSecret(): string {
  const bytes = new Uint8Array(SECRET_LENGTH)
  crypto.getRandomValues(bytes)
  let secret = ""
  for (const byte of bytes) secret += SECRET_ALPHABET[byte % SECRET_ALPHABET.length]
  return secret
}

/** 回调凭据必须达到随机生成密钥的长度，弱密钥直接失效，需重新设置回调轮换 */
export function isValidSecretFormat(secret: string): boolean {
  return new RegExp(`^[A-Za-z0-9_-]{${SECRET_MIN_LENGTH},256}$`).test(secret)
}

export function verifyWebhookSecret(expected: string, provided: string): boolean {
  const want = String(expected ?? "")
  const got = String(provided ?? "")
  if (!want || !got) return false
  if (want.length !== got.length) return false
  let diff = 0
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i)
  return diff === 0
}

export function authorizeTelegramUpdate(
  channel: Pick<ChannelRow, "secret">,
  providedSecret: string | null,
): boolean {
  const expected = String(channel.secret || "").trim()
  if (!isValidSecretFormat(expected)) return false
  return verifyWebhookSecret(expected, String(providedSecret ?? ""))
}

function telegramWebhookPath(channelId: string): string {
  return `/api/telegram/webhook/${encodeURIComponent(channelId)}`
}

export function telegramWebhookUrl(origin: string, channelId: string): string {
  return `${origin.replace(/\/+$/, "")}${telegramWebhookPath(channelId)}`
}

export function requestOrigin(request: Request): string {
  const url = new URL(request.url)
  const proto =
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || url.protocol.replace(":", "")
  const host =
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    request.headers.get("host") ||
    url.host
  return trustedOrigin(`${proto}://${host}`)
}

interface EnableWebhookResult {
  url: string
  secret: string
  commands: TelegramCommandEntry[]
  commandsOk: boolean
  commandsError: string | null
  info: TelegramWebhookInfo | null
}

export async function enableTelegramWebhook(params: {
  botToken: string
  origin: string
  channelId: string
  secret: string
}): Promise<EnableWebhookResult> {
  const url = telegramWebhookUrl(params.origin, params.channelId)
  await setTelegramWebhook(params.botToken, url, params.secret)
  let commandsOk = true
  let commandsError: string | null = null
  try {
    await setTelegramCommands(params.botToken, UNBOUND_TELEGRAM_MENU)
  } catch (error) {
    commandsOk = false
    commandsError = error instanceof Error ? error.message : "指令菜单注册失败"
  }
  let info: TelegramWebhookInfo | null = null
  try {
    info = await getTelegramWebhookInfo(params.botToken)
  } catch {
    info = null
  }
  return {
    url,
    secret: params.secret,
    commands: UNBOUND_TELEGRAM_MENU,
    commandsOk,
    commandsError,
    info,
  }
}
