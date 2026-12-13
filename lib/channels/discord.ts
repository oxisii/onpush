import { BaseChannel, ChannelConfig, SendMessageOptions } from "./base"
import { postChannelJson, requireWebhook } from "./shared"
import { validateOutboundPlatformUrl } from "@/lib/outbound"

interface DiscordMessage {
  content: string
}

export class DiscordChannel extends BaseChannel {
  readonly config: ChannelConfig = {
    type: "discord",
    label: "Discord Webhook",
    templates: [
      {
        type: "text",
        name: "文本消息",
        description: "发送简单的文本消息",
        fields: [
          { key: "content", description: "消息内容", required: true, component: 'textarea' },
        ]
      }
    ]
  }

  async sendMessage(
    message: DiscordMessage,
    options: SendMessageOptions
  ): Promise<Response> {
    const webhook = requireWebhook(options, "缺少 Discord Webhook 地址")
    validateOutboundPlatformUrl("discord", webhook)


    const response = await postChannelJson(
      webhook,
      message,
      (_text, status) => `Discord 消息推送失败: HTTP ${status}`,
    )

    return response
  }
} 