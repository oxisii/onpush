import { describe, expect, it } from "vitest"
import { handleTelegramUpdate, type TelegramUpdate } from "@/lib/telegram/inbound"
import { generateWebhookSecret } from "@/lib/telegram/webhook"
import { classifyCommandWithAi, type AiLike } from "@/lib/commands/ai"
import { processInboundText, type InboundRequest } from "@/lib/commands/engine"
import { parseCommand } from "@/lib/commands/parser"
import { matchChannelsByName } from "@/lib/commands/resolve"
import { isChannelMuted } from "@/lib/commands/store"
import { commandAllowedForTier } from "@/lib/commands/binding"
import { appSettings } from "@/lib/db/schema/push-history"
import { pushHistory } from "@/lib/db/schema/push-history"
import { channels as channelsTable } from "@/lib/db/schema/channels"
import { monitors as monitorsTable, heartbeats as heartbeatsTable } from "@/lib/db/schema/monitors"
import { followings as followingsTable, followingChannels as followingChannelsTable, followingItems as followingItemsTable } from "@/lib/db/schema/followings"
import { scheduledPushes as scheduledPushesTable } from "@/lib/db/schema/schedules"
import type { PushDb } from "@/lib/push"

const NOW = new Date("2026-12-13T18:08:00.000Z")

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
  if (Array.isArray(node.queryChunks)) {
    for (const chunk of node.queryChunks) collectParams(chunk, out)
  }
  return out
}

interface StubOptions {
  rows?: Record<string, string>
  channels?: any[]
  monitors?: any[]
  heartbeats?: any[]
  endpoints?: any[]
  followings?: any[]
  schedules?: any[]
  history?: any[]
  incidents?: any[]
  binding?: any
  key?: any
}

function makeDb(opts: StubOptions = {}) {
  const rows: Record<string, string> = { ...(opts.rows ?? {}) }
  const data: Record<string, any[]> = {
    channels: [...(opts.channels ?? [])],
    monitors: [...(opts.monitors ?? [])],
    heartbeats: [...(opts.heartbeats ?? [])],
    endpoints: [...(opts.endpoints ?? [])],
    followings: [...(opts.followings ?? [])],
    followingChannels: [],
    followingItems: [],
    scheduledPushes: [...(opts.schedules ?? [])],
    pushHistory: [...(opts.history ?? [])],
    incidents: [...(opts.incidents ?? [])],
  }
  const tableMap = new Map<any, string>([
    [channelsTable, "channels"],
    [monitorsTable, "monitors"],
    [heartbeatsTable, "heartbeats"],
    [followingsTable, "followings"],
    [followingChannelsTable, "followingChannels"],
    [followingItemsTable, "followingItems"],
    [scheduledPushesTable, "scheduledPushes"],
    [pushHistory, "pushHistory"],
  ])
  const findFirst = (arr: any[], where: any) => {
    const params = collectParams(where)
    return arr.find((row) => params.includes(row.id) || params.includes(row.key)) ?? arr[0]
  }
  return {
    rows,
    data,
    query: {
      appSettings: {
        findFirst: async ({ where }: any) => {
          const key = collectParams(where)[0]
          if (key === "owner_user_id" && rows[key] === undefined) return { key, value: "u1" }
          return rows[key] !== undefined ? { key, value: rows[key] } : undefined
        },
      },
      users: { findFirst: async () => ({ id: "u1" }) },
      channels: {
        findMany: async () => data.channels,
        findFirst: async ({ where }: any) => findFirst(data.channels, where),
      },
      monitors: { findMany: async () => data.monitors },
      heartbeats: { findMany: async () => data.heartbeats },
      endpoints: { findMany: async () => data.endpoints },
      followings: { findMany: async () => data.followings },
      scheduledPushes: { findMany: async () => data.scheduledPushes },
      pushHistory: { findMany: async () => data.pushHistory },
      incidents: { findMany: async () => data.incidents },
      channelKeyBindings: { findFirst: async () => opts.binding, findMany: async () => [] },
      mcpKeys: { findFirst: async () => opts.key, findMany: async () => [] },
    },
    all: async () => [{ d: 0 }],
    insert: (table: any) => ({
      values: (v: any) => {
        const doInsert = () => {
          if (table === appSettings) {
            rows[v.key] = v.value
            return
          }
          const name = tableMap.get(table)
          if (name) {
            if (Array.isArray(v)) data[name].push(...v)
            else data[name].push(v)
          }
        }
        return {
          onConflictDoNothing: async () => {
            doInsert()
            return []
          },
          onConflictDoUpdate: async ({ set }: any) => {
            doInsert()
            if (table === appSettings && set && "value" in set) rows[v.key] = set.value
          },
          returning: async () => [v],
          then: (resolve: any, reject: any) => {
            try {
              doInsert()
              resolve([])
            } catch (error) {
              reject(error)
            }
          },
        }
      },
    }),
    update: (table: any) => ({
      set: (u: any) => ({
        where: async (where: any) => {
          const params = collectParams(where)
          const name = tableMap.get(table)
          if (!name) return []
          const changed: any[] = []
          for (const row of data[name]) {
            if (params.includes(row.id)) {
              Object.assign(row, u)
              changed.push(row)
            }
          }
          return changed
        },
      }),
    }),
    delete: (table: any) => ({
      where: async (where: any) => {
        const params = collectParams(where)
        if (table === appSettings) {
          delete rows[String(params[0])]
          return []
        }
        const name = tableMap.get(table)
        if (!name) return []
        const removed: any[] = []
        for (let i = data[name].length - 1; i >= 0; i--) {
          if (params.includes(data[name][i].id)) removed.push(data[name].splice(i, 1)[0])
        }
        return removed
      },
    }),
  } as unknown as PushDb & { rows: Record<string, string>; data: Record<string, any[]> }
}

