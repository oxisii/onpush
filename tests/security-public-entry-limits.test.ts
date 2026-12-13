import { beforeEach, describe, expect, it, vi } from "vitest"
import type { PushDb } from "@/lib/push"

const state = vi.hoisted(() => ({ db: null as any }))
const pushToEndpointId = vi.hoisted(() => vi.fn(async () => ({ ok: true, status: 200, message: "推送成功" })))

vi.mock("@/lib/db", () => ({
  getDb: () => state.db,
}))

vi.mock("@/lib/push", () => ({
  pushToEndpointId,
  pushToTarget: vi.fn(async () => ({ ok: true, status: 200, message: "推送成功" })),
  sendToEndpoint: vi.fn(async () => ({ ok: true, status: 200, message: "推送成功", total: 1, successCount: 1, failedCount: 0, details: [] })),
}))

const { handleHeartbeatPing } = await import("@/lib/monitors/heartbeats")
const { cleanupExpiredCounters, COUNTER_RETENTION_MS } = await import("@/lib/rate-limit")
const pushRoute = await import("@/app/api/push/[id]/route")
const pushPost = pushRoute.POST
const barkRoute = await import("@/app/bark/push/route")
const barkPushPost = barkRoute.POST
const { handleOpushPush } = await import("@/lib/opush")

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

function rateLimitDb() {
  const store = new Map<string, { s: number; c: number }>()
  const db = {
    all: async (query: any) => {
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
  }
  return { db, store }
}

function heartbeatDb(known: boolean) {
  const { db, store } = rateLimitDb()
  const updates: Array<{ id: string; set: any }> = []
  ;(db as any).query = {
    heartbeats: {
      findFirst: async () =>
        known ? { id: "hb1", cron: "*/5 * * * *", isActive: true, userId: "u1" } : null,
    },
  }
  ;(db as any).update = () => ({
    set: (patch: any) => ({
      where: (w: any) => {
        const id = collectParams(w).find((p) => typeof p === "string")
        updates.push({ id: String(id), set: patch })
        return { returning: async () => [] }
      },
    }),
  })
  return { db: db as unknown as PushDb, store, updates }
}

beforeEach(() => {
  state.db = null
  pushToEndpointId.mockClear()
})

describe("R08 公开推送入口先限体积再解析", () => {
  it("opush 超限请求体返回 413 且不推送", async () => {
    const { NextRequest } = await import("next/server")
    const { db } = rateLimitDb()
    state.db = db
    const huge = JSON.stringify({ body: "x".repeat(100 * 1024) })
    const request = new NextRequest("http://localhost/api/opush/k1", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: huge,
    })
    const res = await handleOpushPush(request as any, "k1", "[OPUSH]")
    expect(res.status).toBe(413)
    expect(pushToEndpointId).not.toHaveBeenCalled()
  })

  it("opush 合法体积 JSON 正常进入推送", async () => {
    const { NextRequest } = await import("next/server")
    const { db } = rateLimitDb()
    state.db = db
    const request = new NextRequest("http://localhost/api/opush/k1", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "t", body: "b" }),
    })
    const res = await handleOpushPush(request as any, "k1", "[OPUSH]")
    expect(res.status).toBe(200)
    expect(pushToEndpointId).toHaveBeenCalled()
  })

  it("端点推送超限请求体返回 413 且不推送", async () => {
    const { db } = rateLimitDb()
    state.db = db
    const huge = JSON.stringify({ body: "x".repeat(300 * 1024) })
    const res = await pushPost(
      new Request("http://localhost/api/push/ep1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: huge,
      }) as any,
      { params: Promise.resolve({ id: "ep1" }) },
    )
    expect(res.status).toBe(413)
    expect(pushToEndpointId).not.toHaveBeenCalled()
  })

  it("bark 兼容入口超限请求体返回 413", async () => {
    const { db } = rateLimitDb()
    state.db = db
    const huge = JSON.stringify({ device_key: "k1", body: "x".repeat(100 * 1024) })
    const res = await barkPushPost(
      new Request("http://localhost/bark/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: huge,
      }),
    )
    expect(res.status).toBe(413)
    expect(pushToEndpointId).not.toHaveBeenCalled()
  })
})

describe("R08 未知心跳走共享有界桶", () => {
  it("未知 ID 不写按 ID 计数行，超过共享上限后 429", async () => {
    const { db, store } = heartbeatDb(false)
    const now = new Date("2026-12-12T12:00:00.000Z")
    let notFound = 0
    for (let i = 0; i < 100; i++) {
      const outcome = await handleHeartbeatPing(db as any, `missing-${i}`, now)
      if (outcome === "rate_limited") break
      expect(outcome).toBe("not_found")
      notFound++
    }
    expect(notFound).toBe(60)
    expect([...store.keys()]).toEqual(["rl:hb:_unknown"])
  })

  it("已知心跳按自身额度计数并正常打卡", async () => {
    const { db, store, updates } = heartbeatDb(true)
    const now = new Date("2026-12-12T12:00:00.000Z")
    expect(await handleHeartbeatPing(db as any, "hb1", now)).toBe("ok")
    expect([...store.keys()]).toEqual(["rl:hb:hb1"])
    expect(updates).toHaveLength(1)
    expect(updates[0].set.lastPingAt).toBe(now.toISOString())
  })
})

describe("R08 计数与去重键保留期清理", () => {
  it("删除过期 rl/whdedup/tgdedup 行", async () => {
    const deletes: Array<{ table: unknown; params: unknown[] }> = []
    const db = {
      delete: (table: unknown) => ({
        where: (w: unknown) => {
          deletes.push({ table, params: collectParams(w) })
          return undefined
        },
      }),
    } as unknown as PushDb
    const now = new Date("2026-12-12T12:00:00.000Z")
    await cleanupExpiredCounters(db, now)
    expect(deletes).toHaveLength(3)
    const prefixes = deletes.map((d) => String(d.params[0]))
    expect(prefixes).toEqual(["rl:%", "whdedup:%", "tgdedup:%"])
    const cutoff = new Date(now.getTime() - COUNTER_RETENTION_MS).toISOString()
    for (const d of deletes) {
      expect(d.params[1]).toBe(cutoff)
    }
  })
})
