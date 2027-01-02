import { z } from "zod"
import { and, eq } from "drizzle-orm"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { heartbeats } from "@/lib/db/schema/monitors"
import { isValidCron, cronNextAfter } from "@/lib/monitors/cron"
import {
  queryHeartbeatStatus,
  queryHeartbeatsStatus,
  summarizeHeartbeats,
} from "@/lib/queries"
import { generateId } from "@/lib/utils"
import type { McpContext } from "../context"
import { guardScope } from "../guard"
import { targetOwnedByUser } from "@/lib/target-ownership"
import { ok, fail, zodFail } from "../tool-result"

const heartbeatCreateSchema = z.object({
  name: z.string().min(1, "名称不能为空").max(100),
  cron: z.string().min(1, "cron 表达式不能为空"),
  targetType: z.enum(["endpoint"]).optional().nullable(),
  targetId: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
})

const heartbeatPatchSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  cron: z.string().min(1).optional(),
  targetType: z.enum(["endpoint"]).nullable().optional(),
  targetId: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
})

export function registerHeartbeatReadTools(server: McpServer, ctx: McpContext) {
  const { db, ownerId, tier } = ctx
  const includeTarget = tier === "full"

  server.registerTool(
    "list_heartbeats",
    {
      description: "列出心跳监控及其当前状态（正常/超时/待打卡/已暂停、上次打卡、下次到期）",
      inputSchema: {},
    },
    guardScope(ctx, "read:heartbeats", async () => {
      return ok(await queryHeartbeatsStatus(db, ownerId, { includeTarget }))
    }),
  )

  server.registerTool(
    "get_heartbeat",
    {
      description: "查询单个心跳监控详情与当前状态",
      inputSchema: { id: z.string().describe("心跳 id") },
    },
    guardScope(ctx, "read:heartbeats", async ({ id }) => {
      const hb = await queryHeartbeatStatus(db, ownerId, id, { includeTarget })
      if (!hb) return fail("心跳不存在")
      return ok(hb)
    }),
  )

  server.registerTool(
    "get_heartbeat_status",
    {
      description: "查询心跳状态汇总或单个心跳状态（含是否超时、超期秒数、上次打卡与下次到期）",
      inputSchema: {
        heartbeatId: z.string().min(1).optional().describe("可选，指定单个心跳 id；不填返回全部心跳状态汇总"),
      },
    },
    guardScope(ctx, "read:heartbeats", async ({ heartbeatId }) => {
      if (heartbeatId) {
        const hb = await queryHeartbeatStatus(db, ownerId, heartbeatId, { includeTarget })
        if (!hb) return fail("心跳不存在")
        return ok(hb)
      }
      const items = await queryHeartbeatsStatus(db, ownerId, { includeTarget })
      return ok({
        summary: summarizeHeartbeats(items),
        heartbeats: items,
      })
    }),
  )
}

export function registerHeartbeatWriteTools(server: McpServer, ctx: McpContext) {
  const { db, ownerId } = ctx

  server.registerTool(
    "create_heartbeat",
    {
      description: "创建心跳监控（5 段 cron 表达式）",
      inputSchema: {
        name: z.string().min(1).max(100),
        cron: z.string().min(1).describe("5 段 cron 表达式：分 时 日 月 周"),
        targetType: z.enum(["endpoint"]).optional().nullable(),
        targetId: z.string().optional().nullable(),
        isActive: z.boolean().optional(),
      },
    },
    guardScope(ctx, "admin:write", async (args) => {
      try {
        const parsed = heartbeatCreateSchema.parse(args)
        if (!isValidCron(parsed.cron)) return fail("cron 表达式非法（需 5 段：分 时 日 月 周）")
        const next = cronNextAfter(parsed.cron, new Date())
        if (!next) return fail("cron 表达式无法计算下次触发时间")
        if (!(await targetOwnedByUser(db, ownerId, parsed.targetId ?? null))) return fail("推送目标不存在")
        const now = new Date().toISOString()
        const row = {
          id: generateId(),
          userId: ownerId,
          name: parsed.name,
          cron: parsed.cron.trim(),
          nextDueAt: next.toISOString(),
          targetType: parsed.targetType ?? null,
          targetId: parsed.targetId ?? null,
          isActive: parsed.isActive ?? true,
          createdAt: now,
          updatedAt: now,
        }
        await db.insert(heartbeats).values(row as any)
        return ok(row)
      } catch (error) {
        if (error instanceof z.ZodError) return zodFail(error)
        return fail(error instanceof Error ? error.message : "创建失败")
      }
    }),
  )

  server.registerTool(
    "update_heartbeat",
    {
      description: "更新心跳监控（name / cron / 推送目标 / 启停状态可选，改 cron 时重算下次触发时间）",
      inputSchema: {
        id: z.string().describe("心跳 id"),
        name: z.string().min(1).max(100).optional(),
        cron: z.string().min(1).describe("5 段 cron 表达式：分 时 日 月 周").optional(),
        targetType: z.enum(["endpoint"]).nullable().optional(),
        targetId: z.string().nullable().optional(),
        isActive: z.boolean().optional(),
      },
    },
    guardScope(ctx, "admin:write", async ({ id, ...rest }) => {
      try {
        const hb = await db.query.heartbeats.findFirst({
          where: and(eq(heartbeats.id, id), eq(heartbeats.userId, ownerId)),
        })
        if (!hb) return fail("心跳不存在")
        const parsed = heartbeatPatchSchema.parse(rest)
        if (parsed.targetId !== undefined && !(await targetOwnedByUser(db, ownerId, parsed.targetId))) {
          return fail("推送目标不存在")
        }
        const updates: Record<string, any> = { updatedAt: new Date().toISOString() }
        if (parsed.name !== undefined) updates.name = parsed.name
        if (parsed.targetType !== undefined) updates.targetType = parsed.targetType
        if (parsed.targetId !== undefined) updates.targetId = parsed.targetId
        if (parsed.isActive !== undefined) updates.isActive = parsed.isActive
        if (parsed.cron !== undefined) {
          if (!isValidCron(parsed.cron)) return fail("cron 表达式非法（需 5 段：分 时 日 月 周）")
          const next = cronNextAfter(parsed.cron, new Date())
          updates.cron = parsed.cron.trim()
          if (next) updates.nextDueAt = next.toISOString()
        }
        await db.update(heartbeats).set(updates).where(eq(heartbeats.id, id))
        return ok(await db.query.heartbeats.findFirst({ where: eq(heartbeats.id, id) }))
      } catch (error) {
        if (error instanceof z.ZodError) return zodFail(error)
        return fail(error instanceof Error ? error.message : "更新失败")
      }
    }),
  )

  server.registerTool(
    "delete_heartbeat",
    {
      description: "删除心跳监控",
      inputSchema: { id: z.string().describe("心跳 id") },
    },
    guardScope(ctx, "admin:write", async ({ id }) => {
      const hb = await db.query.heartbeats.findFirst({
        where: and(eq(heartbeats.id, id), eq(heartbeats.userId, ownerId)),
      })
      if (!hb) return fail("心跳不存在")
      await db.delete(heartbeats).where(eq(heartbeats.id, id))
      return ok({ ok: true })
    }),
  )
}