const wxChannel = {
  id: "ch-wx",
  name: "个人微信",
  type: "webhook",
  webhook: "https://wx.example.com/hook",
  status: "active",
  userId: "u1",
  config: null,
  subscribedEvents: null,
  silentEnabled: false,
  createdAt: NOW.toISOString(),
}
const cmccChannel = {
  id: "ch-cmcc",
  name: "CMCC7720",
  type: "webhook",
  webhook: "https://cmcc.example.com/hook",
  status: "active",
  userId: "u1",
  config: null,
  subscribedEvents: null,
  silentEnabled: false,
  createdAt: NOW.toISOString(),
}
const feishuChannel = {
  id: "ch-feishu",
  name: "飞书通知群",
  type: "webhook",
  webhook: "https://feishu.example.com/hook",
  status: "active",
  userId: "u1",
  config: null,
  subscribedEvents: null,
  silentEnabled: false,
  createdAt: NOW.toISOString(),
}
const tgChannel = {
  id: "ch-tg",
  name: "TG 模拟机器人",
  type: "telegram",
  botToken: "424242:sim-token",
  chatId: "880011",
  status: "active",
  userId: "u1",
  config: null,
  subscribedEvents: null,
  silentEnabled: false,
  createdAt: NOW.toISOString(),
}

function fetchStub() {
  const calls: Array<{ url: string; body: any }> = []
  const original = globalThis.fetch
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input)
    let body: any = null
    try {
      body = init?.body ? JSON.parse(String(init.body)) : null
    } catch {
      body = String(init?.body ?? "")
    }
    calls.push({ url, body })
    return new Response(JSON.stringify({ ok: true, result: { message_id: calls.length } }), { status: 200 })
  }) as typeof fetch
  return {
    calls,
    restore: () => {
      globalThis.fetch = original
    },
  }
}

