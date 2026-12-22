import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  cleanupExpiredPushHistory,
  extractPushContent,
  getRetentionDays,
  listPushHistory,
  recordPushHistory,
  retentionCutoff,
  setRetentionDays,
  SUMMARY_LENGTH,
  DEFAULT_RETENTION_DAYS,
  maskLegacyMcpKey,
  mcpOwnerFallback,
  normalizeOwnerName,
  ownerLabel,
  resolveMcpKeyOwner,
  sourceOwnerText,
} from "@/lib/push-history"
import { sendToChannels, sendToEndpoint } from "@/lib/push"
import { buildMcpContext } from "@/lib/mcp/context"

function insertStub(capture: { values?: any }, fail = false) {
  return {
    insert: () => ({
      values: async (v: any) => {
        if (fail) throw new Error("db down")
        capture.values = v
      },
    }),
    delete: () => ({
      where: async () => ({ meta: { changes: 3 } }),
    }),
    query: {
      appSettings: { findFirst: async () => null },
    },
  } as any
}

describe("extractPushContent", () => {
  it("有标题时取标题，正文截断到前 100 字", () => {
    const longBody = "字".repeat(300)
    const { title, summary } = extractPushContent({ title: "完整标题", text: longBody })
    expect(title).toBe("完整标题")
    expect(summary).toHaveLength(SUMMARY_LENGTH)
    expect(summary).toBe("字".repeat(100))
  })

  it("有标题时摘要保留完整正文，不与标题重复判断", () => {
    expect(extractPushContent({ title: "推送标题", text: "首行\n次行" })).toEqual({
      title: "推送标题",
      summary: "首行 次行",
    })
    expect(extractPushContent({ title: "新短信", text: "验证码 1234" })).toEqual({
      title: "新短信",
      summary: "验证码 1234",
    })
  })

  it("只有标题没有正文时摘要为空串", () => {
    expect(extractPushContent({ title: "仅标题" })).toEqual({ title: "仅标题", summary: "" })
  })

  it("无标题时取正文首行，摘要接首行之后的内容", () => {
    const { title, summary } = extractPushContent({
      body: "  第一段\n\n  第二段  ",
    })
    expect(title).toBe("第一段")
    expect(summary).toBe("第二段")
  })

  it("无标题且正文只有一行时摘要退回整行", () => {
    expect(extractPushContent({ content: "内容体" })).toEqual({ title: "内容体", summary: "内容体" })
  })

  it("无标题时首行超过 100 字按 100 字截断", () => {
    const { title } = extractPushContent({ text: "行首".concat("字".repeat(300)) })
    expect(title).toHaveLength(SUMMARY_LENGTH)
    expect(title).toBe("行首".concat("字".repeat(98)))
  })

  it("CloudMail 渲染形态：msg_type/content 嵌套对象取 content.text 首行", () => {
    const message = {
      msg_type: "text",
      content: {
        text: "【新邮件】季度对账单\n发件：财务 <bill@example.com>\n收件：you@example.com",
      },
    }
    expect(extractPushContent(message)).toEqual({
      title: "【新邮件】季度对账单",
      summary: "发件：财务 <bill@example.com> 收件：you@example.com",
    })
  })

  it("markdown 形态：markdown 里第一段文本作标题", () => {
    const message = {
      msgtype: "markdown",
      markdown: { title: "构建完成", text: "**耗时** 3 分钟" },
    }
    expect(extractPushContent(message)).toEqual({ title: "构建完成", summary: "**耗时** 3 分钟" })
  })

  it("真空时标题为 null、摘要为空串", () => {
    expect(extractPushContent({})).toEqual({ title: null, summary: "" })
    expect(extractPushContent({ msg_type: "text" })).toEqual({ title: null, summary: "" })
    expect(extractPushContent({ msg_type: "text", content: {} })).toEqual({ title: null, summary: "" })
    expect(extractPushContent({ title: "   ", text: "\n \n" })).toEqual({ title: null, summary: "" })
  })
})

