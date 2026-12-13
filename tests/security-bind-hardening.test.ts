import { describe, expect, it } from "vitest"
import {
  BIND_CHANNEL_FAILS_MAX,
  BIND_FAIL_WINDOW_MS,
  BIND_LOCK_MS,
  BIND_MAX_FAILS,
  createBindCode,
  isChannelBindLocked,
  isBindLocked,
  recordBindFailure,
} from "@/lib/commands/binding"
import { createMcpKey, hashMcpKey, verifyMcpKey } from "@/lib/mcp/keys"
import { processInboundText } from "@/lib/commands/engine"
import { pushHistory } from "@/lib/db/schema/push-history"
import { channelKeyBindings } from "@/lib/db/schema/channel-key-bindings"
import { mcpBindCodes } from "@/lib/db/schema/mcp-bind-codes"
import { mcpKeys as mcpKeysTable } from "@/lib/db/schema/mcp-keys"
import type { PushDb } from "@/lib/push"

function collectParams(node: any, out: any[] = []): any[] {
  if (node == null) return out
  if (typeof node === "string" || typeof node === "number" || typeof node === "boolean") {
    out.push(node)
    return out
  }
  if (Array.isArray(node)) {
    for (const n of node) collectParams(n, out)
    return out
  }
  if (node.constructor?.name === "Param") {
    out.push(node.value)
    return out
  }
  if (node.queryChunks) {
    for (const c of node.queryChunks) collectParams(c, out)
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
  const bindings: any[] = []
  const bindCodes: any[] = []
  const history: any[] = []
  const allCalls: string[] = []
  const mcpKeyQueries: string[] = []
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
          mcpKeyQueries.push(collectSqlText(where))
          const v = collectParams(where)[0]
          return keyRows.find((k) => k.id === v || k.keyHash === v || k.keyValue === v)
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
              if (table === mcpKeysTable) keyRows.push(v)
              else if (table === mcpBindCodes) bindCodes.push(v)
              else if (table === pushHistory) history.push(v)
              resolve()
            } catch (error) {
              reject(error)
            }
          },
          onConflictDoNothing: () => builder,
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
    update: () => ({
      set: (v: any) => ({
        where: (where: any) => {
          const applyKeys = async () => {
            const id = collectParams(where)[0]
            const row = keyRows.find((k) => k.id === id)
            if (row) Object.assign(row, v)
          }
          const redeem = async () => {
            const [codeHash, expiresAt] = collectParams(where)
            const matched = bindCodes.filter(
              (c) => c.codeHash === codeHash && !c.usedAt && c.expiresAt > expiresAt,
            )
            for (const row of matched) Object.assign(row, v)
            return matched.map((row) => ({ ...row }))
          }
          return {
            returning: async () => redeem(),
            then: (resolve: any, reject: any) =>
              applyKeys()
                .then(() => redeem())
                .then((rows) => resolve(rows.length > 0 ? rows : undefined), reject),
          }
        },
      }),
    }),
    all: async (query: any) => {
      allCalls.push(collectSqlText(query))
      const p = collectParams(query)
      const key = String(p[0])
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
        const k = collectParams(where)[0]
        if (table === mcpBindCodes) {
          for (let i = bindCodes.length - 1; i >= 0; i--) {
            if (bindCodes[i].expiresAt <= k) bindCodes.splice(i, 1)
          }
          return
        }
        settings.delete(k)
      },
    }),
  }
  return { db: db as unknown as PushDb, settings, keyRows, bindings, history, allCalls, bindCodes, mcpKeyQueries }
}

const T0 = 1_734_084_000_000

function makeReq(db: PushDb, text: string, senderId = "stranger", now = new Date(T0)) {
  const replies: string[] = []
  const req = {
    db,
    channel: { id: "ch1", name: "测试渠道", type: "telegram" },
    userId: "u1",
    senderId,
    boundRecipientId: "owner",
    text,
    now,
    reply: async (t: string) => {
      replies.push(t)
    },
  }
  return { req, replies }
}

