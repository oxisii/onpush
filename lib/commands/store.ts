import { eq, sql } from "drizzle-orm"
import { appSettings } from "@/lib/db/schema/push-history"
import type { PushDb } from "@/lib/push"

const AI_COMMAND_ENABLED_KEY = "ai_command_enabled"
export const AI_COMMAND_PROMPT_KEY = "ai_command_prompt"
export const MUTE_UNTIL_KEY = "command_mute_until"
export const MUTE_STASH_KEY = "command_mute_stash"
export const CHANNEL_MUTE_KEY = "command_channel_mute"
const CONFIRMED_INCIDENTS_KEY = "command_confirmed_incidents"
export const LAST_INBOUND_KEY = "command_last_inbound"

export const INBOUND_THROTTLE_MS = 60_000
export const MAX_INBOUND_CHANNELS = 50

export const UNKNOWN_MENU_KEY = "command_unknown_menu"
export const UNKNOWN_MENU_COOLDOWN_MS = 10 * 60_000
export const MAX_UNKNOWN_MENU_SENDERS = 100

export const PENDING_CONFIRM_KEY = "command_pending_confirm"
export const PENDING_CONFIRM_TTL_MS = 5 * 60_000
export const MAX_PENDING_CONFIRM_SENDERS = 100

export const MAX_STASHED_PUSHES = 20
export const MAX_AI_CUSTOM_PROMPT = 500
const RATE_LIMIT_WINDOW_MS = 60_000
const RATE_LIMIT_MAX = 6

function rateLimitKey(channelId: string): string {
  return `command_rl.${channelId}`
}

async function readSetting(db: PushDb, key: string): Promise<string | null> {
  try {
    const row = await db.query.appSettings.findFirst({ where: eq(appSettings.key, key) })
    return row?.value ?? null
  } catch (error) {
    console.warn(`[commands] read setting ${key} failed`, error)
    return null
  }
}

async function writeSetting(db: PushDb, key: string, value: string): Promise<void> {
  const now = new Date().toISOString()
  await db
    .insert(appSettings)
    .values({ key, value, updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now } })
}

export async function isAiCommandEnabled(db: PushDb): Promise<boolean> {
  const raw = await readSetting(db, AI_COMMAND_ENABLED_KEY)
  return raw === null ? true : raw !== "0" && raw !== "false"
}

export async function setAiCommandEnabled(db: PushDb, enabled: boolean): Promise<void> {
  await writeSetting(db, AI_COMMAND_ENABLED_KEY, enabled ? "1" : "0")
}

export function validateAiCustomPrompt(value: string): string | null {
  if (value.trim().length > MAX_AI_CUSTOM_PROMPT) {
    return `自定义提示词不能超过 ${MAX_AI_CUSTOM_PROMPT} 字`
  }
  return null
}

export async function getAiCommandPrompt(db: PushDb): Promise<string> {
  return (await readSetting(db, AI_COMMAND_PROMPT_KEY)) ?? ""
}

export async function setAiCommandPrompt(db: PushDb, value: string): Promise<void> {
  const trimmed = value.trim()
  if (!trimmed) {
    await db.delete(appSettings).where(eq(appSettings.key, AI_COMMAND_PROMPT_KEY))
    return
  }
  await writeSetting(db, AI_COMMAND_PROMPT_KEY, trimmed)
}

export type ChannelMuteMap = Record<string, string>

export async function getChannelMutes(db: PushDb): Promise<ChannelMuteMap> {
  const raw = await readSetting(db, CHANNEL_MUTE_KEY)
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as ChannelMuteMap
    }
  } catch {
  }
  return {}
}

export function channelMuteActiveAt(map: ChannelMuteMap, channelId: string, now = Date.now()): boolean {
  const raw = map[channelId]
  if (!raw) return false
  const until = Date.parse(raw)
  return Number.isFinite(until) && until > now
}