describe("recordPushHistory", () => {
  const details = [
    { channelId: "c1", channelName: "echo", ok: true, message: "推送成功" },
    { channelId: "c2", channelName: "bad", ok: false, message: "连接失败" },
  ]

  it("写入来源、摘要与逐通道结果，含 IP/UA", async () => {
    const capture: { values?: any } = {}
    await recordPushHistory(insertStub(capture), {
      source: { type: "endpoint", label: "告警接口", userId: "u1", ip: "1.2.3.4", userAgent: "curl/8" },
      messageObj: { title: "标题", text: "正文".repeat(80) },
      details,
      ok: false,
    })
    expect(capture.values.userId).toBe("u1")
    expect(capture.values.sourceType).toBe("endpoint")
    expect(capture.values.sourceLabel).toBe("告警接口")
    expect(capture.values.title).toBe("标题")
    expect(capture.values.summary).toHaveLength(SUMMARY_LENGTH)
    expect(capture.values.ok).toBe(false)
    expect(JSON.parse(capture.values.channels)).toEqual(details)
    expect(capture.values.ip).toBe("1.2.3.4")
    expect(capture.values.userAgent).toBe("curl/8")
  })

  it("写库失败不抛出，无 userId 不写入", async () => {
    const capture: { values?: any } = {}
    await expect(
      recordPushHistory(insertStub(capture, true), {
        source: { type: "mcp", userId: "u1" },
        messageObj: { title: "t", text: "b" },
        details,
        ok: true,
      }),
    ).resolves.toBeUndefined()
    await recordPushHistory(insertStub(capture), {
      source: { type: "mcp" },
      messageObj: {},
      details,
      ok: true,
    })
    expect(capture.values).toBeUndefined()
  })
})

describe("sendToEndpoint 记录历史标题", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok", { status: 200 })))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function endpointDb(capture: { values?: any }) {
    const channel = {
      id: "c-echo",
      name: "echo",
      type: "webhook",
      webhook: "http://127.0.0.1:1/echo",
      config: null,
      status: "active",
      userId: "u1",
    }
    return {
      ...insertStub(capture),
      query: {
        endpointChannels: {
          findMany: async () => [{ endpointId: "e1", channelId: "c-echo", channel }],
        },
        channels: { findFirst: async () => null },
        appSettings: { findFirst: async () => null },
      },
    } as any
  }

  it("CloudMail 形态：msg_type/content 渲染消息取 content 首行为标题", async () => {
    const capture: { values?: any } = {}
    const endpoint = {
      id: "e1",
      name: "CloudMail 通知",
      status: "active",
      userId: "u1",
      channelId: "c-echo",
      rule: JSON.stringify({
        msg_type: "text",
        content: { text: "【新邮件】${body.subject}\n发件：${body.sendName} <${body.sendEmail}>" },
      }),
    }
    await sendToEndpoint(
      endpointDb(capture),
      endpoint as any,
      {
        subject: "月度账单",
        sendName: "财务",
        sendEmail: "bill@example.com",
        text: "本月账单见附件",
      },
      null,
      { type: "endpoint" },
    )
    expect(capture.values.title).toBe("【新邮件】月度账单")
    expect(capture.values.summary).toBe("发件：财务 <bill@example.com>")
  })

  it("CloudMail 简版形态：text/msgtype 渲染消息取 text 首行", async () => {
    const capture: { values?: any } = {}
    const endpoint = {
      id: "e3",
      name: "CloudMail 通知",
      status: "active",
      userId: "u1",
      channelId: "c-echo",
      rule: JSON.stringify({ text: "${body.subject}\n${body.text}", msgtype: "text" }),
    }
    await sendToEndpoint(
      endpointDb(capture),
      endpoint as any,
      { subject: "月度账单", text: "本月账单见附件" },
      null,
      { type: "endpoint" },
    )
    expect(capture.values.title).toBe("月度账单")
    expect(capture.values.summary).toBe("本月账单见附件")
  })

  it("追踪形态：title/text 渲染消息标题原样保留", async () => {
    const capture: { values?: any } = {}
    const endpoint = {
      id: "e2",
      name: "SMSinBox",
      status: "active",
      userId: "u1",
      channelId: "c-echo",
      rule: JSON.stringify({ title: "${body.title}", text: "${body.text}" }),
    }
    await sendToEndpoint(
      endpointDb(capture),
      endpoint as any,
      {
        title: "新短信",
        text: "验证码 1234",
      },
      null,
      { type: "endpoint" },
    )
    expect(capture.values.title).toBe("新短信")
    expect(capture.values.summary).toBe("验证码 1234")
  })
})

describe("保留天数与清理", () => {
  it("无设置行时返回默认 30 天", async () => {
    expect(await getRetentionDays(insertStub({}))).toBe(DEFAULT_RETENTION_DAYS)
  })

  it("读取已保存的保留天数", async () => {
    const db = {
      query: {
        appSettings: { findFirst: async () => ({ key: "push_history_retention_days", value: "7" }) },
      },
    } as any
    expect(await getRetentionDays(db)).toBe(7)
  })

  it("cutoff 按天数回推", () => {
    const now = new Date("2026-12-11T12:00:00.000Z")
    expect(retentionCutoff(now, 30)).toBe("2026-11-11T12:00:00.000Z")
  })

  it("清理只删过期记录并返回删除数", async () => {
    const db = {
      ...insertStub({}),
      query: {
        appSettings: { findFirst: async () => ({ key: "push_history_retention_days", value: "1" }) },
      },
    } as any
    const changes = await cleanupExpiredPushHistory(db, new Date("2026-12-11T12:00:00.000Z"))
    expect(changes).toBe(3)
  })

  it("保存保留天数走 upsert", async () => {
    const capture: { values?: any; conflict?: any } = {}
    const db = {
      insert: () => ({
        values: (v: any) => {
          capture.values = v
          return {
            onConflictDoUpdate: (c: any) => {
              capture.conflict = c
              return Promise.resolve()
            },
          }
        },
      }),
    } as any
    await setRetentionDays(db, 15)
    expect(capture.values.value).toBe("15")
    expect(capture.conflict.set.value).toBe("15")
  })
})

