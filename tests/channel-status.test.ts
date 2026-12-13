import { describe, expect, it } from "vitest"
import {
  BIDIRECTIONAL_CHANNEL_TYPES,
  buildChannelStatus,
  channelAuthorizedCount,
  isBidirectionalChannel,
  type ChannelStatusChip,
} from "@/lib/channel-status"
import { processInboundText } from "@/lib/commands/engine"
import {
  INBOUND_THROTTLE_MS,
  MAX_INBOUND_CHANNELS,
  getLastInboundMap,
  lastInboundAtOf,
  recordInbound,
} from "@/lib/commands/store"

const TIMEZONE = "Asia/Shanghai"
const NOW = new Date("2026-12-12T14:08:00.000Z")

function chipOf(chips: ChannelStatusChip[], key: ChannelStatusChip["key"]) {
  return chips.find((chip) => chip.key === key)
}

function labels(chips: ChannelStatusChip[]) {
  return chips.map((chip) => chip.label)
}

function settingsDbStub(rows: Record<string, string>) {
  const extractKey = (where: any): string => {
    const param = (where?.queryChunks ?? []).find((c: any) => c?.constructor?.name === "Param")
    return param?.value ?? ""
  }
  return {
    query: {
      appSettings: {
        findFirst: async ({ where }: any) => {
          const key = extractKey(where)
          return rows[key] !== undefined ? { key, value: rows[key] } : undefined
        },
      },
      channelKeyBindings: { findFirst: async () => undefined },
      mcpKeys: { findFirst: async () => undefined },
    },
    insert: () => ({
      values: (v: any) => ({
        onConflictDoUpdate: async ({ set }: any) => {
          rows[v.key] = set.value
        },
      }),
    }),
    delete: () => ({
      where: async (where: any) => {
        delete rows[extractKey(where)]
      },
    }),
  } as any
}

