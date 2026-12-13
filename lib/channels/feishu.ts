import { BaseChannel, ChannelConfig, SendMessageOptions } from "./base"
import { postChannelJson, requireWebhook } from "./shared"
import { generateBotSign } from "./sign"
import { validateOutboundPlatformUrl } from "@/lib/outbound"

interface FeishuMessage {
  msg_type: "text" | "post"
  content: {
    text?: string
    post?: {
      zh_cn: {
        title: string
        content: Array<Array<{
          tag: string
          text?: string
          href?: string
        }>>
      }
    }
    card?: any
  }
  timestamp?: string
  sign?: string
}

export class FeishuChannel extends BaseChannel {
  readonly config: ChannelConfig = {
    type: "feishu",
    label: "飞书群机器人",
    templates: [
      {
        type: "text",
        name: "文本消息",
        description: "简单文本消息",
        fields: [
          { key: "content.text", description: "文本内容", required: true, component: 'textarea' },
          { key: "msg_type", component: 'hidden', defaultValue: "text" },
        ],
      },
      {
        type: "post",
        name: "富文本消息",
        description: "支持标题和格式化内容的富文本消息",
        fields: [
          { key: "content.post.zh_cn.title", description: "标题", required: true },
          { 
            key: "content.post.zh_cn.content", 
            description: "富文本内容(JSON格式), 具体格式请参考<a target='_blank' href='https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot#f62e72d5'>飞书文档</a>", 
            required: true, 
            component: 'textarea',
            placeholder: JSON.stringify(
                [
                    [{
                        "tag": "text",
                        "text": "项目有更新: "
                    }, {
                        "tag": "a",
                        "text": "请查看",
                        "href": "http://www.example.com/"
                    }, {
                        "tag": "at",
                        "user_id": "ou_18eac8********17ad4f02e8bbbb"
                    }]
                ]
            ),
          },
          { key: "msg_type", component: 'hidden', defaultValue: "post" },
        ],
      }
    ]
  }

  async sendMessage(
    message: FeishuMessage,
    options: SendMessageOptions
  ): Promise<Response> {
    const { secret } = options
    const webhook = requireWebhook(options, "飞书机器人 Webhook 不能为空")

    // 处理富文本消息的内容格式
    if (message.msg_type === "post" && typeof message.content.post?.zh_cn.content === 'string') {
      try {
        message.content.post.zh_cn.content = JSON.parse(message.content.post.zh_cn.content as any);
      } catch {
        throw new Error("富文本内容格式不正确，请提供有效的JSON格式");
      }
    }

    // 如果有密钥，需要计算签名
    if (secret) {
      const timestamp = Math.floor(Date.now() / 1000).toString()
      message.timestamp = timestamp
      message.sign = await generateBotSign(secret, timestamp)
    }


    validateOutboundPlatformUrl("feishu", webhook)

    const response = await postChannelJson(
      webhook,
      message,
      (_text, status) => `飞书消息推送失败: HTTP ${status}`,
    )

    return response
  }
} 