describe("listPushHistory", () => {
  const rows = [
    {
      id: "h2", userId: "u1", sourceType: "mcp", sourceLabel: "key1（full）",
      title: "t2", summary: "s2", ok: true, channels: JSON.stringify([{ channelId: "c1", channelName: "echo", ok: true, message: "推送成功" }]),
      ip: null, userAgent: null, createdAt: "2026-12-11T10:00:00.000Z",
    },
    {
      id: "h1", userId: "u1", sourceType: "endpoint", sourceLabel: "接口A",
      title: "t1", summary: "s1", ok: false, channels: JSON.stringify([{ channelId: "c2", channelName: "bad", ok: false, message: "失败" }]),
      ip: "1.1.1.1", userAgent: "ua", createdAt: "2026-12-11T09:00:00.000Z",
    },
  ]

  function dbWith(rowsIn: any[]) {
    return {
      query: { pushHistory: { findMany: async () => rowsIn } },
    } as any
  }

  it("按来源类型与成败筛选", async () => {
    const bySource = await listPushHistory(dbWith(rows), "u1", { sourceType: "mcp" })
    expect(bySource.map((r) => r.id)).toEqual(["h2"])
    const byOk = await listPushHistory(dbWith(rows), "u1", { ok: false })
    expect(byOk.map((r) => r.id)).toEqual(["h1"])
  })

  it("按通道名筛选并限制条数", async () => {
    const byChannel = await listPushHistory(dbWith(rows), "u1", { channel: "echo" })
    expect(byChannel.map((r) => r.id)).toEqual(["h2"])
    const limited = await listPushHistory(dbWith(rows), "u1", { limit: 1 })
    expect(limited).toHaveLength(1)
  })
})

