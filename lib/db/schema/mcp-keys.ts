import { sql } from "drizzle-orm"
import { text, integer, index, sqliteTable } from "drizzle-orm/sqlite-core"

export const MCP_KEY_TIERS = ["readonly", "push", "full"] as const
export type McpKeyTier = (typeof MCP_KEY_TIERS)[number]

export const mcpKeys = sqliteTable("mcp_keys", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  keyValue: text("key_value"),
  keyHash: text("key_hash").unique(),
  tier: text("tier", { enum: MCP_KEY_TIERS }).notNull().default("push"),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (t) => ({
  keyHashIdx: index("mcp_keys_key_hash_idx").on(t.keyHash),
  keyValueIdx: index("mcp_keys_key_value_idx").on(t.keyValue),
}))

export type McpKey = typeof mcpKeys.$inferSelect
