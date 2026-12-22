import { describe, expect, it } from "vitest"
import {
  CHANNEL_MARKDOWN_SUPPORT,
  CHANNEL_TYPES,
  channelSupportsMarkdown,
  degradeMessageForChannel,
  sendChannelMessage,
  type ChannelType,
} from "@/lib/channels"

process.env.OUTBOUND_ALLOW_PRIVATE = "true"

const MARKDOWN_BODY = "## 服务告警\n\n**磁盘不足**，剩余 `5%`，[查看面板](https://example.com/panel)\n\n- 主机 api-1\n- 主机 api-2"
const STRIPPED_BODY = "服务告警\n\n磁盘不足，剩余 5%，查看面板 (https://example.com/panel)\n\n- 主机 api-1\n- 主机 api-2"

const SUPPORTED = [CHANNEL_TYPES.TELEGRAM, CHANNEL_TYPES.DISCORD, CHANNEL_TYPES.DINGTALK, CHANNEL_TYPES.WECOM]
const UNSUPPORTED = [
  CHANNEL_TYPES.BARK,
  CHANNEL_TYPES.WEIXIN,
  CHANNEL_TYPES.QQ,
  CHANNEL_TYPES.FEISHU,
  CHANNEL_TYPES.CMCC,
]

const channelTypes = Object.values(CHANNEL_TYPES) as ChannelType[]

const cmccMessage = () => ({
  msgtype: "text",
  title: "**服务**告警",
  text: MARKDOWN_BODY,
})

const telegramMessage = () => ({
  parse_mode: "MarkdownV2",
  chat_id: "-100123",
  text: MARKDOWN_BODY,
})

const webhookMessage = () => ({
  event: "monitor_down",
  title: "**服务**告警",
  content: MARKDOWN_BODY,
})

const barkMessage = () => ({
  title: "**服务**告警",
  body: MARKDOWN_BODY,
})

const feishuMessage = () => ({
  msg_type: "text",
  content: { text: MARKDOWN_BODY },
})

const weixinMessage = () => ({
  msgtype: "text",
  text: MARKDOWN_BODY,
})

const qqMessage = () => ({
  msgtype: "text",
  title: "**服务**告警",
  text: MARKDOWN_BODY,
})

describe("渠道 Markdown 能力标记", () => {
  it("每个渠道类型都有明确能力标记", () => {
    for (const type of channelTypes) {
      expect(typeof CHANNEL_MARKDOWN_SUPPORT[type], `缺少能力标记: ${type}`).toBe("boolean")
    }
  })

  it.each(SUPPORTED)("%s 归支持类", (type) => {
    expect(channelSupportsMarkdown(type)).toBe(true)
  })

  it.each(UNSUPPORTED)("%s 归不支持类", (type) => {
    expect(channelSupportsMarkdown(type)).toBe(false)
  })

  it("webhook 能力标记为 true 且原样透传", () => {
    expect(channelSupportsMarkdown(CHANNEL_TYPES.WEBHOOK)).toBe(true)
  })
})

