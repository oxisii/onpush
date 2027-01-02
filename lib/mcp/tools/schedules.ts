import { z } from "zod"
import { and, desc, eq } from "drizzle-orm"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { scheduledPushes, SCHEDULE_REPEATS } from "@/lib/db/schema/schedules"
import { pushToTarget } from "@/lib/push"
import { generateId } from "@/lib/utils"
import { scheduleToggleStatus } from "@/lib/schedules/pause"
import type { McpContext } from "../context"
import { guardScope } from "../guard"
import { targetOwnedByUser } from "@/lib/target-ownership"
import { ok, fail, zodFail } from "../tool-result"

const scheduleCreateSchema = z.object({
  targetType: z.enum(["endpoint"]),
  targetId: z.string().min(1, "请选择推送目标"),
  title: z.string().max(200).default(""),
  content: z.string().default(""),
  fireAt: z.string().min(1, "请填写触发时间"),
  repeat: z.enum(SCHEDULE_REPEATS).default("none"),
})

export function registerScheduleTools(server: McpServer, ctx: McpContext) {
  const { db, ownerId } = ctx

  server.registerTool(
    "list_schedules",
    {
      description: "列出定时推送",
      inputSchema: {},
    },
    guardScope(ctx, "admin:write", async () => {
      const list = await db.query.scheduledPushes.findMany({
        where: eq(scheduledPushes.userId, ownerId),
        orderBy: [desc(scheduledPushes.createdAt)],
      })
      return ok(list)
    }),
  )

  server.registerTool(
    "create_schedule",
    {
      description: "创建定时推送",
      inputSchema: {
        targetType: z.enum(["endpoint"]),
        targetId: z.string().min(1, "请选择推送目标"),
        title: z.string().max(200).default(""),
        content: z.string().default(""),
        fireAt: z.string().min(1).describe("触发时间（可被 Date 解析）"),
        repeat: z.enum(SCHEDULE_REPEATS).default("none"),
      },
    },
    guardScope(ctx, "admin:write", async (args) => {
      try {
        const parsed = scheduleCreateSchema.parse(args)
        const fireAt = new Date(parsed.fireAt)
        if (Number.isNaN(fireAt.getTime())) return fail("触发时间格式非法")
        if (!(await targetOwnedByUser(db, ownerId, parsed.targetId))) return fail("推送目标不存在")
        const row = {
          id: generateId(),
          userId: ownerId,
          targetType: parsed.targetType,
          targetId: parsed.targetId,
          title: parsed.title,
          content: parsed.content,
          fireAt: fireAt.toISOString(),
          repeat: parsed.repeat,
          status: "pending" as const,
          createdAt: new Date().toISOString(),
        }
        await db.insert(scheduledPushes).values(row as any)
        return ok(row)
      } catch (error) {
        if (error instanceof z.ZodError) return zodFail(error)
        return fail(error instanceof Error ? error.message : "创建失败")
      }
    }),
  )

  server.registerTool(
    "update_schedule",
    {
      description: "更新定时推送（action=cancel 取消待执行的定时推送，action=pause/resume 暂停与恢复）",
      inputSchema: {
        id: z.string().describe("定时推送 id"),
        action: z.enum(["cancel", "pause", "resume"]).optional(),
      },
    },
    guardScope(ctx, "admin:write", async ({ id, action }) => {
      const row = await db.query.scheduledPushes.findFirst({
        where: and(eq(scheduledPushes.id, id), eq(scheduledPushes.userId, ownerId)),
      })
      if (!row) return fail("定时推送不存在")
      if (action === "cancel" && row.status === "pending") {
        await db.update(scheduledPushes).set({ status: "cancelled" }).where(eq(scheduledPushes.id, id))
      } else if (action === "pause" || action === "resume") {
        const next = scheduleToggleStatus(row.status, action)
        if (next) {
          await db.update(scheduledPushes).set({ status: next }).where(eq(scheduledPushes.id, id))
        }
      }
      return ok(await db.query.scheduledPushes.findFirst({ where: eq(scheduledPushes.id, id) }))
    }),
  )

  server.registerTool(
    "delete_schedule",
    {
      description: "删除定时推送",
      inputSchema: { id: z.string().describe("定时推送 id") },
    },
    guardScope(ctx, "admin:write", async ({ id }) => {
      const row = await db.query.scheduledPushes.findFirst({
        where: and(eq(scheduledPushes.id, id), eq(scheduledPushes.userId, ownerId)),
      })
      if (!row) return fail("定时推送不存在")
      await db.delete(scheduledPushes).where(eq(scheduledPushes.id, id))
      return ok({ ok: true })
    }),
  )

  server.registerTool(
    "run_schedule",
    {
      description: "手动执行一次定时推送（立即向其目标发送消息，不改变原定时状态）",
      inputSchema: { id: z.string().describe("定时推送 id") },
    },
    guardScope(ctx, "admin:write", async ({ id }) => {
      const row = await db.query.scheduledPushes.findFirst({
        where: and(eq(scheduledPushes.id, id), eq(scheduledPushes.userId, ownerId)),
      })
      if (!row) return fail("定时推送不存在")
      const result = await pushToTarget(db, row.targetType, row.targetId, {
        title: row.title,
        content: row.content,
      }, null, {
        type: "schedule",
        label: row.title || row.id,
        userId: ownerId,
      }, row.userId)
      return ok({ scheduleId: id, ...result })
    }),
  )
}
