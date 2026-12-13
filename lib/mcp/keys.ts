import { and, eq, isNull } from "drizzle-orm"
import { customAlphabet } from "nanoid"
import { channelKeyBindings } from "@/lib/db/schema/channel-key-bindings"
import { mcpKeys, type McpKey, type McpKeyTier } from "@/lib/db/schema/mcp-keys"
import type { PushDb } from "@/lib/push"
import { generateId } from "@/lib/utils"

const keyAlphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
const genKeyBody = customAlphabet(keyAlphabet, 40)

function generateMcpKey(): string {
  return `opm_${genKeyBody()}`
}

export async function hashMcpKey(key: string): Promise<string> {
  const data = new TextEncoder().encode(key)
  const digest = await crypto.subtle.digest("SHA-256", data)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

export async function verifyMcpKey(db: PushDb, key: string): Promise<McpKey | null> {
  const trimmed = key.trim()
  if (!trimmed) return null
  const hash = await hashMcpKey(trimmed)
  let row = await db.query.mcpKeys.findFirst({ where: eq(mcpKeys.keyHash, hash) })
  if (!row) {
    row = await db.query.mcpKeys.findFirst({
      where: and(eq(mcpKeys.keyValue, trimmed), isNull(mcpKeys.keyHash)),
    })
  }
  if (!row) return null
  const stored = row.keyHash ?? (row.keyValue ? await hashMcpKey(row.keyValue) : "")
  if (!timingSafeEqualHex(hash, stored) || !row.enabled) return null
  if (!row.keyHash) {
    await db
      .update(mcpKeys)
      .set({ keyHash: hash })
      .where(and(eq(mcpKeys.id, row.id), isNull(mcpKeys.keyHash)))
  }
  return row
}

export async function createMcpKey(
  db: PushDb,
  name: string,
  tier: McpKeyTier,
): Promise<{ rawKey: string; record: McpKey }> {
  const rawKey = generateMcpKey()
  const row = {
    id: generateId(),
    name,
    keyValue: rawKey,
    keyHash: await hashMcpKey(rawKey),
    tier,
    enabled: true,
    createdAt: new Date().toISOString(),
  }
  await db.insert(mcpKeys).values(row)
  return { rawKey, record: row as McpKey }
}

export async function regenerateMcpKey(db: PushDb, id: string): Promise<string> {
  const rawKey = generateMcpKey()
  await db
    .update(mcpKeys)
    .set({ keyValue: rawKey, keyHash: await hashMcpKey(rawKey) })
    .where(eq(mcpKeys.id, id))
  await db.delete(channelKeyBindings).where(eq(channelKeyBindings.mcpKeyId, id))
  return rawKey
}
