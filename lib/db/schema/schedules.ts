import { sql } from "drizzle-orm"
import { text, integer, index, sqliteTable } from "drizzle-orm/sqlite-core"

export const SCHEDULE_REPEATS = ["none", "daily"] as const
const SCHEDULE_STATUSES = ["pending", "sending", "sent", "cancelled", "failed", "paused"] as const

export const scheduledPushes = sqliteTable("scheduled_pushes", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  targetType: text("target_type", { enum: ["endpoint"] }).notNull(),
  targetId: text("target_id").notNull(),
  title: text("title").notNull().default(""),
  content: text("content").notNull().default(""),
  fireAt: text("fire_at").notNull(),
  repeat: text("repeat", { enum: SCHEDULE_REPEATS }).notNull().default("none"),
  status: text("status", { enum: SCHEDULE_STATUSES }).notNull().default("pending"),
  sentAt: text("sent_at"),
  attempts: integer("attempts").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at"),
}, (t) => ({
  userIdIdx: index("scheduled_pushes_user_id_idx").on(t.userId),
  statusIdx: index("scheduled_pushes_status_idx").on(t.status),
  fireAtIdx: index("scheduled_pushes_fire_at_idx").on(t.fireAt),
}))

export type ScheduledPush = typeof scheduledPushes.$inferSelect