function fakeModelAi(channelNames: string[]): AiLike {
  return {
    run: async (_model: string, input: any) => {
      const text: string = String(input.messages[1].content)
      const system: string = String(input.messages[0].content)
      const hit = channelNames.find((name) => text.includes(name))
      if (text.includes("测试")) {
        return { response: JSON.stringify({ command: "test", channel: hit ?? undefined, confidence: 0.95 }) }
      }
      if (/通知|发.*消息|开会/.test(text)) {
        const m = text.match(/[：:]\s*(.+)$/)
        return {
          response: JSON.stringify({
            command: "push",
            channel: hit ?? undefined,
            text: m ? m[1].trim() : "通知",
            confidence: 0.93,
          }),
        }
      }
      if (text.includes("删除监控")) {
        const m = text.match(/监控\s*([\s\S]+)/)
        return { response: JSON.stringify({ command: "monitor_delete", target: m?.[1]?.trim(), confidence: 0.95 }) }
      }
      if (text.includes("停用") && text.includes("渠道")) {
        return { response: JSON.stringify({ command: "channel_disable", channel: hit ?? undefined, confidence: 0.95 }) }
      }
      if (text.includes("盯一下") || text.includes("新建监控")) {
        const url = text.match(/https?:\/\/\S+/)?.[0] ?? ""
        return {
          response: JSON.stringify({
            command: "monitor_create",
            params: { name: "示例站", type: "http", url, intervalMinutes: 5 },
            confidence: 0.95,
          }),
        }
      }
      if (text.includes("心跳")) {
        return {
          response: JSON.stringify({
            command: "heartbeat_create",
            params: { name: "每日心跳", cron: "0 9 * * *" },
            confidence: 0.95,
          }),
        }
      }
      if (text.includes("静默") && hit) {
        return { response: JSON.stringify({ command: "mute", channel: hit, minutes: 30, confidence: 0.95 }) }
      }
      if (text.includes("追踪") && text.includes("github")) {
        return {
          response: JSON.stringify({
            command: "following_create",
            params: { type: "github", source: "owner/repo" },
            channel: hit ?? undefined,
            confidence: 0.95,
          }),
        }
      }
      if (text.includes("定时") || text.includes("明天")) {
        return {
          response: JSON.stringify({
            command: "schedule_create",
            target: hit ?? undefined,
            params: { fireAt: "2026-12-14 09:00", content: "该喝水了", title: "喝水提醒", repeat: "daily" },
            confidence: 0.95,
          }),
        }
      }
      if (text.includes("推送历史") || text.includes("历史")) {
        return { response: JSON.stringify({ command: "history", confidence: 0.9 }) }
      }
      if (text.includes("渠道列表") || text.includes("哪些渠道")) {
        return { response: JSON.stringify({ command: "channels", confidence: 0.9 }) }
      }
      if (text.includes("报告") || text.includes("摘要")) {
        return { response: JSON.stringify({ command: "report_settings", confidence: 0.9 }) }
      }
      void system
      return { response: JSON.stringify({ command: "help", confidence: 0.1 }) }
    },
  }
}

function makeReq(db: PushDb, text: string, ai?: AiLike, tier?: "push" | "full"): InboundRequest & { replies: string[] } {
  const replies: string[] = []
  const key = tier ? { id: `k-${tier}`, name: tier === "full" ? "全部密钥" : "推送密钥", tier, enabled: true } : undefined
  const binding = tier
    ? { id: "b1", channelId: "ch-tg", senderId: "880011", mcpKeyId: `k-${tier}` }
    : undefined
  void binding
  void key
  return {
    db,
    env: { AI: ai } as unknown as CloudflareEnv,
    channel: { id: "ch-tg", name: "TG 模拟机器人", type: "telegram" },
    userId: "u1",
    senderId: "880011",
    senderChatId: "880011",
    boundRecipientId: "880011",
    text,
    reply: async (t: string) => void replies.push(t),
    now: NOW,
    replies,
  } as InboundRequest & { replies: string[] }
}

function boundReq(db: PushDb, text: string, ai?: AiLike, tier: "push" | "full" = "full"): InboundRequest & { replies: string[] } {
  const replies: string[] = []
  const req = {
    db: makeDbWithBinding(db as any, tier),
    env: { AI: ai } as unknown as CloudflareEnv,
    channel: { id: "ch-tg", name: "TG 模拟机器人", type: "telegram" },
    userId: "u1",
    senderId: "880011",
    senderChatId: "880011",
    boundRecipientId: "999999",
    text,
    reply: async (t: string) => void replies.push(t),
    now: NOW,
    replies,
  }
  return req as InboundRequest & { replies: string[] }
}

function makeDbWithBinding(base: any, tier: "push" | "full") {
  base.query.channelKeyBindings.findFirst = async () => ({
    id: "b1",
    channelId: "ch-tg",
    senderId: "880011",
    mcpKeyId: `k-${tier}`,
  })
  base.query.mcpKeys.findFirst = async () => ({
    id: `k-${tier}`,
    name: tier === "full" ? "全部密钥" : "推送密钥",
    tier,
    enabled: true,
  })
  return base as PushDb
}

