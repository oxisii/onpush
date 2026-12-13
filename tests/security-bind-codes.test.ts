import { describe, expect, it } from "vitest"
import {
  BIND_CODE_TTL_MS,
  BIND_MAX_FAILS,
  createBindCode,
  redeemBindCode,
  reserveBindAttempt,
} from "@/lib/commands/binding"
import { isRateLimited } from "@/lib/commands/store"
import { processInboundText } from "@/lib/commands/engine"
import { appSettings } from "@/lib/db/schema/push-history"
import { channelKeyBindings } from "@/lib/db/schema/channel-key-bindings"
import { mcpBindCodes } from "@/lib/db/schema/mcp-bind-codes"
import { mcpKeys } from "@/lib/db/schema/mcp-keys"
import type { PushDb } from "@/lib/push"

function collectParams(node: any, out: any[] = []): any[] {
  if (node == null) return out
  if (typeof node === "string" || typeof node === "number" || typeof node === "boolean") {
    out.push(node)
    return out
  }
  if (Array.isArray(node)) {
    for (const item of node) collectParams(item, out)
    return out
  }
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
  if (typeof node.name === "string" && typeof node.columnType === "string") return node.name
  if (Array.isArray(node.value)) return node.value.join("")
  if (node.queryChunks) return node.queryChunks.map(collectSqlText).join("")
  return ""
}

interface FakeKey {
  id: string
  name: string
  keyValue: string | null
  keyHash: string | null
  tier: "push" | "full"
  enabled: boolean
}

function makeDb(keys: FakeKey[] = []) {
  const settings = new Map<string, string>()
  const keyRows = keys.map((k) => ({ ...k }))
  const bindCodes: any[] = []
  const bindings: any[] = []
  const history: any[] = []
  const allSql: string[] = []
  const redeemCalls: string[] = []
  const db = {
    query: {
      appSettings: {
        findFirst: async ({ where }: any) => {
          const k = collectParams(where)[0]
          if (k === "owner_user_id" && !settings.has(k)) return { key: k, value: "u1" }
          return settings.has(k) ? { key: k, value: settings.get(k) } : undefined
        },
      },
      users: { findFirst: async () => ({ id: "u1" }) },
      mcpKeys: {
        findFirst: async ({ where }: any) => {
          const v = collectParams(where)[0]
          return keyRows.find((k) => k.id === v || k.keyValue === v || k.keyHash === v)
        },
        findMany: async () => keyRows,
      },
      channelKeyBindings: {
        findFirst: async ({ where }: any) => {
          const [cid, sid] = collectParams(where)
          return bindings.find((b) => b.channelId === cid && b.senderId === sid)
        },
        findMany: async () => bindings,
      },
      monitors: { findMany: async () => [] },
      followings: { findMany: async () => [] },
      channels: { findMany: async () => [], findFirst: async () => undefined },
      incidents: { findMany: async () => [] },
      pushHistory: { findMany: async () => history },
    },
    insert: (table: any) => ({
      values: (v: any) => {
        const builder: any = {
          then: (resolve: any, reject: any) => {
            try {
              if (table === mcpBindCodes) bindCodes.push(v)
              else history.push(v)
              resolve()
            } catch (error) {
              reject(error)
            }
          },
          onConflictDoUpdate: async ({ set }: any) => {
            if (table === channelKeyBindings) {
              const i = bindings.findIndex(
                (b) => b.channelId === v.channelId && b.senderId === v.senderId,
              )
              if (i >= 0) bindings[i] = { ...bindings[i], ...set }
              else bindings.push({ ...v })
            } else {
              settings.set(v.key, set.value)
            }
          },
        }
        return builder
      },
    }),
    update: (table: any) => ({
      set: (v: any) => {
        const redeem = async (where: any) => {
          if (table !== mcpBindCodes) return []
          const [codeHash, expiresAt] = collectParams(where)
          redeemCalls.push(codeHash)
          const matched = bindCodes.filter(
            (c) => c.codeHash === codeHash && !c.usedAt && c.expiresAt > expiresAt,
          )
          for (const row of matched) Object.assign(row, v)
          return matched.map((row) => ({ ...row }))
        }
        return {
          where: (where: any) => ({
            returning: async () => redeem(where),
            then: (resolve: any, reject: any) =>
              redeem(where).then((rows) => resolve(rows.length > 0 ? rows : undefined), reject),
          }),
        }
      },
    }),
    all: async (query: any) => {
      const sqlText = collectSqlText(query)
      allSql.push(sqlText)
      const p = collectParams(query)
      const key = String(p[0])
      if (sqlText.includes("'$.d'")) {
        const now = Number(p[1])
        const windowStart = Number(p[3])
        const max = Number(p[4])
        const raw = settings.get(key)
        const cur = raw ? JSON.parse(raw) : null
        if (!cur || typeof cur.s !== "number" || cur.s <= windowStart) {
          settings.set(key, JSON.stringify({ s: now, c: 1 }))
          return [{ d: 0 }]
        }
        if (cur.c < max) {
          settings.set(key, JSON.stringify({ s: cur.s, c: cur.c + 1 }))
          return [{ d: 0 }]
        }
        settings.set(key, JSON.stringify({ ...cur, d: 1 }))
        return [{ d: 1 }]
      }
      const bucket = Number(p[1])
      const now = Number(p[3])
      const max = Number(p[5])
      const lockUntil = Number(p[6])
      const raw = settings.get(key)
      const cur = raw ? JSON.parse(raw) : null
      let next: { s: number; c: number; l: number }
      if (!cur || typeof cur.s !== "number") next = { s: bucket, c: 1, l: 0 }
      else if (cur.l > now) next = { s: cur.s, c: cur.c, l: cur.l }
      else if (cur.s === bucket) {
        const c = cur.c + 1
        next = { s: cur.s, c, l: c >= max ? lockUntil : cur.l }
      } else next = { s: bucket, c: 1, l: 0 }
      settings.set(key, JSON.stringify(next))
      return [{ c: next.c, l: next.l }]
    },
    delete: (table: any) => ({
      where: async (where: any) => {
        const params = collectParams(where)
        if (table === appSettings) settings.delete(params[0])
        else if (table === mcpBindCodes) {
          for (let i = bindCodes.length - 1; i >= 0; i--) {
            if (bindCodes[i].expiresAt <= params[0]) bindCodes.splice(i, 1)
          }
        }
      },
    }),
  } as unknown as PushDb
  return { db, settings, keyRows, bindCodes, bindings, history, allSql, redeemCalls }
}

