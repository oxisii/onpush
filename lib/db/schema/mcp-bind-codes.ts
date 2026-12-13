import { sql } from "drizzle-orm"
import { text, sqliteTable, index } from "drizzle-orm/sqlite-core"
import { mcpKeys } from "./mcp-keys"

export const mcpBindCodes = sqliteTable("mcp_bind_codes", {
  id: text("id").primaryKey(),
  codeHash: text("code_hash").notNull().unique(),
  mcpKeyId: text("mcp_key_id").notNull().references(() => mcpKeys.id, { onDelete: "cascade" }),
  expiresAt: text("expires_at").notNull(),
  usedAt: text("used_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (t) => ({
  mcpKeyIdx: index("mcp_bind_codes_mcp_key_idx").on(t.mcpKeyId),
}))

export type McpBindCode = typeof mcpBindCodes.$inferSelect
