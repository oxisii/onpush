import { eq } from "drizzle-orm"
import { appSettings } from "@/lib/db/schema/push-history"
import { integrations, type Integration, type IntegrationProvider } from "@/lib/db/schema/integrations"
import { pushToTarget, type PushDb } from "@/lib/push"
import { readRequestBodyLimited, HttpBodyLimitError, WEBHOOK_BODY_LIMIT_BYTES } from "@/lib/http-body"
import { normalizeEvent } from "./events"
import { verifyBearerToken, verifyGithubSignature, verifySentryToken, verifyStripeSignature } from "./verify"

interface DispatchResult {
  status: number
  body: Record<string, any>
}

function headerObj(request: Request): Record<string, string | null> {
  return {
    "x-hub-signature-256": request.headers.get("x-hub-signature-256"),
    "x-github-event": request.headers.get("x-github-event"),
    "x-github-delivery": request.headers.get("x-github-delivery"),
    "stripe-signature": request.headers.get("stripe-signature"),
    authorization: request.headers.get("authorization"),
    "x-onpush-token": request.headers.get("x-onpush-token"),
  }
}

async function sha256Hex(data: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data))
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("")
}

async function webhookEventKey(
  provider: IntegrationProvider,
  integrationId: string,
  payload: any,
  headers: Record<string, string | null>,
  rawBody: string,
): Promise<string> {
  let eventId: string | null = null
  if (provider === "stripe") {
    eventId = typeof payload?.id === "string" && payload.id ? payload.id : null
  }
  if (!eventId) {
    eventId = await sha256Hex(`${provider}:${rawBody}`)
  }
  return `whdedup:${provider}:${integrationId}:${eventId}`
}

/** 首次见到该事件返回 true，重复投递返回 false */
async function claimWebhookEvent(db: PushDb, key: string, now: Date): Promise<boolean> {
  const inserted = await db
    .insert(appSettings)
    .values({ key, value: now.toISOString(), updatedAt: now.toISOString() })
    .onConflictDoNothing()
    .returning()
  return inserted.length > 0
}

/** 推送失败时释放认领，允许上游重投后再次处理 */
async function releaseWebhookEvent(db: PushDb, key: string): Promise<void> {
  await db.delete(appSettings).where(eq(appSettings.key, key))
}

export async function handleIntegrationWebhook(
  db: PushDb,
  provider: IntegrationProvider,
  integrationId: string,
  request: Request,
): Promise<DispatchResult> {
  const integration = await db.query.integrations.findFirst({
    where: eq(integrations.id, integrationId),
  })
  if (!integration || integration.provider !== provider) {
    return { status: 404, body: { error: "集成不存在" } }
  }
  if (!integration.isActive) {
    return { status: 403, body: { error: "集成已停用" } }
  }

  let rawBody: string
  try {
    rawBody = await readRequestBodyLimited(request, WEBHOOK_BODY_LIMIT_BYTES)
  } catch (error) {
    if (error instanceof HttpBodyLimitError) {
      return { status: 413, body: { error: "请求体过大" } }
    }
    return { status: 400, body: { error: "请求体读取失败" } }
  }
  let payload: any = {}
  try {
    payload = rawBody ? JSON.parse(rawBody) : {}
  } catch {
    return { status: 400, body: { error: "请求体不是合法 JSON" } }
  }

  const url = new URL(request.url)
  const headers = headerObj(request)
  const now = new Date()

  if (provider === "github") {
    if (!(await verifyGithubSignature(rawBody, headers["x-hub-signature-256"], integration.secret))) {
      return { status: 401, body: { error: "签名校验失败" } }
    }
  } else if (provider === "stripe") {
    if (!(await verifyStripeSignature(rawBody, headers["stripe-signature"], integration.secret, now.getTime()))) {
      return { status: 401, body: { error: "签名校验失败" } }
    }
  } else if (provider === "sentry") {
    if (!verifySentryToken(headers["x-onpush-token"], url.searchParams.get("token"), integration.secret)) {
      return { status: 401, body: { error: "token 校验失败" } }
    }
  } else if (provider === "vercel") {
    if (!verifyBearerToken(headers.authorization, integration.secret)) {
      return { status: 401, body: { error: "Bearer token 校验失败" } }
    }
  }

  const event = normalizeEvent(provider, payload, headers)
  if (!event) {
    return { status: 200, body: { ignored: true } }
  }

  let dedupKey: string | null = null
  if (provider === "github" || provider === "stripe") {
    dedupKey = await webhookEventKey(provider, integration.id, payload, headers, rawBody)
    if (!(await claimWebhookEvent(db, dedupKey, now))) {
      console.warn(`[integrations] duplicate webhook rejected: ${provider} ${integration.id}`)
      return { status: 200, body: { duplicate: true } }
    }
  }

  try {
    const result = await pushToTarget(
      db,
      integration.targetType,
      integration.targetId,
      event,
      integration.rule,
      {
        type: "integration",
        label: integration.name,
        userId: integration.userId,
        ip: request.headers.get("cf-connecting-ip"),
        userAgent: request.headers.get("user-agent"),
      },
      integration.userId,
    )
    if (typeof (result as any).ok === "boolean" && !(result as any).ok) {
      if (dedupKey) await releaseWebhookEvent(db, dedupKey).catch(() => undefined)
      return { status: 502, body: { error: (result as any).message ?? "推送失败" } }
    }
    return { status: 200, body: { ok: true, event: event.event } }
  } catch (error) {
    if (dedupKey) await releaseWebhookEvent(db, dedupKey).catch(() => undefined)
    return {
      status: 500,
      body: { error: error instanceof Error ? error.message : "推送失败" },
    }
  }
}

export type { Integration }
