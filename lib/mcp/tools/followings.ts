import { z } from "zod"
import { and, eq, inArray } from "drizzle-orm"
import { getCloudflareContext } from "@opennextjs/cloudflare"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import {
  followings,
  followingChannels,
  followingItems,
  FOLLOWING_TYPES,
  RSSHUB_TARGETS,
  FOLLOWING_DEFAULT_CHECK_INTERVAL_MINUTES,
  FOLLOWING_MIN_CHECK_INTERVAL_MINUTES,
  FOLLOWING_MAX_CHECK_INTERVAL_MINUTES,
  type Following,
  type FollowingType,
  type RssHubTarget,
} from "@/lib/db/schema/followings"
import { channels } from "@/lib/db/schema/channels"
import { attachFollowingChannels } from "@/lib/db/queries"
import { FeedError } from "@/lib/following/feeds"
import { stripPlatformSuffix } from "@/lib/following/name"
import { readRsshubConfig } from "@/lib/following/rsshub-config"
import { checkFollowing, recordInitialItems } from "@/lib/following/run"
import { computeFollowingSource, fetchInitialItems } from "@/lib/following/source"
import {
  InvalidCursorError,
  queryFollowingDetail,
  queryFollowingItems,
  queryFollowings,
} from "@/lib/queries"
import { generateId } from "@/lib/utils"
import { redactUrlCredentials } from "@/lib/url-redact"
import type { McpContext } from "../context"
import { guardScope } from "../guard"
import { ok, fail, zodFail } from "../tool-result"
import {
  followingSourceChanged,
  safeHostname,
  sanitizeFollowingRow,
} from "../sanitize"

const followingCreateSchema = z.object({
  type: z.enum(FOLLOWING_TYPES),
  source: z.string(),
  rsshubTarget: z.enum(RSSHUB_TARGETS).optional(),
  name: z.string().max(100).optional(),
  channelIds: z.array(z.string().min(1)).min(1, "至少选择一个推送通道"),
  notify: z.boolean().optional(),
  includePrerelease: z.boolean().optional(),
  checkIntervalMinutes: z
    .number()
    .int()
    .min(FOLLOWING_MIN_CHECK_INTERVAL_MINUTES)
    .max(FOLLOWING_MAX_CHECK_INTERVAL_MINUTES)
    .optional(),
})

const followingPatchSchema = z.object({
  name: z.string().min(1, "名称不能为空").max(100).optional(),
  channelIds: z.array(z.string().min(1)).min(1, "至少选择一个推送通道").optional(),
  notify: z.boolean().optional(),
  includePrerelease: z.boolean().optional(),
  checkIntervalMinutes: z
    .number()
    .int()
    .min(FOLLOWING_MIN_CHECK_INTERVAL_MINUTES)
    .max(FOLLOWING_MAX_CHECK_INTERVAL_MINUTES)
    .optional(),
  resume: z.boolean().optional(),
  pause: z.boolean().optional(),
  type: z.enum(FOLLOWING_TYPES).optional(),
  source: z.string().optional(),
  rsshubTarget: z.enum(RSSHUB_TARGETS).optional(),
})

export function registerFollowingReadTools(server: McpServer, ctx: McpContext) {
  const { db, ownerId } = ctx

  server.registerTool(
    "list_followings",
    {
      description:
        "列出追踪的关注及状态（来源、状态、最近检查、最近结果与失败原因、下次检查、最新条目、所挂通道）",
      inputSchema: {
        status: z.enum(["active", "paused", "invalid"]).optional().describe("按追踪状态筛选"),
      },
    },
    guardScope(ctx, "read:followings", async ({ status }) => {
      return ok(await queryFollowings(db, ownerId, { status }))
    }),
  )

  server.registerTool(
    "get_following",
    {
      description:
        "查询单个关注的详情（含最新条目、最近结果与失败原因、下次检查、所挂通道；源地址不含密钥）",
      inputSchema: { id: z.string().describe("关注 id") },
    },
    guardScope(ctx, "read:followings", async ({ id }) => {
      const detail = await queryFollowingDetail(db, ownerId, id)
      if (!detail) return fail("关注不存在")
      return ok(detail)
    }),
  )

  server.registerTool(
    "list_following_items",
    {
      description:
        "查询追踪最近抓取/推送条目记录（支持按关注 id 与是否已推送筛选、limit 与 cursor 游标分页，链接不含密钥）",
      inputSchema: {
        followingId: z.string().min(1).optional().describe("可选，指定单个关注 id；不填查询全部关注"),
        pushedOnly: z.boolean().optional().describe("仅返回已触发推送的条目"),
        limit: z.number().int().min(1).max(100).optional().describe("返回条数，默认 20，最大 100"),
        cursor: z.string().min(1).optional().describe("分页游标，取自上次返回的 nextCursor"),
      },
    },
    guardScope(ctx, "read:followings", async ({ followingId, pushedOnly, limit, cursor }) => {
      try {
        const page = await queryFollowingItems(db, ownerId, {
          followingId,
          pushedOnly,
          limit,
          cursor,
        })
        if (!page) return fail("关注不存在")
        return ok(page)
      } catch (error) {
        if (error instanceof InvalidCursorError) return fail(error.message)
        return fail(error instanceof Error ? error.message : "查询失败")
      }
    }),
  )
}

