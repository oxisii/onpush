import { describe, expect, it } from "vitest"
import { processInboundText } from "@/lib/commands/engine"
import { createBindCode, parseBindRequest } from "@/lib/commands/binding"
import { helpText, parseCommand } from "@/lib/commands/parser"
import { appSettings } from "@/lib/db/schema/push-history"
import { channelKeyBindings } from "@/lib/db/schema/channel-key-bindings"
import { mcpBindCodes } from "@/lib/db/schema/mcp-bind-codes"
import { handleTelegramUpdate, type TelegramUpdate } from "@/lib/telegram/inbound"
import {
  TELEGRAM_COMMAND_MENU,
  UNBOUND_TELEGRAM_MENU,
  telegramMenuFor,
} from "@/lib/telegram/menu"
import type { PushDb } from "@/lib/push"

const PUSH_KEY = "opm_pushkey0000000000000000000000000000aa"
const FULL_KEY = "opm_fullkey0000000000000000000000000000bb"
const OWNER_CHAT = "555"
const OWNER_ID = "555"
const FULL_SENDER = "777"
const PUSH_SENDER = "778"
const STRANGER = "999"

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

function makeDb(seeded: Array<{ senderId: string; mcpKeyId: string }> = []) {
  const settings = new Map<string, string>()
  const bindCodes: any[] = []
  const bindings: any[] = seeded.map((row) => ({
    id: `b-${row.senderId}`,
    channelId: "shared",
    senderId: row.senderId,
    mcpKeyId: row.mcpKeyId,
    createdAt: "2026-12-01T00:00:00.000Z",
  }))
  const keys: FakeKey[] = [
    { id: "k-push", name: "推送密钥", keyValue: PUSH_KEY, keyHash: null, tier: "push", enabled: true },
    { id: "k-full", name: "全部密钥", keyValue: FULL_KEY, keyHash: null, tier: "full", enabled: true },
  ]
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
          return keys.find((k) => k.id === v || k.keyValue === v || k.keyHash === v)
        },
        findMany: async () => keys,
      },
      channelKeyBindings: {
        findFirst: async ({ where }: any) => {
          const [, sid] = collectParams(where)
          return bindings.find((b) => b.senderId === sid)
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
              const i = bindings.findIndex((b) => b.senderId === v.senderId)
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
    update: () => ({
      set: (v: any) => ({
        where: (where: any) => {
          const [codeHash, expiresAt] = collectParams(where)
          const matched = bindCodes.filter(
            (c) => c.codeHash === codeHash && !c.usedAt && c.expiresAt > expiresAt,
          )
          const run = async () => {
            for (const row of matched) Object.assign(row, v)
            return matched.map((row) => ({ ...row }))
          }
          return {
            returning: async () => run(),
            then: (resolve: any, reject: any) =>
              run().then((rows) => resolve(rows.length > 0 ? rows : undefined), reject),
          }
        },
      }),
    }),
    all: async (query: any) => {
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
        const params = collectParams(where)
        if (table === appSettings) settings.delete(params[0])
        else if (table === channelKeyBindings) {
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
  return { db: db as unknown as PushDb, settings, bindings }
}

type IdentityKey = "owner" | "full" | "push" | "unbound"

interface Identity {
  key: IdentityKey
  label: string
  senderId: string
  seed: Array<{ senderId: string; mcpKeyId: string }>
}

const IDENTITIES: Identity[] = [
  { key: "owner", label: "绑定接收人", senderId: OWNER_ID, seed: [] },
  { key: "full", label: "密钥绑定（全部档）", senderId: FULL_SENDER, seed: [{ senderId: FULL_SENDER, mcpKeyId: "k-full" }] },
  { key: "push", label: "密钥绑定（推送档）", senderId: PUSH_SENDER, seed: [{ senderId: PUSH_SENDER, mcpKeyId: "k-push" }] },
  { key: "unbound", label: "未绑定", senderId: STRANGER, seed: [] },
]

const PUSH_DENIED_COMMANDS = ["状态", "监控", "追踪", "最近", "静默", "恢复"]

const FORM_CASES: Array<{ name: string; forms: string[] }> = [
  { name: "help", forms: ["帮助", "/help", "/help@onpush_bot", "帮助一下", "？"] },
  { name: "status", forms: ["状态", "/status", "/status@onpush_bot", "状态怎么样"] },
  { name: "monitor", forms: ["监控", "/monitors", "/monitor", "监控列表"] },
  { name: "track", forms: ["追踪", "/following", "/track", "追踪列表"] },
  { name: "confirm", forms: ["最近", "/recent", "/ack", "确认告警"] },
  { name: "test", forms: ["测试", "/test", "测试推送", "测试推送一下"] },
  {
    name: "mute",
    forms: ["静默 30", "/mute 30", "/mute 2h", "/mute 30 此通道", "静默此通道十分钟"],
  },
  { name: "resume", forms: ["恢复", "/resume", "/resume 此通道", "解除静默"] },
]

interface ExecCase {
  command: string
  form: string
  text: string
  expect: string
  keyId?: string
  bindWord?: string
}

const EXEC_CASES: ExecCase[] = [
  { command: "help", form: "中文", text: "帮助", expect: "OnPush 指令" },
  { command: "help", form: "英文斜杠", text: "/help", expect: "OnPush 指令" },
  { command: "status", form: "中文", text: "状态", expect: "监控 0 正常" },
  { command: "status", form: "英文斜杠", text: "/status", expect: "监控 0 正常" },
  { command: "monitor", form: "中文", text: "监控", expect: "暂无启用的监控" },
  { command: "monitor", form: "英文斜杠", text: "/monitors", expect: "暂无启用的监控" },
  { command: "track", form: "中文", text: "追踪", expect: "暂无追踪关注" },
  { command: "track", form: "英文斜杠", text: "/following", expect: "暂无追踪关注" },
  { command: "confirm", form: "中文", text: "最近", expect: "暂无告警记录" },
  { command: "confirm", form: "英文斜杠", text: "/recent", expect: "暂无告警记录" },
  { command: "test", form: "中文", text: "测试", expect: "测试推送" },
  { command: "test", form: "英文斜杠", text: "/test", expect: "测试推送" },
  { command: "mute", form: "带参", text: "/mute 30", expect: "已全局静默 30 分钟" },
  { command: "mute", form: "带参本通道", text: "/mute 30 此通道", expect: "已静默本通道 30 分钟" },
  { command: "mute", form: "缺参", text: "/mute", expect: "请带上时长" },
  { command: "mute", form: "中文缺参", text: "静默", expect: "请带上时长" },
  { command: "resume", form: "中文", text: "恢复", expect: "已解除静默" },
  { command: "resume", form: "英文斜杠", text: "/resume", expect: "已解除静默" },
  { command: "bind", form: "缺参", text: "/bind", expect: "已开始绑定" },
  { command: "bind", form: "中文缺参", text: "绑定", expect: "已开始绑定" },
  { command: "bind", form: "带参", text: "", keyId: "k-full", bindWord: "/bind", expect: "绑定成功" },
  { command: "bind", form: "中文带参", text: "", keyId: "k-push", bindWord: "绑定", expect: "绑定成功" },
]

const PUSH_ALLOWED = new Set(["help", "test", "bind"])

describe("指令矩阵：形式 × 身份", () => {
  it("每个指令的中文、英文斜杠、带 @机器人名 写法都解析成同一指令", () => {
    for (const entry of FORM_CASES) {
      for (const form of entry.forms) {
        expect(`${form} => ${parseCommand(form)?.name}`).toBe(`${form} => ${entry.name}`)
      }
    }
  })

  it("绑定指令的中文、英文斜杠、带参、缺参写法都识别", () => {
    const starts = ["/bind", "绑定", "/bind@onpush_bot", "bind", "绑定一下"]
    for (const form of starts) {
      expect(`${form} => ${JSON.stringify(parseBindRequest(form))}`).toBe(
        `${form} => ${JSON.stringify({ kind: "start" })}`,
      )
    }
    const keys = [`/bind ${FULL_KEY}`, `绑定 ${FULL_KEY}`, `/bind@onpush_bot ${FULL_KEY}`]
    for (const form of keys) {
      expect(parseBindRequest(form)).toEqual({ kind: "key", key: FULL_KEY })
    }
    expect(parseBindRequest("状态")).toBeNull()
  })

  it("无法识别的自然语言仍然不是指令", () => {
    for (const text of ["今天天气不错", "随便聊聊", "帮我订个闹钟"]) {
      expect(parseCommand(text)).toBeNull()
      expect(parseBindRequest(text)).toBeNull()
    }
  })

  for (const identity of IDENTITIES) {
    it(`${identity.label}：全部指令 × 全部形式都有确定回复`, async () => {
      for (const [index, entry] of EXEC_CASES.entries()) {
        const { db } = makeDb(identity.seed)
        const nowMs = Date.UTC(2026, 11, 13, 10, index * 2)
        const text = entry.keyId
          ? `${entry.bindWord} ${(await createBindCode(db, entry.keyId, nowMs)).rawCode}`
          : entry.text
        const replies: string[] = []
        const outcome = await processInboundText({
          db,
          env: {} as CloudflareEnv,
          channel: { id: `ch-${identity.key}-${index}`, name: "渠道", type: "telegram" },
          userId: "u1",
          senderId: identity.senderId,
          senderChatId: identity.senderId,
          boundRecipientId: OWNER_CHAT,
          languageCode: "zh-CN",
          text,
          reply: async (text: string) => void replies.push(text),
          now: new Date(nowMs),
        })
        const label = `${identity.label} / ${text}`

        if (identity.key === "unbound") {
          if (entry.command === "bind") {
            expect(`${label} handled=${outcome.handled}`).toBe(`${label} handled=true`)
            expect(replies[0]).toContain(entry.expect)
          } else {
            expect(`${label} ${JSON.stringify(outcome)}`).toBe(
              `${label} ${JSON.stringify({ handled: false, reason: "not_bound" })}`,
            )
            expect(`${label} replies=${replies.length}`).toBe(`${label} replies=0`)
          }
          continue
        }

        expect(`${label} handled=${outcome.handled}`).toBe(`${label} handled=true`)
        if (identity.key === "push" && !PUSH_ALLOWED.has(entry.command)) {
          expect(replies[0]).toContain("无权限执行")
          continue
        }
        expect(`${label} reply=${replies[0] ?? ""}`).toContain(entry.expect)
      }
    })
  }

  it("推送档密钥执行全部档指令回权限提示，不回未识别", async () => {
    for (const [index, word] of PUSH_DENIED_COMMANDS.entries()) {
      const { db } = makeDb([{ senderId: PUSH_SENDER, mcpKeyId: "k-push" }])
      const replies: string[] = []
      await processInboundText({
        db,
        channel: { id: `ch-denied-${index}`, name: "渠道", type: "telegram" },
        userId: "u1",
        senderId: PUSH_SENDER,
        senderChatId: PUSH_SENDER,
        boundRecipientId: OWNER_CHAT,
        text: word,
        reply: async (text: string) => void replies.push(text),
        now: new Date(Date.UTC(2026, 11, 13, 12, index * 2)),
      })
      expect(replies[0]).toContain("无权限执行")
      expect(replies[0]).not.toContain("没有识别到指令")
    }
  })

  it("绑定接收人发 /bind 带绑定码实测能绑定成功", async () => {
    const { db, bindings } = makeDb()
    const nowMs = Date.parse("2026-12-13T13:00:00.000Z")
    const { rawCode } = await createBindCode(db, "k-full", nowMs)
    const replies: string[] = []
    const outcome = await processInboundText({
      db,
      channel: { id: "ch-owner-bind", name: "渠道", type: "telegram" },
      userId: "u1",
      senderId: OWNER_ID,
      senderChatId: OWNER_ID,
      boundRecipientId: OWNER_CHAT,
      text: `/bind ${rawCode}`,
      reply: async (text: string) => void replies.push(text),
      now: new Date(nowMs),
    })
    expect(outcome.handled).toBe(true)
    expect(outcome.handled && outcome.access).toBe("full")
    expect(replies[0]).toContain("绑定成功")
    expect(bindings).toHaveLength(1)
    expect(bindings[0].mcpKeyId).toBe("k-full")
  })

  it("绑定接收人发 绑定 无密钥时引导补密钥，不回未识别", async () => {
    const { db } = makeDb()
    const replies: string[] = []
    await processInboundText({
      db,
      channel: { id: "ch-owner-guide", name: "渠道", type: "telegram" },
      userId: "u1",
      senderId: OWNER_ID,
      senderChatId: OWNER_ID,
      boundRecipientId: OWNER_CHAT,
      text: "绑定",
      reply: async (text: string) => void replies.push(text),
      now: new Date("2026-12-13T13:10:00.000Z"),
    })
    expect(replies[0]).toContain("已开始绑定")
    expect(replies[0]).not.toContain("没有识别到指令")
  })

  it("绑定接收人先 /bind 再发绑定码也能完成绑定", async () => {
    const { db, bindings } = makeDb()
    const now = new Date("2026-12-13T13:20:00.000Z")
    await processInboundText({
      db,
      channel: { id: "ch-owner-two-step", name: "渠道", type: "telegram" },
      userId: "u1",
      senderId: OWNER_ID,
      senderChatId: OWNER_ID,
      boundRecipientId: OWNER_CHAT,
      text: "/bind",
      reply: async () => {},
      now,
    })
    const { rawCode } = await createBindCode(db, "k-push", now.getTime())
    const replies: string[] = []
    await processInboundText({
      db,
      channel: { id: "ch-owner-two-step", name: "渠道", type: "telegram" },
      userId: "u1",
      senderId: OWNER_ID,
      senderChatId: OWNER_ID,
      boundRecipientId: OWNER_CHAT,
      text: rawCode,
      reply: async (text: string) => void replies.push(text),
      now: new Date(now.getTime() + 20_000),
    })
    expect(replies[0]).toContain("绑定成功")
    expect(bindings[0].mcpKeyId).toBe("k-push")
  })
})

describe("菜单语言按 Telegram language_code", () => {
  it("指令名一律英文斜杠，中文用户中文描述，其他语言英文", () => {
    const zh = telegramMenuFor("owner", "zh-Hans")
    expect(zh.map((entry) => entry.command)).toEqual(TELEGRAM_COMMAND_MENU.map((entry) => entry.command))
    expect(zh.every((entry) => /[一-龥]/.test(entry.description))).toBe(true)
    expect(zh.some((entry) => /[一-龥]/.test(entry.command))).toBe(false)
    for (const code of ["en", "en-US", "de", "ja", "", null, undefined]) {
      expect(telegramMenuFor("owner", code)).toEqual(TELEGRAM_COMMAND_MENU)
    }
    const zhUnbound = telegramMenuFor("unbound", "zh-CN")
    expect(zhUnbound.map((entry) => entry.command)).toEqual(["bind", "help"])
    expect(zhUnbound.every((entry) => /[一-龥]/.test(entry.description))).toBe(true)
    expect(UNBOUND_TELEGRAM_MENU.every((entry) => !/[一-龥]/.test(entry.description))).toBe(true)
    for (const entry of [...TELEGRAM_COMMAND_MENU, ...UNBOUND_TELEGRAM_MENU, ...zh, ...zhUnbound]) {
      expect(entry.description.length).toBeLessThanOrEqual(256)
      expect(entry.description.endsWith(".")).toBe(false)
      expect(entry.description.endsWith("。")).toBe(false)
      expect(entry.command).toMatch(/^[a-z][a-z0-9_]*$/)
    }
  })

  it("中文用户收到中文帮助，英文用户收到英文帮助，都不回未识别", async () => {
    for (const [code, expectText] of [
      ["zh-CN", helpText("zh")],
      ["en-US", helpText("en")],
    ] as const) {
      const replies: string[] = []
      const { db } = makeDb()
      await processInboundText({
        db,
        channel: { id: `ch-lang-${code}`, name: "渠道", type: "telegram" },
        userId: "u1",
        senderId: OWNER_ID,
        senderChatId: OWNER_ID,
        boundRecipientId: OWNER_CHAT,
        languageCode: code,
        text: "帮助",
        reply: async (text: string) => void replies.push(text),
        now: new Date("2026-12-13T14:00:00.000Z"),
      })
      expect(replies[0]).toBe(expectText)
    }
  })
})

function stubFetch(calls: Array<{ url: string; body: any }>) {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input)
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 })
  }) as typeof fetch
  return () => {
    globalThis.fetch = original
  }
}

