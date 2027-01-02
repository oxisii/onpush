import { NextResponse } from "next/server"
import { desc } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { requireOwner, zodErrorResponse } from "@/lib/api-auth"
import { mcpKeys, MCP_KEY_TIERS, type McpKeyTier } from "@/lib/db/schema/mcp-keys"
import { DEFAULT_ACCESS_TIER } from "@/lib/access/tiers"
import { createMcpKey } from "@/lib/mcp/keys"
import { mcpOwnerFallbackLabel, normalizeOwnerName } from "@/lib/push-history"
import { NO_STORE_HEADERS } from "@/lib/no-store"
import { z } from "zod"

const createSchema = z.object({
  name: z.string().max(100).default(""),
  tier: z.enum(MCP_KEY_TIERS).default(DEFAULT_ACCESS_TIER),
})

export async function GET() {
  const userId = await requireOwner()
  if (userId instanceof NextResponse) return userId
  const db = getDb()
  const list = await db.query.mcpKeys.findMany({
    orderBy: [desc(mcpKeys.createdAt)],
  })
  return NextResponse.json(
    list.map((k) => ({
      id: k.id,
      name: k.name,
      tier: k.tier,
      enabled: k.enabled,
      createdAt: k.createdAt,
      hasKeyValue: Boolean(k.keyValue),
    })),
  )
}

export async function POST(request: Request) {
  const userId = await requireOwner()
  if (userId instanceof NextResponse) return userId
  try {
    const parsed = createSchema.parse(await request.json())
    const db = getDb()
    const { rawKey, record } = await createMcpKey(
      db,
      normalizeOwnerName(parsed.name) || mcpOwnerFallbackLabel(),
      parsed.tier as McpKeyTier,
    )
    return NextResponse.json(
      {
        id: record.id,
        name: record.name,
        tier: record.tier,
        enabled: record.enabled,
        createdAt: record.createdAt,
        hasKeyValue: true,
        rawKey,
      },
      { status: 201, headers: { ...NO_STORE_HEADERS } },
    )
  } catch (error) {
    if (error instanceof z.ZodError) return zodErrorResponse(error)
    console.error("[MCP_KEYS_POST]", error)
    return NextResponse.json({ error: "创建失败" }, { status: 500 })
  }
}