export async function isChannelMuted(db: PushDb, channelId: string, now = Date.now()): Promise<boolean> {
  return channelMuteActiveAt(await getChannelMutes(db), channelId, now)
}

export async function setChannelMuteUntil(db: PushDb, channelId: string, until: number): Promise<void> {
  const map = await getChannelMutes(db)
  map[channelId] = new Date(until).toISOString()
  await writeSetting(db, CHANNEL_MUTE_KEY, JSON.stringify(map))
}

export async function clearChannelMute(db: PushDb, channelId: string): Promise<void> {
  const map = await getChannelMutes(db)
  if (!(channelId in map)) return
  delete map[channelId]
  if (Object.keys(map).length === 0) {
    await db.delete(appSettings).where(eq(appSettings.key, CHANNEL_MUTE_KEY))
    return
  }
  await writeSetting(db, CHANNEL_MUTE_KEY, JSON.stringify(map))
}

export async function takeExpiredChannelMutes(db: PushDb, now = Date.now()): Promise<string[]> {
  const map = await getChannelMutes(db)
  const expired: string[] = []
  for (const [channelId, raw] of Object.entries(map)) {
    const until = Date.parse(raw)
    if (!Number.isFinite(until) || until <= now) expired.push(channelId)
  }
  if (expired.length === 0) return []
  for (const channelId of expired) delete map[channelId]
  if (Object.keys(map).length === 0) {
    await db.delete(appSettings).where(eq(appSettings.key, CHANNEL_MUTE_KEY))
  } else {
    await writeSetting(db, CHANNEL_MUTE_KEY, JSON.stringify(map))
  }
  return expired
}

export async function getMuteUntil(db: PushDb): Promise<number | null> {
  const raw = await readSetting(db, MUTE_UNTIL_KEY)
  if (!raw) return null
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : null
}

export async function isGlobalMuted(db: PushDb, now = Date.now()): Promise<boolean> {
  const until = await getMuteUntil(db)
  return until !== null && until > now
}

export async function setMuteUntil(db: PushDb, until: number): Promise<void> {
  await writeSetting(db, MUTE_UNTIL_KEY, new Date(until).toISOString())
}

export async function clearMute(db: PushDb): Promise<void> {
  await db.delete(appSettings).where(eq(appSettings.key, MUTE_UNTIL_KEY))
}

export interface StashedPush {
  title: string
  summary: string
  sourceLabel: string
  at: string
  userId?: string
  eventType?: string
  channelIds?: string[]
}

export async function stashMutedPush(db: PushDb, entry: StashedPush): Promise<void> {
  const raw = await readSetting(db, MUTE_STASH_KEY)
  let list: StashedPush[] = []
  try {
    const parsed = raw ? JSON.parse(raw) : []
    if (Array.isArray(parsed)) list = parsed
  } catch {
    list = []
  }
  list.push(entry)
  if (list.length > MAX_STASHED_PUSHES) list = list.slice(-MAX_STASHED_PUSHES)
  await writeSetting(db, MUTE_STASH_KEY, JSON.stringify(list))
}

export async function takeMutedStash(db: PushDb): Promise<StashedPush[]> {
  const raw = await readSetting(db, MUTE_STASH_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as StashedPush[]) : []
  } catch {
    return []
  }
}

export async function claimMutedStash(db: PushDb): Promise<StashedPush[]> {
  let rows: Array<{ key: string; value: string | null }>
  try {
    rows = await db.delete(appSettings).where(eq(appSettings.key, MUTE_STASH_KEY)).returning()
  } catch {
    return []
  }
  const raw = rows?.[0]?.value
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as StashedPush[]) : []
  } catch {
    return []
  }
}

export async function getConfirmedIncidents(db: PushDb): Promise<Record<string, string>> {
  const raw = await readSetting(db, CONFIRMED_INCIDENTS_KEY)
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, string>
  } catch {
  }
  return {}
}