describe("自然语言指定渠道推送", () => {
  it("截图原句「给个人微信渠道发一条测试通知」经 AI 识别为 test 并发往个人微信渠道", async () => {
    const fetch = fetchStub()
    try {
      const db = makeDb({ channels: [wxChannel, tgChannel] })
      const req = makeReq(db, "给个人微信渠道发一条测试通知", fakeModelAi(["个人微信", "TG 模拟机器人"]))
      const outcome = await processInboundText(req)
      expect(outcome.handled).toBe(true)
      expect(outcome.handled && outcome.command).toBe("test(ai)")
      expect(req.replies[0]).toContain("测试推送已发往「个人微信」")
      const wxCall = fetch.calls.find((c) => c.url === wxChannel.webhook)
      expect(wxCall).toBeTruthy()
      expect(JSON.stringify(wxCall?.body ?? {})).toContain("channel_test")
      expect(fetch.calls.some((c) => c.url === cmccChannel.webhook)).toBe(false)
    } finally {
      fetch.restore()
    }
  })

  it("「发一条测试到 CMCC7720」识别并发往 CMCC 渠道", async () => {
    const fetch = fetchStub()
    try {
      const db = makeDb({ channels: [wxChannel, cmccChannel, tgChannel] })
      const req = makeReq(db, "发一条测试到 CMCC7720", fakeModelAi(["CMCC7720"]))
      const outcome = await processInboundText(req)
      expect(outcome.handled && outcome.command).toBe("test(ai)")
      expect(req.replies[0]).toContain("CMCC7720")
      expect(fetch.calls.some((c) => c.url === cmccChannel.webhook)).toBe(true)
      expect(fetch.calls.some((c) => c.url === wxChannel.webhook)).toBe(false)
    } finally {
      fetch.restore()
    }
  })

  it("「通知飞书渠道：开会了」识别为普通推送并带上正文", async () => {
    const fetch = fetchStub()
    try {
      const db = makeDb({ channels: [feishuChannel, tgChannel] })
      const req = makeReq(db, "通知飞书渠道：开会了", fakeModelAi(["飞书"]))
      const outcome = await processInboundText(req)
      expect(outcome.handled && outcome.command).toBe("push(ai)")
      expect(req.replies[0]).toContain("已推送到「飞书通知群」")
      expect(req.replies[0]).toContain("开会了")
      const call = fetch.calls.find((c) => c.url === feishuChannel.webhook)
      expect(JSON.stringify(call?.body ?? {})).toContain("开会了")
    } finally {
      fetch.restore()
    }
  })

  it("/test 可带渠道名参数，精确指令直接发往指定渠道", async () => {
    expect(parseCommand("/test 个人微信")).toEqual({ name: "test", channelName: "个人微信" })
    expect(parseCommand("/test CMCC7720")).toEqual({ name: "test", channelName: "cmcc7720" })
    expect(parseCommand("/test")).toEqual({ name: "test" })
    expect(parseCommand("测试推送")).toEqual({ name: "test" })
    const fetch = fetchStub()
    try {
      const db = makeDb({ rows: { ai_command_enabled: "0" }, channels: [wxChannel, tgChannel] })
      const req = makeReq(db, "/test 个人微信")
      const outcome = await processInboundText(req)
      expect(outcome.handled && outcome.command).toBe("test")
      expect(req.replies[0]).toContain("测试推送已发往「个人微信」")
      expect(fetch.calls.some((c) => c.url === wxChannel.webhook)).toBe(true)
    } finally {
      fetch.restore()
    }
  })
})

