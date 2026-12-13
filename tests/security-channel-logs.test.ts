import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PushDb } from "@/lib/push"

vi.mock("@/lib/outbound", () => ({
  outboundFetch: vi.fn(),
  validateOutboundUrl: vi.fn(),
  validateOutboundPlatformUrl: vi.fn(),
  OutboundError: class extends Error {},
}))

vi.mock("@/lib/channels", () => ({
  getChannel: vi.fn(() => ({ config: { templates: [] } })),
  sendChannelMessage: vi.fn(),
  CHANNEL_TYPES: { WEIXIN: "weixin", QQ: "qq", CMCC: "cmcc" },
}))

vi.mock("@/lib/push-history", () => ({
  recordPushHistory: vi.fn(),
}))

const { outboundFetch } = await import("@/lib/outbound") as any
const { sendChannelMessage } = await import("@/lib/channels") as any

const MARK = "机密MARK-正文"
const DINGTALK_TOKEN = "secret-access-token-value"

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
  outboundFetch.mockReset()
  outboundFetch.mockResolvedValue(new Response("{}", { status: 200 }))
})

afterEach(() => {
  vi.restoreAllMocks()
})

function loggedText(): string {
  return [
    ...(console.log as any).mock.calls,
    ...(console.error as any).mock.calls,
    ...(console.warn as any).mock.calls,
  ]
    .map((c: any) => JSON.stringify(c))
    .join("\n")
}

describe("R10 渠道日志不含通知内容与凭据", () => {
  it("钉钉不打印签名 URL 与消息正文", async () => {
    const { DingTalkChannel } = await import("@/lib/channels/dingtalk")
    outboundFetch.mockResolvedValue(
      new Response(JSON.stringify({ errcode: 0, errmsg: "ok" }), { status: 200 }),
    )
    const channel = new DingTalkChannel()
    await channel.sendMessage(
      { msgtype: "text", text: { content: MARK } } as any,
      {
        webhook: `https://oapi.dingtalk.com/robot/send?access_token=${DINGTALK_TOKEN}`,
        secret: "sec",
        channelId: "c1",
      } as any,
    )
    const text = loggedText()
    expect(text).not.toContain(MARK)
    expect(text).not.toContain(DINGTALK_TOKEN)
  })

  it("Bark 不打印消息正文", async () => {
    const { BarkChannel } = await import("@/lib/channels/bark")
    const channel = new BarkChannel()
    await channel.sendMessage({ body: MARK } as any, {
      webhook: "https://bark.example.com",
      channelId: "c1",
    } as any)
    expect(loggedText()).not.toContain(MARK)
  })

  it("Discord 不打印消息正文", async () => {
    const { DiscordChannel } = await import("@/lib/channels/discord")
    const channel = new DiscordChannel()
    await channel.sendMessage({ content: MARK } as any, {
      webhook: "https://discord.com/api/webhooks/x",
      channelId: "c1",
    } as any)
    expect(loggedText()).not.toContain(MARK)
  })

  it("飞书不打印消息正文", async () => {
    const { FeishuChannel } = await import("@/lib/channels/feishu")
    const channel = new FeishuChannel()
    await channel.sendMessage(
      { msg_type: "text", content: { text: MARK } } as any,
      { webhook: "https://open.feishu.cn/hook/x", channelId: "c1" } as any,
    )
    expect(loggedText()).not.toContain(MARK)
  })

  it("Telegram 不打印消息正文", async () => {
    const { TelegramChannel } = await import("@/lib/channels/telegram")
    const channel = new TelegramChannel()
    await channel.sendMessage(
      { text: MARK, parse_mode: "HTML" } as any,
      { botToken: "123:abc", chatId: "1", channelId: "c1" } as any,
    )
    expect(loggedText()).not.toContain(MARK)
  })

  it("企业微信机器人不打印消息正文", async () => {
    const { WecomChannel } = await import("@/lib/channels/wecom")
    const channel = new WecomChannel()
    await channel.sendMessage(
      { msgtype: "text", text: { content: MARK } } as any,
      { webhook: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=x", channelId: "c1" } as any,
    )
    expect(loggedText()).not.toContain(MARK)
  })

  it("企业微信应用不打印消息正文", async () => {
    const { WecomAppChannel } = await import("@/lib/channels/wecom-app")
    outboundFetch.mockImplementation(async () =>
      new Response(JSON.stringify({ access_token: "tok", errcode: 0 }), { status: 200 }),
    )
    const channel = new WecomAppChannel()
    await channel.sendMessage(
      { msgtype: "text", text: { content: MARK }, agentid: 1 } as any,
      { corpId: "corp", agentId: "1", secret: "s", channelId: "c1" } as any,
    )
    expect(loggedText()).not.toContain(MARK)
  })

  it("模板渲染不打印原模板与结果", async () => {
    const { safeInterpolate } = await import("@/lib/template")
    safeInterpolate(`{"text": "${MARK}"}`, { text: MARK })
    expect(loggedText()).not.toContain(MARK)
  })
})

function pushDb() {
  return {
    query: {
      appSettings: { findFirst: async () => undefined },
      channelHoldQueue: { findMany: async () => [] },
    },
    insert: () => ({
      values: () => ({
        onConflictDoNothing: async () => {},
      }),
    }),
  } as unknown as PushDb
}

function channelRow(type = "webhook") {
  return {
    id: "ch1",
    name: "通道",
    type,
    userId: "u1",
    status: "active",
    webhook: "https://example.com/hook",
    config: {},
    subscribedEvents: null,
    silentEnabled: false,
    silentStart: null,
    silentEnd: null,
    createdAt: "2026-12-01T00:00:00.000Z",
  } as any
}

describe("R10 公开入口回固定错误", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("端点来源失败时响应不透出上游错误文本", async () => {
    const { sendToChannels } = await import("@/lib/push")
    sendChannelMessage.mockImplementation(async () => {
      throw new Error(`upstream secret detail ${MARK}`)
    })
    const result = await sendToChannels(
      pushDb(),
      [channelRow()],
      { title: "t" },
      { type: "endpoint", userId: "u1", label: "ep" },
    )
    expect(result.ok).toBe(false)
    expect(result.message).not.toContain(MARK)
    expect(result.message).toBe("推送失败")
    for (const detail of result.details) {
      expect(detail.message).not.toContain(MARK)
    }
  })

  it("非公开来源仍保留截断的失败详情", async () => {
    const { sendToChannels } = await import("@/lib/push")
    sendChannelMessage.mockImplementation(async () => {
      throw new Error(`upstream secret detail ${MARK}`)
    })
    const result = await sendToChannels(pushDb(), [channelRow()], { title: "t" })
    expect(result.ok).toBe(false)
    expect(result.message).toContain("upstream secret detail")
  })
})
