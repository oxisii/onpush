import { desc, eq, lt } from "drizzle-orm"
import {
  appSettings,
  pushHistory,
  PUSH_SOURCE_TYPES,
  type PushSourceType,
} from "@/lib/db/schema/push-history"
import type { PushDb } from "@/lib/push"
import { generateId } from "@/lib/utils"

const PUSH_HISTORY_RETENTION_KEY = "push_history_retention_days"
export const DEFAULT_RETENTION_DAYS = 30
export const SUMMARY_LENGTH = 100
const LAST_PUSH_SCAN_LIMIT = 300

export interface PushSourceMeta {
  type: PushSourceType
  label?: string
  owner?: string | null
  userId?: string
  ip?: string | null
  userAgent?: string | null
}

interface PushHistoryChannelResult {
  channelId: string
  channelName: string
  ok: boolean
  message: string
  status?: "send" | "skip" | "hold"
}

const BODY_KEYS = ["text", "body", "markdown", "content"]

function collectText(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    if (value.trim()) out.push(value)
    return out
  }
  if (Array.isArray(value)) {
    for (const item of value) collectText(item, out)
    return out
  }
  if (value !== null && typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) collectText(item, out)
  }
  return out
}

function collapseText(value: string): string {
  return value.replace(/\s+/g, " ").trim()
}

function bodyLines(messageObj: Record<string, any>): string[] {
  for (const key of BODY_KEYS) {
    const parts = collectText(messageObj?.[key])
    if (parts.length > 0) return parts.join("\n").split("\n")
  }
  return []
}

const OWNER_FALLBACK_NAME = "密钥"

export function mcpOwnerFallback(keyId: string | null | undefined): string {
  if (!keyId) return OWNER_FALLBACK_NAME
  return `${OWNER_FALLBACK_NAME} ${keyId.slice(0, 6)}`
}

export function normalizeOwnerName(name: string | null | undefined): string {
  return typeof name === "string" ? collapseText(name).slice(0, 100) : ""
}

export function mcpOwnerFallbackLabel(): string {
  return OWNER_FALLBACK_NAME
}

export function maskLegacyMcpKey(keyValue: string | null | undefined): string | null {
  const raw = typeof keyValue === "string" ? keyValue.trim() : ""
  if (!raw) return null
  const body = raw.startsWith("opm_") ? raw.slice(4) : raw
  const tail = body.slice(-4)
  return `${OWNER_FALLBACK_NAME} ${body.slice(0, 4)}…${tail}`
}

export function sourceOwnerText(sourceType: PushSourceType, owner: string | null | undefined): string {
  const name = normalizeOwnerName(owner)
  if (!name) return ""
  return sourceType === "mcp" ? `MCP · ${name}` : name
}

export function ownerLabel(run: { keyName?: string | null }): string {
  return normalizeOwnerName(run.keyName) || OWNER_FALLBACK_NAME
}

export async function resolveMcpKeyOwner(
  db: PushDb,
  key: { id: string; name?: string | null; keyValue?: string | null },
): Promise<string> {
  const name = normalizeOwnerName(key.name)
  if (name) return name
  try {
    const row = await db.query.mcpKeys.findFirst({ columns: { keyValue: true } })
    const masked = maskLegacyMcpKey(row?.keyValue ?? key.keyValue)
    if (masked) return normalizeOwnerName(masked) || OWNER_FALLBACK_NAME
  } catch (error) {
    console.warn("[push-history] read key label failed", error)
  }
  return mcpOwnerFallback(key.id)
}

export function extractPushContent(messageObj: Record<string, any>): {
  title: string | null
  summary: string
} {
  const rawTitle = typeof messageObj?.title === "string" ? collapseText(messageObj.title) : ""
  const lines = bodyLines(messageObj ?? {})
  const firstIndex = lines.findIndex((line) => line.trim())
  const firstContent =
    firstIndex >= 0 ? collapseText(lines[firstIndex]).slice(0, SUMMARY_LENGTH) : ""
  const rest = firstIndex >= 0 ? collapseText(lines.slice(firstIndex + 1).join("\n")) : ""
  const body = collapseText(lines.join("\n"))

  const title = rawTitle || firstContent
  const summary = (rawTitle ? body : rest || body).slice(0, SUMMARY_LENGTH)

  return { title: title || null, summary }
}

