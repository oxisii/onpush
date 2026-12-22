import type { McpKeyTier } from "@/lib/db/schema/mcp-keys"
import type { PushDb } from "@/lib/push"
import type { PushSourceMeta } from "@/lib/push-history"
import { getOwnerUserId } from "@/lib/owner"

export interface McpMeta {
  keyId?: string
  keyName?: string
  owner?: string
  ip?: string | null
  userAgent?: string | null
}

export interface McpContext {
  db: PushDb
  ownerId: string
  tier: McpKeyTier
  keyName?: string
  source: PushSourceMeta
}

export async function buildMcpContext(
  db: PushDb,
  tier: McpKeyTier,
  meta: McpMeta = {},
): Promise<McpContext | null> {
  const ownerId = await getOwnerUserId(db)
  if (!ownerId) return null
  return {
    db,
    ownerId,
    tier,
    keyName: meta.keyName,
    source: {
      type: "mcp",
      label: meta.keyName ? meta.keyName + "（" + tier + "）" : "mcp（" + tier + "）",
      owner: meta.owner,
      userId: ownerId,
      ip: meta.ip ?? null,
      userAgent: meta.userAgent ?? null,
    },
  }
}
