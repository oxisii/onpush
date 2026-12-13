import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  consumeRateLimit,
  allowHeartbeatPing,
  allowPushEntry,
  rateLimitBucket,
} from "@/lib/rate-limit"
import { pushToEndpointId } from "@/lib/push"
import type { PushDb } from "@/lib/push"

function collectParams(node: any, out: unknown[] = []): unknown[] {
  if (node == null) return out
  if (typeof node === "string" || typeof node === "number" || typeof node === "boolean") {
    out.push(node)
    return out
  }
  if (typeof node !== "object") return out
  if (node.constructor?.name === "Param") {
    out.push(node.value)
    return out
  }
  if (Array.isArray(node.value)) return out
  const chunks = node.queryChunks
  if (Array.isArray(chunks)) {
    for (const chunk of chunks) collectParams(chunk, out)
  }
  return out
}

function collectSqlText(node: any): string {
  if (node == null) return ""
  if (typeof node === "string") return node
  if (typeof node !== "object") return "?"
  if (node.constructor?.name === "Param") return "?"
  if (Array.isArray(node.value)) return node.value.join("")
  const chunks = node.queryChunks
  if (Array.isArray(chunks)) return chunks.map(collectSqlText).join("")
  return ""
}

function rateLimitDb() {
  const store = new Map<string, { s: number; c: number }>()
  const seenSql: string[] = []
  const db = {
    all: async (query: any) => {
      seenSql.push(collectSqlText(query))
      const params = collectParams(query)
      const key = String(params[0])
      const bucket = Number(params[1])
      const row = store.get(key)
      if (!row || row.s !== bucket) {
        store.set(key, { s: bucket, c: 1 })
        return [{ count: 1 }]
      }
      row.c += 1
      return [{ count: row.c }]
    },
  } as unknown as PushDb
  return { db, store, seenSql }
}

describe("F14 原子计数限流", () => {
  it("窗口内递增计数，超过上限被拒", async () => {
    const { db } = rateLimitDb()
    const rule = { max: 3, windowMs: 60_000 }
    const t0 = 1_000_000
    expect(await consumeRateLimit(db, "rl:test", rule, t0)).toBe(true)
    expect(await consumeRateLimit(db, "rl:test", rule, t0 + 1000)).toBe(true)
    expect(await consumeRateLimit(db, "rl:test", rule, t0 + 2000)).toBe(true)
    expect(await consumeRateLimit(db, "rl:test", rule, t0 + 3000)).toBe(false)
  })

  it("新窗口重新计数", async () => {
    const { db } = rateLimitDb()
    const rule = { max: 2, windowMs: 60_000 }
    const t0 = 1_000_000
    expect(await consumeRateLimit(db, "rl:test", rule, t0)).toBe(true)
    expect(await consumeRateLimit(db, "rl:test", rule, t0 + 1000)).toBe(true)
    expect(await consumeRateLimit(db, "rl:test", rule, t0 + 1000)).toBe(false)
    const nextWindow = (rateLimitBucket(t0, rule.windowMs) + 1) * rule.windowMs
    expect(await consumeRateLimit(db, "rl:test", rule, nextWindow)).toBe(true)
  })

  it("不同 key 互不影响", async () => {
    const { db } = rateLimitDb()
    const rule = { max: 1, windowMs: 60_000 }
    const t0 = 1_000_000
    expect(await consumeRateLimit(db, "rl:a", rule, t0)).toBe(true)
    expect(await consumeRateLimit(db, "rl:b", rule, t0)).toBe(true)
    expect(await consumeRateLimit(db, "rl:a", rule, t0)).toBe(false)
    expect(await consumeRateLimit(db, "rl:b", rule, t0)).toBe(false)
  })

  it("计数为单条 upsert + RETURNING 原子语句", async () => {
    const { db, seenSql } = rateLimitDb()
    await consumeRateLimit(db, "rl:sql", { max: 5, windowMs: 60_000 })
    const sql = seenSql[0]
    expect(sql).toContain("INSERT INTO app_settings")
    expect(sql).toContain("ON CONFLICT")
    expect(sql).toContain("RETURNING")
  })
})

function pushDb(endpointRow: any) {
  const { db, store } = rateLimitDb()
  ;(db as any).query = {
    endpoints: {
      findFirst: async () => endpointRow,
    },
    endpointChannels: { findMany: async () => [] },
    channels: { findFirst: async () => undefined },
  }
  return { db: db as PushDb, store }
}

