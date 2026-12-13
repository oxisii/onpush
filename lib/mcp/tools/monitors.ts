import { z } from "zod"
import { and, desc, eq, gte, sql } from "drizzle-orm"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { PushDb } from "@/lib/push"
import { incidents, monitors, monitorChecks, MONITOR_TYPES, type Monitor } from "@/lib/db/schema/monitors"
import { runCheck } from "@/lib/monitors/checks"
import { generateId } from "@/lib/utils"
import type { McpContext } from "../context"
import { ok, fail, zodFail } from "../tool-result"

async function uptime(db: PushDb, monitorId: string, sinceIso: string) {
  const rows = await db
    .select({
      total: sql<number>`count(*)`,
      ok: sql<number>`sum(case when ${monitorChecks.ok} then 1 else 0 end)`,
    })
    .from(monitorChecks)
    .where(and(eq(monitorChecks.monitorId, monitorId), gte(monitorChecks.checkedAt, sinceIso)))
  const total = Number(rows[0]?.total ?? 0)
  const okCount = Number(rows[0]?.ok ?? 0)
  return { total, ok: okCount, percent: total === 0 ? null : Math.round((okCount / total) * 10000) / 100 }
}

async function monitorSummary(db: PushDb, m: Monitor, now = new Date()) {
  const latest = await db.query.monitorChecks.findFirst({
    where: eq(monitorChecks.monitorId, m.id),
    orderBy: [desc(monitorChecks.checkedAt)],
  })
  const openIncident = await db.query.incidents.findFirst({
    where: and(eq(incidents.monitorId, m.id), eq(incidents.status, "open")),
  })
  const u24 = await uptime(db, m.id, new Date(now.getTime() - 24 * 3600_000).toISOString())
  return {
    id: m.id,
    name: m.name,
    type: m.type,
    status: m.status,
    isActive: m.isActive,
    intervalMinutes: m.intervalMinutes,
    targetType: m.targetType,
    targetId: m.targetId,
    lastCheckAt: m.lastCheckAt,
    lastLatencyMs: latest?.latencyMs ?? null,
    lastDetail: latest?.detail ?? null,
    uptime24h: u24.percent,
    openIncident: openIncident
      ? { id: openIncident.id, startedAt: openIncident.startedAt, summary: openIncident.summary }
      : null,
  }
}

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

/** push 档只给最小状态字段：不含 targetId、检查诊断与故障摘要 */
function monitorMinimalSummary(m: Monitor) {
  return {
    id: m.id,
    name: m.name,
    type: m.type,
    status: m.status,
    isActive: m.isActive,
    intervalMinutes: m.intervalMinutes,
  }
}

export function registerMonitorListTools(server: McpServer, ctx: McpContext) {
  const { db, ownerId, tier } = ctx

  server.registerTool(
    "list_monitors",
    {
      description:
        ctx.tier === "full"
          ? "列出监控及其状态（可用率、最近一次检查）"
          : "列出监控的基本状态（名称、类型、启停）",
      inputSchema: {},
    },
    async () => {
      const list = await db.query.monitors.findMany({
        where: eq(monitors.userId, ownerId),
        orderBy: [desc(monitors.createdAt)],
      })
      if (tier !== "full") {
        return ok(list.map((m) => monitorMinimalSummary(m)))
      }
      return ok(await Promise.all(list.map((m) => monitorSummary(db, m))))
    },
  )

  if (tier !== "full") return

  server.registerTool(
    "get_monitor_status",
    {
      description: "查询单个监控的详细状态：最近检查、24h/30d 可用率、最近检查记录、进行中的故障",
      inputSchema: {
        monitorId: z.string().describe("监控 id"),
      },
    },
    async ({ monitorId }) => {
      const m = await db.query.monitors.findFirst({
        where: and(eq(monitors.id, monitorId), eq(monitors.userId, ownerId)),
      })
      if (!m) return fail("监控不存在")
      const now = new Date()
      const u30 = await uptime(db, m.id, new Date(now.getTime() - 30 * 24 * 3600_000).toISOString())
      const recentChecks = await db.query.monitorChecks.findMany({
        where: eq(monitorChecks.monitorId, m.id),
        orderBy: [desc(monitorChecks.checkedAt)],
        limit: 10,
      })
      return ok({
        ...(await monitorSummary(db, m, now)),
        uptime30d: u30.percent,
        recentChecks: recentChecks.map((c) => ({
          checkedAt: c.checkedAt,
          kind: c.kind,
          ok: c.ok,
          latencyMs: c.latencyMs,
          statusCode: c.statusCode,
          detail: c.detail,
        })),
      })
    },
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
    async (args) => {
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
    },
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
    async ({ id, ...rest }) => {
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
    },
  )

  server.registerTool(
    "delete_monitor",
    {
      description: "删除监控",
      inputSchema: { id: z.string().describe("监控 id") },
    },
    async ({ id }) => {
      const m = await db.query.monitors.findFirst({
        where: and(eq(monitors.id, id), eq(monitors.userId, ownerId)),
      })
      if (!m) return fail("监控不存在")
      await db.delete(monitors).where(eq(monitors.id, id))
      return ok({ ok: true })
    },
  )

  server.registerTool(
    "run_monitor",
    {
      description: "手动执行一次监控检查并返回结果",
      inputSchema: { id: z.string().describe("监控 id") },
    },
    async ({ id }) => {
      const m = await db.query.monitors.findFirst({
        where: and(eq(monitors.id, id), eq(monitors.userId, ownerId)),
      })
      if (!m) return fail("监控不存在")
      const result = await runCheck(m)
      return ok({ monitorId: id, ...result })
    },
  )
}