describe("F18 失败计数原子化", () => {
  it("失败计数为单条 INSERT ON CONFLICT RETURNING 原子语句", async () => {
    const { db, allCalls } = makeDb()
    await recordBindFailure(db, "ch1", "s1", T0)
    expect(allCalls).toHaveLength(2)
    for (const sql of allCalls) {
      expect(sql).toContain("INSERT INTO app_settings")
      expect(sql).toContain("ON CONFLICT (key) DO UPDATE")
      expect(sql).toContain("RETURNING")
      expect(sql).not.toMatch(/^.*(SELECT|select)\s+(json_each|app_settings).*$/)
    }
  })

  it("同一发送者失败达到上限后锁定，窗口外重新计数", async () => {
    const { db } = makeDb()
    for (let i = 0; i < BIND_MAX_FAILS; i++) {
      const r = await recordBindFailure(db, "ch1", "s1", T0 + i * 1000)
      expect(r.locked).toBe(i === BIND_MAX_FAILS - 1)
    }
    expect(await isBindLocked(db, "ch1", "s1", T0 + BIND_MAX_FAILS * 1000)).toBe(true)
    const nextWindow = (Math.floor(T0 / BIND_FAIL_WINDOW_MS) + 1) * BIND_FAIL_WINDOW_MS + BIND_LOCK_MS + 1000
    expect(await isBindLocked(db, "ch1", "s1", nextWindow)).toBe(false)
    const fresh = await recordBindFailure(db, "ch1", "s1", nextWindow)
    expect(fresh.locked).toBe(false)
    expect(fresh.remaining).toBe(BIND_MAX_FAILS - 1)
  })

  it("并发失败不丢失计数", async () => {
    const { db } = makeDb()
    const rounds = Array.from({ length: 6 }, (_, i) => recordBindFailure(db, "ch1", "s1", T0 + i * 1000))
    const results = await Promise.all(rounds)
    const lockedCount = results.filter((r) => r.locked).length
    expect(lockedCount).toBeGreaterThanOrEqual(1)
    const final = await recordBindFailure(db, "ch1", "s1", T0 + 10_000)
    expect(final.locked).toBe(true)
    expect(final.remaining).toBe(0)
  })
})

describe("F18 跨发送者预算", () => {
  it("不同发送者轮流失败达到通道预算后全通道锁定", async () => {
    const { db } = makeDb()
    for (let i = 0; i < BIND_CHANNEL_FAILS_MAX - 1; i++) {
      const r = await recordBindFailure(db, "ch1", `sender-${i}`, T0 + i * 1000)
      expect(r.locked).toBe(false)
    }
    const last = await recordBindFailure(db, "ch1", `sender-${BIND_CHANNEL_FAILS_MAX - 1}`, T0 + 20_000)
    expect(last.locked).toBe(true)
    expect(await isChannelBindLocked(db, "ch1", T0 + 60_000)).toBe(true)
    const otherChannel = await isChannelBindLocked(db, "ch2", T0 + 60_000)
    expect(otherChannel).toBe(false)
  })

  it("通道预算锁定后新发送者的一步绑定也被拒绝", async () => {
    const { db, bindings } = makeDb([
      { id: "k1", name: "密钥", keyValue: "opm_key111111111111111111111111111111", keyHash: null, tier: "full", enabled: true },
    ])
    for (let i = 0; i < BIND_CHANNEL_FAILS_MAX; i++) {
      await processInboundText(makeReq(db, "/bind opb_wrong", `sender-${i}`).req)
    }
    const { rawCode } = await createBindCode(db, "k1", T0)
    const fresh = makeReq(db, `/bind ${rawCode}`, "sender-fresh")
    const out = await processInboundText(fresh.req)
    expect(out.handled).toBe(true)
    expect(fresh.replies[0]).toContain("锁定")
    expect(bindings).toHaveLength(0)
  })
})

