import { sql } from "drizzle-orm"
import { text, integer, sqliteTable, index, uniqueIndex, primaryKey } from "drizzle-orm/sqlite-core"
import { relations } from "drizzle-orm"
import { channels } from "./channels"

export const FOLLOWING_TYPES = ["github", "rss", "rsshub"] as const
export type FollowingType = (typeof FOLLOWING_TYPES)[number]

/** RSSHub 关注的目标平台（type=rsshub 时存于 rsshubTarget） */
export const RSSHUB_TARGETS = [
  "telegram",
  "youtube",
  "appstore",
  "firefox",
  "androidsdk",
  "hko",
  "jma",
  "tqyb",
  "bbc",
  "reuters",
  "engadget",
  "9to5",
  "nhk",
] as const
export type RssHubTarget = (typeof RSSHUB_TARGETS)[number]

const FOLLOWING_STATUSES = ["active", "paused", "invalid"] as const
export type FollowingStatus = (typeof FOLLOWING_STATUSES)[number]

/** 连续失败 5 次自动暂停 */
export const FOLLOWING_MAX_CONSECUTIVE_FAILURES = 5
/** 每条追踪默认刷新频率（分钟） */
export const FOLLOWING_DEFAULT_CHECK_INTERVAL_MINUTES = 15
/** 刷新频率下限（分钟） */
export const FOLLOWING_MIN_CHECK_INTERVAL_MINUTES = 5
/** 刷新频率上限（7 天，分钟） */
export const FOLLOWING_MAX_CHECK_INTERVAL_MINUTES = 7 * 24 * 60

export const followings = sqliteTable("followings", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  name: text("name").notNull(),
  type: text("type", { enum: FOLLOWING_TYPES }).notNull(),
  // github = https://github.com/:owner/:repo/releases.atom；rss = 订阅源地址；
  // rsshub = 路由路径（如 /telegram/channel/:username），拉取时再拼实例地址，不存完整地址
  sourceUrl: text("source_url").notNull(),
  // 展示用源地址（GitHub 为 owner/repo，RSS 为用户输入的地址，rsshub 为用户输入的名字或 ID）
  sourceLabel: text("source_label").notNull(),
  // rsshub 目标平台（仅 type=rsshub 时有值）
  rsshubTarget: text("rsshub_target", { enum: RSSHUB_TARGETS }),
  // rsshub 目标标识（频道名 / 用户名 / handle / 频道 ID，仅 type=rsshub 时有值）
  rsshubIdentifier: text("rsshub_identifier"),
  // 遗留列（回滚用）：迁移前旧关注所挂的接口 ID，新关注写空串，推送一律走 following_channels
  targetId: text("target_id").notNull(),
  // 推送开关（静音）：关掉后照常检查与去重，但不推送
  notify: integer("notify", { mode: "boolean" }).notNull().default(true),
  // 是否含预发布（仅 GitHub）
  includePrerelease: integer("include_prerelease", { mode: "boolean" }).notNull().default(false),
  status: text("status", { enum: FOLLOWING_STATUSES }).notNull().default("active"),
  checkIntervalMinutes: integer("check_interval_minutes").notNull().default(FOLLOWING_DEFAULT_CHECK_INTERVAL_MINUTES),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  lastError: text("last_error"),
  lastCheckedAt: text("last_checked_at"),
  lastPushedAt: text("last_pushed_at"),
  etag: text("etag"),
  lastModified: text("last_modified"),
  latestItemTitle: text("latest_item_title"),
  latestItemUrl: text("latest_item_url"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (t) => ({
  userIdIdx: index("followings_user_id_idx").on(t.userId),
  statusIdx: index("followings_status_idx").on(t.status),
}))

/** 已见条目集合：创建时记录现状，之后只推新出现的，绝不重复推 */
export const followingItems = sqliteTable("following_items", {
  id: text("id").primaryKey(),
  followingId: text("following_id").notNull().references(() => followings.id, { onDelete: "cascade" }),
  // 条目唯一标识：GitHub 取 release tag/id，RSS 取 guid/link
  itemId: text("item_id").notNull(),
  title: text("title"),
  url: text("url"),
  publishedAt: text("published_at"),
  seenAt: text("seen_at").notNull(),
  pushedAt: text("pushed_at"),
}, (t) => ({
  followingIdIdx: index("following_items_following_id_idx").on(t.followingId),
  uniqueIdx: uniqueIndex("following_items_following_item_unique").on(t.followingId, t.itemId),
}))

/** 关注 → 通知通道 直推关联（与 endpoint_channels 同形态） */
export const followingChannels = sqliteTable("following_channels", {
  followingId: text("following_id").notNull().references(() => followings.id, { onDelete: "cascade" }),
  channelId: text("channel_id").notNull().references(() => channels.id, { onDelete: "cascade" }),
}, (table) => ({
  pk: primaryKey({ columns: [table.followingId, table.channelId] }),
  followingIdIdx: index("following_channels_following_id_idx").on(table.followingId),
}))

export const followingChannelsRelations = relations(followingChannels, ({ one }) => ({
  following: one(followings, {
    fields: [followingChannels.followingId],
    references: [followings.id],
  }),
  channel: one(channels, {
    fields: [followingChannels.channelId],
    references: [channels.id],
  }),
}))

export type Following = typeof followings.$inferSelect
/** 列表展示用的通道摘要 */
export type FollowingChannelSummary = {
  id: string
  name: string
  type: string
}
/** 设置面板展示用的最新条目摘要（取自已见记录，标题 + 链接 + 时间） */
type FollowingLatestItem = {
  title: string | null
  url: string | null
  publishedAt: string | null
}
export type FollowingWithChannels = Following & {
  channels: FollowingChannelSummary[]
  latestItem?: FollowingLatestItem | null
}