describe("F14 推送入口限流", () => {
  it("公开推送超限返回 429，内部推送不受限", async () => {
    const endpoint = { id: "ep1", userId: "u1", status: "active", channelId: null, rule: "{}", name: "n" }
    const { db, store } = pushDb(endpoint)
    const source = { type: "endpoint" as const, ip: null, userAgent: null }
    const first = await pushToEndpointId(db, "ep1", {}, null, source)
    expect(first.status).not.toBe(429)
    for (let i = 0; i < 200; i++) {
      await allowPushEntry(db, "ep1")
    }
    const over = await pushToEndpointId(db, "ep1", {}, null, source)
    expect(over.ok).toBe(false)
    expect(over.status).toBe(429)
    expect(over.message).toBe("请求过于频繁")
    const internal = await pushToEndpointId(db, "ep1", {}, null, { type: "monitor" as never, label: "m" })
    expect(internal.status).not.toBe(429)
  })

  it("心跳入口限流计数", async () => {
    const { db } = rateLimitDb()
    for (let i = 0; i < 30; i++) {
      expect(await allowHeartbeatPing(db, "hb1")).toBe(true)
    }
    expect(await allowHeartbeatPing(db, "hb1")).toBe(false)
    expect(await allowHeartbeatPing(db, "hb2")).toBe(true)
  })
})

describe("F14 登录限流 key 口径", () => {
  it("登录限流参数按用户名与 IP 分 key", async () => {
    const { db, store } = rateLimitDb()
    const { consumeRateLimit, LOGIN_RATE_LIMIT } = await import("@/lib/rate-limit")
    await consumeRateLimit(db, "rl:auth:user:owner", LOGIN_RATE_LIMIT, 1_000_000)
    await consumeRateLimit(db, "rl:auth:ip:1.2.3.4", LOGIN_RATE_LIMIT, 1_000_000)
    expect(store.has("rl:auth:user:owner")).toBe(true)
    expect(store.has("rl:auth:ip:1.2.3.4")).toBe(true)
  })
})

describe("F14 MCP 与心跳入口 429", () => {
  it("MCP 同一密钥超限返回 429", async () => {
    const { db } = rateLimitDb()
    ;(db as any).query = {
      mcpKeys: { findFirst: async () => undefined },
    }
    vi.doMock("@/lib/db", () => ({ getDb: () => db }))
    vi.doMock("@/lib/mcp/keys", () => ({
      verifyMcpKey: async () => ({ id: "k1", name: "钥匙", tier: "full", enabled: true }),
    }))
    vi.doMock("@/lib/mcp/server", () => ({
      createMcpServer: async () => ({ connect: async () => undefined }),
    }))
    vi.doMock("@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js", () => ({
      WebStandardStreamableHTTPServerTransport: class {
        constructor() {}
        async connect() {}
        async handleRequest() {
          return new Response("{}", { status: 200 })
        }
        async close() {}
      },
    }))
    vi.resetModules()
    const { POST: mcpPost } = await import("@/app/mcp/route")
    const request = () =>
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: { authorization: "Bearer opm_k1" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "ping", id: 1 }),
      })
    for (let i = 0; i < 120; i++) {
      const res = await mcpPost(request())
      expect(res.status).toBeLessThan(429)
    }
    const over = await mcpPost(request())
    expect(over.status).toBe(429)
    vi.resetModules()
    vi.doUnmock("@/lib/db")
    vi.doUnmock("@/lib/mcp/keys")
    vi.doUnmock("@/lib/mcp/server")
    vi.doUnmock("@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js")
  })

  it("心跳入口超限返回 429", async () => {
    const { db } = rateLimitDb()
    ;(db as any).query = {
      heartbeats: { findFirst: async () => ({ id: "hb1", userId: "u1", cron: "*/5 * * * *" }) },
    }
    ;(db as any).update = () => ({
      set: () => ({
        where: () => ({
          returning: async () => [],
          then: async (resolve: any) => resolve(undefined),
        }),
      }),
    })
    vi.doMock("@/lib/db", () => ({ getDb: () => db }))
    vi.resetModules()
    const { GET: heartbeatGet } = await import("@/app/api/heartbeat/[id]/route")
    for (let i = 0; i < 30; i++) {
      const res = await heartbeatGet(new Request("http://localhost/api/heartbeat/hb1") as any, {
        params: Promise.resolve({ id: "hb1" }),
      })
      expect(res.status).toBe(200)
    }
    const over = await heartbeatGet(new Request("http://localhost/api/heartbeat/hb1") as any, {
      params: Promise.resolve({ id: "hb1" }),
    })
    expect(over.status).toBe(429)
    vi.resetModules()
    vi.doUnmock("@/lib/db")
  })
})
