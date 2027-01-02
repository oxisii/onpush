import { z } from "zod"
import { and, eq, inArray } from "drizzle-orm"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { sendToChannels } from "@/lib/push"
import { channels } from "@/lib/db/schema/channels"
import type { McpContext } from "../context"
import { guardScope } from "../guard"
import { ok, fail } from "../tool-result"

export function registerPushTools(server: McpServer, ctx: McpContext) {
  const { db, ownerId } = ctx

  server.registerTool(
    "send_push",
    {
      description: "向指定通知通道直接推送消息（可一次推多个通道），按各通道能力降级归一化，逐通道返回成功/失败",
      inputSchema: {
        channelIds: z.array(z.string().min(1)).min(1, "至少选择一个推送通道").describe("推送通道 id，可多选"),
        title: z.string().optional().describe("消息标题"),
        text: z.string().min(1).describe("消息正文"),
        msgtype: z.string().optional().describe("富格式消息类型（如 text/markdown/media，与消息结构对齐）"),
        content: z.string().optional().describe("媒体消息的文字说明"),
        url: z.string().optional().describe("消息链接"),
        mediaType: z.string().optional().describe("媒体类型（如 IMAGE/FILE）"),
        mediaUrl: z.string().optional().describe("媒体地址"),
        thumbnailUrl: z.string().optional().describe("媒体缩略图地址"),
        mediaFileName: z.string().optional().describe("媒体文件名"),
        mediaSize: z.number().optional().describe("媒体文件大小（字节）"),
        mediaMimeType: z.string().optional().describe("媒体 MIME 类型"),
      },
    },
    guardScope(ctx, "push:send", async ({ channelIds, title, text, msgtype, content, url, mediaType, mediaUrl, thumbnailUrl, mediaFileName, mediaSize, mediaMimeType }) => {
      try {
        const uniqueChannelIds = [...new Set(channelIds)]
        const channelRows = await db.query.channels.findMany({
          where: and(inArray(channels.id, uniqueChannelIds), eq(channels.userId, ownerId)),
        })
        if (channelRows.length !== uniqueChannelIds.length) {
          const found = new Set(channelRows.map((c) => c.id))
          const missing = uniqueChannelIds.filter((id) => !found.has(id))
          return fail(`推送通道不存在或不属于当前账号：${missing.join(", ")}`)
        }
        const message: Record<string, any> = { text }
        if (title) message.title = title
        if (msgtype) message.msgtype = msgtype
        if (content) message.content = content
        if (url) message.url = url
        if (mediaType) message.mediaType = mediaType
        if (mediaUrl) message.mediaUrl = mediaUrl
        if (thumbnailUrl) message.thumbnailUrl = thumbnailUrl
        if (mediaFileName) message.mediaFileName = mediaFileName
        if (mediaSize !== undefined) message.mediaSize = mediaSize
        if (mediaMimeType) message.mediaMimeType = mediaMimeType
        return ok(await sendToChannels(db, channelRows, message, ctx.source))
      } catch (error) {
        return fail(error instanceof Error ? error.message : "推送失败")
      }
    }),
  )
}
