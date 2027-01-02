import { z } from "zod"
import { and, desc, eq } from "drizzle-orm"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { channels, insertChannelSchema, type Channel } from "@/lib/db/schema/channels"
import { CHANNEL_TYPES, sendChannelMessage, type ChannelType } from "@/lib/channels"
import { normalizeSubscribedEventsJson } from "@/lib/channels/events"
import { buildChannelTestMessage } from "@/lib/channels/test-payload"
import { getTimezone } from "@/lib/timezone"
import { generateId } from "@/lib/utils"
import type { McpContext } from "../context"
import { guardScope } from "../guard"
import { ok, fail, zodFail } from "../tool-result"
import { sanitizeChannel } from "../sanitize"

export function registerListChannelsTool(server: McpServer, ctx: McpContext) {
  const { db, ownerId } = ctx

  server.registerTool(
    "list_channels",
    {
      description: "列出通知渠道（含事件订阅与静默时段配置，不返回任何 secret/token/凭据，webhook 只保留 origin）",
      inputSchema: {},
    },
    guardScope(ctx, "read:channels", async () => {
      const list = await db.query.channels.findMany({
        where: eq(channels.userId, ownerId),
        orderBy: [desc(channels.createdAt)],
      })
      return ok(list.map((c) => sanitizeChannel(c as Channel)))
    }),
  )
}

export function registerChannelWriteTools(server: McpServer, ctx: McpContext) {
  const { db, ownerId } = ctx

  server.registerTool(
    "create_channel",
    {
      description: "创建通知渠道（字段规则与管理面板一致）",
      inputSchema: {
        name: z.string().min(1).max(50),
        type: z.enum(Object.values(CHANNEL_TYPES) as [string, ...string[]]),
        webhook: z.string().optional(),
        secret: z.string().optional(),
        corpId: z.string().optional(),
        agentId: z.string().optional(),
        botToken: z.string().optional(),
        chatId: z.string().optional(),
        config: z.string().optional(),
        subscribedEvents: z.string().optional().describe("事件订阅（JSON 数组，可选组：monitor/heartbeat_timeout/cert_expiry/following_update/report/push，缺省为全订阅；旧事件名自动并入对应组）"),
        silentEnabled: z.boolean().optional().describe("静默时段开关"),
        silentStart: z.string().optional().describe("静默开始 HH:MM（按用户设置时区）"),
        silentEnd: z.string().optional().describe("静默结束 HH:MM（按设置时区，可跨午夜）"),
      },
    },
    guardScope(ctx, "admin:write", async (args) => {
      try {
        const body = insertChannelSchema.parse({
          ...args,
          subscribedEvents:
            args.subscribedEvents === undefined
              ? undefined
              : normalizeSubscribedEventsJson(args.subscribedEvents),
          id: generateId(),
          userId: ownerId,
          status: "active" as const,
        })
        const [row] = await db.insert(channels).values(body as any).returning()
        return ok(sanitizeChannel(row as Channel))
      } catch (error) {
        if (error instanceof z.ZodError) return zodFail(error)
        return fail(error instanceof Error ? error.message : "创建失败")
      }
    }),
  )

  server.registerTool(
    "update_channel",
    {
      description: "更新通知渠道（type 不可变，其余字段可选，含事件订阅与静默时段）",
      inputSchema: {
        id: z.string().describe("渠道 id"),
        name: z.string().min(1).max(50).optional(),
        webhook: z.string().optional().nullable(),
        secret: z.string().optional().nullable(),
        corpId: z.string().optional().nullable(),
        agentId: z.string().optional().nullable(),
        botToken: z.string().optional().nullable(),
        chatId: z.string().optional().nullable(),
        config: z.string().optional().nullable(),
        status: z.enum(["active", "inactive"]).optional(),
        subscribedEvents: z.string().nullable().optional().describe("事件订阅（JSON 数组，可选组：monitor/heartbeat_timeout/cert_expiry/following_update/report/push，空为全订阅；旧事件名自动并入对应组）"),
        silentEnabled: z.boolean().optional().describe("静默时段开关"),
        silentStart: z.string().nullable().optional().describe("静默开始 HH:MM（按用户设置时区）"),
        silentEnd: z.string().nullable().optional().describe("静默结束 HH:MM（按设置时区，可跨午夜）"),
      },
    },
    guardScope(ctx, "admin:write", async ({ id, ...rest }) => {
      try {
        const ch = await db.query.channels.findFirst({
          where: and(eq(channels.id, id), eq(channels.userId, ownerId)),
        })
        if (!ch) return fail("渠道不存在")
        const body = {
          ...rest,
          subscribedEvents:
            rest.subscribedEvents === undefined
              ? undefined
              : normalizeSubscribedEventsJson(rest.subscribedEvents),
        }
        const changes = Object.entries(body).filter(([, value]) => value !== undefined)
        if (changes.length === 0) return ok(sanitizeChannel(ch))

        const updated = { ...ch, ...Object.fromEntries(changes) }
        insertChannelSchema.parse({
          ...updated,
          webhook: updated.webhook ?? undefined,
          secret: updated.secret ?? undefined,
          corpId: updated.corpId ?? undefined,
          agentId: updated.agentId ?? undefined,
          botToken: updated.botToken ?? undefined,
          chatId: updated.chatId ?? undefined,
          config: updated.config ?? undefined,
        })
        const [row] = await db.update(channels).set(body)
          .where(and(eq(channels.id, id), eq(channels.userId, ownerId))).returning()
        if (!row) return fail("渠道不存在")
        return ok(sanitizeChannel(row as Channel))
      } catch (error) {
        if (error instanceof z.ZodError) return zodFail(error)
        return fail(error instanceof Error ? error.message : "更新失败")
      }
    }),
  )

  server.registerTool(
    "delete_channel",
    {
      description: "删除通知渠道",
      inputSchema: { id: z.string().describe("渠道 id") },
    },
    guardScope(ctx, "admin:write", async ({ id }) => {
      const ch = await db.query.channels.findFirst({
        where: and(eq(channels.id, id), eq(channels.userId, ownerId)),
      })
      if (!ch) return fail("渠道不存在")
      await db.delete(channels).where(eq(channels.id, id))
      return ok({ ok: true })
    }),
  )

  server.registerTool(
    "test_channel",
    {
      description: "向通知渠道发送一条测试消息",
      inputSchema: { id: z.string().describe("渠道 id") },
    },
    guardScope(ctx, "admin:write", async ({ id }) => {
      const ch = await db.query.channels.findFirst({
        where: and(eq(channels.id, id), eq(channels.userId, ownerId)),
      })
      if (!ch) return fail("渠道不存在")
      if (ch.status !== "active") return fail("渠道已停用")
      try {
        const message = buildChannelTestMessage(ch.type as ChannelType, ch.name, await getTimezone(db))
        const res = await sendChannelMessage(ch.type as ChannelType, message, {
          webhook: ch.webhook,
          secret: ch.secret,
          corpId: ch.corpId,
          agentId: ch.agentId,
          botToken: ch.botToken,
          chatId: ch.chatId,
          config: ch.config,
        })
        return ok({ ok: res.ok, status: res.status })
      } catch (error) {
        return fail(error instanceof Error ? error.message : "测试失败")
      }
    }),
  )
}