describe("MCP 密钥归属", () => {
  it("有备注名时归因为净化后的备注名", async () => {
    const capture: { values?: any } = {}
    await recordPushHistory(insertStub(capture), {
      source: { type: "mcp", label: "Grok Bot（push）", owner: "  Grok \n Bot  ", userId: "u1" },
      messageObj: { title: "t", text: "b" },
      details: [{ channelId: "c1", channelName: "echo", ok: true, message: "推送成功" }],
      ok: true,
    })
    expect(capture.values.sourceType).toBe("mcp")
    expect(capture.values.sourceOwner).toBe("Grok Bot")
    expect(capture.values.sourceLabel).toBe("Grok Bot（push）")
  })

  it("无归属时只写 null，旧来源标签不变", async () => {
    const capture: { values?: any } = {}
    await recordPushHistory(insertStub(capture), {
      source: { type: "endpoint", label: "告警接口", owner: "   ", userId: "u1" },
      messageObj: { text: "正文" },
      details: [],
      ok: true,
    })
    expect(capture.values.sourceOwner).toBeNull()
    expect(capture.values.sourceLabel).toBe("告警接口")
  })

  it("超过 100 字的备注名截断", async () => {
    const capture: { values?: any } = {}
    await recordPushHistory(insertStub(capture), {
      source: { type: "mcp", owner: "键".repeat(150), userId: "u1" },
      messageObj: { text: "正文" },
      details: [],
      ok: true,
    })
    expect(capture.values.sourceOwner).toBe("键".repeat(100))
  })

  it("备注名为空时按密钥主体脱敏成可辨识标识", async () => {
    expect(normalizeOwnerName("")).toBe("")
    expect(mcpOwnerFallback("ck1234567890")).toBe("密钥 ck1234")
    expect(mcpOwnerFallback(null)).toBe("密钥")
    expect(maskLegacyMcpKey("opm_ABCDEFGH1234567890")).toBe("密钥 ABCD…7890")
    expect(maskLegacyMcpKey("opm_ABC")).toBe("密钥 ABC…ABC")
    expect(maskLegacyMcpKey(null)).toBeNull()
    const ownerDb = {
      query: { mcpKeys: { findFirst: async () => null } },
    } as any
    const owner = await resolveMcpKeyOwner(ownerDb, {
      id: "k1",
      name: "  ",
      keyValue: "opm_HUNTER2SECRETxyz9",
    })
    expect(owner).toBe("密钥 HUNT…xyz9")
    expect(owner.includes("HUNTER2SECRET9")).toBe(false)
  })

  it("无备注且读不到密钥原文时用密钥 id 前缀", async () => {
    const ownerDb = {
      query: { mcpKeys: { findFirst: async () => null } },
    } as any
    const owner = await resolveMcpKeyOwner(ownerDb, { id: "abcdef123456" })
    expect(owner).toBe("密钥 abcdef")
  })

  it("有备注名时优先备注名，不读密钥原文", async () => {
    let read = false
    const db = {
      query: {
        mcpKeys: {
          findFirst: async () => {
            read = true
            return null
          },
        },
      },
    } as any
    const owner = await resolveMcpKeyOwner(db, { id: "k1", name: "Grok Bot", keyValue: "opm_x" })
    expect(owner).toBe("Grok Bot")
    expect(read).toBe(false)
  })

  it("归属展示按来源拼前缀，无归属回空串", () => {
    expect(sourceOwnerText("mcp", "Grok Bot")).toBe("MCP · Grok Bot")
    expect(sourceOwnerText("mcp", null)).toBe("")
    expect(sourceOwnerText("mcp", "  ")).toBe("")
    expect(sourceOwnerText("endpoint", "告警接口")).toBe("告警接口")
    expect(ownerLabel({ keyName: "Grok Bot" })).toBe("Grok Bot")
    expect(ownerLabel({ keyName: "" })).toBe("密钥")
  })

  it("来源筛选仍按 MCP，带归属的记录不会被筛漏", async () => {
    const rows = [
      {
        id: "h3", userId: "u1", sourceType: "mcp", sourceLabel: "Grok Bot（push）", sourceOwner: "Grok Bot",
        title: "t3", summary: "s3", ok: true, channels: JSON.stringify([]),
        ip: null, userAgent: null, createdAt: "2026-12-22T11:00:00.000Z",
      },
      {
        id: "h4", userId: "u1", sourceType: "mcp", sourceLabel: "mcp（full）", sourceOwner: null,
        title: "t4", summary: "s4", ok: true, channels: JSON.stringify([]),
        ip: null, userAgent: null, createdAt: "2026-12-22T10:00:00.000Z",
      },
    ]
    const db = { query: { pushHistory: { findMany: async () => rows } } } as any
    const list = await listPushHistory(db, "u1", { sourceType: "mcp" })
    expect(list.map((r) => r.id)).toEqual(["h3", "h4"])
    expect(sourceOwnerText(list[0].sourceType, list[0].sourceOwner)).toBe("MCP · Grok Bot")
    expect(sourceOwnerText(list[1].sourceType, list[1].sourceOwner)).toBe("")
  })
})

describe("MCP send_push 记录归属", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok", { status: 200 })))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function mcpDb(capture: { values?: any }) {
    const channel = {
      id: "c-echo",
      name: "echo",
      type: "webhook",
      webhook: "http://127.0.0.1:1/echo",
      config: null,
      status: "active",
      userId: "u1",
    }
    return {
      ...insertStub(capture),
      query: {
        ...insertStub(capture).query,
        channels: { findMany: async () => [channel] },
        users: { findFirst: async () => ({ id: "u1" }) },
        appSettings: { findFirst: async () => ({ key: "owner_user_id", value: "u1" }) },
      },
    } as any
  }

  it("密钥备注名写进推送历史归属，来源仍为 MCP", async () => {
    const capture: { values?: any } = {}
    const db = mcpDb(capture)
    const ctx = await buildMcpContext(db, "push", { keyId: "k1", keyName: "Grok Bot", owner: "Grok Bot" })
    expect(ctx).not.toBeNull()
    const message = { text: "来自 MCP 的推送" }
    await sendToChannels(db, [{ id: "c-echo", name: "echo", type: "webhook", userId: "u1" }] as any, message, ctx!.source)
    expect(capture.values.sourceType).toBe("mcp")
    expect(capture.values.sourceOwner).toBe("Grok Bot")
    expect(capture.values.sourceLabel).toBe("Grok Bot（push）")
  })

  it("其他来源不带归属，保持原样", async () => {
    const capture: { values?: any } = {}
    const db = mcpDb(capture)
    await sendToChannels(
      db,
      [{ id: "c-echo", name: "echo", type: "webhook", userId: "u1" }] as any,
      { text: "定时推送" },
      { type: "schedule", label: "每天提醒", userId: "u1" },
    )
    expect(capture.values.sourceType).toBe("schedule")
    expect(capture.values.sourceOwner).toBeNull()
    expect(capture.values.sourceLabel).toBe("每天提醒")
  })
})