const T0 = 1_800_000_000_000

function makeReq(db: PushDb, text: string, senderId = "stranger", now: number = T0) {
  const replies: string[] = []
  const req = {
    db,
    channel: { id: "ch1", name: "测试渠道", type: "telegram" },
    userId: "u1",
    senderId,
    boundRecipientId: "owner",
    text,
    now: new Date(now),
    reply: async (t: string) => {
      replies.push(t)
    },
  }
  return { req, replies }
}

describe("R15 一次性绑定码", () => {
  it("生成与兑换成功，兑换即失效不可重复使用", async () => {
    const { db } = makeDb([{ id: "k1", name: "密钥", keyValue: "opm_k1", keyHash: null, tier: "push", enabled: true }])
    const { rawCode, expiresAt } = await createBindCode(db, "k1", T0)
    expect(rawCode).toMatch(/^opb_[A-Za-z0-9]{32}$/)
    expect(Date.parse(expiresAt)).toBe(T0 + BIND_CODE_TTL_MS)
    const first = await redeemBindCode(db, rawCode, T0)
    expect(first).toEqual({ mcpKeyId: "k1" })
    const second = await redeemBindCode(db, rawCode, T0 + 1000)
    expect(second).toBeNull()
  })

  it("过期绑定码不能兑换", async () => {
    const { db } = makeDb([{ id: "k1", name: "密钥", keyValue: "opm_k1", keyHash: null, tier: "push", enabled: true }])
    const { rawCode } = await createBindCode(db, "k1", T0)
    expect(await redeemBindCode(db, rawCode, T0 + BIND_CODE_TTL_MS + 1)).toBeNull()
  })

  it("创建新码时清理过期旧码", async () => {
    const { db, bindCodes } = makeDb([{ id: "k1", name: "密钥", keyValue: "opm_k1", keyHash: null, tier: "push", enabled: true }])
    await createBindCode(db, "k1", T0)
    expect(bindCodes).toHaveLength(1)
    await createBindCode(db, "k1", T0 + BIND_CODE_TTL_MS + 1)
    expect(bindCodes).toHaveLength(1)
  })

  it("兑换为原子条件更新且不落原文", async () => {
    const { db, bindCodes } = makeDb([
      { id: "k1", name: "密钥", keyValue: "opm_k1", keyHash: null, tier: "push", enabled: true },
    ])
    const { rawCode } = await createBindCode(db, "k1", T0)
    expect(JSON.stringify(bindCodes)).not.toContain(rawCode)
    const first = await redeemBindCode(db, rawCode, T0)
    expect(first).toEqual({ mcpKeyId: "k1" })
    expect(bindCodes[0].usedAt).toBeTruthy()
  })
})

