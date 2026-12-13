import { and, eq, isNull, ne } from "drizzle-orm"
import { userSessions } from "@/lib/db/schema"
import type { PushDb } from "@/lib/push"

export type SessionRecord = typeof userSessions.$inferSelect

const TOUCH_INTERVAL_MS = 5 * 60 * 1000

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const hash = await crypto.subtle.digest("SHA-256", data)
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

export async function sessionRecordId(sid: string): Promise<string> {
  return sha256Hex(sid)
}

export async function ensureSessionRecord(
  db: PushDb,
  opts: {
    id: string
    userId: string
    expiresAt: Date
    userAgent?: string | null
    ip?: string | null
    now?: Date
  },
): Promise<SessionRecord | null> {
  const now = opts.now ?? new Date()
  const existing = await db.query.userSessions.findFirst({
    where: eq(userSessions.id, opts.id),
  })
  if (existing) return acceptExistingRecord(db, existing, opts, now)
  const record: SessionRecord = {
    id: opts.id,
    userId: opts.userId,
    createdAt: now,
    expiresAt: opts.expiresAt,
    lastActiveAt: now,
    userAgent: opts.userAgent?.slice(0, 512) ?? null,
    ip: opts.ip ?? null,
    revokedAt: null,
  }
  const inserted = await db.insert(userSessions).values(record).onConflictDoNothing().returning()
  if (inserted.length === 0) {
    const raced = await db.query.userSessions.findFirst({
      where: eq(userSessions.id, opts.id),
    })
    return raced ? acceptExistingRecord(db, raced, opts, now) : null
  }
  return inserted[0]
}

/** 只接受已登记的会话记录，不创建：撤销后未登记的旧 JWT 无法再补登记 */
export async function getSessionRecord(
  db: PushDb,
  opts: {
    id: string
    userId: string
    expiresAt: Date
    userAgent?: string | null
    ip?: string | null
    now?: Date
  },
): Promise<SessionRecord | null> {
  const now = opts.now ?? new Date()
  const existing = await db.query.userSessions.findFirst({
    where: and(eq(userSessions.id, opts.id), eq(userSessions.userId, opts.userId)),
  })
  if (!existing) return null
  return acceptExistingRecord(db, existing, opts, now)
}

async function acceptExistingRecord(
  db: PushDb,
  existing: SessionRecord,
  opts: { expiresAt: Date },
  now: Date,
): Promise<SessionRecord | null> {
  if (existing.revokedAt != null) return null
  if (existing.expiresAt.getTime() <= now.getTime()) return null
  const nextExpires =
    opts.expiresAt.getTime() > existing.expiresAt.getTime() ? opts.expiresAt : existing.expiresAt
  const shouldTouch =
    existing.lastActiveAt == null ||
    now.getTime() - existing.lastActiveAt.getTime() >= TOUCH_INTERVAL_MS ||
    nextExpires.getTime() !== existing.expiresAt.getTime()
  if (shouldTouch) {
    await db
      .update(userSessions)
      .set({ lastActiveAt: now, expiresAt: nextExpires })
      .where(eq(userSessions.id, existing.id))
    return { ...existing, lastActiveAt: now, expiresAt: nextExpires }
  }
  return existing
}

export async function listActiveSessions(db: PushDb, userId: string, now = new Date()) {
  const rows = await db.query.userSessions.findMany({
    where: and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)),
    orderBy: (sessions, { desc }) => [desc(sessions.lastActiveAt)],
  })
  return rows
    .filter((row) => row.revokedAt == null)
    .filter((row) => row.expiresAt.getTime() > now.getTime())
}

export async function revokeSessionById(db: PushDb, userId: string, id: string, now = new Date()): Promise<boolean> {
  const record = await db.query.userSessions.findFirst({
    where: and(eq(userSessions.id, id), eq(userSessions.userId, userId)),
  })
  if (!record || record.revokedAt != null) return false
  await db.update(userSessions).set({ revokedAt: now }).where(eq(userSessions.id, id))
  return true
}

export async function revokeOtherSessions(
  db: PushDb,
  userId: string,
  keepId: string,
  now = new Date(),
): Promise<number> {
  const revoked = await db
    .update(userSessions)
    .set({ revokedAt: now })
    .where(
      and(
        eq(userSessions.userId, userId),
        ne(userSessions.id, keepId),
        isNull(userSessions.revokedAt),
      ),
    )
    .returning({ id: userSessions.id })
  return revoked.length
}
