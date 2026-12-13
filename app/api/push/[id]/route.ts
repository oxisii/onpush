import { NextRequest } from "next/server"
import { getDb } from "@/lib/db"
import { pushToEndpointId } from "@/lib/push"
import { readRequestBodyLimited, HttpBodyLimitError, WEBHOOK_BODY_LIMIT_BYTES } from "@/lib/http-body"

const PUSH_BODY_LIMIT_BYTES = WEBHOOK_BODY_LIMIT_BYTES


export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params

    const db = await getDb()
    let body: Record<string, any>
    try {
      const raw = await readRequestBodyLimited(request, PUSH_BODY_LIMIT_BYTES)
      body = raw ? (JSON.parse(raw) as Record<string, any>) : {}
    } catch (error) {
      if (error instanceof HttpBodyLimitError) {
        return new Response(JSON.stringify({ message: "请求体过大" }), { status: 413 })
      }
      return new Response(JSON.stringify({ message: "请求体不是合法 JSON" }), { status: 400 })
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return new Response(JSON.stringify({ message: "请求体必须是 JSON 对象" }), { status: 400 })
    }

    const result = await pushToEndpointId(db, id, body, null, {
      type: "endpoint",
      ip: request.headers.get("cf-connecting-ip"),
      userAgent: request.headers.get("user-agent"),
    })

    if (result.ok) {
      return new Response(JSON.stringify({ message: "推送成功" }), { status: 200 })
    }
    if (result.status === 404) {
      return new Response("推送接口不存在", { status: 404 })
    }
    if (result.status === 403) {
      return new Response("推送接口已禁用", { status: 403 })
    }
    if (result.status === 429) {
      return new Response(JSON.stringify({ message: result.message }), { status: 429 })
    }
    return new Response(
      JSON.stringify({ message: "推送失败" }),
      { status: result.status }
    )

  } catch (error) {
    console.error("Push error:", error)
    return new Response(
      JSON.stringify({ message: "推送失败" }),
      { status: 500 }
    )
  }
}
