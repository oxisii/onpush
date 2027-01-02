import { z } from "zod"
import { and, eq } from "drizzle-orm"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { monitors, MONITOR_TYPES } from "@/lib/db/schema/monitors"
import { runCheck } from "@/lib/monitors/checks"
import { queryMonitorDetail, queryMonitorsStatus } from "@/lib/queries"
import { generateId } from "@/lib/utils"
import type { McpContext } from "../context"
import { guardScope } from "../guard"
import { ok, fail, zodFail } from "../tool-result"

const monitorCreateSchema = z.object({
  name: z.string().min(1, "名称不能为空").max(100),
  type: z.enum(MONITOR_TYPES),
  config: z.record(z.any()).default({}),
  intervalMinutes: z
    .number()
    .int()
    .refine((n) => [1, 5, 15, 30, 60].includes(n), "间隔仅支持 1/5/15/30/60 分钟")
    .default(5),
  targetType: z.enum(["endpoint"]).optional().nullable(),
  targetId: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
})

const monitorPatchSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  config: z.record(z.any()).optional(),
  intervalMinutes: z.union([z.literal(1), z.literal(5), z.literal(15), z.literal(30), z.literal(60)]).optional(),
  targetType: z.enum(["endpoint"]).nullable().optional(),
  targetId: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
})

export function registerMonitorListTools(server: McpServer, ctx: McpContext) {
  const { db, ownerId, tier } = ctx

  server.registerTool(
    "list_monitors",
    {
      description:
        tier === "push"
          ? "列出监控的基本状态（名称、类型、启停）"
          : "列出监控及其状态（可用率、最近一次检查）",
      inputSchema: {},
    },
    guardScope(ctx, "read:monitors", async () => {
      const detailLevel = tier === "full" ? "full" : tier === "readonly" ? "readonly" : "minimal"
      return ok(await queryMonitorsStatus(db, ownerId, { detailLevel }))
    }),
  )

  if (tier === "push") return

  server.registerTool(
    "get_monitor_status",
    {
      description: "查询单个监控的详细状态：最近检查、24h/30d 可用率、最近检查记录、进行中的故障",
      inputSchema: {
        monitorId: z.string().describe("监控 id"),
      },
    },
    guardScope(ctx, "read:monitors", async ({ monitorId }) => {
      const detail = await queryMonitorDetail(db, ownerId, monitorId, {
        includeTarget: tier === "full",
      })
      if (!detail) return fail("监控不存在")
      return ok(detail)
    }),
  )
}

export function registerMonitorWriteTools(server: McpServer, ctx: McpContext) {
  const { db, ownerId } = ctx

  server.registerTool(
    "create_monitor",
    {
      description: "创建监控（http/tcp/dns/api）",
      inputSchema: {
        name: z.string().min(1).max(100),
        type: z.enum(MONITOR_TYPES),
        config: z.record(z.any()).default({}),
        intervalMinutes: z.union([z.literal(1), z.literal(5), z.literal(15), z.literal(30), z.literal(60)]).default(5),
        targetType: z.enum(["endpoint"]).optional().nullable(),
        targetId: z.string().optional().nullable(),
        isActive: z.boolean().optional(),
      },
    },
    guardScope(ctx, "admin:write", async (args) => {
      try {
        const parsed = monitorCreateSchema.parse(args)
        const now = new Date().toISOString()
        const row = {
          id: generateId(),
          userId: ownerId,
          name: parsed.name,
          type: parsed.type,
          config: JSON.stringify(parsed.config ?? {}),
          intervalMinutes: parsed.intervalMinutes,
          targetType: parsed.targetType ?? null,
          targetId: parsed.targetId ?? null,
          isActive: parsed.isActive ?? true,
          createdAt: now,
          updatedAt: now,
        }
        await db.insert(monitors).values(row as any)
        return ok(row)
      } catch (error) {
        if (error instanceof z.ZodError) return zodFail(error)
        return fail(error instanceof Error ? error.message : "创建失败")
      }
    }),
  )

  server.registerTool(
    "update_monitor",
    {
      description: "更新监控",
      inputSchema: {
        id: z.string().describe("监控 id"),
        name: z.string().min(1).max(100).optional(),
        config: z.record(z.any()).optional(),
        intervalMinutes: z.union([z.literal(1), z.literal(5), z.literal(15), z.literal(30), z.literal(60)]).optional(),
        targetType: z.enum(["endpoint"]).nullable().optional(),
        targetId: z.string().nullable().optional(),
        isActive: z.boolean().optional(),
      },
    },
    guardScope(ctx, "admin:write", async ({ id, ...rest }) => {
      try {
        const m = await db.query.monitors.findFirst({
          where: and(eq(monitors.id, id), eq(monitors.userId, ownerId)),
        })
        if (!m) return fail("监控不存在")
        const parsed = monitorPatchSchema.parse(rest)
        const updates: Record<string, any> = { updatedAt: new Date().toISOString() }
        if (parsed.name !== undefined) updates.name = parsed.name
        if (parsed.config !== undefined) updates.config = JSON.stringify(parsed.config)
        if (parsed.intervalMinutes !== undefined) updates.intervalMinutes = parsed.intervalMinutes
        if (parsed.targetType !== undefined) updates.targetType = parsed.targetType
        if (parsed.targetId !== undefined) updates.targetId = parsed.targetId
        if (parsed.isActive !== undefined) updates.isActive = parsed.isActive
        await db.update(monitors).set(updates).where(eq(monitors.id, id))
        return ok(await db.query.monitors.findFirst({ where: eq(monitors.id, id) }))
      } catch (error) {
        if (error instanceof z.ZodError) return zodFail(error)
        return fail(error instanceof Error ? error.message : "更新失败")
      }
    }),
  )

  server.registerTool(
    "delete_monitor",
    {
      description: "删除监控",
      inputSchema: { id: z.string().describe("监控 id") },
    },
    guardScope(ctx, "admin:write", async ({ id }) => {
      const m = await db.query.monitors.findFirst({
        where: and(eq(monitors.id, id), eq(monitors.userId, ownerId)),
      })
      if (!m) return fail("监控不存在")
      await db.delete(monitors).where(eq(monitors.id, id))
      return ok({ ok: true })
    }),
  )

  server.registerTool(
    "run_monitor",
    {
      description: "手动执行一次监控检查并返回结果",
      inputSchema: { id: z.string().describe("监控 id") },
    },
    guardScope(ctx, "admin:write", async ({ id }) => {
      const m = await db.query.monitors.findFirst({
        where: and(eq(monitors.id, id), eq(monitors.userId, ownerId)),
      })
      if (!m) return fail("监控不存在")
      const result = await runCheck(m)
      return ok({ monitorId: id, ...result })
    }),
  )
}