function telegramChannel() {
  return {
    id: "tg1",
    name: "TG 机器人",
    type: "telegram",
    status: "active",
    botToken: "123:abc",
    chatId: OWNER_CHAT,
    secret: "secret_value",
    userId: "u1",
  } as any
}

function updateOf(
  text: string,
  languageCode: string,
  chatId: string | number = OWNER_CHAT,
  fromId: string | number = OWNER_CHAT,
): TelegramUpdate {
  return {
    update_id: 1,
    message: {
      message_id: 1,
      text,
      chat: { id: chatId, type: "private" },
      from: { id: fromId, language_code: languageCode },
    },
  }
}

describe("Telegram 端到端：中文会话菜单与帮助", () => {
  it("中文用户收到的菜单描述是中文、指令名仍是英文", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const { db } = makeDb()
      const outcome = await handleTelegramUpdate(
        db,
        {} as CloudflareEnv,
        telegramChannel(),
        updateOf("帮助", "zh-CN"),
        new Date("2026-12-13T15:00:00.000Z"),
      )
      expect(outcome?.handled).toBe(true)
      expect(outcome?.handled && outcome.reply).toBe(helpText("zh"))
      const menuCalls = calls.filter((c) => c.url.endsWith("/setMyCommands"))
      expect(menuCalls).toHaveLength(1)
      expect(menuCalls[0].body.scope).toEqual({ type: "chat", chat_id: OWNER_CHAT })
      expect(menuCalls[0].body.commands).toEqual(telegramMenuFor("owner", "zh-CN"))
    } finally {
      restore()
    }
  })

  it("同一会话语言不变不重注册菜单，语言变化才重注册", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const { db } = makeDb()
      const channel = telegramChannel()
      const now = new Date("2026-12-13T15:10:00.000Z")
      await handleTelegramUpdate(db, {} as CloudflareEnv, channel, updateOf("帮助", "zh-CN"), now)
      await handleTelegramUpdate(db, {} as CloudflareEnv, channel, updateOf("帮助", "zh-CN"), now)
      expect(calls.filter((c) => c.url.endsWith("/setMyCommands"))).toHaveLength(1)
      await handleTelegramUpdate(db, {} as CloudflareEnv, channel, updateOf("帮助", "en-US"), now)
      const menuCalls = calls.filter((c) => c.url.endsWith("/setMyCommands"))
      expect(menuCalls).toHaveLength(2)
      expect(menuCalls[1].body.commands).toEqual(TELEGRAM_COMMAND_MENU)
    } finally {
      restore()
    }
  })

  it("绑定接收人在 Telegram 里 /bind 带绑定码也识别成绑定", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const { db, bindings } = makeDb()
      const nowMs = Date.parse("2026-12-13T15:20:00.000Z")
      const { rawCode } = await createBindCode(db, "k-full", nowMs)
      const outcome = await handleTelegramUpdate(
        db,
        {} as CloudflareEnv,
        telegramChannel(),
        updateOf(`/bind ${rawCode}`, "zh-CN"),
        new Date(nowMs),
      )
      expect(outcome?.handled && outcome.command).toBe("bind")
      expect(outcome?.handled && outcome.access).toBe("full")
      expect(bindings[0].mcpKeyId).toBe("k-full")
      const sent = calls.filter((c) => c.url.includes("/sendMessage"))
      expect(sent[0].body.text).toContain("绑定成功")
    } finally {
      restore()
    }
  })

  it("未绑定的陌生会话仍然静默，不发消息也不回未识别", async () => {
    const calls: Array<{ url: string; body: any }> = []
    const restore = stubFetch(calls)
    try {
      const { db } = makeDb()
      const outcome = await handleTelegramUpdate(
        db,
        {} as CloudflareEnv,
        telegramChannel(),
        updateOf("状态", "zh-CN", 888, 888),
        new Date("2026-12-13T15:30:00.000Z"),
      )
      expect(outcome).toEqual({ handled: false, reason: "not_bound" })
      expect(calls.filter((c) => c.url.includes("/sendMessage"))).toHaveLength(0)
    } finally {
      restore()
    }
  })
})
