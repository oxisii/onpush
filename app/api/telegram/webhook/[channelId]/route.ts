import { getCloudflareContext } from "@opennextjs/cloudflare"
import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { CHANNEL_TYPES } from "@/lib/channels"
import { getDb } from "@/lib/db"
import { channels } from "@/lib/db/schema/channels"
import { claimTelegramUpdate, handleTelegramUpdate, type TelegramUpdate } from "@/lib/telegram/inbound"
import { authorizeTelegramUpdate, TELEGRAM_SECRET_HEADER } from "@/lib/telegram/webhook"
import { readRequestBodyLimited, WEBHOOK_BODY_LIMIT_BYTES } from "@/lib/http-body"

export async function POST(
  request: Request,
  { params }: { params: Promise<{ channelId: string }> },
) {
  const { channelId } = await params
  const db = getDb()
  const channel = await db.query.channels.findFirst({
    where: and(eq(channels.id, channelId), eq(channels.type, CHANNEL_TYPES.TELEGRAM)),
  })
  if (!channel) {
    return NextResponse.json({ ok: false, error: "channel_not_found" }, { status: 404 })
  }
  if (!authorizeTelegramUpdate(channel, request.headers.get(TELEGRAM_SECRET_HEADER))) {
    return NextResponse.json({ ok: false, error: "invalid_secret" }, { status: 401 })
  }
  if (channel.status !== "active") {
    return NextResponse.json({ ok: true, skipped: "inactive" })
  }

  let update: TelegramUpdate | null = null
  try {
    const raw = await readRequestBodyLimited(request, WEBHOOK_BODY_LIMIT_BYTES)
    update = raw ? (JSON.parse(raw) as TelegramUpdate) : null
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ ok: true, skipped: "invalid_update" })
    }
    return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413 })
  }
  if (!update) {
    return NextResponse.json({ ok: true, skipped: "invalid_update" })
  }

  if (typeof update.update_id === "number" && Number.isFinite(update.update_id)) {
    let firstDelivery = true
    try {
      firstDelivery = await claimTelegramUpdate(db, channel.id, update.update_id)
    } catch (error) {
      console.warn("[TELEGRAM_WEBHOOK] update dedup failed", error)
    }
    if (!firstDelivery) {
      return NextResponse.json({ ok: true, duplicate: true })
    }
  }

  try {
    const env = getCloudflareContext().env as CloudflareEnv
    const outcome = await handleTelegramUpdate(db, env, channel, update)
    return NextResponse.json({
      ok: true,
      handled: Boolean(outcome?.handled),
      command: outcome?.handled ? outcome.command : null,
    })
  } catch (error) {
    console.error("[TELEGRAM_WEBHOOK] process failed", error)
    return NextResponse.json({ ok: true, handled: false })
  }
}
