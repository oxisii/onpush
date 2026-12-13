import { eq } from "drizzle-orm"
import { commandAllowedForTier } from "@/lib/commands/binding"
import { commandLang, type CommandLang, type CommandName } from "@/lib/commands/parser"
import { appSettings } from "@/lib/db/schema/push-history"
import type { McpKeyTier } from "@/lib/db/schema/mcp-keys"
import type { PushDb } from "@/lib/push"
import {
  deleteTelegramCommands,
  setTelegramCommands,
  type TelegramCommandEntry,
  type TelegramCommandScope,
} from "./api"

interface MenuEntry {
  name?: CommandName
  command: string
  description: Record<CommandLang, string>
}

const FULL_MENU: MenuEntry[] = [
  {
    name: "status",
    command: "status",
    description: { en: "Monitors and trackers overview", zh: "监控与追踪概览" },
  },
  {
    name: "monitor",
    command: "monitors",
    description: { en: "Monitor list and status", zh: "监控列表与状态" },
  },
  {
    name: "track",
    command: "following",
    description: { en: "Trackers and latest updates", zh: "追踪列表与最新更新" },
  },
  {
    name: "confirm",
    command: "recent",
    description: { en: "Latest alerts, acknowledge the newest", zh: "最近告警，确认最新一条" },
  },
  {
    name: "test",
    command: "test",
    description: { en: "Send a test push to this channel", zh: "向本通道发送测试推送" },
  },
  {
    name: "mute",
    command: "mute",
    description: { en: "Mute for a while, e.g. /mute 30", zh: "静默一段时间，如 /mute 30" },
  },
  {
    name: "resume",
    command: "resume",
    description: { en: "End mute early", zh: "提前解除静默" },
  },
  {
    name: "help",
    command: "help",
    description: { en: "Show all commands", zh: "查看全部指令" },
  },
]

const UNBOUND_MENU: MenuEntry[] = [
  { command: "bind", description: { en: "Bind with a one-time code", zh: "使用一次性绑定码绑定" } },
  { command: "help", description: { en: "Show all commands", zh: "查看全部指令" } },
]

function toEntry(entry: MenuEntry, lang: CommandLang): TelegramCommandEntry {
  return { command: entry.command, description: entry.description[lang] }
}

type TelegramMenuAccess = "owner" | "unbound" | McpKeyTier

export function telegramMenuFor(
  access: TelegramMenuAccess,
  languageCode?: string | null,
): TelegramCommandEntry[] {
  const lang = commandLang(languageCode)
  if (access === "unbound") return UNBOUND_MENU.map((entry) => toEntry(entry, lang))
  const allowed =
    access === "owner"
      ? FULL_MENU
      : FULL_MENU.filter((entry) => entry.name !== undefined && commandAllowedForTier(entry.name, access))
  return allowed.map((entry) => toEntry(entry, lang))
}

export const TELEGRAM_COMMAND_MENU: TelegramCommandEntry[] = telegramMenuFor("owner", "en")

export const UNBOUND_TELEGRAM_MENU: TelegramCommandEntry[] = telegramMenuFor("unbound", "en")

export function telegramChatScope(chatId: string): TelegramCommandScope {
  return { type: "chat", chat_id: String(chatId) }
}

export const MENU_ACCESS_KEY = "telegram_menu_access"
export const MAX_MENU_ACCESS_CHATS = 100

type MenuAccessMap = Record<string, { access: string; lang: string; at: string }>

function menuAccessChatKey(channelId: string, chatId: string): string {
  return `${channelId}:${chatId}`
}

async function readMenuAccessMap(db: PushDb): Promise<MenuAccessMap> {
  try {
    const row = await db.query.appSettings.findFirst({ where: eq(appSettings.key, MENU_ACCESS_KEY) })
    if (!row?.value) return {}
    const parsed = JSON.parse(row.value)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
    const map: MenuAccessMap = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const entry = value as { access?: unknown; lang?: unknown; at?: unknown } | null
      if (!entry || typeof entry.access !== "string" || typeof entry.at !== "string") continue
      map[key] = {
        access: entry.access,
        lang: typeof entry.lang === "string" ? entry.lang : "en",
        at: entry.at,
      }
    }
    return map
  } catch (error) {
    console.warn("[telegram] read menu access failed", error)
    return {}
  }
}

async function writeMenuAccess(
  db: PushDb,
  chatKey: string,
  access: string,
  lang: string,
): Promise<void> {
  const map = await readMenuAccessMap(db)
  map[chatKey] = { access, lang, at: new Date().toISOString() }
  const kept = Object.entries(map)
    .sort((a, b) => Date.parse(a[1].at) - Date.parse(b[1].at))
    .slice(-MAX_MENU_ACCESS_CHATS)
  const now = new Date().toISOString()
  const value = JSON.stringify(Object.fromEntries(kept))
  await db
    .insert(appSettings)
    .values({ key: MENU_ACCESS_KEY, value, updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now } })
}

export async function resetTelegramChatMenu(botToken: string, chatId: string): Promise<boolean> {
  if (!String(botToken || "").trim()) return false
  try {
    await deleteTelegramCommands(botToken, telegramChatScope(chatId))
    return true
  } catch (error) {
    console.warn("[telegram] reset chat menu failed", error)
    return false
  }
}

export async function syncTelegramChatMenu(
  db: PushDb,
  params: {
    botToken: string
    channelId: string
    chatId: string
    access: TelegramMenuAccess
    languageCode?: string | null
  },
): Promise<boolean> {
  if (!String(params.botToken || "").trim()) return false
  const chatKey = menuAccessChatKey(params.channelId, params.chatId)
  const lang = commandLang(params.languageCode)
  const map = await readMenuAccessMap(db)
  const cached = map[chatKey]
  if (cached?.access === params.access && cached.lang === lang) return false
  try {
    await setTelegramCommands(
      params.botToken,
      telegramMenuFor(params.access, params.languageCode),
      telegramChatScope(params.chatId),
    )
    await writeMenuAccess(db, chatKey, params.access, lang)
    return true
  } catch (error) {
    console.warn("[telegram] sync chat menu failed", error)
    return false
  }
}
