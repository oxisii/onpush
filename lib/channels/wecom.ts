import { BaseChannel, ChannelConfig, SendMessageOptions } from "./base"
import { postChannelJson, requireWebhook } from "./shared"
import { validateOutboundPlatformUrl } from "@/lib/outbound"

interface WecomMessage {
  msgtype: "text" | "markdown"
  text?: {
    content: string
    mentioned_list?: string[]
    mentioned_mobile_list?: string[]
  }
  markdown?: {
    content: string
  }
}

export class WecomChannel extends BaseChannel {
  readonly config: ChannelConfig = {
    type: "wecom",
    label: "企业微信群机器人",
    templates: [
      {
        type: "text",
        name: "文本消息",
        description: "发送普通文本消息，支持@用户",
        fields: [
          {
            key: "text.content",
            description: "消息内容",
            required: true,
            component: "textarea"
          },
          {
            key: "text.mentioned_list",
            description: "需要@的用户ID列表，使用逗号分隔",
            component: "input"
          },
          {
            key: "text.mentioned_mobile_list",
            description: "需要@的手机号列表，使用逗号分隔",
            component: "input"
          },
          { key: "msgtype", component: 'hidden', defaultValue: "text" },
        ]
      },
      {
        type: "markdown",
        name: "Markdown消息",
        description: "发送Markdown格式的消息, 支持在content中使用<@userid>扩展语法来@群成员",
        fields: [
          {
            key: "markdown.content",
            description: "Markdown内容",
            required: true,
            component: "textarea"
          },
          { key: "msgtype", component: 'hidden', defaultValue: "markdown" },
        ]
      }
    ]
  }

  async sendMessage(
    message: WecomMessage,
    options: SendMessageOptions
  ): Promise<Response> {
    const webhook = requireWebhook(options, "缺少 Webhook 地址")
    validateOutboundPlatformUrl("wecom", webhook)


    const response = await postChannelJson(
      webhook,
      message,
      (_text, status) => `企业微信机器人消息推送失败: HTTP ${status}`,
    )

    return response
  }
} 