describe("R15 验证前原子预留尝试预算", () => {
  it("并发无效绑定码只验证到预算上限", async () => {
    const { db, redeemCalls } = makeDb([
      { id: "k1", name: "密钥", keyValue: "opm_k1", keyHash: null, tier: "push", enabled: true },
    ])
    const attempts = BIND_MAX_FAILS + 5
    const rounds = Array.from({ length: attempts }, (_, i) =>
      processInboundText(makeReq(db, `/bind opb_wrong_${i}`).req),
    )
    const replies = await Promise.all(rounds)
    const lockedReplies = replies.filter(
      (r) => r.handled && typeof r.reply === "string" && r.reply.includes("锁定"),
    )
    expect(redeemCalls.length).toBe(BIND_MAX_FAILS - 1)
    expect(lockedReplies.length).toBe(attempts - (BIND_MAX_FAILS - 1))
  })

  it("锁定后有效绑定码也不验证，直接回复锁定", async () => {
    const { db, redeemCalls, bindings } = makeDb([
      { id: "k1", name: "密钥", keyValue: "opm_k1", keyHash: null, tier: "push", enabled: true },
    ])
    for (let i = 0; i < BIND_MAX_FAILS; i++) {
      await processInboundText(makeReq(db, `/bind opb_wrong_${i}`).req)
    }
    const { rawCode } = await createBindCode(db, "k1", T0)
    const { req, replies } = makeReq(db, `/bind ${rawCode}`)
    const outcome = await processInboundText(req)
    expect(outcome.handled).toBe(true)
    expect(replies[0]).toContain("锁定")
    expect(redeemCalls.length).toBe(BIND_MAX_FAILS - 1)
    expect(bindings).toHaveLength(0)
  })
})

describe("R15 已授权指令配额原子化", () => {
  function rateLimitDb() {
    const { db, settings, allSql } = makeDb()
    return { db, settings, allSql }
  }

  it("窗口内前 6 条放行，第 7 条拒绝", async () => {
    const { db } = rateLimitDb()
    for (let i = 0; i < 6; i++) {
      expect(await isRateLimited(db, "ch1", T0 + i * 1000)).toBe(false)
    }
    expect(await isRateLimited(db, "ch1", T0 + 6000)).toBe(true)
  })

  it("窗口外重新计数", async () => {
    const { db } = rateLimitDb()
    for (let i = 0; i < 6; i++) {
      await isRateLimited(db, "ch1", T0 + i * 1000)
    }
    expect(await isRateLimited(db, "ch1", T0 + 61_000)).toBe(false)
  })

  it("并发请求不会超发配额", async () => {
    const { db } = rateLimitDb()
    const rounds = Array.from({ length: 20 }, (_, i) => isRateLimited(db, "ch1", T0 + i))
    const results = await Promise.all(rounds)
    const allowed = results.filter((r) => !r).length
    expect(allowed).toBeLessThanOrEqual(6)
  })

  it("配额为单条 upsert + RETURNING 原子语句", async () => {
    const { db, allSql } = rateLimitDb()
    await isRateLimited(db, "ch1", T0)
    const sql = allSql[0]
    expect(sql).toContain("INSERT INTO app_settings")
    expect(sql).toContain("ON CONFLICT (key) DO UPDATE")
    expect(sql).toContain("RETURNING")
  })
})

describe("R15 预留与限流共享原子计数实现", () => {
  it("reserveBindAttempt 即原子失败计数", async () => {
    const { db } = makeDb()
    const first = await reserveBindAttempt(db, "ch1", "s1", T0)
    expect(first.locked).toBe(false)
    expect(first.remaining).toBe(BIND_MAX_FAILS - 1)
  })
})