describe("F18 统一固定长度哈希索引验证", () => {
  it("纯文本旧密钥可验证并惰性补写 keyHash", async () => {
    const { db, keyRows } = makeDb([
      { id: "k1", name: "旧密钥", keyValue: "opm_legacy000000000000000000000000000", keyHash: null, tier: "push", enabled: true },
    ])
    const verified = await verifyMcpKey(db, "  opm_legacy000000000000000000000000000  ")
    expect(verified?.id).toBe("k1")
    expect(keyRows[0].keyHash).toBe(await hashMcpKey("opm_legacy000000000000000000000000000"))
  })

  it("补写后哈希索引命中且比对为固定长度", async () => {
    const { db, keyRows } = makeDb([
      { id: "k1", name: "旧密钥", keyValue: "opm_legacy000000000000000000000000000", keyHash: null, tier: "push", enabled: true },
    ])
    await verifyMcpKey(db, "opm_legacy000000000000000000000000000")
    const hash = keyRows[0].keyHash
    expect(hash).toHaveLength(64)
    const again = await verifyMcpKey(db, "opm_legacy000000000000000000000000000")
    expect(again?.id).toBe("k1")
    expect(keyRows[0].keyHash).toBe(hash)
  })

  it("错误密钥与停用密钥均拒绝", async () => {
    const { db } = makeDb([
      { id: "k1", name: "停用密钥", keyValue: "opm_disabled00000000000000000000000000", keyHash: null, tier: "push", enabled: false },
    ])
    expect(await verifyMcpKey(db, "opm_disabled00000000000000000000000000")).toBeNull()
    expect(await verifyMcpKey(db, "opm_nosuchkey0000000000000000000000000000")).toBeNull()
    expect(await verifyMcpKey(db, "   ")).toBeNull()
  })

  it("新建密钥同时写入原文与哈希，原文与哈希均可验证", async () => {
    const { db, keyRows } = makeDb()
    const { rawKey, record } = await createMcpKey(db, "新密钥", "full")
    expect(rawKey).toBe(keyRows[keyRows.length - 1].keyValue)
    expect(keyRows[keyRows.length - 1].keyHash).toBe(await hashMcpKey(rawKey))
    expect(await verifyMcpKey(db, rawKey)).toMatchObject({ id: record.id, tier: "full" })
  })

  it("旧记录明文回退查找限定在未补哈希的行", async () => {
    const { db, mcpKeyQueries } = makeDb([
      { id: "k1", name: "旧密钥", keyValue: "opm_legacy000000000000000000000000000", keyHash: null, tier: "push", enabled: true },
    ])
    await verifyMcpKey(db, "opm_nosuchkey0000000000000000000000000000")
    const fallbackQueries = mcpKeyQueries.filter((q) => q.includes("key_value"))
    expect(fallbackQueries.length).toBeGreaterThan(0)
    for (const q of fallbackQueries) {
      expect(q).toContain("key_hash is null")
    }
  })

  it("一步绑定与两步绑定在统一验证下保持可用", async () => {
    const oneStep = makeDb([
      { id: "k1", name: "密钥", keyValue: "opm_onestep00000000000000000000000000", keyHash: null, tier: "push", enabled: true },
    ])
    const codeOne = (await createBindCode(oneStep.db, "k1", T0)).rawCode
    const outOne = await processInboundText(makeReq(oneStep.db, `/bind ${codeOne}`).req)
    expect(outOne.handled).toBe(true)
    expect(outOne).toMatchObject({ access: "push" })

    const twoStep = makeDb([
      { id: "k2", name: "密钥", keyValue: "opm_twostep00000000000000000000000000", keyHash: null, tier: "full", enabled: true },
    ])
    const started = await processInboundText(makeReq(twoStep.db, "绑定").req)
    expect(started.handled).toBe(true)
    const codeTwo = (await createBindCode(twoStep.db, "k2", T0)).rawCode
    const finished = await processInboundText(makeReq(twoStep.db, codeTwo).req)
    expect(finished.handled).toBe(true)
    expect(finished).toMatchObject({ access: "full" })
  })

  it("聊天内发送长期 MCP 密钥不再绑定", async () => {
    const { db, bindings } = makeDb([
      { id: "k1", name: "密钥", keyValue: "opm_leaked00000000000000000000000000", keyHash: null, tier: "full", enabled: true },
    ])
    const { req, replies } = makeReq(db, "/bind opm_leaked00000000000000000000000000")
    const out = await processInboundText(req)
    expect(out.handled).toBe(true)
    expect(replies[0]).toContain("绑定码无效")
    expect(bindings).toHaveLength(0)
  })
})
