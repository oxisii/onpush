import type { SendMessageOptions } from "./base"
import { outboundFetch } from "@/lib/outbound"
import { readBodyLimited } from "@/lib/http-body"

export const MAX_TEXT = 4000
export const MESSAGE_EMPTY = "消息内容不能为空"
export const CHANNEL_RESPONSE_LIMIT_BYTES = 64 * 1024
export const CHANNEL_TIMEOUT_MS = 10_000

/** 渠道级 deadline：到点取消响应体并拒绝，覆盖连接与整包读取全过程 */
function channelDeadline(
  timeoutMs: number,
  getBody: () => ReadableStream<Uint8Array> | null,
): { promise: Promise<never>; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined
  const promise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      getBody()?.cancel().catch(() => undefined)
      reject(new Error("上游响应超时"))
    }, timeoutMs)
  })
  return { promise, cancel: () => clearTimeout(timer) }
}

/**
 * 渠道 POST：单个 deadline 覆盖连接与响应读取，失败正文按流式字节上限截取，
 * 未消费的响应体主动取消
 */
export async function postChannelJson(
  url: string,
  body: unknown,
  failWith: (responseText: string, status: number) => string,
): Promise<Response> {
  const controller = new AbortController()
  const abortTimer = setTimeout(() => controller.abort(), CHANNEL_TIMEOUT_MS)
  let response: Response | null = null
  const deadline = channelDeadline(CHANNEL_TIMEOUT_MS, () => response?.body ?? null)
  try {
    response = await outboundFetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    if (!response.ok) {
      let text = ""
      try {
        text = await Promise.race([
          readBodyLimited(response, CHANNEL_RESPONSE_LIMIT_BYTES),
          deadline.promise,
        ])
      } catch (error) {
        if (error instanceof Error && error.message === "上游响应超时") throw error
        text = ""
      }
      throw new Error(failWith(text, response.status))
    }
    response.body?.cancel().catch(() => undefined)
    return response
  } catch (error) {
    const name = error instanceof Error ? error.name : ""
    if (name === "AbortError" || name === "TimeoutError") {
      throw new Error("上游响应超时")
    }
    throw error
  } finally {
    deadline.cancel()
    clearTimeout(abortTimer)
  }
}

/** 渠道 GET/POST 拉取 JSON：deadline 覆盖连接与整包读取，流式字节上限生效于解压后内容 */
export async function fetchChannelJsonBudget(
  url: string,
  init: RequestInit,
  opts?: { timeoutMs?: number; maxBytes?: number },
): Promise<{ response: Response; data: any }> {
  const timeoutMs = opts?.timeoutMs ?? CHANNEL_TIMEOUT_MS
  const controller = new AbortController()
  const abortTimer = setTimeout(() => controller.abort(), timeoutMs)
  let response: Response | null = null
  const deadline = channelDeadline(timeoutMs, () => response?.body ?? null)
  try {
    response = await outboundFetch(url, { ...init, signal: controller.signal })
    const text = await Promise.race([
      readBodyLimited(response, opts?.maxBytes ?? CHANNEL_RESPONSE_LIMIT_BYTES),
      deadline.promise,
    ])
    return { response, data: JSON.parse(text) }
  } catch (error) {
    const name = error instanceof Error ? error.name : ""
    if (name === "AbortError" || name === "TimeoutError") {
      throw new Error("上游响应超时")
    }
    throw error
  } finally {
    deadline.cancel()
    clearTimeout(abortTimer)
  }
}

export function requireWebhook(
  options: SendMessageOptions,
  missingMessage: string
): string {
  const { webhook } = options
  if (!webhook) {
    throw new Error(missingMessage)
  }
  return webhook
}

export function createGatewayErrorThrower<
  T extends { message?: string }
>(config: {
  fallbackMessage: string
  sensitiveMatch: string
  sensitiveMessage: string
}) {
  return (result: T): never => {
    const message = result.message || config.fallbackMessage
    if (message.includes(config.sensitiveMatch)) {
      throw new Error(config.sensitiveMessage)
    }
    throw new Error(`${config.fallbackMessage}: ${message}`)
  }
}

export function extractTrimmedText(message: {
  text?: string
  content?: string
}): string {
  return String(message.text ?? message.content ?? "").trim()
}

export function mergeTitleText(title: string, text: string): string {
  return title && text ? `${title}\n${text}` : title || text
}

export function pushSuccessResponse(payload: Record<string, unknown>): Response {
  return new Response(JSON.stringify({ message: "推送成功", ...payload }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  })
}