export async function markIncidentsConfirmed(db: PushDb, ids: string[], now = new Date()): Promise<void> {
  const confirmed = await getConfirmedIncidents(db)
  for (const id of ids) confirmed[id] = now.toISOString()
  await writeSetting(db, CONFIRMED_INCIDENTS_KEY, JSON.stringify(confirmed))
}

interface LastInboundEntry {
  at: string
  from: string
}

export type LastInboundMap = Record<string, LastInboundEntry>

export async function getLastInboundMap(db: PushDb): Promise<LastInboundMap> {
  const raw = await readSetting(db, LAST_INBOUND_KEY)
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
    const map: LastInboundMap = {}
    for (const [channelId, value] of Object.entries(parsed as Record<string, unknown>)) {
      const entry = value as Partial<LastInboundEntry> | null
      if (!entry || typeof entry.at !== "string") continue
      map[channelId] = { at: entry.at, from: typeof entry.from === "string" ? entry.from : "" }
    }
    return map
  } catch {
    return {}
  }
}

export function lastInboundAtOf(map: LastInboundMap, channelId: string): string | null {
  return map[channelId]?.at ?? null
}

export async function recordInbound(
  db: PushDb,
  opts: { channelId: string; senderId: string; now?: Date },
): Promise<boolean> {
  const now = opts.now ?? new Date()
  try {
    const map = await getLastInboundMap(db)
    const previous = map[opts.channelId]
    if (previous) {
      const previousAt = Date.parse(previous.at)
      if (Number.isFinite(previousAt) && now.getTime() - previousAt < INBOUND_THROTTLE_MS) {
        return false
      }
    }
    map[opts.channelId] = { at: now.toISOString(), from: opts.senderId }
    const entries = Object.entries(map).sort((a, b) => Date.parse(a[1].at) - Date.parse(b[1].at))
    const kept = entries.slice(-MAX_INBOUND_CHANNELS)
    await writeSetting(db, LAST_INBOUND_KEY, JSON.stringify(Object.fromEntries(kept)))
    return true
  } catch (error) {
    console.warn("[commands] record inbound failed", error)
    return false
  }
}

export async function isRateLimited(db: PushDb, channelId: string, now = Date.now()): Promise<boolean> {
  const key = rateLimitKey(channelId)
  const windowStart = now - RATE_LIMIT_WINDOW_MS
  try {
    const rows = await db.all<{ d: number }>(sql`
      INSERT INTO app_settings (key, value, updated_at)
      VALUES (${key}, json_object('s', ${now}, 'c', 1), ${new Date(now).toISOString()})
      ON CONFLICT (key) DO UPDATE SET
        value = CASE
          WHEN json_extract(app_settings.value, '$.s') > ${windowStart}
            AND json_extract(app_settings.value, '$.c') < ${RATE_LIMIT_MAX}
            THEN json_set(app_settings.value, '$.c', json_extract(app_settings.value, '$.c') + 1)
          WHEN json_extract(app_settings.value, '$.s') > ${windowStart}
            THEN json_set(app_settings.value, '$.d', 1)
          ELSE json_object('s', ${now}, 'c', 1)
        END,
        updated_at = excluded.updated_at
      RETURNING json_extract(value, '$.d') AS d
    `)
    return Number(rows[0]?.d ?? 0) === 1
  } catch (error) {
    console.warn("[commands] rate limit check failed", error)
    return false
  }
}

type UnknownMenuMap = Record<string, string>

function unknownMenuSenderKey(channelId: string, senderId: string): string {
  return `${channelId}:${senderId.trim()}`
}

async function getUnknownMenuMap(db: PushDb): Promise<UnknownMenuMap> {
  const raw = await readSetting(db, UNKNOWN_MENU_KEY)
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
    const map: UnknownMenuMap = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" && Number.isFinite(Date.parse(value))) map[key] = value
    }
    return map
  } catch {
    return {}
  }
}

