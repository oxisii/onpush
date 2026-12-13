import { describe, expect, it } from "vitest"
import { processInboundText } from "@/lib/commands/engine"
import {
  BIND_MAX_FAILS,
  BIND_PENDING_TIMEOUT_MS,
  commandAllowedForTier,
  createBindCode,
  parseBindRequest,
  timingSafeEqual,
} from "@/lib/commands/binding"
import { appSettings, pushHistory } from "@/lib/db/schema/push-history"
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

interface FakeKey {
  id: string
  name: string
  keyValue: string | null
  keyHash: string | null
  tier: "push" | "full"
  enabled: boolean
}

function makeDb(keys: FakeKey[]) {
  const settings = new Map<string, string>()
  const bindings: any[] = []
  const bindCodes: any[] = []
  const keyRows = keys.map((k) => ({ ...k }))
  const history: any[] = []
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
        if (table === appSettings) {
          return {
            onConflictDoUpdate: async ({ set }: any) => {
              settings.set(v.key, set.value)
            },
          }
        }
        if (table === channelKeyBindings) {
          return {
            onConflictDoUpdate: async ({ set }: any) => {
              const i = bindings.findIndex(
                (b) => b.channelId === v.channelId && b.senderId === v.senderId,
              )
              if (i >= 0) bindings[i] = { ...bindings[i], ...set }
              else bindings.push({ ...v })
            },
          }
        }
        if (table === mcpBindCodes) {
          bindCodes.push(v)
          return Promise.resolve()
        }
        history.push(v)
        return Promise.resolve()
      },
    }),
    update: (table: any) => ({
      set: (v: any) => {
        const applyKeyRows = async (where: any) => {
          if (table === mcpKeys) {
            const id = collectParams(where)[0]
            const row = keyRows.find((k) => k.id === id)
            if (row) Object.assign(row, v)
          }
        }
        const redeem = async (where: any) => {
          if (table !== mcpBindCodes) return []
          const [codeHash, expiresAt] = collectParams(where)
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
              applyKeyRows(where)
                .then(() => redeem(where))
                .then((rows) => resolve(rows.length > 0 ? rows : undefined), reject),
          }),
        }
      },
    }),
    all: async (query: any) => {
      const p = collectParams(query)
      const key = String(p[0])
      const bucket = Number(p[1])
      const now = Number(p[3])
      const max = Number(p[5])
      const lockUntil = Number(p[6])
      const read = () => {
        const raw = settings.get(key)
        return raw ? JSON.parse(raw) : null
      }
      const cur = read()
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
        if (table === appSettings) {
          settings.delete(params[0])
        } else if (table === channelKeyBindings) {
          const i = bindings.findIndex((b) => b.id === params[0] || b.mcpKeyId === params[0])
          if (i >= 0) bindings.splice(i, 1)
        } else if (table === mcpBindCodes) {
          for (let i = bindCodes.length - 1; i >= 0; i--) {
            if (bindCodes[i].expiresAt <= params[0]) bindCodes.splice(i, 1)
          }
        }
      },
    }),
  }
  return { db: db as unknown as PushDb, settings, bindings, keyRows, history }
}

const PUSH_KEY = "opm_pushkey0000000000000000000000000000aa"
const FULL_KEY = "opm_fullkey0000000000000000000000000000bb"

function baseKeys(): FakeKey[] {
  return [
    { id: "k-push", name: "推送密钥", keyValue: PUSH_KEY, keyHash: null, tier: "push", enabled: true },
    { id: "k-full", name: "全部密钥", keyValue: FULL_KEY, keyHash: null, tier: "full", enabled: true },
  ]
}

const T0 = new Date("2026-12-13T10:00:00.000Z")