export async function recordPushHistory(
  db: PushDb,
  params: {
    source?: PushSourceMeta
    messageObj: Record<string, any>
    details: PushHistoryChannelResult[]
    ok: boolean
    eventType?: string | null
  },
): Promise<void> {
  try {
    const source = params.source
    if (!source?.userId) return
    const { title, summary } = extractPushContent(params.messageObj)
    await db.insert(pushHistory).values({
      id: generateId(),
      userId: source.userId,
      sourceType: source.type,
      sourceLabel: source.label ?? source.type,
      sourceOwner: normalizeOwnerName(source.owner) || null,
      eventType: params.eventType ?? null,
      title,
      summary,
      ok: params.ok,
      channels: JSON.stringify(params.details),
      ip: source.ip ?? null,
      userAgent: source.userAgent ?? null,
      createdAt: new Date().toISOString(),
    })
  } catch (error) {
    console.warn("[push-history] record failed", error)
  }
}

export async function getRetentionDays(db: PushDb): Promise<number> {
  try {
    const row = await db.query.appSettings.findFirst({
      where: eq(appSettings.key, PUSH_HISTORY_RETENTION_KEY),
    })
    const parsed = Number.parseInt(row?.value ?? "", 10)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  } catch (error) {
    console.warn("[push-history] read retention failed", error)
  }
  return DEFAULT_RETENTION_DAYS
}

export async function setRetentionDays(db: PushDb, days: number): Promise<void> {
  await db
    .insert(appSettings)
    .values({
      key: PUSH_HISTORY_RETENTION_KEY,
      value: String(days),
      updatedAt: new Date().toISOString(),
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value: String(days), updatedAt: new Date().toISOString() },
    })
}

export function retentionCutoff(now: Date, days: number): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString()
}

export async function cleanupExpiredPushHistory(
  db: PushDb,
  now = new Date(),
): Promise<number> {
  const days = await getRetentionDays(db)
  const result = await db
    .delete(pushHistory)
    .where(lt(pushHistory.createdAt, retentionCutoff(now, days)))
  const meta = (result as any)?.meta ?? {}
  return typeof meta.changes === "number" ? meta.changes : 0
}

interface PushHistoryFilters {
  sourceType?: PushSourceType
  channel?: string
  ok?: boolean
  limit?: number
}

export async function listPushHistory(
  db: PushDb,
  userId: string,
  filters: PushHistoryFilters = {},
) {
  const limit = Math.min(Math.max(filters.limit ?? 100, 1), 500)
  const rows = await db.query.pushHistory.findMany({
    where: eq(pushHistory.userId, userId),
    orderBy: [desc(pushHistory.createdAt)],
    limit: 500,
  })
  const filtered = rows.filter((row) => {
    if (filters.sourceType && row.sourceType !== filters.sourceType) return false
    if (filters.ok !== undefined && row.ok !== filters.ok) return false
    if (filters.channel) {
      try {
        const details = JSON.parse(row.channels || "[]") as PushHistoryChannelResult[]
        return details.some((d) => d.channelName === filters.channel)
      } catch {
        return false
      }
    }
    return true
  })
  return filtered.slice(0, limit)
}

export async function getLastPushMap(db: PushDb, userId: string): Promise<Record<string, string>> {
  const rows = await db.query.pushHistory.findMany({
    where: eq(pushHistory.userId, userId),
    orderBy: [desc(pushHistory.createdAt)],
    limit: LAST_PUSH_SCAN_LIMIT,
  })
  const map: Record<string, string> = {}
  for (const row of rows) {
    if (!row.ok) continue
    let details: PushHistoryChannelResult[] = []
    try {
      details = JSON.parse(row.channels || "[]") as PushHistoryChannelResult[]
    } catch {
      continue
    }
    for (const detail of details) {
      if (!detail?.channelId || detail.ok === false) continue
      if (map[detail.channelId]) continue
      map[detail.channelId] = row.createdAt
    }
  }
  return map
}

export async function clearPushHistory(db: PushDb, userId: string): Promise<void> {
  await db.delete(pushHistory).where(eq(pushHistory.userId, userId))
}

export { PUSH_SOURCE_TYPES }
