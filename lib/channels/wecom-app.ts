import { BaseChannel, ChannelConfig, SendMessageOptions } from "./base"
import { fetchChannelJsonBudget } from "./shared"
import { validateOutboundPlatformUrl } from "@/lib/outbound"

interface WecomAppMessage {
  msgtype: string
  touser?: string
  toparty?: string
  totag?: string
  agentid: number
  text?: {
    content: string
  }
  markdown?: {
    content: string
  }
  safe?: number
}

export class WecomAppChannel extends BaseChannel {
  readonly config: ChannelConfig = {
    type: "wecom_app",
    label: "企业微信应用",
    templates: [
      {
        type: "text",
        name: "文本消息",
        description: "最基础的消息类型",
        fields: [
          { key: "text.content", description: "消息内容", required: true, component: 'textarea' },
          { key: "touser", description: "指定接收消息的成员", component: 'input' },
          { key: "toparty", description: "指定接收消息的部门", component: 'input' },
          { key: "totag", description: "指定接收消息的标签", component: 'input' },
          { key: "safe", description: "是否保密消息", component: 'checkbox' },
          { key: "msgtype", component: 'hidden', defaultValue: "text" },
        ],
      },
      {
        type: "markdown",
        name: "Markdown消息",
        description: "支持Markdown格式的富文本消息",
        fields: [
          { key: "markdown.content", description: "markdown格式的消息内容", required: true, component: 'textarea' },
          { key: "touser", description: "指定接收消息的成员" },
          { key: "toparty", description: "指定接收消息的部门" },
          { key: "totag", description: "指定接收消息的标签" },
          { key: "msgtype", component: 'hidden', defaultValue: "markdown" },
        ],
      },
    ]
  }

  async sendMessage(
    message: WecomAppMessage,
    options: SendMessageOptions
  ): Promise<Response> {
    const { corpId, agentId, secret } = options
    
    if (!corpId || !agentId || !secret) {
      throw new Error("缺少必要的配置信息")
    }
    

    validateOutboundPlatformUrl("wecom", `https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${corpId}&corpsecret=${secret}`)
    const { data: tokenData } = await fetchChannelJsonBudget(
      `https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${corpId}&corpsecret=${secret}`,
      {},
    )
    const token = tokenData as { access_token: string, errcode: number, errmsg: string }

    if (!token.access_token) {
      throw new Error(`获取访问令牌失败: ${token.errcode}`)
    }

    const { response, data } = await fetchChannelJsonBudget(
      `https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token=${token.access_token}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...message,
          agentid: parseInt(agentId),
          touser: message.touser || "@all",
        }),
      },
    )

    const parsed = data as { errcode: number, errmsg: string }
    if (parsed.errcode !== 0) {
      throw new Error(`企业微信应用消息推送失败: ${parsed.errcode}`)
    }

    return response
  }
} 