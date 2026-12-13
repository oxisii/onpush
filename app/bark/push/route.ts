import { getDb } from "@/lib/db"
import {
  barkErrorResponse,
  barkResultResponse,
  buildBarkPayload,
  pushBarkPayload,
} from "@/lib/bark-compat"
import { readRequestBodyLimited, HttpBodyLimitError } from "@/lib/http-body"

const BARK_BODY_LIMIT_BYTES = 64 * 1024

export async function POST(request: Request) {
  let fields: Record<string, any>
  try {
    const raw = await readRequestBodyLimited(request, BARK_BODY_LIMIT_BYTES)
    fields = raw ? (JSON.parse(raw) as Record<string, any>) : {}
  } catch (error) {
    if (error instanceof HttpBodyLimitError) {
      return barkErrorResponse(413, "请求体过大")
    }
    return barkErrorResponse(400, "请求体不是合法 JSON")
  }
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) {
    return barkErrorResponse(400, "请求体必须是 JSON 对象")
  }
  const deviceKey = typeof fields.device_key === "string" ? fields.device_key.trim() : ""
  if (!deviceKey) {
    return barkErrorResponse(400, "device_key 不能为空")
  }
  const built = buildBarkPayload({ params: fields })
  if (!built.ok) {
    return barkErrorResponse(400, built.message)
  }
  const result = await pushBarkPayload(getDb(), deviceKey, built.payload, request)
  return barkResultResponse(result)
}
