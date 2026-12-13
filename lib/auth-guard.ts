import type { Session } from "next-auth"
import { headers } from "next/headers"
import { eq } from "drizzle-orm"
import { auth } from "@/lib/auth"
import { getDb } from "@/lib/db"
import { users } from "@/lib/db/schema"
import { getSessionRecord, sessionRecordId } from "@/lib/session-store"

function clientIp(h: Headers): string | null {
  const forwarded = h.get("x-forwarded-for")
  if (forwarded) return forwarded.split(",")[0].trim()
  return h.get("cf-connecting-ip") ?? h.get("x-real-ip") ?? null
}

export async function getValidSession(): Promise<Session | null> {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return null
  const sid = session.sid
  if (!sid || !session.expires) return null
  const h = await headers()
  const recordId = await sessionRecordId(sid)
  const record = await getSessionRecord(getDb(), {
    id: recordId,
    userId,
    expiresAt: new Date(session.expires),
    userAgent: h.get("user-agent"),
    ip: clientIp(h),
  })
  if (!record) return null
  return session
}

export async function getValidUser() {
  const session = await getValidSession()
  if (!session?.user?.id) return null
  const user = await getDb().query.users.findFirst({
    where: eq(users.id, session.user.id),
  })
  if (!user) return null
  return { session, user }
}

export async function currentSessionRecordId(session: Session): Promise<string | null> {
  if (!session.sid) return null
  return sessionRecordId(session.sid)
}
