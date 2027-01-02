import { z } from "zod"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { PUSH_SOURCE_TYPES } from "@/lib/db/schema/push-history"
import {
  DEFAULT_PUSH_HISTORY_LIMIT,
  InvalidCursorError,
  MAX_PUSH_HISTORY_LIMIT,
  MAX_SUMMARY_LENGTH,
  queryPushHistory,
} from "@/lib/queries"
import type { McpContext } from "../context"
import { guardScope } from "../guard"
import { fail, ok } from "../tool-result"

export function registerPushHistoryTools(server: McpServer, ctx: McpContext) {
  const { db, ownerId, tier } = ctx

  server.registerTool(
    "list_push_history",
    {
      description:
        "查询通知推送历史记录（时间倒序，支持 limit 与 cursor 游标分页、按来源/渠道/成败筛选，正文自动截断，不含任何密钥）",
      inputSchema: {
        sourceType: z
          .enum(PUSH_SOURCE_TYPES)
          .optional()
          .describe("来源类型：endpoint/bark/mcp/following/monitor/schedule/integration/channel_test/digest/weekly_report/command"),
        channel: z.string().min(1).optional().describe("按通知渠道 id 或名称筛选"),
        ok: z.boolean().optional().describe("只看成功或失败"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_PUSH_HISTORY_LIMIT)
          .optional()
          .describe(`返回条数，默认 ${DEFAULT_PUSH_HISTORY_LIMIT}，最大 ${MAX_PUSH_HISTORY_LIMIT}`),
        cursor: z.string().min(1).optional().describe("分页游标，取自上次返回的 nextCursor"),
        summaryLength: z
          .number()
          .int()
          .min(1)
          .max(MAX_SUMMARY_LENGTH)
          .optional()
          .describe(`正文摘要最大字符数，默认 100，最大 ${MAX_SUMMARY_LENGTH}`),
      },
    },
    guardScope(ctx, "read:push_history", async ({ sourceType, channel, ok: okFilter, limit, cursor, summaryLength }) => {
      try {
        const page = await queryPushHistory(db, ownerId, {
          sourceType,
          channel,
          ok: okFilter,
          limit,
          cursor,
          summaryLength,
          includeClientMeta: tier === "full",
        })
        return ok(page)
      } catch (error) {
        if (error instanceof InvalidCursorError) return fail(error.message)
        return fail(error instanceof Error ? error.message : "查询失败")
      }
    }),
  )
}
