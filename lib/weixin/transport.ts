import { outboundFetch } from "@/lib/outbound"
import { readStreamLimited, HttpBodyLimitError } from "@/lib/http-body"

const MAX_RESPONSE_BYTES = 32 * 1024

export type WeixinRuntimeEnv = {
  WEIXIN_CHANNEL_VERSION?: string
  WEIXIN_APP_ID?: string
}

function encodedClientVersion(version: string) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(version)
  if (!match) throw new Error("invalid_channel_version")
  const [major, minor, patch] = match.slice(1).map(Number)
  return String(((major & 0xff) << 16) | ((minor & 0xff) << 8) | (patch & 0xff))
}

function channelVersion(env: WeixinRuntimeEnv) {
  return env.WEIXIN_CHANNEL_VERSION || "2.4.9"
}

export function commonHeaders(env: WeixinRuntimeEnv) {
  return {
    "iLink-App-Id": env.WEIXIN_APP_ID || "bot",
    "iLink-App-ClientVersion": encodedClientVersion(channelVersion(env)),
  }
}

export function requestHeaders(env: WeixinRuntimeEnv, { token, json = false }: { token?: string; json?: boolean } = {}) {
  const randomUin = crypto.getRandomValues(new Uint32Array(1))[0]
  const headers: Record<string, string> = {
    ...commonHeaders(env),
    AuthorizationType: "ilink_bot_token",
    "X-WECHAT-UIN": btoa(String(randomUin)),
  }
  if (json) headers["Content-Type"] = "application/json"
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

export async function readJson(response: Response, maxBytes = MAX_RESPONSE_BYTES, timeoutMs = 10_000) {
  const contentLength = Number(response.headers.get("Content-Length") || 0)
  if (contentLength > maxBytes) throw new Error("weixin_response_too_large")
  if (!response.body) {
    const raw = await response.text()
    if (new TextEncoder().encode(raw).byteLength > maxBytes) throw new Error("weixin_response_too_large")
    try {
      return JSON.parse(raw) as Record<string, unknown>
    } catch {
      throw new Error("invalid_weixin_response")
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      response.body?.cancel().catch(() => undefined)
      reject(new Error("weixin_response_timeout"))
    }, timeoutMs)
  })
  let raw: string
  try {
    raw = await Promise.race([readStreamLimited(response.body, maxBytes), deadline])
  } catch (error) {
    if (error instanceof HttpBodyLimitError) throw new Error("weixin_response_too_large")
    throw error
  } finally {
    clearTimeout(timer)
  }
  try {
    return JSON.parse(raw) as Record<string, unknown>
  } catch {
    throw new Error("invalid_weixin_response")
  }
}

export function baseInfo(env: WeixinRuntimeEnv) {
  return {
    channel_version: channelVersion(env),
    bot_agent: "OpenClaw",
  }
}

export async function fetchWithTimeout(url: string | URL, init: RequestInit, timeoutMs: number) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await outboundFetch(String(url), { ...init, signal: controller.signal })
  } catch (error) {
    const name = error instanceof Error ? error.name : ""
    if (name === "AbortError" || name === "TimeoutError") {
      throw new Error("weixin_upstream_timeout")
    }
    throw new Error("weixin_upstream_unreachable")
  } finally {
    clearTimeout(timeout)
  }
}

export function normalizeBaseUrl(value: string) {
  if (typeof value !== "string" || value.length > 512) throw new Error("invalid_weixin_base_url")
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error("invalid_weixin_base_url")
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("invalid_weixin_base_url")
  }
  if (url.pathname !== "/" && url.pathname !== "") throw new Error("invalid_weixin_base_url")
  return `${url.origin}/`
}

export function getWeixinRuntimeEnv(): WeixinRuntimeEnv {
  return {
    WEIXIN_CHANNEL_VERSION: process.env.WEIXIN_CHANNEL_VERSION,
    WEIXIN_APP_ID: process.env.WEIXIN_APP_ID,
  }
}