describe("渠道列表状态：双向通道适用项", () => {
  it("四个双向类型被识别，其余类型不给连接状态", () => {
    expect(BIDIRECTIONAL_CHANNEL_TYPES).toEqual(["telegram", "weixin", "qq", "cmcc"])
    expect(isBidirectionalChannel("telegram")).toBe(true)
    expect(isBidirectionalChannel("bark")).toBe(false)

    const status = buildChannelStatus({ type: "bark" }, { timezone: TIMEZONE, now: NOW })
    expect(status.bidirectional).toBe(false)
    expect(labels(status.chips)).toEqual([])
  })

  it("Telegram 已设置 webhook 即已连接，接收人与授权合并成一条", () => {
    const status = buildChannelStatus(
      { type: "telegram", botToken: "123:abc", secret: "S".repeat(32), chatId: "555" },
      { timezone: TIMEZONE, now: NOW, lastInboundAt: "2026-12-12T13:30:00.000Z" },
    )
    expect(status.bidirectional).toBe(true)
    expect(labels(status.chips)).toEqual(["已连接", "授权 1 人", "最近入站"])
    expect(chipOf(status.chips, "connection")?.tone).toBe("success")
    expect(chipOf(status.chips, "authorized")?.detail).toContain("555")
    expect(chipOf(status.chips, "inbound")?.detail).toBe("最近一条入站消息 12-12 21:30")
    expect(status.detail.split("\n")).toHaveLength(3)
  })

  it("Telegram 未写入 webhook 密钥时是待设置，不是已连接", () => {
    const status = buildChannelStatus(
      { type: "telegram", botToken: "123:abc", chatId: "555" },
      { timezone: TIMEZONE, now: NOW },
    )
    expect(chipOf(status.chips, "connection")).toMatchObject({ label: "待设置菜单", tone: "pending" })
    expect(chipOf(status.chips, "inbound")).toBeUndefined()
  })

  it("Telegram 缺 Bot Token 时未连接", () => {
    const status = buildChannelStatus({ type: "telegram", chatId: "555" }, { timezone: TIMEZONE, now: NOW })
    expect(chipOf(status.chips, "connection")).toMatchObject({ label: "未连接", tone: "idle" })
  })

  it("个人微信按扫码会话判断连接状态", () => {
    const waiting = buildChannelStatus(
      { type: "weixin", botToken: "bot", webhook: "https://ilink.example.com", chatId: "wxid_1" },
      { timezone: TIMEZONE, now: NOW },
    )
    expect(chipOf(waiting.chips, "connection")).toMatchObject({ label: "待会话", tone: "pending" })

    const ready = buildChannelStatus(
      {
        type: "weixin",
        botToken: "bot",
        webhook: "https://ilink.example.com",
        chatId: "wxid_1",
        config: JSON.stringify({ contextToken: "ctx", botId: "b1" }),
      },
      { timezone: TIMEZONE, now: NOW },
    )
    expect(chipOf(ready.chips, "connection")).toMatchObject({ label: "已连接", tone: "success" })
  })

  it("QQ 与 CMCC 按凭据判断是否配置完成", () => {
    const qqMissing = buildChannelStatus({ type: "qq", botToken: "app" }, { timezone: TIMEZONE, now: NOW })
    expect(chipOf(qqMissing.chips, "connection")).toMatchObject({ label: "未配置", tone: "idle" })

    const qqReady = buildChannelStatus(
      { type: "qq", botToken: "app", secret: "sec", chatId: "openid" },
      { timezone: TIMEZONE, now: NOW },
    )
    expect(labels(qqReady.chips)).toEqual(["已配置", "授权 1 人"])

    const cmccMissing = buildChannelStatus({ type: "cmcc", chatId: "openid" }, { timezone: TIMEZONE, now: NOW })
    expect(chipOf(cmccMissing.chips, "connection")).toMatchObject({ label: "未配置", tone: "idle" })

    const cmccReady = buildChannelStatus(
      { type: "cmcc", secret: "api_key", chatId: "openid" },
      { timezone: TIMEZONE, now: NOW },
    )
    expect(chipOf(cmccReady.chips, "connection")?.label).toBe("已配置")
  })

  it("没有接收人时不显示授权人数", () => {
    const status = buildChannelStatus({ type: "telegram", botToken: "t" }, { timezone: TIMEZONE, now: NOW })
    expect(chipOf(status.chips, "authorized")).toBeUndefined()
    expect(labels(status.chips)).toEqual(["待设置菜单"])
    expect(channelAuthorizedCount({ type: "telegram", chatId: " 555 " })).toBe(1)
    expect(channelAuthorizedCount({ type: "telegram", chatId: "  " })).toBe(0)
  })

  it("停用只在停用时出现，排在最前不被裁掉", () => {
    const status = buildChannelStatus(
      { type: "telegram", status: "inactive", botToken: "t", secret: "S".repeat(32), chatId: "1" },
      { timezone: TIMEZONE, now: NOW },
    )
    expect(labels(status.chips)).toEqual(["已停用", "已连接", "授权 1 人"])
    expect(chipOf(status.chips, "disabled")?.detail).toContain("不再推送")

    const active = buildChannelStatus(
      { type: "telegram", status: "active", botToken: "t", secret: "S".repeat(32), chatId: "1" },
      { timezone: TIMEZONE, now: NOW },
    )
    expect(chipOf(active.chips, "disabled")).toBeUndefined()
  })

  it("静默只看当前生效的指令静默与静默时段", () => {
    const noSilent = buildChannelStatus(
      { type: "telegram", botToken: "t", chatId: "1", silentEnabled: false },
      { timezone: TIMEZONE, now: NOW },
    )
    expect(chipOf(noSilent.chips, "silent")).toBeUndefined()

    const commandMuted = buildChannelStatus(
      { type: "telegram", botToken: "t", chatId: "1", commandMutedUntil: NOW.getTime() + 30 * 60_000 },
      { timezone: TIMEZONE, now: NOW },
    )
    expect(chipOf(commandMuted.chips, "silent")?.label).toBe("静默中")
    expect(chipOf(commandMuted.chips, "silent")?.detail).toContain("22:38")

    const windowActive = buildChannelStatus(
      {
        type: "bark",
        silentEnabled: true,
        silentStart: "22:00",
        silentEnd: "08:00",
        commandMutedUntil: NOW.getTime() - 60_000,
      },
      { timezone: TIMEZONE, now: NOW },
    )
    expect(chipOf(windowActive.chips, "silent")?.label).toBe("静默中")
    expect(chipOf(windowActive.chips, "silent")?.detail).toContain("08:00")
    expect(labels(windowActive.chips)).toEqual(["静默中"])
  })

  it("入站时间按设置时区显示，坏数据与无入站都不出标签", () => {
    const status = buildChannelStatus(
      { type: "cmcc", secret: "k", chatId: "1" },
      { timezone: TIMEZONE, now: NOW, lastInboundAt: "not-a-date" },
    )
    expect(chipOf(status.chips, "inbound")).toBeUndefined()

    const berlin = buildChannelStatus(
      { type: "cmcc", secret: "k", chatId: "1" },
      { timezone: "Europe/Berlin", now: NOW, lastInboundAt: "2026-12-12T23:05:00.000Z" },
    )
    expect(chipOf(berlin.chips, "inbound")?.label).toBe("最近入站")
    expect(chipOf(berlin.chips, "inbound")?.detail).toBe("最近一条入站消息 12-13 00:05")
  })

  it("不再出现正常、仅推送、无入站、已绑接收人这些旧标签", () => {
    const status = buildChannelStatus(
      { type: "bark", status: "active" },
      { timezone: TIMEZONE, now: NOW },
    )
    const all = labels(status.chips).join(" ")
    expect(all).not.toContain("正常")
    expect(all).not.toContain("仅推送")
    expect(all).not.toContain("无入站")
    expect(all).not.toContain("已绑接收人")
  })
})