export function registerFollowingWriteTools(server: McpServer, ctx: McpContext) {
  const { db, ownerId } = ctx

  server.registerTool(
    "create_following",
    {
      description:
        "创建追踪关注（github 仓库 / rss 订阅源 / rsshub 目标），创建时先拉取一次源记现状，拉取失败不创建",
      inputSchema: {
        type: z.enum(FOLLOWING_TYPES).describe("来源类型：github / rss / rsshub"),
        source: z
          .string()
          .describe("github 为 owner/repo 或仓库链接；rss 为订阅地址或页面链接；rsshub 为目标标识"),
        rsshubTarget: z.enum(RSSHUB_TARGETS).optional().describe("type=rsshub 时必填：目标平台"),
        name: z.string().max(100).optional().describe("展示名，不填时按订阅标题派生"),
        channelIds: z.array(z.string().min(1)).min(1, "至少选择一个推送通道").describe("推送通道 id，多选"),
        notify: z.boolean().optional().describe("推送开关，默认开"),
        includePrerelease: z.boolean().optional().describe("是否含预发布（仅 GitHub）"),
        checkIntervalMinutes: z
          .number()
          .int()
          .min(FOLLOWING_MIN_CHECK_INTERVAL_MINUTES)
          .max(FOLLOWING_MAX_CHECK_INTERVAL_MINUTES)
          .optional()
          .describe(`刷新频率（分钟），默认 ${FOLLOWING_DEFAULT_CHECK_INTERVAL_MINUTES}，范围 ${FOLLOWING_MIN_CHECK_INTERVAL_MINUTES}-${FOLLOWING_MAX_CHECK_INTERVAL_MINUTES}`),
      },
    },
    guardScope(ctx, "admin:write", async (args) => {
      try {
        const parsed = followingCreateSchema.parse(args)
        const uniqueChannelIds = [...new Set(parsed.channelIds)]
        const channelRows = await db.query.channels.findMany({
          where: and(inArray(channels.id, uniqueChannelIds), eq(channels.userId, ownerId)),
        })
        if (channelRows.length !== uniqueChannelIds.length) return fail("推送通道不存在")

        const address = await computeFollowingSource({
          type: parsed.type,
          source: parsed.source,
          rsshubTarget: parsed.rsshubTarget ?? null,
          rsshub: readRsshubConfig(getCloudflareContext().env),
        })
        const initial = await fetchInitialItems(address, parsed.type)

        const now = new Date().toISOString()
        const name =
          parsed.name?.trim() ||
          (parsed.type === "github"
            ? address.sourceLabel
            : stripPlatformSuffix(initial.feedTitle) ||
              safeHostname(address.fetchUrl ?? address.sourceUrl) ||
              address.sourceLabel)
        const row = {
          id: generateId(),
          userId: ownerId,
          name,
          type: parsed.type,
          sourceUrl: address.sourceUrl,
          sourceLabel: address.sourceLabel,
          rsshubTarget: address.rsshubTarget,
          rsshubIdentifier: address.rsshubIdentifier,
          targetId: "",
          notify: parsed.notify ?? true,
          includePrerelease: parsed.includePrerelease ?? false,
          checkIntervalMinutes: parsed.checkIntervalMinutes ?? FOLLOWING_DEFAULT_CHECK_INTERVAL_MINUTES,
          status: "active" as const,
          createdAt: now,
          updatedAt: now,
        }
        await db.insert(followings).values(row)
        await db.insert(followingChannels).values(
          channelRows.map((channel) => ({
            followingId: row.id,
            channelId: channel.id,
          })),
        )
        await recordInitialItems(db, row.id, initial.items, new Date())
        return ok({
          ...sanitizeFollowingRow(row as Following),
          channels: channelRows.map((c) => ({ id: c.id, name: c.name, type: c.type })),
          initialItemCount: initial.items.length,
        })
      } catch (error) {
        if (error instanceof z.ZodError) return zodFail(error)
        if (error instanceof FeedError) return fail(error.message)
        return fail(error instanceof Error ? error.message : "创建失败")
      }
    }),
  )

  server.registerTool(
    "update_following",
    {
      description:
        "更新关注（name / channelIds / notify / includePrerelease / resume / pause / 源字段可选；改源时先拉取新源成功才重置已见记录并恢复追踪，源没变不碰已见记录）",
      inputSchema: {
        id: z.string().describe("关注 id"),
        name: z.string().min(1, "名称不能为空").max(100).optional(),
        channelIds: z
          .array(z.string().min(1))
          .min(1, "至少选择一个推送通道")
          .optional()
          .describe("整体替换所挂通道"),
        notify: z.boolean().optional().describe("推送开关"),
        includePrerelease: z.boolean().optional().describe("是否含预发布（仅 GitHub）"),
        checkIntervalMinutes: z
          .number()
          .int()
          .min(FOLLOWING_MIN_CHECK_INTERVAL_MINUTES)
          .max(FOLLOWING_MAX_CHECK_INTERVAL_MINUTES)
          .optional()
          .describe(`刷新频率（分钟），范围 ${FOLLOWING_MIN_CHECK_INTERVAL_MINUTES}-${FOLLOWING_MAX_CHECK_INTERVAL_MINUTES}`),
        resume: z.boolean().optional().describe("恢复已暂停/失效的关注"),
        pause: z.boolean().optional().describe("暂停追踪（保留已见记录，停止检查与推送）"),
        type: z.enum(FOLLOWING_TYPES).optional().describe("改源时的来源类型"),
        source: z.string().optional().describe("改源时的来源输入"),
        rsshubTarget: z.enum(RSSHUB_TARGETS).optional().describe("改源时的 RSSHub 目标平台"),
      },
    },
    guardScope(ctx, "admin:write", async ({ id, ...rest }) => {
      const following = await db.query.followings.findFirst({
        where: and(eq(followings.id, id), eq(followings.userId, ownerId)),
      })
      if (!following) return fail("关注不存在")
      try {
        const parsed = followingPatchSchema.parse(rest)
        const updates: Record<string, any> = { updatedAt: new Date().toISOString() }

        if (parsed.name !== undefined) updates.name = parsed.name
        if (parsed.channelIds !== undefined) {
          const uniqueChannelIds = [...new Set(parsed.channelIds)]
          const channelRows = await db.query.channels.findMany({
            where: and(inArray(channels.id, uniqueChannelIds), eq(channels.userId, ownerId)),
          })
          if (channelRows.length !== uniqueChannelIds.length) return fail("推送通道不存在")
          await db.delete(followingChannels).where(eq(followingChannels.followingId, id))
          await db.insert(followingChannels).values(
            channelRows.map((channel) => ({ followingId: id, channelId: channel.id })),
          )
        }
        if (parsed.notify !== undefined) updates.notify = parsed.notify
        if (parsed.includePrerelease !== undefined) updates.includePrerelease = parsed.includePrerelease
        if (parsed.checkIntervalMinutes !== undefined) updates.checkIntervalMinutes = parsed.checkIntervalMinutes

        const sourceTouched =
          parsed.type !== undefined || parsed.source !== undefined || parsed.rsshubTarget !== undefined
        if (sourceTouched) {
          const effectiveType = (parsed.type ?? following.type) as FollowingType
          const effectiveTarget: RssHubTarget | null | undefined =
            parsed.rsshubTarget ?? (effectiveType === "rsshub" ? (following.rsshubTarget as RssHubTarget | null) : null)
          let effectiveSource = parsed.source
          if (
            effectiveSource !== undefined &&
            effectiveSource !== following.sourceUrl &&
            effectiveSource === redactUrlCredentials(following.sourceUrl)
          ) {
            effectiveSource = following.sourceUrl
          }
          if (effectiveSource === undefined) {
            if (effectiveType === "github") effectiveSource = following.sourceLabel
            else if (effectiveType === "rss") effectiveSource = following.sourceUrl
            else effectiveSource = following.rsshubIdentifier ?? ""
          }
          const address = await computeFollowingSource({
            type: effectiveType,
            source: effectiveSource,
            rsshubTarget: effectiveTarget,
            rsshub: readRsshubConfig(getCloudflareContext().env),
          })

          if (followingSourceChanged(address, following)) {
            const initial = await fetchInitialItems(address, effectiveType)
            const now = new Date()
            await db.delete(followingItems).where(eq(followingItems.followingId, id))
            await recordInitialItems(db, id, initial.items, now)
            Object.assign(updates, {
              type: effectiveType,
              sourceUrl: address.sourceUrl,
              sourceLabel: address.sourceLabel,
              rsshubTarget: address.rsshubTarget,
              rsshubIdentifier: address.rsshubIdentifier,
              status: "active",
              consecutiveFailures: 0,
              lastError: null,
              etag: null,
              lastModified: null,
              lastCheckedAt: now.toISOString(),
              latestItemTitle: initial.items[0]?.title ?? null,
              latestItemUrl: initial.items[0]?.url ?? null,
            })
          }
        }

        if (parsed.pause) {
          updates.status = "paused"
        }
        if (parsed.resume) {
          updates.status = "active"
          updates.consecutiveFailures = 0
          updates.lastError = null
        }
        await db.update(followings).set(updates).where(eq(followings.id, id))
        const updated = await db.query.followings.findFirst({ where: eq(followings.id, id) })
        const [detail] = await attachFollowingChannels(db, [updated!])
        return ok({ ...sanitizeFollowingRow(detail), channels: detail.channels, latestItem: detail.latestItem ?? null })
      } catch (error) {
        if (error instanceof z.ZodError) return zodFail(error)
        if (error instanceof FeedError) return fail(error.message)
        return fail(error instanceof Error ? error.message : "更新失败")
      }
    }),
  )

  server.registerTool(
    "delete_following",
    {
      description: "删除追踪关注（连同已见记录与通道关联）",
      inputSchema: { id: z.string().describe("关注 id") },
    },
    guardScope(ctx, "admin:write", async ({ id }) => {
      const following = await db.query.followings.findFirst({
        where: and(eq(followings.id, id), eq(followings.userId, ownerId)),
      })
      if (!following) return fail("关注不存在")
      await db.delete(followings).where(eq(followings.id, id))
      return ok({ ok: true })
    }),
  )

  server.registerTool(
    "toggle_following",
    {
      description: "切换关注的推送开关（静音/恢复推送，不影响检查与去重）",
      inputSchema: { id: z.string().describe("关注 id") },
    },
    guardScope(ctx, "admin:write", async ({ id }) => {
      const following = await db.query.followings.findFirst({
        where: and(eq(followings.id, id), eq(followings.userId, ownerId)),
      })
      if (!following) return fail("关注不存在")
      const [row] = await db
        .update(followings)
        .set({ notify: !following.notify, updatedAt: new Date().toISOString() })
        .where(eq(followings.id, id))
        .returning()
      return ok(sanitizeFollowingRow(row))
    }),
  )

  server.registerTool(
    "run_following",
    {
      description: "手动执行一次关注检查（忽略刷新频率节流，成功后自动从暂停/失效恢复）",
      inputSchema: { id: z.string().describe("关注 id") },
    },
    guardScope(ctx, "admin:write", async ({ id }) => {
      const following = await db.query.followings.findFirst({
        where: and(eq(followings.id, id), eq(followings.userId, ownerId)),
      })
      if (!following) return fail("关注不存在")
      const result = await checkFollowing(
        db,
        following,
        new Date(),
        readRsshubConfig(getCloudflareContext().env),
      )
      if (result.ok && following.status !== "active") {
        await db
          .update(followings)
          .set({ status: "active", consecutiveFailures: 0, lastError: null, updatedAt: new Date().toISOString() })
          .where(eq(followings.id, id))
      }
      const updated = await db.query.followings.findFirst({ where: eq(followings.id, id) })
      return ok({ result, following: updated ? sanitizeFollowingRow(updated) : null })
    }),
  )
}