export async function claimUnknownHelpMenu(
  db: PushDb,
  opts: { channelId: string; senderId: string; now?: Date; cooldownMs?: number },
): Promise<boolean> {
  const now = opts.now ?? new Date()
  const cooldown = opts.cooldownMs ?? UNKNOWN_MENU_COOLDOWN_MS
  try {
    const map = await getUnknownMenuMap(db)
    const key = unknownMenuSenderKey(opts.channelId, opts.senderId)
    const previous = map[key] ? Date.parse(map[key]) : NaN
    if (Number.isFinite(previous) && now.getTime() - previous < cooldown) return false
    map[key] = now.toISOString()
    const kept = Object.entries(map)
      .sort((a, b) => Date.parse(a[1]) - Date.parse(b[1]))
      .slice(-MAX_UNKNOWN_MENU_SENDERS)
    await writeSetting(db, UNKNOWN_MENU_KEY, JSON.stringify(Object.fromEntries(kept)))
    return true
  } catch (error) {
    console.warn("[commands] claim unknown help menu failed", error)
    return true
  }
}

export interface PendingConfirm {
  command: string
  payload: unknown
  expiresAt: number
}

type PendingConfirmMap = Record<string, { command: string; payload: unknown; expiresAt: string }>

function pendingConfirmKey(channelId: string, senderId: string): string {
  return `${channelId}:${senderId.trim()}`
}

async function getPendingConfirmMap(db: PushDb): Promise<PendingConfirmMap> {
  const raw = await readSetting(db, PENDING_CONFIRM_KEY)
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
    const map: PendingConfirmMap = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const entry = value as Partial<PendingConfirmMap[string]> | null
      if (!entry || typeof entry.command !== "string" || typeof entry.expiresAt !== "string") continue
      map[key] = { command: entry.command, payload: entry.payload, expiresAt: entry.expiresAt }
    }
    return map
  } catch {
    return {}
  }
}

async function writePendingConfirmMap(db: PushDb, map: PendingConfirmMap): Promise<void> {
  const kept = Object.entries(map)
    .sort((a, b) => Date.parse(a[1].expiresAt) - Date.parse(b[1].expiresAt))
    .slice(-MAX_PENDING_CONFIRM_SENDERS)
  if (kept.length === 0) {
    await db.delete(appSettings).where(eq(appSettings.key, PENDING_CONFIRM_KEY))
    return
  }
  await writeSetting(db, PENDING_CONFIRM_KEY, JSON.stringify(Object.fromEntries(kept)))
}

export async function getPendingConfirm(
  db: PushDb,
  channelId: string,
  senderId: string,
  now = Date.now(),
): Promise<PendingConfirm | null> {
  try {
    const map = await getPendingConfirmMap(db)
    const entry = map[pendingConfirmKey(channelId, senderId)]
    if (!entry) return null
    const expiresAt = Date.parse(entry.expiresAt)
    if (!Number.isFinite(expiresAt) || expiresAt <= now) {
      delete map[pendingConfirmKey(channelId, senderId)]
      await writePendingConfirmMap(db, map)
      return null
    }
    return { command: entry.command, payload: entry.payload, expiresAt }
  } catch (error) {
    console.warn("[commands] read pending confirm failed", error)
    return null
  }
}

export async function setPendingConfirm(
  db: PushDb,
  channelId: string,
  senderId: string,
  command: string,
  payload: unknown,
  now = Date.now(),
): Promise<void> {
  const map = await getPendingConfirmMap(db)
  map[pendingConfirmKey(channelId, senderId)] = {
    command,
    payload,
    expiresAt: new Date(now + PENDING_CONFIRM_TTL_MS).toISOString(),
  }
  await writePendingConfirmMap(db, map)
}

export async function clearPendingConfirm(db: PushDb, channelId: string, senderId: string): Promise<void> {
  try {
    const map = await getPendingConfirmMap(db)
    const key = pendingConfirmKey(channelId, senderId)
    if (!(key in map)) return
    delete map[key]
    await writePendingConfirmMap(db, map)
  } catch (error) {
    console.warn("[commands] clear pending confirm failed", error)
  }
}