describe("渠道最近入站记录", () => {
  it("第一次写入，节流期内不重复写，过期后更新", async () => {
    const rows: Record<string, string> = {}
    const db = settingsDbStub(rows)
    const first = new Date("2026-12-12T10:00:00.000Z")

    expect(await recordInbound(db, { channelId: "c1", senderId: "555", now: first })).toBe(true)
    const map = await getLastInboundMap(db)
    expect(lastInboundAtOf(map, "c1")).toBe(first.toISOString())
    expect(map.c1.from).toBe("555")

    expect(
      await recordInbound(db, {
        channelId: "c1",
        senderId: "555",
        now: new Date(first.getTime() + INBOUND_THROTTLE_MS - 1),
      }),
    ).toBe(false)
    expect(lastInboundAtOf(await getLastInboundMap(db), "c1")).toBe(first.toISOString())

    const later = new Date(first.getTime() + INBOUND_THROTTLE_MS + 1)
    expect(await recordInbound(db, { channelId: "c1", senderId: "777", now: later })).toBe(true)
    const updated = await getLastInboundMap(db)
    expect(lastInboundAtOf(updated, "c1")).toBe(later.toISOString())
    expect(updated.c1.from).toBe("777")
  })

  it("通道数量有上限，按时间保留最近的", async () => {
    const rows: Record<string, string> = {}
    const db = settingsDbStub(rows)
    const total = MAX_INBOUND_CHANNELS + 5
    for (let i = 0; i < total; i++) {
      await recordInbound(db, {
        channelId: `c${i}`,
        senderId: `s${i}`,
        now: new Date(Date.parse("2026-12-12T00:00:00.000Z") + i * 2 * INBOUND_THROTTLE_MS),
      })
    }
    const map = await getLastInboundMap(db)
    expect(Object.keys(map)).toHaveLength(MAX_INBOUND_CHANNELS)
    expect(map.c0).toBeUndefined()
    expect(map[`c${total - 1}`]).toBeDefined()
  })

  it("未绑定的发送方也记进最近入站，但指令不执行", async () => {
    const rows: Record<string, string> = {}
    const db = settingsDbStub(rows)
    const outcome = await processInboundText({
      db,
      channel: { id: "c1", name: "TG 机器人", type: "telegram" },
      userId: "u1",
      senderId: "stranger",
      boundRecipientId: "555",
      text: "帮助",
      reply: async () => {},
    })
    expect(outcome).toEqual({ handled: false, reason: "not_bound" })
    const map = await getLastInboundMap(db)
    expect(lastInboundAtOf(map, "c1")).not.toBeNull()
    expect(map.c1.from).toBe("stranger")
  })

  it("脏数据回落成空表", async () => {
    const rows: Record<string, string> = { command_last_inbound: "[1,2,3]" }
    expect(await getLastInboundMap(settingsDbStub(rows))).toEqual({})
    rows.command_last_inbound = "{oops"
    expect(await getLastInboundMap(settingsDbStub(rows))).toEqual({})
    expect(lastInboundAtOf({}, "c1")).toBeNull()
  })
})
