import { BaseChannel } from "./base"
import { Channel as DBInferChannel } from "@/lib/db/schema/channels"
import { DingTalkChannel } from "./dingtalk"
import { WecomChannel } from "./wecom"
import { WecomAppChannel } from "./wecom-app"
import { TelegramChannel } from "./telegram"
import { FeishuChannel } from "./feishu"
import { DiscordChannel } from "./discord"
import { BarkChannel } from "./bark"
import { WebhookChannel } from "./webhook"
import { WeixinChannel } from "./weixin"
import { CmccChannel } from "./cmcc"
import { QqChannel } from "./qq"
import { appendCloudMailTemplates } from "./cloudmail-webhook"
import { stripMarkdown } from "@/lib/message-normalize"

// 渠道类型常量
export const CHANNEL_TYPES = {
  DINGTALK: "dingtalk",
  WECOM: "wecom",
  WECOM_APP: "wecom_app",
  TELEGRAM: "telegram",
  FEISHU: "feishu",
  DISCORD: "discord",
  BARK: "bark",
  WEBHOOK: "webhook",
  WEIXIN: "weixin",
  CMCC: "cmcc",
  QQ: "qq",
} as const

export type ChannelType = typeof CHANNEL_TYPES[keyof typeof CHANNEL_TYPES]

// 注册所有渠道
const channels: Record<ChannelType, BaseChannel> = {
  [CHANNEL_TYPES.DINGTALK]: new DingTalkChannel(),
  [CHANNEL_TYPES.WECOM]: new WecomChannel(),
  [CHANNEL_TYPES.WECOM_APP]: new WecomAppChannel(),
  [CHANNEL_TYPES.TELEGRAM]: new TelegramChannel(),
  [CHANNEL_TYPES.FEISHU]: new FeishuChannel(),
  [CHANNEL_TYPES.DISCORD]: new DiscordChannel(),
  [CHANNEL_TYPES.BARK]: new BarkChannel(),
  [CHANNEL_TYPES.WEBHOOK]: new WebhookChannel(),
  [CHANNEL_TYPES.WEIXIN]: new WeixinChannel(),
  [CHANNEL_TYPES.CMCC]: new CmccChannel(),
  [CHANNEL_TYPES.QQ]: new QqChannel(),
}

// 获取所有渠道标签
export const CHANNEL_LABELS: Record<ChannelType, string> = Object.entries(channels).reduce(
  (acc, [type, channel]) => ({
    ...acc,
    [type]: channel.getLabel(),
  }),
  {} as Record<ChannelType, string>
)

// 获取所有渠道模板
export const CHANNEL_TEMPLATES = Object.entries(channels).reduce(
  (acc, [type, channel]) => ({
    ...acc,
    [type]: appendCloudMailTemplates(type as ChannelType, channel.getTemplates()),
  }),
  {} as Record<ChannelType, any[]>
)

// 渠道 Markdown 能力：支持类原样发送，不支持类发送前剥掉 Markdown 标记
export const CHANNEL_MARKDOWN_SUPPORT: Record<ChannelType, boolean> = {
  [CHANNEL_TYPES.DINGTALK]: true,
  [CHANNEL_TYPES.WECOM]: true,
  [CHANNEL_TYPES.WECOM_APP]: true,
  [CHANNEL_TYPES.TELEGRAM]: true,
  [CHANNEL_TYPES.DISCORD]: true,
  [CHANNEL_TYPES.FEISHU]: false,
  [CHANNEL_TYPES.BARK]: false,
  [CHANNEL_TYPES.WEBHOOK]: true,
  [CHANNEL_TYPES.WEIXIN]: false,
  [CHANNEL_TYPES.CMCC]: false,
  [CHANNEL_TYPES.QQ]: false,
}

export function channelSupportsMarkdown(type: ChannelType): boolean {
  return CHANNEL_MARKDOWN_SUPPORT[type] === true
}

const MARKDOWN_TEXT_FIELDS = ["text", "content", "body", "markdown.text", "markdown.content", "text.content"]

function stripMarkdownValue(value: any): any {
  if (typeof value === "string") return stripMarkdown(value)
  if (Array.isArray(value)) return value.map(stripMarkdownValue)
  if (value !== null && typeof value === "object") {
    const out: Record<string, any> = {}
    for (const [key, child] of Object.entries(value)) {
      out[key] = stripMarkdownValue(child)
    }
    return out
  }
  return value
}

/** 不支持 Markdown 的渠道纯文本降级：只处理正文/标题类字段，其余结构与类型标记不动 */
export function degradeMessageForChannel(type: ChannelType, message: any): any {
  if (channelSupportsMarkdown(type)) return message
  if (message === null || typeof message !== "object" || Array.isArray(message)) {
    return typeof message === "string" ? stripMarkdown(message) : message
  }
  const out: Record<string, any> = { ...message }
  if (typeof out.title === "string") out.title = stripMarkdown(out.title)
  if (typeof out.subtitle === "string") out.subtitle = stripMarkdown(out.subtitle)
  for (const field of MARKDOWN_TEXT_FIELDS) {
    const parts = field.split(".")
    let cursor: any = out
    for (const part of parts.slice(0, -1)) {
      if (cursor === null || typeof cursor !== "object") {
        cursor = undefined
        break
      }
      cursor = cursor[part]
    }
    const leaf = parts[parts.length - 1]
    if (cursor && typeof cursor === "object" && !Array.isArray(cursor) && leaf in cursor) {
      cursor[leaf] = stripMarkdownValue(cursor[leaf])
    }
  }
  return out
}

// 获取指定渠道
export function getChannel(type: ChannelType): BaseChannel {
  return channels[type]
}

// 发送消息
export async function sendChannelMessage(
  type: ChannelType, 
  message: any, 
  options: any
): Promise<Response> {
  const channel = getChannel(type)
  return channel.sendMessage(degradeMessageForChannel(type, message), options)
}

// 导出渠道接口
export type Channel = DBInferChannel & { type: ChannelType }