function makeReq(db: PushDb, text: string, senderId = "stranger", now = T0) {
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

describe("绑定请求解析", () => {
  it("识别两步绑定与一步绑定", () => {
    expect(parseBindRequest("绑定")).toEqual({ kind: "start" })
    expect(parseBindRequest("/bind")).toEqual({ kind: "start" })
    expect(parseBindRequest("/bind " + PUSH_KEY)).toEqual({ kind: "key", key: PUSH_KEY })
    expect(parseBindRequest("绑定 " + PUSH_KEY)).toEqual({ kind: "key", key: PUSH_KEY })
    expect(parseBindRequest("状态")).toBeNull()
    expect(parseBindRequest("静默 10 分钟")).toBeNull()
  })
})

describe("恒定时间比较与档位门禁", () => {
  it("timingSafeEqual 正确比较", async () => {
    expect(await timingSafeEqual("abc", "abc")).toBe(true)
    expect(await timingSafeEqual("abc", "abd")).toBe(false)
    expect(await timingSafeEqual("abc", "abcd")).toBe(false)
  })

  it("档位门禁为确定性代码判断", () => {
    expect(commandAllowedForTier("test", "push")).toBe(true)
    expect(commandAllowedForTier("help", "push")).toBe(true)
    expect(commandAllowedForTier("status", "push")).toBe(false)
    expect(commandAllowedForTier("monitor", "push")).toBe(false)
    expect(commandAllowedForTier("confirm", "push")).toBe(false)
    expect(commandAllowedForTier("mute", "push")).toBe(false)
    expect(commandAllowedForTier("resume", "push")).toBe(false)
    expect(commandAllowedForTier("track", "push")).toBe(false)
    expect(commandAllowedForTier("mute", "full")).toBe(true)
    expect(commandAllowedForTier("track", "full")).toBe(true)
    expect(commandAllowedForTier("status", "full")).toBe(true)
  })
})

describe("绑定流程", () => {
  it("两步绑定：绑定后发送绑定码，成功并回复菜单", async () => {
    const { db, bindings } = makeDb(baseKeys())
    const first = makeReq(db, "绑定")
    const out1 = await processInboundText(first.req)
    expect(out1.handled).toBe(true)
    expect(first.replies.join("\n")).toContain("请在 5 分钟内发送绑定码")

    const { rawCode } = await createBindCode(db, "k-push", T0.getTime())
    const second = makeReq(db, rawCode)
    const out2 = await processInboundText(second.req)
    expect(out2.handled).toBe(true)
    expect(second.replies[0]).toContain("绑定成功")
    expect(second.replies[0]).toContain("推送档")
    expect(second.replies.join("\n")).toContain("/test - send a test push to this channel")
    expect(bindings).toHaveLength(1)
    expect(bindings[0].mcpKeyId).toBe("k-push")
  })

  it("一步绑定：/bind 绑定码 与 绑定 绑定码 直接绑定", async () => {
    const a = makeDb(baseKeys())
    const codeA = (await createBindCode(a.db, "k-full", T0.getTime())).rawCode
    const outA = await processInboundText(makeReq(a.db, "/bind " + codeA).req)
    expect(outA.handled).toBe(true)
    expect(a.bindings).toHaveLength(1)
    expect(a.bindings[0].mcpKeyId).toBe("k-full")

    const b = makeDb(baseKeys())
    const codeB = (await createBindCode(b.db, "k-push", T0.getTime())).rawCode
    const outB = await processInboundText(makeReq(b.db, "绑定 " + codeB).req)
    expect(outB.handled).toBe(true)
    expect(b.bindings[0].mcpKeyId).toBe("k-push")
  })

  it("错误绑定码不绑定，成功后清除失败计数", async () => {
    const { db, bindings } = makeDb(baseKeys())
    await processInboundText(makeReq(db, "绑定").req)
    const bad = makeReq(db, "opb_wrong")
    const outBad = await processInboundText(bad.req)
    expect(outBad.handled).toBe(true)
    expect(bad.replies[0]).toContain("绑定码无效")
    expect(bindings).toHaveLength(0)
    const { rawCode } = await createBindCode(db, "k-push", T0.getTime())
    const good = makeReq(db, rawCode)
    await processInboundText(good.req)
    expect(bindings).toHaveLength(1)
  })

  it("连续错误达到上限后锁定", async () => {
    const { db } = makeDb(baseKeys())
    await processInboundText(makeReq(db, "绑定").req)
    let last = ""
    for (let i = 0; i < BIND_MAX_FAILS; i++) {
      const r = makeReq(db, `opb_wrong_${i}`)
      await processInboundText(r.req)
      last = r.replies[0]
    }
    expect(last).toContain("锁定")
    const { rawCode } = await createBindCode(db, "k-push", T0.getTime())
    const after = makeReq(db, rawCode)
    const out = await processInboundText(after.req)
    expect(after.replies[0]).toContain("锁定")
    expect(out.handled).toBe(true)
  })

  it("绑定等待超时后需重新发送「绑定」", async () => {
    const { db } = makeDb(baseKeys())
    await processInboundText(makeReq(db, "绑定").req)
    const { rawCode } = await createBindCode(db, "k-push", T0.getTime())
    const late = makeReq(db, rawCode, "stranger", new Date(T0.getTime() + BIND_PENDING_TIMEOUT_MS + 1000))
    const out = await processInboundText(late.req)
    expect(out.handled).toBe(false)
    expect(late.replies).toHaveLength(0)
  })

  it("陌生人非绑定消息保持静默忽略", async () => {
    const { db } = makeDb(baseKeys())
    const r = makeReq(db, "状态")
    const out = await processInboundText(r.req)
    expect(out).toEqual({ handled: false, reason: "not_bound" })
    expect(r.replies).toHaveLength(0)
  })

  it("绑定码消息不进推送历史原文", async () => {
    const { db, history } = makeDb(baseKeys())
    const { rawCode } = await createBindCode(db, "k-full", T0.getTime())
    await processInboundText(makeReq(db, "/bind " + rawCode).req)
    const dumped = JSON.stringify(history)
    expect(dumped).not.toContain(rawCode)
  })
})

describe("档位限制与密钥失效联动", () => {
  async function bindPush(db: PushDb) {
    const { rawCode } = await createBindCode(db, "k-push", T0.getTime())
    await processInboundText(makeReq(db, "/bind " + rawCode).req)
  }

  it("推送档绑定者可测试推送，越档指令被系统直接拒绝", async () => {
    const { db } = makeDb(baseKeys())
    await bindPush(db)
    const test = makeReq(db, "测试推送")
    const outTest = await processInboundText(test.req)
    expect(outTest.handled).toBe(true)
    expect(test.replies[0]).toContain("测试推送")

    const mute = makeReq(db, "静默 10 分钟")
    const outMute = await processInboundText(mute.req)
    expect(outMute.handled).toBe(true)
    expect(mute.replies[0]).toContain("无权限")
    expect(mute.replies[0]).not.toContain("已全局静默")
  })

  it("全部档绑定者可用全部指令", async () => {
    const { db, settings } = makeDb(baseKeys())
    const { rawCode } = await createBindCode(db, "k-full", T0.getTime())
    await processInboundText(makeReq(db, "绑定 " + rawCode).req)
    const mute = makeReq(db, "静默 10 分钟")
    await processInboundText(mute.req)
    expect(mute.replies[0]).toContain("已全局静默")
    expect(settings.has("command_mute_until")).toBe(true)
  })

  it("密钥删除后绑定失效，发送者恢复为静默忽略", async () => {
    const { db, keyRows } = makeDb(baseKeys())
    await bindPush(db)
    keyRows.splice(0, keyRows.length)
    const r = makeReq(db, "状态")
    const out = await processInboundText(r.req)
    expect(out.handled).toBe(false)
    expect(r.replies).toHaveLength(0)
  })

  it("密钥停用后绑定失效", async () => {
    const { db, keyRows } = makeDb(baseKeys())
    await bindPush(db)
    keyRows.find((k) => k.id === "k-push")!.enabled = false
    const r = makeReq(db, "测试推送")
    const out = await processInboundText(r.req)
    expect(out.handled).toBe(false)
  })

  it("密钥改档后绑定同步新档位", async () => {
    const { db, keyRows } = makeDb(baseKeys())
    await bindPush(db)
    keyRows.find((k) => k.id === "k-push")!.tier = "full"
    const mute = makeReq(db, "静默 10 分钟")
    await processInboundText(mute.req)
    expect(mute.replies[0]).toContain("已全局静默")
  })

  it("撤销绑定后发送者被忽略", async () => {
    const { db, bindings } = makeDb(baseKeys())
    await bindPush(db)
    expect(bindings).toHaveLength(1)
    bindings.splice(0, bindings.length)
    const r = makeReq(db, "测试推送")
    const out = await processInboundText(r.req)
    expect(out.handled).toBe(false)
    expect(r.replies).toHaveLength(0)
  })

  it("已绑定接收人原有权限不变", async () => {
    const { db, settings } = makeDb(baseKeys())
    const mute = makeReq(db, "静默 10 分钟", "owner")
    await processInboundText(mute.req)
    expect(mute.replies[0]).toContain("已全局静默")
    expect(settings.has("command_mute_until")).toBe(true)
  })
})