describe("渠道名称/类型模糊匹配与澄清", () => {
  it("按名称与类型别名模糊匹配", () => {
    const rows = [wxChannel, cmccChannel, feishuChannel, tgChannel] as any[]
    expect(matchChannelsByName("个人微信", rows).map((c) => c.id)).toEqual(["ch-wx"])
    expect(matchChannelsByName("微信", rows).map((c) => c.id)).toEqual(["ch-wx"])
    expect(matchChannelsByName("cmcc7720", rows).map((c) => c.id)).toEqual(["ch-cmcc"])
    expect(matchChannelsByName("飞书", rows).map((c) => c.id)).toEqual(["ch-feishu"])
    expect(matchChannelsByName("TG", rows).map((c) => c.id)).toEqual(["ch-tg"])
    expect(matchChannelsByName("不存在的渠道", rows)).toEqual([])
  })

  it("多命中回复澄清并列出候选，不发送", async () => {
    const fetch = fetchStub()
    try {
      const wx2 = { ...wxChannel, id: "ch-wx2", name: "微信小号", webhook: "https://wx2.example.com/hook" }
      const db = makeDb({ channels: [wxChannel, wx2, tgChannel] })
      const req = makeReq(db, "给微信渠道发一条测试通知", fakeModelAi(["微信"]))
      const outcome = await processInboundText(req)
      expect(outcome.handled).toBe(true)
      expect(req.replies[0]).toContain("匹配到多个渠道")
      expect(req.replies[0]).toContain("个人微信")
      expect(req.replies[0]).toContain("微信小号")
      expect(fetch.calls.some((c) => c.url.includes("example.com/hook"))).toBe(false)
    } finally {
      fetch.restore()
    }
  })

  it("无命中回复澄清并列出现有渠道，不发送", async () => {
    const fetch = fetchStub()
    try {
      const db = makeDb({ channels: [wxChannel, tgChannel] })
      const req = makeReq(db, "给不存在的渠道发一条测试通知", fakeModelAi(["不存在的渠道"]))
      await processInboundText(req)
      expect(req.replies[0]).toContain("没找到渠道")
      expect(req.replies[0]).toContain("个人微信")
      expect(fetch.calls.some((c) => c.url.includes("example.com/hook"))).toBe(false)
    } finally {
      fetch.restore()
    }
  })
})

describe("档位校验与破坏性确认", () => {
  it("推送档可推送与只读，管理类意图被系统硬拒绝", async () => {
    const fetch = fetchStub()
    try {
      const base = makeDb({ channels: [wxChannel, tgChannel], monitors: [{ id: "m1", name: "蓝点网", userId: "u1", status: "up" }] })
      const denied = boundReq(base, "删除监控 蓝点网", fakeModelAi(["蓝点网"]), "push")
      const deniedOutcome = await processInboundText(denied)
      expect(deniedOutcome.handled).toBe(true)
      expect(denied.replies[0]).toContain("无权限执行")
      expect(base.data.monitors.length).toBe(1)

      const allowed = boundReq(base, "给个人微信渠道发一条测试通知", fakeModelAi(["个人微信"]), "push")
      const allowedOutcome = await processInboundText(allowed)
      expect(allowedOutcome.handled && allowedOutcome.command).toBe("test(ai)")
      expect(allowed.replies[0]).toContain("测试推送已发往「个人微信」")
      expect(fetch.calls.some((c) => c.url === wxChannel.webhook)).toBe(true)

      expect(commandAllowedForTier("push", "push")).toBe(true)
      expect(commandAllowedForTier("monitor_delete", "push")).toBe(false)
      expect(commandAllowedForTier("monitor_delete", "full")).toBe(true)
      expect(commandAllowedForTier("history", "push")).toBe(true)
      expect(commandAllowedForTier("report_settings", "push")).toBe(true)
    } finally {
      fetch.restore()
    }
  })

  it("删除监控先回复确认，确认后才真正删除", async () => {
    const db = makeDb({ monitors: [{ id: "m1", name: "蓝点网", userId: "u1", status: "up" }] })
    const first = makeReq(db, "删除监控 蓝点网", fakeModelAi(["蓝点网"]))
    const firstOutcome = await processInboundText(first)
    expect(firstOutcome.handled && firstOutcome.command).toBe("monitor_delete")
    expect(first.replies[0]).toContain("确认删除监控")
    expect(first.replies[0]).toContain("蓝点网")
    expect(first.replies[0]).not.toMatch(/[。.]\s*$/)
    expect(db.data.monitors.length).toBe(1)

    const second = makeReq(db, "确认", fakeModelAi([]))
    const secondOutcome = await processInboundText(second)
    expect(secondOutcome.handled).toBe(true)
    expect(second.replies[0]).toContain("已删除监控「蓝点网」")
    expect(db.data.monitors.length).toBe(0)
  })

  it("停用渠道先确认，回复「取消」则不执行", async () => {
    const db = makeDb({ channels: [feishuChannel, tgChannel] })
    const first = makeReq(db, "把飞书渠道停用", fakeModelAi(["飞书"]))
    await processInboundText(first)
    expect(first.replies[0]).toContain("确认停用渠道")
    expect(db.data.channels.find((c) => c.id === "ch-feishu").status).toBe("active")

    const cancel = makeReq(db, "取消", fakeModelAi([]))
    await processInboundText(cancel)
    expect(cancel.replies[0]).toBe("已取消上一步操作")
    expect(db.data.channels.find((c) => c.id === "ch-feishu").status).toBe("active")

    const redo = makeReq(db, "把飞书渠道停用", fakeModelAi(["飞书"]))
    await processInboundText(redo)
    const confirm = makeReq(db, "确认", fakeModelAi([]))
    await processInboundText(confirm)
    expect(confirm.replies[0]).toContain("已停用渠道「飞书通知群」")
    expect(db.data.channels.find((c) => c.id === "ch-feishu").status).toBe("inactive")
  })
})

