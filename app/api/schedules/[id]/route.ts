import { NextRequest, NextResponse } from "next/server"
import { and, eq } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { scheduledPushes } from "@/lib/db/schema/schedules"
import { scheduleToggleStatus } from "@/lib/schedules/pause"
import { requireUser } from "@/lib/api-auth"

async function owned(userId: string, id: string) {
  const db = getDb()
  return db.query.scheduledPushes.findFirst({
    where: and(eq(scheduledPushes.id, id), eq(scheduledPushes.userId, userId)),
  })
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await requireUser()
  if (userId instanceof NextResponse) return userId
  const { id } = await params
  const row = await owned(userId, id)
  if (!row) return NextResponse.json({ error: "定时推送不存在" }, { status: 404 })
  return NextResponse.json(row)
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await requireUser()
  if (userId instanceof NextResponse) return userId
  const { id } = await params
  const row = await owned(userId, id)
  if (!row) return NextResponse.json({ error: "定时推送不存在" }, { status: 404 })
  const db = getDb()
  const json = (await request.json().catch(() => ({}))) as { action?: string }
  // 仅支持取消（pending -> cancelled）与暂停/恢复（pending <-> paused）
  if (json.action === "cancel" && row.status === "pending") {
    await db.update(scheduledPushes).set({ status: "cancelled" }).where(eq(scheduledPushes.id, id))
  } else if (json.action === "pause" || json.action === "resume") {
    const next = scheduleToggleStatus(row.status, json.action)
    if (next) {
      await db.update(scheduledPushes).set({ status: next }).where(eq(scheduledPushes.id, id))
    }
  }
  return NextResponse.json(await owned(userId, id))
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await requireUser()
  if (userId instanceof NextResponse) return userId
  const { id } = await params
  const row = await owned(userId, id)
  if (!row) return NextResponse.json({ error: "定时推送不存在" }, { status: 404 })
  const db = getDb()
  await db.delete(scheduledPushes).where(eq(scheduledPushes.id, id))
  return NextResponse.json({ ok: true })
}
