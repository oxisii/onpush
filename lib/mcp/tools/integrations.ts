import { z } from "zod"
import { and, desc, eq } from "drizzle-orm"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { integrations, INTEGRATION_PROVIDERS } from "@/lib/db/schema/integrations"
import { generateId } from "@/lib/utils"
import type { McpContext } from "../context"
import { guardScope } from "../guard"
import { targetOwnedByUser } from "@/lib/target-ownership"
import { ok, fail, zodFail } from "../tool-result"
import { sanitizeIntegration } from "../sanitize"

const integrationCreateSchema = z.object({
  name: z.string().min(1, "名称不能为空").max(100),
  provider: z.enum(INTEGRATION_PROVIDERS),
  secret: z.string().min(8).optional(),
  targetType: z.enum(["endpoint"]),
  targetId: z.string().min(1, "请选择推送目标"),
  rule: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
})

const integrationPatchSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  secret: z.string().min(8).optional(),
  rotateSecret: z.boolean().optional(),
  targetType: z.enum(["endpoint"]).optional(),
  targetId: z.string().min(1).optional(),
  rule: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
})

export function registerIntegrationTools(server: McpServer, ctx: McpContext) {
  const { db, ownerId } = ctx

  server.registerTool(
    "list_integrations",
    {
      description: "列出 Webhook 集成（secret 只显示前 6 位掩码）",
      inputSchema: {},
    },
    guardScope(ctx, "admin:write", async () => {
      const list = await db.query.integrations.findMany({
        where: eq(integrations.userId, ownerId),
        orderBy: [desc(integrations.createdAt)],
      })
      return ok(list.map(sanitizeIntegration))
    }),
  )

  server.registerTool(
    "create_integration",
    {
      description: "创建 Webhook 集成（不提供 secret 时自动生成）",
      inputSchema: {
        name: z.string().min(1).max(100),
        provider: z.enum(INTEGRATION_PROVIDERS),
        secret: z.string().min(8).optional(),
        targetType: z.enum(["endpoint"]),
        targetId: z.string().min(1, "请选择推送目标"),
        rule: z.string().optional().nullable(),
        isActive: z.boolean().optional(),
      },
    },
    guardScope(ctx, "admin:write", async (args) => {
      try {
        const parsed = integrationCreateSchema.parse(args)
        if (!(await targetOwnedByUser(db, ownerId, parsed.targetId))) return fail("推送目标不存在")
        const now = new Date().toISOString()
        const row = {
          id: generateId(),
          userId: ownerId,
          name: parsed.name,
          provider: parsed.provider,
          secret: parsed.secret ?? generateId() + generateId(),
          targetType: parsed.targetType,
          targetId: parsed.targetId,
          rule: parsed.rule ?? null,
          isActive: parsed.isActive ?? true,
          createdAt: now,
          updatedAt: now,
        }
        await db.insert(integrations).values(row as any)
        return ok(sanitizeIntegration(row))
      } catch (error) {
        if (error instanceof z.ZodError) return zodFail(error)
        return fail(error instanceof Error ? error.message : "创建失败")
      }
    }),
  )

  server.registerTool(
    "update_integration",
    {
      description: "更新 Webhook 集成（rotateSecret=true 时重新生成 secret）",
      inputSchema: {
        id: z.string().describe("集成 id"),
        name: z.string().min(1).max(100).optional(),
        secret: z.string().min(8).optional(),
        rotateSecret: z.boolean().optional(),
        targetType: z.enum(["endpoint"]).optional(),
        targetId: z.string().min(1).optional(),
        rule: z.string().nullable().optional(),
        isActive: z.boolean().optional(),
      },
    },
    guardScope(ctx, "admin:write", async ({ id, ...rest }) => {
      try {
        const existing = await db.query.integrations.findFirst({
          where: and(eq(integrations.id, id), eq(integrations.userId, ownerId)),
        })
        if (!existing) return fail("集成不存在")
        const parsed = integrationPatchSchema.parse(rest)
        if (parsed.targetId !== undefined && !(await targetOwnedByUser(db, ownerId, parsed.targetId))) {
          return fail("推送目标不存在")
        }
        const updates: Record<string, any> = { updatedAt: new Date().toISOString() }
        if (parsed.name !== undefined) updates.name = parsed.name
        if (parsed.secret !== undefined) updates.secret = parsed.secret
        if (parsed.rotateSecret) updates.secret = generateId() + generateId()
        if (parsed.targetType !== undefined) updates.targetType = parsed.targetType
        if (parsed.targetId !== undefined) updates.targetId = parsed.targetId
        if (parsed.rule !== undefined) updates.rule = parsed.rule
        if (parsed.isActive !== undefined) updates.isActive = parsed.isActive
        await db.update(integrations).set(updates).where(eq(integrations.id, id))
        const row = await db.query.integrations.findFirst({ where: eq(integrations.id, id) })
        return ok(row ? sanitizeIntegration(row) : { ok: true })
      } catch (error) {
        if (error instanceof z.ZodError) return zodFail(error)
        return fail(error instanceof Error ? error.message : "更新失败")
      }
    }),
  )

  server.registerTool(
    "delete_integration",
    {
      description: "删除 Webhook 集成",
      inputSchema: { id: z.string().describe("集成 id") },
    },
    guardScope(ctx, "admin:write", async ({ id }) => {
      const existing = await db.query.integrations.findFirst({
        where: and(eq(integrations.id, id), eq(integrations.userId, ownerId)),
      })
      if (!existing) return fail("集成不存在")
      await db.delete(integrations).where(eq(integrations.id, id))
      return ok({ ok: true })
    }),
  )
}