describe("degradeMessageForChannel", () => {
  it("支持类渠道原样返回，不做任何改动", () => {
    const message = telegramMessage()
    expect(degradeMessageForChannel(CHANNEL_TYPES.TELEGRAM, message)).toBe(message)
    expect(degradeMessageForChannel(CHANNEL_TYPES.DINGTALK, message)).toBe(message)
    expect(degradeMessageForChannel(CHANNEL_TYPES.DISCORD, message)).toBe(message)
    expect(degradeMessageForChannel(CHANNEL_TYPES.WECOM, message)).toBe(message)
  })

  it("webhook 不动，正文保留 Markdown", () => {
    const message = webhookMessage()
    const out = degradeMessageForChannel(CHANNEL_TYPES.WEBHOOK, message) as any
    expect(out).toBe(message)
    expect(out.content).toBe(MARKDOWN_BODY)
    expect(out.title).toBe("**服务**告警")
  })

  it("cmcc 剥掉符号但保留标题成行、列表与链接文字", () => {
    const out = degradeMessageForChannel(CHANNEL_TYPES.CMCC, cmccMessage()) as any
    expect(out.text).toBe(STRIPPED_BODY)
    expect(out.title).toBe("服务告警")
    expect(out.msgtype).toBe("text")
    expect(out.text).not.toContain("**")
    expect(out.text).not.toContain("##")
    expect(out.text).not.toContain("](")
  })

  it("bark 只剥 body/title，保留自己的其他字段", () => {
    const out = degradeMessageForChannel(CHANNEL_TYPES.BARK, {
      ...barkMessage(),
      group: "**监控**",
      sound: "bell",
    }) as any
    expect(out.body).toBe(STRIPPED_BODY)
    expect(out.title).toBe("服务告警")
    expect(out.group).toBe("**监控**")
    expect(out.sound).toBe("bell")
  })

  it("feishu 剥 content.text 的符号并保留类型标记", () => {
    const out = degradeMessageForChannel(CHANNEL_TYPES.FEISHU, feishuMessage()) as any
    expect(out.content.text).toBe(STRIPPED_BODY)
    expect(out.msg_type).toBe("text")
  })

  it.each([
    ["weixin", weixinMessage],
    ["qq", qqMessage],
    ["cmcc", cmccMessage],
  ])("%s 的消息类型标记保持原值", (type, build) => {
    const out = degradeMessageForChannel(type as ChannelType, build()) as any
    expect(out.msgtype).toBe("text")
  })

  it("源消息不被修改", () => {
    const message = cmccMessage()
    degradeMessageForChannel(CHANNEL_TYPES.CMCC, message)
    expect(message.text).toBe(MARKDOWN_BODY)
    expect(message.title).toBe("**服务**告警")
  })
})

describe("扇出到多渠道各拿各的版本", () => {
  it("同一条 Markdown 消息扇出到 cmcc 与 telegram，两侧文本不同", async () => {
    const source = {
      parse_mode: "MarkdownV2",
      msgtype: "text",
      title: "**服务**告警",
      text: MARKDOWN_BODY,
    }

    const cmccOut = degradeMessageForChannel(CHANNEL_TYPES.CMCC, source) as any
    const telegramOut = degradeMessageForChannel(CHANNEL_TYPES.TELEGRAM, source) as any

    expect(telegramOut.text).toBe(MARKDOWN_BODY)
    expect(telegramOut.parse_mode).toBe("MarkdownV2")
    expect(cmccOut.text).toBe(STRIPPED_BODY)
    expect(cmccOut.text).not.toBe(telegramOut.text)
    expect(source.text).toBe(MARKDOWN_BODY)
  })
})

describe("sendChannelMessage 在发送层降级", () => {
  const capture = async (
    type: ChannelType,
    message: any,
    options: Record<string, any>,
  ): Promise<any> => {
    let seen: any
    const { getChannel } = await import("@/lib/channels")
    const channel = getChannel(type)
    const original = channel.sendMessage.bind(channel)
    ;(channel as any).sendMessage = async (msg: any) => {
      seen = msg
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    try {
      await sendChannelMessage(type, message, options)
    } finally {
      ;(channel as any).sendMessage = original
    }
    return seen
  }

  it("cmcc 发送前已剥标记，msgtype 保持 text", async () => {
    const seen = await capture(CHANNEL_TYPES.CMCC, cmccMessage(), { channelId: "ch-1" })
    expect(seen.text).toBe(STRIPPED_BODY)
    expect(seen.msgtype).toBe("text")
  })

  it("telegram 原样送出，MarkdownV2 与正文都不变", async () => {
    const seen = await capture(CHANNEL_TYPES.TELEGRAM, telegramMessage(), { botToken: "x" })
    expect(seen.text).toBe(MARKDOWN_BODY)
    expect(seen.parse_mode).toBe("MarkdownV2")
  })

  it("webhook 原样送出", async () => {
    const seen = await capture(CHANNEL_TYPES.WEBHOOK, webhookMessage(), { webhook: "https://example.com/hook" })
    expect(seen.content).toBe(MARKDOWN_BODY)
    expect(seen.title).toBe("**服务**告警")
  })
})
