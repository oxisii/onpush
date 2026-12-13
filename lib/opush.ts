import { NextRequest, NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { pushToEndpointId } from "@/lib/push"
import { readRequestBodyLimited, HttpBodyLimitError } from "@/lib/http-body"

/**
 * Opush 兼容推送地址的参数归一化。
 * 常见参数：title、body（兼容 content/desp/text）、level、sound、group、url，
 * 其余查询参数/表单字段原样并入 body，供模板里 ${body.xxx} 引用。
 */

const BODY_ALIASES = ["body", "content", "desp", "text", "msg", "message"] as const

function buildOpushPayload(
  params: URLSearchParams,
  extra?: Record<string, any>,
): Record<string, any> {
  const payload: Record<string, any> = {}

  for (const [key, value] of params.entries()) {
    payload[key] = value
  }

  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (value !== undefined && value !== null && payload[key] === undefined) {
        payload[key] = value
      }
    }
  }

  if (payload.title === undefined) {
    payload.title = "OnPush 通知"
  }

  let body = ""
  for (const alias of BODY_ALIASES) {
    if (typeof payload[alias] === "string" && payload[alias]) {
      body = payload[alias]
      break
    }
  }
  payload.body = body
  if (payload.content === undefined) payload.content = body
  if (payload.desp === undefined) payload.desp = body

  for (const key of ["level", "sound", "group", "url"]) {
    if (payload[key] === undefined) payload[key] = ""
  }

  return payload
}

const OPUSH_BODY_LIMIT_BYTES = 64 * 1024

async function readPostPayload(request: Request): Promise<Record<string, any>> {
  const contentType = request.headers.get("content-type") || ""
  let raw: string
  try {
    raw = await readRequestBodyLimited(request, OPUSH_BODY_LIMIT_BYTES)
  } catch (error) {
    if (error instanceof HttpBodyLimitError) throw error
    return {}
  }
  if (contentType.includes("application/json")) {
    try {
      const json = JSON.parse(raw || "{}") as Record<string, any>
      return json && typeof json === "object" ? json : {}
    } catch {
      return {}
    }
  }
  if (contentType.includes("application/x-www-form-urlencoded")) {
    const payload: Record<string, any> = {}
    for (const [key, value] of new URLSearchParams(raw).entries()) {
      payload[key] = value
    }
    return payload
  }
  if (contentType.includes("multipart/form-data")) {
    try {
      const form = await new Request(request.url, {
        method: "POST",
        headers: request.headers,
        body: raw,
      }).formData()
      const payload: Record<string, any> = {}
      for (const [key, value] of form.entries()) {
        payload[key] = typeof value === "string" ? value : String(value)
      }
      return payload
    } catch {
      return {}
    }
  }
  // 兜底：按文本当作 body
  return raw ? { body: raw } : {}
}

export async function handleOpushPush(
  request: NextRequest,
  key: string,
  tag: string,
  path?: { title: string; body: string },
) {
  try {
    const db = getDb()
    const params = request.nextUrl.searchParams
    let extra: Record<string, any> | undefined
    if (request.method === "POST" || request.method === "PUT") {
      extra = await readPostPayload(request)
    }
    if (path) {
      params.set("title", path.title)
      params.set("body", path.body)
    }
    const payload = buildOpushPayload(params, extra)
    const result = await pushToEndpointId(db, key, payload, null, {
      type: "endpoint",
      ip: request.headers.get("cf-connecting-ip"),
      userAgent: request.headers.get("user-agent"),
    })
    return NextResponse.json(
      { code: result.ok ? 0 : result.status, message: result.message },
      { status: result.ok ? 200 : result.status },
    )
  } catch (error) {
    if (error instanceof HttpBodyLimitError) {
      return NextResponse.json(
        { code: 413, message: "请求体过大" },
        { status: 413 },
      )
    }
    console.error(tag, error)
    return NextResponse.json(
      { code: 500, message: "推送失败" },
      { status: 500 },
    )
  }
}
