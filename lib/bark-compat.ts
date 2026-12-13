import { eq } from "drizzle-orm"
import { endpoints } from "@/lib/db/schema/endpoints"
import { sendToEndpoint, type PushDb, type PushResult } from "@/lib/push"
import { allowPushEntry } from "@/lib/rate-limit"

interface BarkPayloadInput {
  title?: string
  body?: string
  params?: Record<string, any>
}

type BarkPayloadResult =
  | { ok: true; payload: Record<string, any> }
  | { ok: false; message: string }

export function decodeBarkSegment(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function buildBarkPayload(input: BarkPayloadInput): BarkPayloadResult {
  const payload: Record<string, any> = {}
  for (const [key, value] of Object.entries(input.params ?? {})) {
    if (key === "device_key" || value === undefined || value === null) continue
    payload[key] = value
  }
  if (input.title !== undefined) payload.title = input.title
  if (input.body !== undefined) payload.body = input.body

  if (typeof payload.body !== "string" || !payload.body.trim()) {
    return { ok: false, message: "body 不能为空" }
  }
  if (typeof payload.title === "string" && !payload.title.trim()) {
    delete payload.title
  }
  if (payload.text === undefined || payload.text === null || payload.text === "") {
    payload.text = payload.body
  }
  return { ok: true, payload }
}

function barkJson(status: number, message: string): Response {
  return new Response(
    JSON.stringify({ code: status, message, timestamp: Date.now() }),
    {
      status,
      headers: { "content-type": "application/json; charset=utf-8" },
    },
  )
}

export function barkSuccessResponse(): Response {
  return barkJson(200, "success")
}

export function barkErrorResponse(status: number, message: string): Response {
  return barkJson(status >= 400 && status < 600 ? status : 500, message)
}

export function barkResultResponse(result: PushResult): Response {
  return result.ok
    ? barkSuccessResponse()
    : barkErrorResponse(result.status, result.message)
}

export async function pushBarkPayload(
  db: PushDb,
  endpointId: string,
  payload: Record<string, any>,
  request: Request,
): Promise<PushResult> {
  try {
    const endpoint = await db.query.endpoints.findFirst({
      where: eq(endpoints.id, endpointId),
    })
    if (!endpoint) {
      return { ok: false, status: 404, message: "推送接口不存在" }
    }
    if (!(await allowPushEntry(db, endpointId))) {
      return { ok: false, status: 429, message: "请求过于频繁" }
    }
    return await sendToEndpoint(db, endpoint, payload, null, {
      type: "bark",
      label: endpoint.name,
      ip: request.headers.get("cf-connecting-ip"),
      userAgent: request.headers.get("user-agent"),
    })
  } catch {
    return {
      ok: false,
      status: 500,
      message: "推送失败",
    }
  }
}

export async function handleBarkGet(
  db: PushDb,
  request: Request,
  endpointId: string,
  title?: string,
  body?: string,
): Promise<Response> {
  const params: Record<string, any> = {}
  for (const [key, value] of new URL(request.url).searchParams.entries()) {
    params[key] = value
  }
  const built = buildBarkPayload({
    title: title === undefined ? undefined : decodeBarkSegment(title),
    body: body === undefined ? undefined : decodeBarkSegment(body),
    params,
  })
  if (!built.ok) {
    return barkErrorResponse(400, built.message)
  }
  const result = await pushBarkPayload(
    db,
    decodeBarkSegment(endpointId),
    built.payload,
    request,
  )
  return barkResultResponse(result)
}