describe("管理类自然语言意图", () => {
  it("新建监控", async () => {
    const db = makeDb({})
    const req = makeReq(db, "帮我盯一下 https://example.com 每5分钟", fakeModelAi([]))
    const outcome = await processInboundText(req)
    expect(outcome.handled && outcome.command).toBe("monitor_create(ai)")
    expect(req.replies[0]).toContain("已新建监控「示例站」")
    expect(db.data.monitors.length).toBe(1)
    expect(db.data.monitors[0].type).toBe("http")
  })

  it("新建心跳", async () => {
    const db = makeDb({})
    const req = makeReq(db, "新建一个每天早上9点的心跳", fakeModelAi([]))
    const outcome = await processInboundText(req)
    expect(outcome.handled && outcome.command).toBe("heartbeat_create(ai)")
    expect(req.replies[0]).toContain("已新建心跳「每日心跳」")
    expect(db.data.heartbeats.length).toBe(1)
    expect(db.data.heartbeats[0].cron).toBe("0 9 * * *")
  })

  it("新建追踪并挂到指定渠道", async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response(
        `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Release notes from owner/repo</title>
<entry><id>tag:github.com,2008:Repository/1/v1.0.0</id><title>v1.0.0</title><link rel="alternate" href="https://github.com/owner/repo/releases/tag/v1.0.0"/></entry></feed>`,
        { status: 200 },
      )) as typeof fetch
    try {
      const db = makeDb({ channels: [wxChannel, tgChannel] })
      const req = makeReq(db, "帮我追踪 github 上的 owner/repo，推到个人微信", fakeModelAi(["个人微信"]))
      const outcome = await processInboundText(req)
      expect(outcome.handled && outcome.command).toBe("following_create(ai)")
      expect(req.replies[0]).toContain("已新建追踪")
    expect(db.data.followings.length).toBe(1)
    expect(db.data.followingChannels).toEqual([{ followingId: db.data.followings[0].id, channelId: "ch-wx" }])
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it("追踪来源拉不到时不创建并明示原因", async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => new Response("not found", { status: 404 })) as typeof fetch
    try {
      const db = makeDb({ channels: [wxChannel] })
      const req = makeReq(db, "帮我追踪 github 上的 owner/repo", fakeModelAi([]))
      const outcome = await processInboundText(req)
      expect(outcome.handled && outcome.command).toBe("following_create(ai)")
      expect(req.replies[0]).toContain("未创建")
      expect(db.data.followings.length).toBe(0)
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it("新建定时推送并可查询定时列表", async () => {
    const db = makeDb({ channels: [wxChannel, tgChannel], endpoints: [{ id: "ep1", name: "默认接口", userId: "u1", channelId: "ch-wx", status: "active" }] })
    const req = makeReq(db, "明天早上9点提醒我喝水", fakeModelAi(["个人微信"]))
    const outcome = await processInboundText(req)
    expect(outcome.handled && outcome.command).toBe("schedule_create(ai)")
    expect(db.data.scheduledPushes.length).toBe(1)
    expect(db.data.scheduledPushes[0].status).toBe("pending")
    expect(db.data.scheduledPushes[0].targetId).toBe("ep1")
  })

  it("静默指定渠道", async () => {
    const db = makeDb({ channels: [feishuChannel, tgChannel] })
    const req = makeReq(db, "把飞书渠道静默 30 分钟", fakeModelAi(["飞书"]))
    const outcome = await processInboundText(req)
    expect(outcome.handled && outcome.command).toBe("mute(ai)")
    expect(req.replies[0]).toContain("已静默渠道「飞书通知群」30 分钟")
    expect(await isChannelMuted(db, "ch-feishu", NOW.getTime())).toBe(true)
    expect(await isChannelMuted(db, "ch-tg", NOW.getTime())).toBe(false)
  })

  it("查询推送历史、渠道列表与摘要报告设置", async () => {
    const db = makeDb({
      channels: [wxChannel, tgChannel],
      history: [
        {
          id: "h1",
          userId: "u1",
          sourceType: "command",
          sourceLabel: "TG 模拟机器人 指令",
          title: "指令：测试",
          summary: "",
          ok: true,
          channels: JSON.stringify([{ channelId: "ch-wx", channelName: "个人微信", ok: true }]),
          createdAt: "2026-12-13T17:00:00.000Z",
        },
      ],
      rows: { daily_report_enabled: "true", daily_report_time: "09:00", daily_report_channels: JSON.stringify(["ch-wx"]) },
    })
    const history = makeReq(db, "查一下推送历史", fakeModelAi([]))
    await processInboundText(history)
    expect(history.replies[0]).toContain("最近推送记录")
    expect(history.replies[0]).toContain("指令：测试")

    const list = makeReq(db, "都有哪些渠道", fakeModelAi([]))
    await processInboundText(list)
    expect(list.replies[0]).toContain("个人微信")
    expect(list.replies[0]).toContain("TG 模拟机器人")

    const report = makeReq(db, "摘要报告怎么设置", fakeModelAi([]))
    await processInboundText(report)
    expect(report.replies[0]).toContain("系统日报：每天 09:00 发送")
    expect(report.replies[0]).toContain("个人微信")
  })

  it("AI 只输出意图与参数，提示词不含权限规则", async () => {
    const fetch = fetchStub()
    try {
    const db = makeDb({ channels: [wxChannel, tgChannel] })
    const prompts: string[] = []
    const ai: AiLike = {
      run: async (_model: string, input: any) => {
        prompts.push(String(input.messages[0].content))
        return { response: '{"command":"test","channel":"个人微信","confidence":0.95}' }
      },
    }
    const req = makeReq(db, "给个人微信渠道发一条测试通知", ai)
    await processInboundText(req)
    expect(prompts[0]).toContain("给个人微信渠道发一条测试通知")
    expect(prompts[0]).toContain("个人微信｜webhook")
    expect(prompts[0]).not.toContain("权限")
    expect(prompts[0]).not.toContain("档")
    expect(req.replies[0]).toContain("测试推送已发往「个人微信」")
    } finally {
      fetch.restore()
    }
  })
})

describe("本地模拟入站实测", () => {
  it("Telegram 入站截图原句可识别并发送到指定渠道", async () => {
    const fetch = fetchStub()
    try {
      const db = makeDb({ channels: [wxChannel, { ...tgChannel, secret: "s3cret" }] })
      const ai = fakeModelAi(["个人微信"])
      const update: TelegramUpdate = {
        update_id: 1,
        message: { message_id: 1, text: "给个人微信渠道发一条测试通知", chat: { id: 880011, type: "private" }, from: { id: 880011 } },
      }
      const channel = { ...tgChannel, secret: generateWebhookSecret() }
      const outcome = await handleTelegramUpdate(db, { AI: ai } as unknown as CloudflareEnv, channel as any, update, NOW)
      expect(outcome?.handled).toBe(true)
      expect(outcome?.handled && outcome.command).toBe("test(ai)")
      expect(fetch.calls.some((c) => c.url === wxChannel.webhook && JSON.stringify(c.body ?? {}).includes("channel_test"))).toBe(true)
      const replyCall = fetch.calls.find((c) => c.url.includes("/sendMessage"))
      expect(String(replyCall?.body?.text ?? "")).toContain("测试推送已发往「个人微信」")
    } finally {
      fetch.restore()
    }
  })

  it("classifyCommandWithAi 透传渠道参数", async () => {
    const ai: AiLike = {
      run: async () => ({ response: '{"command":"push","channel":"飞书","text":"开会了","confidence":0.9}' }),
    }
    const result = await classifyCommandWithAi(ai, "通知飞书渠道：开会了")
    expect(result.kind).toBe("command")
    if (result.kind === "command") {
      expect(result.command).toEqual({ name: "push", channelName: "飞书", text: "开会了" })
    }
  })
})
