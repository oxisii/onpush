import { afterEach, describe, expect, it, vi } from "vitest"
import type { PushDb } from "@/lib/push"

vi.mock("@/lib/outbound", () => ({
  outboundFetch: vi.fn(),
  validateOutboundUrl: vi.fn(),
  validateOutboundPlatformUrl: vi.fn(),
  OutboundError: class extends Error {},
}))

const { outboundFetch } = await import("@/lib/outbound") as any
const { postChannelJson, fetchChannelJsonBudget, CHANNEL_RESPONSE_LIMIT_BYTES } = await import(
  "@/lib/channels/shared"
)
const { readJson } = await import("@/lib/weixin/transport")

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function hangingResponse(status = 500): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start() {
        // never enqueue, never close
      },
    }),
    { status },
  )
}

function oversizedResponse(sizeBytes: number, status = 500): Response {
  const chunk = new Uint8Array(64 * 1024).fill(120)
  let sent = 0
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        while (sent < sizeBytes) {
          controller.enqueue(chunk)
          sent += chunk.byteLength
        }
        controller.close()
      },
    }),
    { status },
  )
}

describe("R13 渠道响应大小与时限预算", () => {
  it("下游失败正文按流式上限截取", async () => {
    const seen: string[] = []
    outboundFetch.mockResolvedValue(oversizedResponse(10 * 64 * 1024))
    await expect(
      postChannelJson("https://example.com/hook", { a: 1 }, (text, status) => {
        seen.push(text)
        return `失败: HTTP ${status}`
      }),
    ).rejects.toThrow("失败: HTTP 500")
    expect(seen).toHaveLength(1)
    expect(seen[0].length).toBeLessThanOrEqual(CHANNEL_RESPONSE_LIMIT_BYTES)
  })

  it("下游读取超过 deadline 抛出固定超时错误", async () => {
    vi.useFakeTimers()
    outboundFetch.mockResolvedValue(hangingResponse())
    const expectation = expect(
      postChannelJson("https://example.com/hook", { a: 1 }, () => "x"),
    ).rejects.toThrow("上游响应超时")
    await vi.advanceTimersByTimeAsync(10_500)
    await expectation
  })

  it("fetchChannelJsonBudget 整包读取受限并解析", async () => {
    outboundFetch.mockResolvedValue(
      new Response(JSON.stringify({ ok: true, data: "x".repeat(1024) }), { status: 200 }),
    )
    const { data } = await fetchChannelJsonBudget("https://example.com/api", {})
    expect(data.ok).toBe(true)
    expect(data.data).toHaveLength(1024)
  })

  it("fetchChannelJsonBudget 超大响应被拒", async () => {
    outboundFetch.mockResolvedValue(oversizedResponse(10 * 64 * 1024, 200))
    await expect(fetchChannelJsonBudget("https://example.com/api", {})).rejects.toThrow()
  })
})

describe("R13 微信上游响应预算", () => {
  it("整包超过上限在流式读取中提前失败", async () => {
    const response = oversizedResponse(10 * 32 * 1024, 200)
    await expect(readJson(response, 32 * 1024)).rejects.toThrow("weixin_response_too_large")
  })

  it("读取超过 deadline 抛出固定超时错误", async () => {
    vi.useFakeTimers()
    const response = hangingResponse(200)
    const expectation = expect(readJson(response, 32 * 1024, 50)).rejects.toThrow(
      "weixin_response_timeout",
    )
    await vi.advanceTimersByTimeAsync(100)
    await expectation
  })

  it("合法响应正常解析", async () => {
    const response = new Response(JSON.stringify({ ret: 0, msgs: [] }), { status: 200 })
    const data = await readJson(response)
    expect(data.ret).toBe(0)
  })
})

describe("R13 证书/域名到期检查预算", () => {
  function monitorDb() {
    const updates: any[] = []
    const db = {
      query: {
        incidents: { findFirst: async () => undefined },
      },
      update: () => ({
        set: (patch: any) => ({
          where: () => ({
            then: async (resolve: any) => {
              updates.push(patch)
              resolve(undefined)
            },
          }),
        }),
      }),
    }
    return { db: db as unknown as PushDb, updates }
  }

  const monitor = {
    id: "m1",
    userId: "u1",
    type: "http",
    name: "站点",
    config: JSON.stringify({ url: "https://example.com" }),
    expiryCheckedAt: null,
    certWarnedAt: null,
    domainWarnedAt: null,
  } as any

  it("超大证书响应按失败处理，不写到期时间", async () => {
    const { checkMonitorExpiry } = await import("@/lib/monitors/expiry")
    const original = globalThis.fetch
    globalThis.fetch = (async () => oversizedResponse(10 * 256 * 1024, 200)) as typeof fetch
    try {
      const { db, updates } = monitorDb()
      await checkMonitorExpiry(db, monitor, new Date("2026-12-12T12:00:00.000Z"))
      for (const patch of updates) {
        expect(patch.certExpiry).toBeUndefined()
        expect(patch.domainExpiry).toBeUndefined()
      }
    } finally {
      globalThis.fetch = original
    }
  })

  it("响应读取超时按失败处理", async () => {
    vi.useFakeTimers()
    const { checkMonitorExpiry } = await import("@/lib/monitors/expiry")
    const original = globalThis.fetch
    globalThis.fetch = (async () => hangingResponse(200)) as typeof fetch
    try {
      const { db, updates } = monitorDb()
      const done = checkMonitorExpiry(db, monitor, new Date("2026-12-12T12:00:00.000Z"))
      const expectation = expect(done).resolves.toBeUndefined()
      for (let i = 0; i < 4; i++) {
        await vi.advanceTimersByTimeAsync(11_000)
      }
      await expectation
      for (const patch of updates) {
        expect(patch.certExpiry).toBeUndefined()
        expect(patch.domainExpiry).toBeUndefined()
      }
    } finally {
      globalThis.fetch = original
    }
  })
})
