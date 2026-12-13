import { and, like, lt, sql } from "drizzle-orm"
import { appSettings } from "@/lib/db/schema/push-history"
import type { PushDb } from "@/lib/push"

export interface RateLimitRule {
  max: number
  windowMs: number
}

export function rateLimitBucket(now: number, windowMs: number): number {
  return Math.floor(now / windowMs)
}

/** 原子计数限流：单条 upsert + RETURNING，同窗口递增，跨窗口重置 */
export async function consumeRateLimit(
  db: PushDb,
  key: string,
  rule: RateLimitRule,
  now = Date.now(),
): Promise<boolean> {
  const bucket = rateLimitBucket(now, rule.windowMs)
  const rows = await db.all<{ count: number }>(sql`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (${key}, json_object('s', ${bucket}, 'c', 1), ${new Date(now).toISOString()})
    ON CONFLICT (key) DO UPDATE SET
      value = CASE
        WHEN json_extract(app_settings.value, '$.s') = ${bucket}
          THEN json_set(app_settings.value, '$.c', json_extract(app_settings.value, '$.c') + 1)
        ELSE json_object('s', ${bucket}, 'c', 1)
      END,
      updated_at = excluded.updated_at
    RETURNING json_extract(value, '$.c') AS count
  `)
  const count = Number(rows[0]?.count ?? 1)
  return count <= rule.max
}

export const LOGIN_RATE_LIMIT: RateLimitRule = { max: 10, windowMs: 5 * 60_000 }
export const LOGIN_IP_RATE_LIMIT: RateLimitRule = { max: 30, windowMs: 5 * 60_000 }
export const MCP_RATE_LIMIT: RateLimitRule = { max: 120, windowMs: 60_000 }
const HEARTBEAT_RATE_LIMIT: RateLimitRule = { max: 30, windowMs: 5 * 60_000 }
const PUSH_ENTRY_RATE_LIMIT: RateLimitRule = { max: 120, windowMs: 60_000 }
/** 未知心跳 ID 共用一个有界桶，防止任意路径 ID 制造无界计数行 */
const HEARTBEAT_UNKNOWN_RATE_LIMIT: RateLimitRule = { max: 60, windowMs: 60_000 }

export async function allowPushEntry(db: PushDb, endpointId: string, now = Date.now()): Promise<boolean> {
  return consumeRateLimit(db, `rl:push:${endpointId}`, PUSH_ENTRY_RATE_LIMIT, now)
}

export async function allowHeartbeatPing(db: PushDb, heartbeatId: string, now = Date.now()): Promise<boolean> {
  return consumeRateLimit(db, `rl:hb:${heartbeatId}`, HEARTBEAT_RATE_LIMIT, now)
}

export async function allowUnknownHeartbeatPing(db: PushDb, now = Date.now()): Promise<boolean> {
  return consumeRateLimit(db, "rl:hb:_unknown", HEARTBEAT_UNKNOWN_RATE_LIMIT, now)
}

export const COUNTER_RETENTION_MS = 7 * 24 * 60 * 60_000

/** 计数与去重键的保留期清理：过期行统一删除，防止公开入口制造无界存储 */
export async function cleanupExpiredCounters(db: PushDb, now = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - COUNTER_RETENTION_MS).toISOString()
  await db
    .delete(appSettings)
    .where(and(like(appSettings.key, "rl:%"), lt(appSettings.updatedAt, cutoff)))
  await db
    .delete(appSettings)
    .where(and(like(appSettings.key, "whdedup:%"), lt(appSettings.updatedAt, cutoff)))
  await db
    .delete(appSettings)
    .where(and(like(appSettings.key, "tgdedup:%"), lt(appSettings.updatedAt, cutoff)))
}
